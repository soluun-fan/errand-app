"use server";
import { arriveKmFor } from "@/lib/arrive";
import { cleanTrail } from "@/lib/trail-rules";
import { shareMyNumber, stopSharing } from "@/lib/contact-share";
import type { Database } from "@/lib/db/database.types";

import { refresh } from "next/cache";
import { isOnboarded } from "@/lib/legal-rules";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/components/sheet";
import { getLocale, getT } from "@/i18n/server";
import { getViewer } from "@/lib/auth";
import { DbError, isDealConflict, loadDeal, runCommand } from "@/lib/db/deals";
import { parsePrice } from "@/lib/price-input";
import { notifyPriceChange } from "@/lib/price-notify";
import { getControls, isPausedError } from "@/lib/safety";
import { MAX_PENDING_APPLICATIONS, pendingApplications } from "@/lib/dispatch/rank";
import { restartDispatch, runDispatch } from "@/lib/dispatch/run";
import { runRefunds } from "@/lib/payments/service";
import { markDirectPay, owedToHelper } from "@/lib/direct-pay";
import { checkHandoverCode } from "@/lib/handover-code";
import { isActiveTestHelper } from "@/lib/helper-test-mode";
import { hasPayout } from "@/lib/payout";
import { deviceCheckBypassed, workReadyMissing } from "@/lib/work-ready";
import { startPositionCheck } from "@/lib/standards";
import { CUSTOMER_TAGS } from "@/lib/labels";
import { LEGAL_VERSIONS } from "@/lib/legal-rules";
import { OPS_ALERT_AT, pauseDaysFor, recentBackOuts } from "@/lib/penalties";
import { getRules } from "@/lib/rules";
import { adminIds } from "@/lib/safety";
import {
  EngineError,
  OPEN_CATEGORIES,
  categoryConfig,
  categoryTrust,
  minFeeAt,
  ruleOf,
  type CategoryId,
  type Command,
  type Deal,
  type ErrandDeal,
} from "@/lib/engine";
import { hadCareCall } from "@/lib/chat";
import { maskContacts } from "@/lib/chat-rules";
import { pricingConfig } from "@/lib/pricing";
import { fmtMoney } from "@/lib/format";
import {
  MAX_PROGRESS_PROOFS,
  MAX_PROOF_BYTES,
  PROOF_MIME,
  createUploadSlot,
  proofCount,
  recordProof,
  removeProof,
  type ProofKind,
  type UploadSlot,
} from "@/lib/proofs";
import { notify, removeSubscription, saveSubscription, type BrowserSubscription } from "@/lib/push";
import { LatLng, ProofKindInput, ProofSubmitInput, PushSubscriptionInput, Uuid, parseOr } from "@/lib/input";
import { createAdminClient } from "@/lib/supabase/admin";
import { saveWorkerLocation, workerLocationState } from "@/lib/job-location";
import type { WorkerLocationState } from "@/lib/location-rules";

const RADII = [1, 3, 5, 10, 15, 60] as const;

async function helperViewer() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (!isOnboarded(viewer.profile)) redirect("/onboarding"); // actions can be called directly: same rule as the pages
  return viewer;
}

const coord = (v: FormDataEntryValue | null, lim: number) => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) && Math.abs(n) <= lim ? n : null;
};

/** Online / offline + radius (+ position if the browser gave one). Approved helpers only. */
export async function setPresence(form: FormData): Promise<ActionResult> {
  const viewer = await helperViewer();
  const t = await getT();
  // Going offline must remain possible after approval or device permissions are lost.
  if (form.get("online") === "on" && !viewer.actor.helperApproved) return { error: t("error.forbidden") };
  // no bank account, no work: going online waits until there is one
  if (form.get("online") === "on" && !isActiveTestHelper(viewer.profile) && !(await hasPayout(viewer.profile.id))) redirect("/helper/bank");
  // a phone with notifications and location on (the position comes with this request)
  if (form.get("online") === "on") {
    const hasPos = coord(form.get("lat"), 90) !== null && coord(form.get("lng"), 180) !== null;
    const missing = (await workReadyMissing(viewer.profile)).filter((s) => !(s === "location" && hasPos));
    if (missing.length) return { error: t("workReady.blocked", { steps: missing.map((s) => t(`workReady.short.${s}`)).join(", ") }) };
  }
  const radius = Number(form.get("radius"));
  const row: Database["public"]["Tables"]["helper_presence"]["Insert"] = {
    user_id: viewer.profile.id,
    online: form.get("online") === "on",
  };
  if ((RADII as readonly number[]).includes(radius)) row.radius_km = radius;
  const lat = coord(form.get("lat"), 90);
  const lng = coord(form.get("lng"), 180);
  if (lat !== null && lng !== null) Object.assign(row, { lat, lng, updated_at: new Date().toISOString() });
  await createAdminClient().from("helper_presence").upsert(row).throwOnError();
  refresh();
  return { done: true };
}

/**
 * Helper standards (2026-11-22): a job starts only at its place — near the pickup pin, or the task
 * pin for one-place tasks. Returns the message to show, or null when the helper may start.
 */
async function notAtStart(
  profile: { id: string; test_helper?: boolean },
  deal: ErrandDeal,
  t: Awaited<ReturnType<typeof getT>>,
): Promise<string | null> {
  if (await deviceCheckBypassed(profile)) return null;
  const check = await startPositionCheck(profile.id, deal);
  if (check.ok) return null;
  if (check.reason === "far") return t("standards.notAtStart", { meters: check.meters.toLocaleString("en-US") });
  return t("standards.positionNeeded");
}

/** The helper's position when they turn location on (work-ready check), online or not. */
export async function reportPosition(rawLat: number, rawLng: number): Promise<boolean> {
  const viewer = await helperViewer();
  const pos = parseOr(LatLng, { lat: rawLat, lng: rawLng });
  if (!viewer.actor.helperApproved || !pos) return false;
  await createAdminClient()
    .from("helper_presence")
    .upsert({ user_id: viewer.profile.id, lat: pos.lat, lng: pos.lng, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
    .throwOnError();
  return true;
}

export async function getWorkerLocationState(): Promise<WorkerLocationState> {
  const viewer = await helperViewer();
  if (!viewer.actor.helperApproved) return { online: false, available: false, jobIds: [] };
  return workerLocationState(viewer.profile.id);
}

export async function updateWorkerLocation(rawLat: number, rawLng: number): Promise<WorkerLocationState> {
  const viewer = await helperViewer();
  const pos = parseOr(LatLng, { lat: rawLat, lng: rawLng });
  if (!viewer.actor.helperApproved || !pos) throw new Error("Location unavailable");
  return saveWorkerLocation(viewer.profile.id, pos);
}

/**
 * Positions the phone kept while it had no data (offline trail, 2026-12-01): stored as "sent late"
 * for the jobs this helper is sharing location on, only from when sharing began (the database checks).
 */
export async function uploadTrail(points: unknown): Promise<number> {
  const viewer = await helperViewer();
  const trail = cleanTrail(points);
  if (trail.length === 0) return 0;
  const { data } = await createAdminClient()
    .rpc("record_job_trail", {
      p_helper: viewer.profile.id,
      p_points: trail.map((p) => ({ lat: p.lat, lng: p.lng, at: new Date(p.at).toISOString() })),
    })
    .throwOnError();
  return Number(data ?? 0);
}

export async function setJobLocationSharing(dealId: string, enabled: boolean): Promise<boolean> {
  const viewer = await helperViewer();
  if (!parseOr(Uuid, dealId) || typeof enabled !== "boolean" || (enabled && !viewer.actor.helperApproved)) return false;
  const { data } = await createAdminClient()
    .rpc("set_job_location_sharing", {
      p_deal: dealId,
      p_helper: viewer.profile.id,
      p_enabled: enabled,
    })
    .throwOnError();
  return data === true;
}

/* ---------- proof upload (docs/rules.md §Proof) ---------- */

/**
 * The assigned helper's task, in the state this kind of photo is taken in: the start photo while
 * matched (taking it starts the job), everything else while in progress.
 */
async function assignedFor(dealId: string, helperId: string, kind: ProofKind) {
  if (!/^[0-9a-f-]{36}$/i.test(dealId)) return null;
  const deal = await loadDeal(createAdminClient(), dealId);
  if (deal?.type !== "errand" || deal.helperId !== helperId) return null;
  return deal.status === (kind === "start" ? "matched" : "in_progress") ? deal : null;
}

/** Care work: no start photo (no pictures of children or elders); the start button works as before. */
const needsStartPhoto = (category: CategoryId) => categoryTrust(category) !== "care";

/** Step 1: a signed upload URL for one file — only for the assigned helper, at the right moment. */
export async function prepareProof(
  dealId: string,
  rawKind: ProofKind,
  mime: string,
  bytes: number,
): Promise<UploadSlot | { error: string }> {
  const viewer = await helperViewer();
  const t = await getT();
  // `kind` becomes part of the storage path: only the two known kinds, never free text
  const kind = parseOr(ProofKindInput, rawKind);
  if (!kind || typeof mime !== "string" || typeof bytes !== "number") return { error: t("proof.badType") };
  const deal = await assignedFor(dealId, viewer.profile.id, kind);
  if (!deal) return { error: t("error.changed") };
  const photoOnly = kind === "receipt" || kind === "start";
  if (!(PROOF_MIME as readonly string[]).includes(mime) || (photoOnly && !mime.startsWith("image/"))) return { error: t("proof.badType") };
  if (!(bytes > 0 && bytes <= MAX_PROOF_BYTES)) return { error: t("proof.tooBig") };
  if (kind === "progress" && (await proofCount(dealId, "progress")) >= MAX_PROGRESS_PROOFS)
    return { error: t("proof.progressFull", { n: MAX_PROGRESS_PROOFS }) };
  return createUploadSlot(dealId, kind, mime);
}

export interface ProofSubmit {
  dealId: string;
  kind: ProofKind;
  path: string;
  mime: string;
  bytes: number;
  sha256: string | null;
  dhash: string | null;
  amount: number | null;
  lat: number | null;
  lng: number | null;
  takenAt: number | null;
  note?: string | null;
}

/**
 * Step 2 (after the browser uploaded): record the proof, then tell the engine — receipt, handover,
 * or start (the start photo starts the job). Progress photos only tell the customer.
 */
export async function submitProof(raw: ProofSubmit): Promise<{ error?: string; flags?: string[] }> {
  const viewer = await helperViewer();
  const t = await getT();
  const p = parseOr(ProofSubmitInput, raw);
  if (!p) return { error: t("proof.failed") };
  // the start photo starts the job: the same phone / notifications / location check as "start"
  if (p.kind === "start") {
    const missing = await workReadyMissing(viewer.profile);
    if (missing.length) return { error: t("workReady.blocked", { steps: missing.map((s) => t(`workReady.short.${s}`)).join(", ") }) };
  }
  const deal = await assignedFor(p.dealId, viewer.profile.id, p.kind);
  if (!deal) return { error: t("error.changed") };
  if (p.kind === "start") {
    const away = await notAtStart(viewer.profile, deal, t);
    if (away) return { error: away };
  }
  if (p.kind === "progress" && (await proofCount(p.dealId, "progress")) >= MAX_PROGRESS_PROOFS)
    return { error: t("proof.progressFull", { n: MAX_PROGRESS_PROOFS }) };
  const note = p.kind === "progress" ? (p.note ?? "").replace(/\s+/g, " ").trim().slice(0, 140) || null : null;
  const amount = p.kind === "receipt" ? Number(p.amount) : null;
  if (p.kind === "receipt" && !(Number.isSafeInteger(amount) && (amount as number) > 0)) return { error: t("proof.amountNeeded") };
  // one top-up per task (engine rule): say so before storing a receipt the engine would refuse
  if (p.kind === "receipt" && deal.payMode !== "direct" && deal.topUp?.status === "paid" && (amount as number) > deal.itemBudget)
    return { error: t("proof.secondTopUp", { amount: fmtMoney(deal.itemBudget) }) };
  const clean = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : null);
  try {
    const flags = await recordProof({
      dealId: p.dealId,
      kind: p.kind,
      path: String(p.path),
      mime: String(p.mime),
      bytes: Number(p.bytes),
      sha256: clean(p.sha256, /^[0-9a-f]{64}$/),
      dhash: clean(p.dhash, /^[0-9a-f]{16}$/),
      amount,
      lat: Number.isFinite(p.lat) ? p.lat : null,
      lng: Number.isFinite(p.lng) ? p.lng : null,
      takenAt: Number.isFinite(p.takenAt) ? p.takenAt : null,
      uploadedBy: viewer.profile.id,
      note: note === null ? null : maskContacts(note).text,
    });
    if (p.kind === "progress" || p.kind === "start") {
      if (p.kind === "start") await runCommand(createAdminClient(), p.dealId, { type: "start" }, viewer.actor);
      await notify([deal.customerId], {
        title: p.kind === "start" ? "push.startedTitle" : "push.photoTitle",
        body: p.kind === "start" ? "push.startedBody" : "push.photoBody",
        params: { name: viewer.profile.name || "—", title: deal.title },
        url: `/tasks/${p.dealId}`,
        tag: `task-${p.dealId}`,
      });
      refresh();
      return { flags };
    }
    const cmd: Command = p.kind === "receipt" ? { type: "record_receipt", amount: amount as number } : { type: "record_handover" };
    const r = await runCommand(createAdminClient(), p.dealId, cmd, viewer.actor);
    if (r.deal.type === "errand" && r.deal.topUp?.status === "pending") {
      await notify([r.deal.customerId], {
        title: "push.topUpTitle",
        body: "push.topUpBody",
        params: { amount: fmtMoney(r.deal.topUp.amount) },
        url: `/tasks/${p.dealId}`,
        tag: `task-${p.dealId}`,
      });
    }
    refresh();
    return { flags };
  } catch (e) {
    if (e instanceof EngineError) return { error: t("error.changed") };
    console.error("proof failed", e);
    return { error: t("proof.failed") };
  }
}

export async function savePush(raw: BrowserSubscription): Promise<void> {
  const viewer = await helperViewer();
  const sub = parseOr(PushSubscriptionInput, raw);
  if (!sub) return;
  await saveSubscription(viewer.profile.id, sub, await getLocale());
}

export async function removePush(endpoint: string): Promise<void> {
  const viewer = await helperViewer();
  if (typeof endpoint !== "string" || endpoint.length > 1000) return;
  await removeSubscription(viewer.profile.id, endpoint);
}

/**
 * Helper-side task actions (docs/decisions.md 2026-11-16 "Bargaining"): apply (take the customer's
 * price) or quote (name your own), re-price your offer, accept the customer's counter-price, take
 * back an application, step back before payment, start, finish, skip an offer.
 */
export async function jobAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const viewer = await helperViewer();
  const t = await getT();
  const db = createAdminClient();
  const dealId = String(form.get("dealId") ?? "");
  const intent = String(form.get("intent") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(dealId)) return { error: t("common.notFound") };

  // your own number, for this live job only (2026-12-01)
  if (intent === "share_number" || intent === "unshare_number") {
    const deal = await loadDeal(db, dealId);
    if (!deal || deal.type !== "errand" || deal.helperId !== viewer.profile.id) return { error: t("common.notFound") };
    if (intent === "unshare_number") await stopSharing(deal.id, viewer.profile.id);
    else {
      const r = await shareMyNumber(deal, viewer.profile.id);
      if (r === "no_phone") return { error: t("contactShare.noPhone") };
      if (r !== "ok") return { error: t("error.changed") };
      await notify([deal.customerId], {
        title: "contactShare.sharedTitle",
        body: "contactShare.sharedBody",
        params: { name: viewer.profile.name || "—", title: deal.title },
        url: `/tasks/${deal.id}`,
        tag: `task-${deal.id}`,
      }).catch(() => undefined);
    }
    refresh();
    return {};
  }

  // At the till (2026-11-27): the customer pays the shop from their phone, by the QR the helper sends
  // in the chat. On a "buy for me" job nothing is then repaid to the helper; the budget goes back.
  if (intent === "customer_pays_shop") {
    const d = await loadDeal(db, dealId);
    if (d?.type !== "errand" || d.helperId !== viewer.profile.id) return { error: t("error.forbidden") };
    if (d.status !== "in_progress" || !categoryConfig(d.category).items || d.category === "deliver") return { error: t("error.changed") };
    try {
      if (d.itemBudget > 0) await runCommand(db, d.id, { type: "customer_paid_shop" }, viewer.actor);
    } catch (e) {
      if (isDealConflict(e) || e instanceof EngineError) return { error: t("error.changed") };
      throw e;
    }
    await notify([d.customerId], {
      title: "push.shopQrTitle",
      body: "push.shopQrBody",
      params: { title: d.title },
      url: `/chat/${d.id}`,
      tag: `chat-${d.id}`,
    }).catch(() => undefined);
    redirect(`/chat/${d.id}`);
  }

  // the helper's side of a dispute (2026-12-02): once, before our team decides
  if (intent === "dispute_reply") {
    const note = maskContacts(
      String(form.get("note") ?? "")
        .trim()
        .slice(0, 1000),
    ).text;
    if (note.length < 5) return { error: t("disputeReply.tooShort") };
    try {
      await runCommand(db, dealId, { type: "dispute_reply", note }, viewer.actor);
    } catch (e) {
      if (isDealConflict(e) || e instanceof EngineError) return { error: t("error.changed") };
      throw e;
    }
    await notify(await adminIds(), {
      title: "push.disputeOpsTitle",
      body: "push.disputeRepliedOpsBody",
      params: { name: viewer.profile.name || "—" },
      url: "/ops/disputes",
      tag: `dispute-${dealId}`,
    }).catch(() => undefined);
    refresh();
    return { done: true };
  }

  try {
    // helpers rate the customer after a finished job (2026-11-22); kept apart from helper ratings
    if (intent === "rate_customer") {
      const stars = Number(form.get("stars"));
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) return { error: t("error.generic") };
      const tags = form
        .getAll("tags")
        .map(String)
        .filter((x) => (CUSTOMER_TAGS as readonly string[]).includes(x));
      const note = maskContacts(
        String(form.get("note") ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 500),
      ).text;
      const { error } = await db.rpc("rate_customer", {
        p_deal_id: dealId,
        p_helper: viewer.profile.id,
        p_stars: stars,
        p_tags: tags,
        p_note: note,
      });
      if (error) return { error: error.code === "23505" || error.code === "PT409" ? t("error.changed") : t("error.generic") };
      refresh();
      return { done: true };
    }
    if (intent === "skip") {
      await db
        .from("dispatch_offers")
        .update({ status: "declined" })
        .eq("deal_id", dealId)
        .eq("helper_id", viewer.profile.id)
        .eq("status", "sent")
        .throwOnError();
      refresh();
      return { done: true };
    }

    if (intent === "direct_received" || intent === "direct_unpaid") {
      // fee-only task: the helper confirms they were paid — or reports they weren't (Ops follows up)
      const d = await loadDeal(db, dealId);
      if (d?.type !== "errand" || d.helperId !== viewer.profile.id) return { error: t("error.forbidden") };
      if (!(await markDirectPay(d, intent === "direct_received" ? "helper_received" : "unpaid_reported")))
        return { error: t("error.changed") };
      if (intent === "direct_unpaid") {
        await notify(await adminIds(), {
          title: "push.unpaidOpsTitle",
          body: "push.unpaidOpsBody",
          params: { title: d.title, amount: fmtMoney(owedToHelper(d)) },
          url: `/ops/payments`,
          tag: `unpaid-${d.id}`,
        }).catch(() => undefined);
        await notify([d.customerId], {
          title: "push.unpaidCustomerTitle",
          body: "push.unpaidCustomerBody",
          params: { title: d.title, amount: fmtMoney(owedToHelper(d)) },
          url: `/tasks/${d.id}`,
          tag: `task-${d.id}`,
        }).catch(() => undefined);
      }
      refresh();
      return { done: true };
    }
    // a phone with notifications and location on — applying, taking a price, starting
    if (["apply", "quote", "add_kind_apply", "accept_counter", "start"].includes(intent)) {
      // the current Helper service agreement must be accepted (asked again when it changes)
      if (viewer.profile.helper_terms_version !== LEGAL_VERSIONS.helper) return { error: t("workReady.terms") };
      const missing = await workReadyMissing(viewer.profile);
      if (missing.length) return { error: t("workReady.blocked", { steps: missing.map((s) => t(`workReady.short.${s}`)).join(", ") }) };
    }
    // no bank account, no work (the database refuses it too)
    if ((intent === "apply" || intent === "quote" || intent === "add_kind_apply") && !(await hasPayout(viewer.profile.id))) {
      const pilot = isActiveTestHelper(viewer.profile);
      const target = pilot ? await loadDeal(db, dealId) : null;
      if (target?.type !== "errand" || target.payMode !== "held") return { error: t("payout.needed") };
    }
    if (intent === "apply" || intent === "quote" || intent === "add_kind_apply") {
      // Ops setting (2026-11-22); the built-in 3 if the rules can't be read
      const maxPending = (await getRules().catch(() => null))?.maxPendingApplications ?? MAX_PENDING_APPLICATIONS;
      if ((await pendingApplications(viewer.profile.id)) >= maxPending) return { error: t("job.tooMany", { n: maxPending }) };
    }
    let cmd: Command;
    const note = maskContacts(String(form.get("note") ?? "").slice(0, 300)).text; // shown to the customer: no phone numbers or links
    // a named price: any amount ≥ the minimum (engine), at most what one task may hold (safety cap)
    const named = async () => {
      const price = parsePrice(form.get("price"));
      if (price === null) return null;
      return price <= (await getControls()).maxDealAmount ? price : null;
    };
    let actor = viewer.actor;
    if (intent === "add_kind_apply") {
      // an everyday kind the helper hadn't picked: add it to their work kinds, then apply
      const target = await loadDeal(db, dealId);
      if (target?.type !== "errand" || !OPEN_CATEGORIES.includes(target.category) || !viewer.actor.helperApproved)
        return { error: t("error.forbidden") };
      const kinds = [...new Set([...(viewer.actor.categories ?? []), target.category])];
      await db.from("profiles").update({ categories: kinds }).eq("id", viewer.profile.id).eq("role", "helper").throwOnError();
      actor = { ...viewer.actor, categories: kinds };
      cmd = { type: "apply", note };
    } else if (intent === "apply") cmd = { type: "apply", note };
    else if (intent === "quote" || intent === "reprice") {
      const price = await named();
      if (price === null) return { error: t("job.quoteInvalid", { amount: fmtMoney(await taskFloor(dealId)) }) };
      cmd = intent === "quote" ? { type: "apply", note, price } : { type: "reprice", price };
    } else if (intent === "accept_counter") {
      // taking the customer's price assigns the job: their arrive-by includes the trip from here (2026-12-01)
      const target = await loadDeal(db, dealId);
      cmd = { type: "accept_counter", arriveKm: target?.type === "errand" ? await arriveKmFor(viewer.profile.id, target) : undefined };
    } else if (intent === "propose_time") {
      // a new length for the job at the price this person names (owner: "the person should decide it");
      // the engine keeps it at or above the task minimum, and more time never costs less
      const minutes = Number(form.get("minutes"));
      const price = parsePrice(form.get("price"));
      if (!Number.isInteger(minutes) || price === null || price > (await getControls()).maxDealAmount) return { error: t("price.invalid") };
      cmd = { type: "propose_price", price, minutes };
    } else if (intent === "propose_price") {
      const price = await named();
      if (price === null) return { error: t("job.quoteInvalid", { amount: fmtMoney(await taskFloor(dealId)) }) };
      cmd = { type: "propose_price", price };
    } else if (intent === "answer_price") cmd = { type: "answer_price", accept: form.get("accept") === "1" };
    else if (intent === "withdraw_price") cmd = { type: "withdraw_price" };
    else if (intent === "unapply") cmd = { type: "withdraw_offer" };
    else if (intent === "decline_invite") cmd = { type: "decline_invite" };
    else if (intent === "withdraw") cmd = { type: "cancel" };
    else if (intent === "start") {
      // the start photo starts the job (submitProof); the plain button is only for care work
      const before = await loadDeal(db, dealId);
      if (before?.type === "errand" && needsStartPhoto(before.category) && (await proofCount(dealId, "start", viewer.profile.id)) === 0)
        return { error: t("proof.startNeeded") };
      if (before?.type === "errand") {
        const away = await notAtStart(viewer.profile, before, t);
        if (away) return { error: away };
      }
      cmd = { type: "start" };
    } else if (intent === "on_my_way") cmd = { type: "on_my_way" };
    else if (intent === "need_time") {
      const minutes = Number(form.get("minutes"));
      if (![15, 30].includes(minutes)) return { error: t("error.generic") };
      cmd = { type: "need_time", minutes };
    } else if (intent === "customer_absent") {
      // evidence first: the helper must really be at the customer's place (same check as Start)
      const before = await loadDeal(db, dealId);
      if (before?.type !== "errand" || !before.location) return { error: t("error.changed") };
      if (!(await deviceCheckBypassed(viewer.profile))) {
        const at = await startPositionCheck(viewer.profile.id, { ...before, pickupLocation: null, category: "queue" });
        if (!at.ok)
          return {
            error:
              at.reason === "far" ? t("noShow.notThere", { meters: at.meters.toLocaleString("en-US") }) : t("standards.positionNeeded"),
          };
      }
      cmd = { type: "customer_absent" };
    } else if (intent === "finish") {
      // a handover photo (or care check-out) that is still there — one taken back doesn't count
      if ((await proofCount(dealId, "handover", viewer.profile.id)) === 0) return { error: t("proof.missing") };
      // handover code condition: the customer's 4 digits (the database refuses "done" without it too)
      const target = await loadDeal(db, dealId);
      if (target?.type === "errand" && target.details.require?.handoverCode && target.helperId === viewer.profile.id) {
        const r = await checkHandoverCode(dealId, viewer.profile.id, String(form.get("code") ?? "").trim());
        if (r === "wrong") return { error: t("conditions.codeWrong") };
        if (r === "locked") return { error: t("conditions.codeLocked") };
        if (r === "missing") return { error: t("error.generic") };
      }
      cmd = { type: "finish" };
    } else return { error: t("error.generic") };

    // care work: the customer must have talked to this helper before they're matched (also for accepting the customer's price)
    if (cmd.type === "accept_counter") {
      const before = await loadDeal(db, dealId);
      if (before?.type === "errand" && categoryTrust(before.category) === "care" && !(await hadCareCall(dealId, viewer.profile.id))) {
        return { error: t("care.callFirstHelper") };
      }
    }
    const before = cmd.type === "cancel" ? await loadDeal(db, dealId) : null;
    const { deal } = await runCommand(db, dealId, cmd, actor);
    if (deal.type !== "errand") return { error: t("error.generic") };

    if (intent === "apply" || intent === "add_kind_apply") {
      await notify([deal.customerId], {
        title: "push.applicantTitle",
        body: "push.applicantBody",
        params: { name: viewer.profile.name || "—", title: deal.title },
        url: `/tasks/${dealId}`,
        tag: `task-${dealId}`,
      });
    } else if (intent === "quote" || intent === "reprice" || (intent === "accept_counter" && deal.status === "open")) {
      await notify([deal.customerId], {
        title: "push.quoteTitle",
        body: "push.quoteBody",
        params: {
          name: viewer.profile.name || "—",
          fee: fmtMoney(
            cmd.type === "apply" || cmd.type === "reprice"
              ? (cmd.price ?? deal.fee)
              : (deal.offers.find((o) => o.helperId === viewer.profile.id)?.price ?? deal.fee),
          ),
        },
        url: `/tasks/${dealId}`,
        tag: `task-${dealId}`,
      });
    } else if (cmd.type === "propose_price" || cmd.type === "answer_price") {
      await notifyPriceChange(deal, cmd, viewer.profile.name || "—", deal.customerId, `/tasks/${dealId}`);
    } else if (cmd.type === "on_my_way" || cmd.type === "need_time" || cmd.type === "customer_absent") {
      // the customer hears about it at once — for "not here", it's the reason to answer quickly
      const key = cmd.type === "on_my_way" ? "enRoute" : cmd.type === "need_time" ? "delay" : "absent";
      await notify([deal.customerId], {
        title: `push.${key}Title` as const,
        body: `push.${key}Body` as const,
        params: {
          name: viewer.profile.name || "—",
          title: deal.title,
          minutes: cmd.type === "need_time" ? cmd.minutes : ruleOf(deal, "absentGraceMinutes"),
        },
        url: `/tasks/${dealId}`,
        tag: `task-${dealId}`,
      }).catch(() => undefined);
    } else if (intent === "accept_counter") {
      await notify([deal.customerId], {
        title: "push.counterAcceptedTitle",
        body: deal.payMode === "direct" ? "push.acceptedDirectBody" : "push.acceptedBody",
        params: {
          name: viewer.profile.name || "—",
          fee: fmtMoney(deal.fee),
          minutes: ruleOf(deal, "paymentWindowMinutes"),
          serviceFee: fmtMoney(deal.serviceFee),
        },
        url: `/tasks/${dealId}`,
        tag: `task-${dealId}`,
      });
    } else if (intent === "withdraw") {
      await afterBackOut(deal, before, viewer.profile.id, viewer.profile.name || "—");
    } else if (intent === "decline_invite") {
      await db.from("dispatch_offers").update({ status: "declined" }).eq("deal_id", dealId).eq("helper_id", viewer.profile.id);
      const opened = deal.status === "open";
      await notify([deal.customerId], {
        title: "push.inviteDeclinedTitle",
        body: opened ? "push.inviteDeclinedOpenBody" : "push.inviteDeclinedEndBody",
        params: { name: viewer.profile.name || "—", title: deal.title },
        url: `/tasks/${dealId}`,
        tag: `task-${dealId}`,
      });
      if (opened) await runDispatch(dealId).catch((e) => console.error("dispatch after decline failed", e)); // the first wave goes out now
    } else if (intent === "finish") {
      await notify([deal.customerId], {
        title: "push.doneTitle",
        body: deal.payMode === "direct" ? "push.doneDirectBody" : "push.doneBody",
        params: { title: deal.title, hours: deal.checkHours },
        url: `/tasks/${dealId}`,
        tag: `task-${dealId}`,
      });
    }
  } catch (e) {
    if (e instanceof EngineError) {
      refresh();
      if (e.code === "FORBIDDEN") return { error: t("error.forbidden") };
      const floor = /Minimum fee is ₮(\d+)/.exec(e.message);
      if (floor) return { error: t("job.quoteInvalid", { amount: fmtMoney(Number(floor[1])) }) };
      const over = /Job total is over ₮(\d+)/.exec(e.message);
      if (over) return { error: t("post.reason.overMax", { amount: fmtMoney(Number(over[1])) }) };
      if (e.code === "PROOF_MISSING") return { error: t("proof.missing") };
      if (/approve the extra/.test(e.message)) return { error: t("proof.waitTopUp") };
      if (/applicants/.test(e.message)) return { error: t("job.full") };
      return { error: intent === "apply" || intent === "quote" || intent === "add_kind_apply" ? t("job.taken") : t("error.changed") };
    }
    if (e instanceof DbError && e.message.includes("this kind of task is not available")) return { error: t("care.launchScope") };
    if (isPausedError(e)) return { error: t("safety.moneyFrozen") };
    if (e instanceof DbError) return { error: t("error.changed") };
    throw e;
  }
  refresh();
  return { done: true };
}

/**
 * The chosen helper backed out (docs/decisions.md 2026-11-17 "Backing out"): the engine already
 * refunded everything and reopened the task. Tell the customer, start the search over (helpers are
 * notified again), and alert Ops when someone keeps backing out. Each step is best-effort: the
 * money and the reopening are already saved.
 */
async function afterBackOut(deal: ErrandDeal, before: Deal | null, helperId: string, helperName: string): Promise<void> {
  if (deal.status !== "open") return;
  const paid = before?.type === "errand" && before.heldAmount > 0;
  await notify([deal.customerId], {
    title: "push.backedOutTitle",
    body: paid ? "push.backedOutPaidBody" : "push.backedOutBody",
    params: { name: helperName, title: deal.title },
    url: `/tasks/${deal.id}`,
    tag: `task-${deal.id}`,
  }).catch((e) => console.error("back-out notice failed", e));
  await restartDispatch(deal.id, helperId).catch((e) => console.error("restart dispatch failed", e));
  // our fee was refunded in the ledger: send the real refund now (the background job retries)
  await runRefunds(deal.id).catch((e) => console.error("refund after back-out failed", e));
  const n = await recentBackOuts(helperId).catch(() => 0);
  if (n >= OPS_ALERT_AT) {
    await notify(await adminIds(), {
      title: "push.repeatBackOutTitle",
      body: "push.repeatBackOutBody",
      params: { n, name: helperName, days: pauseDaysFor(n, categoryTrust(deal.category) === "care", await getRules()) },
      url: `/ops/helpers/${helperId}`,
      tag: `backout-${helperId}`,
    }).catch((e) => console.error("ops back-out alert failed", e));
  }
}

/**
 * Care work finishes with a check-out instead of a handover photo (docs/decisions.md 2026-11-17
 * "Care pilot"): the time and, if the phone gives it, the position — never a picture of the person.
 */
export async function careCheckOut(dealId: string, lat: number | null, lng: number | null): Promise<{ error?: string }> {
  const viewer = await helperViewer();
  const t = await getT();
  const deal = await assignedFor(dealId, viewer.profile.id, "handover");
  if (!deal || categoryTrust(deal.category) !== "care") return { error: t("error.changed") };
  const ok = (v: unknown, lim: number) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= lim;
  try {
    await createAdminClient()
      .from("proofs")
      .insert({
        deal_id: dealId,
        kind: "handover",
        note: "check-out",
        lat: ok(lat, 90) ? lat : null,
        lng: ok(lng, 180) ? lng : null,
        taken_at: new Date().toISOString(),
        uploaded_by: viewer.profile.id,
      })
      .throwOnError();
    await runCommand(createAdminClient(), dealId, { type: "record_handover" }, viewer.actor);
    refresh();
    return {};
  } catch (e) {
    if (e instanceof EngineError) return { error: t("error.changed") };
    console.error("care check-out failed", e);
    return { error: t("proof.failed") };
  }
}

/** The task's own lowest price (saved at posting; older tasks: today's general minimum). */
async function taskFloor(dealId: string): Promise<number> {
  const d = await loadDeal(createAdminClient(), dealId).catch(() => null);
  if (d?.type === "errand" && d.details.minFee) return d.details.minFee;
  return minFeeAt(Date.now(), await pricingConfig());
}

/** The helper takes back one of their own progress / handover photos while the job runs (kept for Ops). */
export async function removeMyProof(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const viewer = await helperViewer();
  const t = await getT();
  const dealId = String(form.get("dealId") ?? "");
  const proofId = String(form.get("proofId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(dealId) || !/^[0-9a-f-]{36}$/i.test(proofId)) return { error: t("error.generic") };
  const deal = await assignedFor(dealId, viewer.profile.id, "progress"); // in progress, and theirs
  if (!deal || !(await removeProof(proofId, dealId, viewer.profile.id))) return { error: t("error.changed") };
  refresh();
  return { done: true };
}
