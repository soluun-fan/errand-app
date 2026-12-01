import { arriveBy, helperLate, timeChangeFee, type EngineConfig, type ErrandDeal } from "@/lib/engine";

/**
 * "Live" = a helper is chosen and paid for and the job is happening (owner, 2026-12-01: while a task
 * is ongoing it becomes the focus of the app on both sides, like a navigation screen). Before that
 * (finding a helper, paying) and after it (checking, disputes) the to-do card leads instead.
 */
export const LIVE_STATUSES = ["matched", "in_progress"] as const;

export const isLive = (d: Pick<ErrandDeal, "status" | "helperId">) =>
  d.helperId !== null && (LIVE_STATUSES as readonly string[]).includes(d.status);

/** The one task to put first: a job under way beats one not started; then the soonest arrive-by. */
export function pickLive<D extends ErrandDeal>(deals: readonly D[]): D | null {
  const live = deals.filter(isLive);
  const rank = (d: D) => (d.status === "in_progress" ? 0 : 1);
  const by = (d: D) => arriveBy(d) ?? Number.MAX_SAFE_INTEGER;
  return [...live].sort((a, b) => rank(a) - rank(b) || by(a) - by(b))[0] ?? null;
}

export type LiveLine = "matched" | "onWay" | "late" | "working";

/** Which sentence describes the job right now (the same for both sides, said from each side). */
export function liveLine(d: ErrandDeal, now: number): LiveLine {
  if (d.status === "in_progress") return "working";
  if (helperLate(d, now)) return "late";
  return d.enRouteAt ? "onWay" : "matched";
}

/**
 * The lengths a running job can change to (2026-12-01): 30, 60 or 90 minutes more, or 30 less,
 * within 30 min – 8 h, each priced at the Ops rate. Only before the job is done; none for booked
 * care shifts' limits beyond 8 h. Pure (both task screens show the same list).
 */
export function timeOptions(d: ErrandDeal, cfg: EngineConfig): { minutes: number; fee: number }[] {
  if (d.status !== "matched" && d.status !== "in_progress") return [];
  const m = d.details.minutes;
  return [m + 30, m + 60, m + 90, m - 30]
    .filter((x) => x >= 30 && x <= 480)
    .map((minutes) => ({ minutes, fee: timeChangeFee(d, minutes, cfg) }))
    .filter((o) => o.fee !== d.fee || o.minutes < m);
}
