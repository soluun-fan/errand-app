import { expect, it } from "vitest";
import { DEFAULT_CONFIG, MINUTE_MS, amountDue, apply, createErrand, type EngineConfig, type ErrandDeal } from "@/lib/engine";
import { isLive, liveLine, pickLive } from "@/lib/live-task-rules";

/** While a task is under way it leads the app on both sides (2026-12-01). */
const T0 = Date.UTC(2026, 11, 1, 2);
const customer = { kind: "user" as const, id: "c1", role: "customer" as const };
const helper = { kind: "user" as const, id: "h1", role: "helper" as const, helperApproved: true, categories: ["shop" as const] };
const provider = { kind: "provider" as const };
const cfg: EngineConfig = { ...DEFAULT_CONFIG, arriveMinutes: 30, lateGraceMinutes: 10 };
const at = (min: number) => T0 + min * MINUTE_MS;

/** Posted at `start`, taken a minute later, paid a minute after that: arrive by start + 31 min. */
function paid(id: string, start = T0): ErrandDeal {
  let d = createErrand(
    { id, title: "t", description: "d", category: "shop", mode: "now", address: "a", itemBudget: 0, fee: 8000, customerId: "c1" },
    { now: start, actor: customer },
    cfg,
  ).deal as ErrandDeal;
  d = apply(d, { type: "accept" }, { now: start + MINUTE_MS, actor: helper }).deal as ErrandDeal;
  return apply(
    d,
    { type: "confirm_payment", providerRef: `p-${id}`, amount: amountDue(d) },
    { now: start + 2 * MINUTE_MS, actor: provider },
  ).deal as ErrandDeal;
}

it("only a chosen, paid-for job is live — not finding a helper, paying, checking or finished", () => {
  const d = paid("A");
  expect(d.status).toBe("matched");
  expect(isLive(d)).toBe(true);
  expect(isLive({ ...d, status: "in_progress" })).toBe(true);
  for (const status of ["open", "awaiting_payment", "check", "disputed", "released", "refunded", "cancelled", "expired"] as const) {
    expect(isLive({ ...d, status })).toBe(false);
  }
  expect(isLive({ ...d, helperId: null })).toBe(false);
});

it("a job under way comes first, then the one the helper should reach soonest", () => {
  const later = paid("later", at(20));
  const sooner = paid("sooner");
  const working = { ...paid("working", at(40)), status: "in_progress" as const };
  expect(pickLive([later, sooner])?.id).toBe("sooner");
  expect(pickLive([later, sooner, working])?.id).toBe("working");
  expect(pickLive([{ ...sooner, status: "check" as const }])).toBeNull();
  expect(pickLive([])).toBeNull();
});

it("the sentence follows the job: getting ready, on the way, late, working", () => {
  const d = paid("A");
  expect(liveLine(d, at(5))).toBe("matched");
  expect(liveLine({ ...d, enRouteAt: at(6) }, at(7))).toBe("onWay");
  expect(liveLine(d, at(42) + 1)).toBe("late"); // arrive-by counts from the payment at 2 min
  expect(liveLine({ ...d, status: "in_progress" }, at(60))).toBe("working");
});
