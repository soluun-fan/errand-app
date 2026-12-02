import "server-only";
import { arriveKmFor } from "@/lib/arrive";
import { DbError, isDealConflict, loadDeal, runCommand } from "@/lib/db/deals";

/** check_violation: a database rule (task conditions, talk first, pair cap) refused the change. */
const RULE_REFUSED = "23514";
import { autoPickAt, categoryTrust, errandSplit, invitedOnly, liveOffers, ruleOf, type ErrandDeal } from "@/lib/engine";
import { fmtMoney } from "@/lib/format";
import { notify } from "@/lib/push";
import { createAdminClient } from "@/lib/supabase/admin";
import { dueWave, pickWave, rankProfile, type Candidate } from "./plan";
import { getRules } from "@/lib/rules";
import { rankApplicants } from "./rank";
import { rankLowerSet } from "@/lib/standards";
import { MARK_RANK_PENALTY } from "@/lib/standards-rules";

interface CandidateRow {
  helper_id: string;
  distance_km: number | null;
  rating_sum: number;
  rating_count: number;
  completed_count: number;
  offers_30d: number;
  won_30d: number;
}

export interface DispatchStatus {
  wave: number;
  notified: number;
}

/**
 * Advances one task's dispatch (docs/rules.md §Dispatch). Idempotent and safe to call often —
 * after posting, from the customer's "searching…" screen, and from the cron tick:
 * - task no longer open → close the remaining offers (the post leaves every feed)
 * - "Choose for me" due → pick the best-ranked applicant (as the system)
 * - otherwise send the next wave if it is due and the applicant list isn't full;
 *   an empty wave widens straight away
 * Duplicate offers are impossible (primary key), and each wave is claimed once (claim_dispatch_wave), so
 * parallel runs never send a wave twice or push a helper twice.
 */
export async function runDispatch(dealId: string, now = Date.now()): Promise<DispatchStatus | null> {
  const db = createAdminClient();
  let deal = await loadDeal(db, dealId);
  if (!deal || deal.type !== "errand") return null;

  if (deal.status === "open" && categoryTrust(deal.category) === "care") return null;

  const pickAt = autoPickAt(deal, now);
  if (pickAt !== null && now >= pickAt) {
    // "Choose for me" never decides a price the helper hasn't agreed to: skip offers where the
    // customer's own counter-price is still waiting for the helper's answer.
    const ranked = await rankApplicants(deal, now);
    const eligible = ranked.filter((r) => (deal as ErrandDeal).offers.find((o) => o.helperId === r.helperId)?.proposedBy !== "customer");
    // The database may still refuse a pick (talk-first call not made, a condition no longer met, the
    // day-job pair cap): try the next applicant; if nobody fits, the customer chooses. A refusal is
    // never a failed background run — it is the rule working.
    for (const best of eligible) {
      try {
        const arriveKm = await arriveKmFor(best.helperId, deal as ErrandDeal);
        deal = (await runCommand(db, dealId, { type: "choose", helperId: best.helperId, arriveKm }, { kind: "system" })).deal as ErrandDeal;
        await notifyChosen(deal, true);
        break;
      } catch (error) {
        if (error instanceof DbError && error.code === RULE_REFUSED) continue;
        if (!isDealConflict(error)) throw error;
        const latest = await loadDeal(db, dealId);
        if (!latest || latest.type !== "errand" || latest.version === deal.version) throw error;
        deal = latest;
        break;
      }
    }
  }

  const { data: state } = await db
    .from("dispatch_state")
    .select("wave, wave_started_at, notified")
    .eq("deal_id", dealId)
    .maybeSingle<{ wave: number; wave_started_at: string; notified: number }>()
    .throwOnError();

  if (deal.status !== "open") {
    await closeOffers(dealId, deal.helperId);
    return state ? { wave: state.wave, notified: state.notified } : null;
  }

  // A direct request (docs/decisions.md 2026-11-16): only the invited helper hears about it while it
  // stands; the waves start once it opens (declined, timed out, or the customer opened it).
  const only = invitedOnly(deal, now);
  if (only !== null) {
    const { data: fresh } = await db
      .from("dispatch_offers")
      .upsert(
        {
          deal_id: dealId,
          helper_id: only,
          wave: 0,
          distance_km: null,
          score: 1,
          sent_at: new Date(now).toISOString(),
          expires_at: new Date(deal.matchBy ?? now + 30 * 60_000).toISOString(),
        },
        { onConflict: "deal_id,helper_id", ignoreDuplicates: true },
      )
      .select("helper_id")
      .throwOnError(); // only a newly inserted row comes back → notify exactly once
    if (fresh?.length) await notifyInvited(deal, only);
    return { wave: state?.wave ?? -1, notified: state?.notified ?? 0 };
  }

  let wave = state?.wave ?? -1;
  let startedAt = state ? Date.parse(state.wave_started_at) : null;
  let notified = state?.notified ?? 0;

  const waves = (await getRules()).dispatchWaves;
  const full = liveOffers(deal, now).length >= deal.maxApplicants;
  for (;;) {
    if (full) break;
    const due = dueWave(wave, startedAt, now, waves);
    if (due === null) break;
    const { data, error } = await db.rpc("dispatch_candidates", {
      p_deal_id: dealId,
      p_max_km: waves[due].radiusKm,
      p_now: new Date(now).toISOString(),
    });
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as CandidateRow[];
    const { data: offered } = await db.from("dispatch_offers").select("helper_id").eq("deal_id", dealId).throwOnError();
    const lower = await rankLowerSet(rows.map((r) => r.helper_id));
    const candidates = rows.map(toCandidate).map((c) => (lower.has(c.helperId) ? { ...c, penalty: MARK_RANK_PENALTY } : c));
    const picks = pickWave(candidates, due, new Set((offered ?? []).map((o) => o.helper_id as string)), waves, rankProfile(deal));

    // Claim the wave first (compare-and-set on the wave we read): a parallel run that got there first
    // wins, and this one stops without sending anything (2026-12-02).
    const { data: won, error: claimError } = await db.rpc("claim_dispatch_wave", {
      p_deal_id: dealId,
      p_expected_wave: wave,
      p_next_wave: due,
      p_started_at: new Date(now).toISOString(),
      p_added: picks.length,
    });
    if (claimError) throw new Error(claimError.message);
    if (!won) break;
    wave = due;
    startedAt = now;
    notified += picks.length;
    // Notified helpers may apply until the task closes; the wave timer only paces the widening.
    const expires = deal.matchBy ?? now + 30 * 60_000;
    if (picks.length) {
      const { data: fresh } = await db
        .from("dispatch_offers")
        .upsert(
          picks.map((p) => ({
            deal_id: dealId,
            helper_id: p.helperId,
            wave: due,
            distance_km: p.distanceKm,
            score: p.score,
            sent_at: new Date(now).toISOString(),
            expires_at: new Date(expires).toISOString(),
          })),
          { onConflict: "deal_id,helper_id", ignoreDuplicates: true },
        )
        .select("helper_id")
        .throwOnError(); // only newly inserted rows come back → each helper is pushed once
      const newly = (fresh ?? []).map((r) => r.helper_id as string);
      if (newly.length) await notifyHelpers(deal, newly);
      break; // give this wave its time before widening
    }
  }
  return { wave, notified };
}

function toCandidate(r: CandidateRow): Candidate {
  return {
    helperId: r.helper_id,
    distanceKm: r.distance_km === null ? null : Number(r.distance_km),
    ratingSum: Number(r.rating_sum),
    ratingCount: Number(r.rating_count),
    completed: Number(r.completed_count),
    offers30d: Number(r.offers_30d),
    won30d: Number(r.won_30d),
  };
}

async function notifyHelpers(deal: ErrandDeal, helperIds: string[]) {
  await notify(helperIds, {
    // price first: helpers decide from it ("[7,500₮] Дэлгүүрээс хүнс авах")
    title: "push.newJobTitle",
    body: deal.mode === "now" ? "push.newJobBody" : "push.newRequestBody",
    params: {
      title: deal.title,
      fee: fmtMoney(
        errandSplit({ fee: deal.fee, itemBudget: 0, receipt: null, serviceFee: deal.serviceFee, commissionBps: deal.commissionBps })
          .helperFeeNet,
      ),
    },
    url: `/jobs/${deal.id}`,
    tag: `job-${deal.id}`,
  });
}

async function notifyInvited(deal: ErrandDeal, helperId: string) {
  await notify([helperId], {
    title: "push.newJobTitle",
    body: "push.inviteBody",
    params: {
      title: deal.title,
      fee: fmtMoney(
        errandSplit({ fee: deal.fee, itemBudget: 0, receipt: null, serviceFee: deal.serviceFee, commissionBps: deal.commissionBps })
          .helperFeeNet,
      ),
    },
    url: `/jobs/${deal.id}`,
    tag: `job-${deal.id}`,
  });
}

/** Chosen (by the customer or "Choose for me"): tell the helper to wait for payment; tell the customer if we chose. */
export async function notifyChosen(deal: ErrandDeal, auto: boolean) {
  if (!deal.helperId) return;
  await notify([deal.helperId], {
    title: "push.chosenTitle",
    body: "push.chosenBody",
    params: { title: deal.title },
    url: `/jobs/${deal.id}`,
    tag: `job-${deal.id}`,
  });
  if (auto) {
    await notify([deal.customerId], {
      title: "push.autoChosenTitle",
      body: deal.payMode === "direct" ? "push.acceptedDirectBody" : "push.acceptedBody",
      params: { title: deal.title, minutes: ruleOf(deal, "paymentWindowMinutes"), serviceFee: fmtMoney(deal.serviceFee) },
      url: `/tasks/${deal.id}`,
      tag: `task-${deal.id}`,
    });
  }
}

/** The task left "open": the winner's offer is marked won, everyone else's closes. */
async function closeOffers(dealId: string, winner: string | null) {
  const db = createAdminClient();
  if (winner) await db.from("dispatch_offers").update({ status: "won" }).eq("deal_id", dealId).eq("helper_id", winner).throwOnError();
  await db.from("dispatch_offers").update({ status: "closed" }).eq("deal_id", dealId).eq("status", "sent").throwOnError();
}

/** Every open task whose dispatch may need the next wave (for the cron tick). */
export async function openDealIds(limit = 200): Promise<string[]> {
  const { data } = await createAdminClient()
    .from("deals")
    .select("id")
    .eq("type", "errand")
    .eq("status", "open")
    // soonest deadline first: with more open tasks than one round handles, the ones about to lapse
    // get their next wave (new tasks get their first wave when posted)
    .order("match_by", { ascending: true, nullsFirst: false })
    .limit(limit)
    .throwOnError();
  return (data ?? []).map((r) => r.id as string);
}

/**
 * Posted anew (the chosen helper backed out — docs/decisions.md 2026-11-17 "Backing out"): forget
 * who was notified so the waves start again from the nearest helpers, but keep the helper who
 * backed out marked declined so they aren't offered it again. Then send the first wave.
 */
export async function restartDispatch(dealId: string, quitter: string, now = Date.now()): Promise<DispatchStatus | null> {
  const db = createAdminClient();
  await db.from("dispatch_offers").delete().eq("deal_id", dealId).neq("helper_id", quitter).throwOnError();
  await db.from("dispatch_offers").update({ status: "declined" }).eq("deal_id", dealId).eq("helper_id", quitter).throwOnError();
  await db.from("dispatch_state").delete().eq("deal_id", dealId).throwOnError();
  return runDispatch(dealId, now);
}

/**
 * The customer raised the price because nobody applied ("Want to raise the price?", 2026-11-22):
 * start the waves again so helpers who already saw it hear about the new price too.
 */
export async function resendAfterRaise(dealId: string, now = Date.now()): Promise<DispatchStatus | null> {
  const db = createAdminClient();
  await db.from("dispatch_offers").delete().eq("deal_id", dealId).throwOnError();
  await db.from("dispatch_state").delete().eq("deal_id", dealId).throwOnError();
  return runDispatch(dealId, now);
}
