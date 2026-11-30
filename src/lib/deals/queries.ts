import "server-only";
import type { Viewer } from "@/lib/auth";
import { DbError, isDealConflict, loadDeal, runCommand } from "@/lib/db/deals";
import { dealFromRow, type DealRow } from "@/lib/db/mapping";
import { distanceKm } from "@/lib/dispatch/plan";
import { helperStart } from "@/lib/maps";
import { LAUNCH_CATEGORIES, categoryTrust, dueCommand, invitedOnly, ruleOf, type CategoryId, type Deal, type ErrandDeal } from "@/lib/engine";
import { createAdminClient } from "@/lib/supabase/admin";

const SYSTEM = { kind: "system" } as const;

/** wire's hosted checkout lives about 10 minutes after it is created. */
const CHECKOUT_LIFE_MS = 10 * 60_000;

/**
 * Is a wire checkout for this task still open (created within its lifetime, not yet settled)?
 * Only one started before the deadline counts, so tapping Pay again later can't stretch the window.
 */
async function checkoutStillOpen(dealId: string, now: number, deadline: number | null): Promise<boolean> {
  let q = createAdminClient()
    .from("provider_payments")
    .select("id", { count: "exact", head: true })
    .eq("deal_id", dealId)
    .eq("provider", "wire")
    .eq("status", "pending")
    .gte("created_at", new Date(now - CHECKOUT_LIFE_MS).toISOString());
  if (deadline !== null) q = q.lt("created_at", new Date(deadline).toISOString());
  const { count } = await q.throwOnError();
  return (count ?? 0) > 0;
}

/**
 * Applies anything that is already due (auto-release, no-helper expiry) before showing a
 * deal, so screens never show a stale "held" state. The background job (CLAUDE.md §10 step 8)
 * will do the same on a schedule; both are safe to run because the engine rejects repeats.
 */
async function settle(deal: Deal, now = Date.now()): Promise<Deal> {
  const cmd = dueCommand(deal, now);
  if (!cmd) return deal;
  // a checkout opened in time (the first payment, or an extra-money request) may be paid right now
  const paying =
    (cmd.type === "expire" && deal.status === "awaiting_payment") || (cmd.type === "lapse_topup" && deal.status === "in_progress");
  const before = cmd.type === "expire" && deal.type === "errand" ? deal.payBy : cmd.type === "lapse_topup" && deal.type === "errand" && deal.topUp ? deal.topUp.at + ruleOf(deal, "topUpWaitMinutes") * 60_000 : null;
  if (paying && (await checkoutStillOpen(deal.id, now, before))) {
    // The customer opened wire's checkout before the window closed and may be paying right now.
    // Ask wire first (a payment books the task); otherwise wait for that checkout to run out
    // rather than expire, take the money, and refund it as "too late".
    const { checkWirePayments } = await import("@/lib/payments/service");
    await checkWirePayments(deal.id).catch((e) => console.error("wire check before expiry failed", e));
    return (await loadDeal(createAdminClient(), deal.id)) ?? deal;
  }
  try {
    const after = (await runCommand(createAdminClient(), deal.id, cmd, SYSTEM, { now: () => now })).deal;
    await tellAboutAutomatic(cmd.type, after).catch((e) => console.error("automatic notice failed", e));
    return after;
  } catch (error) {
    if (!isDealConflict(error)) throw error;
    const latest = await loadDeal(createAdminClient(), deal.id);
    if (!latest || latest.version === deal.version) throw error;
    return latest;
  }
}

/** For the background tick: settle every deal with something due right now. Returns how many changed. */
export async function settleDueDeals(now = Date.now()): Promise<number> {
  const db = createAdminClient();
  const iso = new Date(now).toISOString();
  const results = await Promise.all([
    // oldest due first, so a batch that keeps failing can't hide newer work behind it forever
    db.from("deals").select("*").eq("type", "errand").eq("status", "awaiting_payment").lte("pay_by", iso).order("pay_by").limit(200),
    db.from("deals").select("*").eq("type", "errand").eq("status", "open").lte("match_by", iso).order("match_by").limit(200),
    db.from("deals").select("*").eq("status", "check").lte("check_until", iso).order("check_until").limit(200),
    // "customer isn't here" countdowns (the engine decides whether the time is up)
    db.from("deals").select("*").eq("type", "errand").eq("status", "in_progress").not("absent_at", "is", null).limit(200),
    // an extra-money request for items over budget (lapses after its wait; the engine decides)
    db.from("deals").select("*").eq("type", "errand").eq("status", "in_progress").eq("top_up->>status", "pending").limit(200),
    // A partial-refund offer has its own deadline, which may precede check_until.
    db.from("deals").select("*").eq("type", "errand").eq("status", "check").eq("price_change->>status", "proposed").limit(200),
  ]);
  let n = 0;
  const errors: unknown[] = results.filter((r) => r.error).map((r) => new DbError(r.error!));
  const rows = new Map(results.flatMap((r) => (r.data ?? []) as DealRow[]).map((row) => [row.id, row]));
  for (const row of rows.values()) {
    try {
      const deal = dealFromRow(row);
      const after = await settle(deal, now);
      if (after.version !== deal.version) n++;
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, "Some due tasks could not be settled");
  return n;
}

export function canView(deal: Deal, viewer: Viewer): boolean {
  const id = viewer.profile.id;
  if (viewer.profile.role === "admin") return true;
  if (deal.type === "goods") return deal.sellerId === id || deal.buyerId === id;
  return deal.customerId === id || deal.helperId === id || deal.offers.some((o) => o.helperId === id);
}

/** The deal if this viewer may see it, settled; otherwise null (render 404). */
export async function getDealForViewer(id: string, viewer: Viewer): Promise<Deal | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const deal = await loadDeal(createAdminClient(), id);
  if (!deal || !canView(deal, viewer)) return null;
  return settle(deal);
}

export interface TaskListItem {
  deal: ErrandDeal;
  offerCount: number;
}

type TaskRow = DealRow & { offers: { count: number }[] };

/** Read active work independently from capped history, for either party. */
async function ownErrandRows(
  viewerId: string,
  ownerColumn: "customer_id" | "helper_id",
  opts: { activeOnly?: boolean } = {},
): Promise<TaskRow[]> {
  const db = createAdminClient();
  const activeStatuses = ["awaiting_payment", "open", "matched", "in_progress", "check", "disputed"] as const;
  const closedStatuses = ["released", "refunded", "cancelled", "expired"] as const;
  const query = () =>
    db
      .from("deals")
      .select("*, offers(count)")
      .eq("type", "errand")
      .eq(ownerColumn, viewerId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
  const activeRows = async () => {
    const rows: TaskRow[] = [];
    for (let from = 0; ; from += 100) {
      const { data, error } = await query()
        .in("status", activeStatuses)
        .range(from, from + 99)
        .returns<TaskRow[]>();
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
      if (!data || data.length < 100) return rows;
    }
  };
  const [active, past] = await Promise.all([
    activeRows(),
    opts.activeOnly
      ? Promise.resolve({ data: [] as TaskRow[], error: null })
      : query().in("status", closedStatuses).limit(50).returns<TaskRow[]>(),
  ]);
  if (past.error) throw new Error(past.error.message);
  // A long-running task must not disappear behind 50 newer completed tasks (including held money).
  return [...new Map([...active, ...(past.data ?? [])].map((row) => [row.id, row])).values()].sort(
    (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
  );
}

/** All active errands plus the newest 50 closed errands, newest first. */
export async function listMyTasks(viewerId: string, opts: { activeOnly?: boolean } = {}): Promise<TaskListItem[]> {
  const rows = await ownErrandRows(viewerId, "customer_id", opts);
  const items: TaskListItem[] = [];
  for (const row of rows) {
    const deal = (await settle(dealFromRow(row))) as ErrandDeal;
    if (opts.activeOnly && ["released", "refunded", "cancelled", "expired"].includes(deal.status)) continue;
    items.push({ deal, offerCount: row.offers?.[0]?.count ?? 0 });
  }
  return items;
}

export interface PublicProfile {
  id: string;
  name: string;
  rating: number | null;
  rating_count: number;
  completed_count: number;
  kyc_level: number;
}

/** Trust-card info for a set of users (never phone numbers). */
export async function publicProfiles(ids: (string | null | undefined)[]): Promise<Map<string, PublicProfile>> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (unique.length === 0) return new Map();
  const { data, error } = await createAdminClient()
    .from("public_profiles")
    .select("id, name, rating, rating_count, completed_count, kyc_level")
    .in("id", unique)
    .returns<PublicProfile[]>();
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((p) => [p.id, p]));
}

export interface TimelineItem {
  code: string;
  data: Record<string, unknown>;
  at: number;
}

export async function timeline(dealId: string): Promise<TimelineItem[]> {
  const { data, error } = await createAdminClient()
    .from("timeline_events")
    .select("code, data, created_at")
    .eq("deal_id", dealId)
    .order("id")
    .returns<{ code: string; data: Record<string, unknown>; created_at: string }[]>();
  if (error) throw new Error(error.message);
  return (data ?? []).map((e) => ({ code: e.code, data: e.data, at: Date.parse(e.created_at) }));
}

/** Stars the viewer gave on this deal, or null if not rated yet. */
export async function myRating(dealId: string, viewerId: string): Promise<number | null> {
  const { data, error } = await createAdminClient()
    .from("ratings")
    .select("stars")
    .eq("deal_id", dealId)
    .eq("from_user_id", viewerId)
    .maybeSingle<{ stars: number }>();
  if (error) throw new Error(error.message);
  return data?.stars ?? null;
}

/** Deals waiting on this customer (check window open) — the red dot on the History tab. */
export async function countNeedsAction(viewerId: string): Promise<number> {
  const { count, error } = await createAdminClient()
    .from("deals")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", viewerId)
    .eq("status", "check");
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export interface WalletEntry {
  dealId: string | null;
  kind: string;
  /** Signed from the viewer's point of view: + money to them, − money from them. */
  amount: number;
  at: number;
}

/** Ledger lines touching the viewer's own accounts (ext:/payable:), newest first. */
export async function walletEntries(viewerId: string): Promise<WalletEntry[]> {
  const mine = [`ext:${viewerId}`, `payable:${viewerId}`];
  const { data, error } = await createAdminClient()
    .from("ledger_entries")
    .select("deal_id, kind, amount, from_account, to_account, created_at")
    .or(`from_account.in.(${mine.join(",")}),to_account.in.(${mine.join(",")})`)
    .order("id", { ascending: false })
    .limit(100)
    .returns<{ deal_id: string | null; kind: string; amount: number; from_account: string; to_account: string; created_at: string }[]>();
  if (error) throw new Error(error.message);
  return (data ?? []).map((e) => ({
    dealId: e.deal_id,
    kind: e.kind,
    amount: mine.includes(e.to_account) ? Number(e.amount) : -Number(e.amount),
    at: Date.parse(e.created_at),
  }));
}

/** Deals the viewer works on as a helper (helper history / earnings). */
export async function listMyJobs(viewerId: string): Promise<ErrandDeal[]> {
  return (await ownErrandRows(viewerId, "helper_id")).map((r) => dealFromRow(r) as ErrandDeal);
}

/* ---------- helper side: presence, offers, nearby feed ---------- */

export interface Presence {
  online: boolean;
  lat: number | null;
  lng: number | null;
  radiusKm: number;
  updatedAt: number;
}

export async function getPresence(helperId: string): Promise<Presence | null> {
  const { data } = await createAdminClient()
    .from("helper_presence")
    .select("online, lat, lng, radius_km, updated_at")
    .eq("user_id", helperId)
    .maybeSingle<{ online: boolean; lat: number | null; lng: number | null; radius_km: number; updated_at: string }>();
  return data
    ? { online: data.online, lat: data.lat, lng: data.lng, radiusKm: Number(data.radius_km), updatedAt: Date.parse(data.updated_at) }
    : null;
}

export interface JobListItem {
  deal: ErrandDeal;
  distanceKm: number | null;
  /** The open board only: the customer's ID has been checked (2026-11-26). */
  customerVerified?: boolean;
  /** Offers only: when this helper's exclusive window ends. */
  expiresAt?: number;
}

async function dealsByIds(ids: string[]): Promise<Map<string, ErrandDeal>> {
  if (!ids.length) return new Map();
  const { data, error } = await createAdminClient().from("deals").select("*").in("id", ids).returns<DealRow[]>();
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((r) => [r.id, dealFromRow(r) as ErrandDeal]));
}

/** Tasks pushed to this helper that are still open and still theirs to take. */
export async function myOffers(helperId: string, now = Date.now()): Promise<JobListItem[]> {
  const { data } = await createAdminClient()
    .from("dispatch_offers")
    .select("deal_id, distance_km, expires_at")
    .eq("helper_id", helperId)
    .eq("status", "sent")
    .gt("expires_at", new Date(now).toISOString())
    .order("sent_at", { ascending: false })
    .limit(20)
    .returns<{ deal_id: string; distance_km: number | null; expires_at: string }[]>();
  const deals = await dealsByIds((data ?? []).map((o) => o.deal_id));
  return (data ?? []).flatMap((o) => {
    const deal = deals.get(o.deal_id);
    return deal?.status === "open" && categoryTrust(deal.category) !== "care"
      ? [{ deal, distanceKm: o.distance_km === null ? null : Number(o.distance_km), expiresAt: Date.parse(o.expires_at) }]
      : [];
  });
}

/** Open tasks near the helper in their categories, nearest first (docs/rules.md §Dispatch). */
export async function nearbyFeed(helperId: string): Promise<JobListItem[]> {
  const { data, error } = await createAdminClient().rpc("nearby_open_deals", { p_helper_id: helperId });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { deal_id: string; distance_km: number | null }[];
  const deals = await dealsByIds(rows.map((r) => r.deal_id));
  return rows.flatMap((r) => {
    const deal = deals.get(r.deal_id);
    return deal && categoryTrust(deal.category) !== "care"
      ? [{ deal, distanceKm: r.distance_km === null ? null : Number(r.distance_km) }]
      : [];
  });
}

/**
 * A task as a helper may see it: their own job, a task they quoted on, or any open task (the board).
 * Settled first, like the customer view.
 */
export async function getJobForHelper(id: string, viewer: Viewer): Promise<ErrandDeal | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const deal = await loadDeal(createAdminClient(), id);
  if (!deal || deal.type !== "errand") return null;
  const settled = (await settle(deal)) as ErrandDeal;
  if (canView(settled, viewer)) return settled;
  // Open tasks are on the public board ("Бүх ажил"); accepting still needs an approved helper in that category.
  // A task sent to one helper first is only theirs to see while that stands.
  const only = invitedOnly(settled, Date.now());
  return settled.status === "open" &&
    categoryTrust(settled.category) !== "care" &&
    settled.customerId !== viewer.profile.id &&
    (only === null || only === viewer.profile.id)
    ? settled
    : null;
}

export type BoardSort = "near" | "new" | "pay";

/**
 * "Бүх ажил": every open task in the city (not limited to the helper's radius or categories),
 * like a public board. Distance is from the helper's last position when known.
 */
export async function browseOpenDeals(
  viewerId: string,
  opts: { category?: CategoryId; sort: BoardSort; from: { lat: number; lng: number } | null },
): Promise<JobListItem[]> {
  let q = createAdminClient()
    .from("deals")
    .select("*")
    .eq("type", "errand")
    .eq("status", "open")
    .in(
      "category",
      LAUNCH_CATEGORIES.map((c) => c.id),
    )
    .neq("customer_id", viewerId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (opts.category) q = q.eq("category", opts.category);
  const { data, error } = await q.returns<DealRow[]>();
  if (error) throw new Error(error.message);
  const now = Date.now();
  const items = (data ?? [])
    .flatMap((r) => {
      const deal = dealFromRow(r) as ErrandDeal;
      const only = invitedOnly(deal, now);
      return only === null || only === viewerId ? [deal] : []; // sent to another helper first
    })
    .map((deal) => {
      const start = helperStart(deal);
      return { deal, distanceKm: opts.from && start ? distanceKm(opts.from, start) : null };
    });
  if (opts.sort === "near") items.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  if (opts.sort === "pay") items.sort((a, b) => b.deal.fee - a.deal.fee);
  // which customers have a checked ID — one lookup for the whole list
  const customers = [...new Set(items.map((i) => i.deal.customerId))];
  const verified = new Set<string>();
  if (customers.length) {
    const { data: rows } = await createAdminClient()
      .from("profiles")
      .select("id")
      .in("id", customers)
      .gte("kyc_level", 3)
      .returns<{ id: string }[]>();
    for (const r of rows ?? []) verified.add(r.id);
  }
  return items.map((i) => ({ ...i, customerVerified: verified.has(i.deal.customerId) }));
}

/** Open tasks this helper has applied to (their pending requests). */
export async function myApplications(helperId: string): Promise<JobListItem[]> {
  const { data } = await createAdminClient()
    .from("offers")
    .select("deal_id, deals!inner(status)")
    .eq("helper_id", helperId)
    .eq("deals.status", "open")
    .returns<{ deal_id: string }[]>();
  const deals = await dealsByIds((data ?? []).map((o) => o.deal_id));
  return [...deals.values()].map((deal) => ({ deal, distanceKm: null }));
}

/** Pushes for what the background job decided on its own (2026-11-24): no-show cancels, escalated offers. */
async function tellAboutAutomatic(type: string, d: Deal): Promise<void> {
  if (d.type !== "errand" || !d.helperId) return;
  const { notify } = await import("@/lib/push");
  if (type === "absent_cancel") {
    await notify([d.customerId], {
      title: "push.absentCancelledTitle",
      body: "push.absentCancelledCustomer",
      params: { title: d.title },
      url: `/tasks/${d.id}`,
      tag: `task-${d.id}`,
    });
    await notify([d.helperId], {
      title: "push.absentCancelledTitle",
      body: "push.absentCancelledHelper",
      params: { title: d.title },
      url: `/jobs/${d.id}`,
      tag: `job-${d.id}`,
    });
  } else if (type === "auto_release") {
    await notifyJobPaid(d, "auto");
  } else if (type === "lapse_topup") {
    // nobody answered the request to pay extra: the helper buys within budget or returns the items
    await notify([d.helperId], { title: "push.topupLapsedTitle", body: "push.topupLapsedHelper", params: { title: d.title }, url: `/jobs/${d.id}`, tag: `job-${d.id}` });
    await notify([d.customerId], { title: "push.topupLapsedTitle", body: "push.topupLapsedCustomer", params: { title: d.title }, url: `/tasks/${d.id}`, tag: `task-${d.id}` });
  } else if (type === "escalate_offer") {
    const { adminIds } = await import("@/lib/safety");
    await notify([d.customerId, d.helperId], {
      title: "push.offerEscalatedTitle",
      body: "push.offerEscalatedBody",
      params: { title: d.title },
      url: `/tasks/${d.id}`,
      tag: `task-${d.id}`,
    });
    await notify(await adminIds(), {
      title: "push.offerEscalatedTitle",
      body: "push.offerEscalatedOps",
      params: { title: d.title },
      url: "/ops/disputes",
      tag: `dispute-${d.id}`,
    });
  }
}

/** "Approved — X₮ is in your Earnings" to the helper (2026-11-27): by the customer, or when the check time ended. */
export async function notifyJobPaid(d: ErrandDeal, how: "confirmed" | "auto"): Promise<void> {
  if (!d.helperId || d.status !== "released") return;
  const { notify } = await import("@/lib/push");
  const { errandSplit } = await import("@/lib/engine");
  const { fmtMoney } = await import("@/lib/format");
  const amount = errandSplit({ fee: d.fee, itemBudget: d.itemBudget, receipt: d.receiptAmount, serviceFee: d.serviceFee, commissionBps: d.commissionBps }).helperNet;
  await notify([d.helperId], {
    title: "push.jobPaidTitle",
    body: how === "auto" ? "push.jobPaidAutoBody" : "push.jobPaidBody",
    params: { title: d.title, amount: fmtMoney(amount) },
    url: `/jobs/${d.id}`,
    tag: `job-${d.id}`,
  });
}
