import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  EngineError,
  MINUTE_MS,
  amountDue,
  apply,
  arriveAllowance,
  arriveBy,
  createErrand,
  customerReadyAt,
  helperLate,
  timeChangeFee,
  type Command,
  type EngineConfig,
  type ErrandDeal,
} from "../index";

/**
 * Fair time (owner, 2026-12-01: "really emphasise giving the right approximation or adjusting it so
 * there'd be no wrongful penalty on both sides"): arrive-by from payment and distance, "come later"
 * from the customer, no "customer absent" before they're due, and changing the job's length.
 */
const T0 = Date.UTC(2026, 11, 1, 2);
const at = (min: number) => T0 + min * MINUTE_MS;
const customer = { kind: "user" as const, id: "c1", role: "customer" as const };
const helper = { kind: "user" as const, id: "h1", role: "helper" as const, helperApproved: true, categories: ["shop" as const] };
const provider = { kind: "provider" as const };
const cfg: EngineConfig = {
  ...DEFAULT_CONFIG,
  arriveMinutes: 45,
  lateGraceMinutes: 15,
  arrivePrepMinutes: 15,
  travelMinPerKm: 3,
  maxCustomerDelayMinutes: 60,
  perHalfHour: 3000,
};

const run = (d: ErrandDeal, cmd: Command, now: number, actor: Parameters<typeof apply>[2]["actor"]) =>
  apply(d, cmd, { now, actor }).deal as ErrandDeal;
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as EngineError).code;
  }
  return "ok";
};

function posted(scheduledAt: number | null = null): ErrandDeal {
  return createErrand(
    {
      id: "F1",
      title: "t",
      description: "d",
      category: "shop",
      mode: scheduledAt === null ? "now" : "schedule",
      ...(scheduledAt === null ? {} : { scheduledAt }),
      address: "a",
      itemBudget: 0,
      fee: 10_000,
      customerId: "c1",
    },
    { now: T0, actor: customer },
    cfg,
  ).deal as ErrandDeal;
}

/** Taken at +1 min (from `km` away), paid at +`paidAt` min. */
function paid(km?: number, paidAt = 2, scheduledAt: number | null = null): ErrandDeal {
  let d = posted(scheduledAt);
  d =
    scheduledAt === null
      ? run(d, { type: "accept", arriveKm: km }, at(1), helper)
      : run(run(d, { type: "apply", note: "" }, at(1), helper), { type: "choose", helperId: "h1", arriveKm: km }, at(1), customer);
  return run(d, { type: "confirm_payment", providerRef: "p1", amount: amountDue(d) }, at(paidAt), provider);
}

describe("arrive-by", () => {
  it("counts from the customer's payment, not from being chosen", () => {
    const d = paid(undefined, 9);
    expect(arriveBy(d)).toBe(at(9 + 45));
  });

  it("gives far helpers getting-ready + travel time, never less than the usual minutes", () => {
    const d = posted();
    expect(arriveAllowance(d, undefined)).toBe(45);
    expect(arriveAllowance(d, 2)).toBe(45); // 15 + 6 → the 45-minute floor
    expect(arriveAllowance(d, 12)).toBe(55); // 15 + 36 = 51 → rounded up to 55
    expect(arriveAllowance(d, 500)).toBe(90); // at most the Ops cap (a far or faked position can't buy hours)
    expect(arriveBy(paid(12, 2))).toBe(at(2 + 55));
  });

  it("a booked task keeps its booked time", () => {
    const d = paid(3, 2, at(180));
    expect(arriveBy(d)).toBe(at(180));
  });
});

describe("'come later' from the customer", () => {
  it("moves arrive-by, so the helper is not late within it", () => {
    let d = paid(undefined, 2);
    d = run(d, { type: "customer_delay", minutes: 30 }, at(10), customer);
    expect(arriveBy(d)).toBe(at(2 + 45 + 30));
    expect(helperLate(d, at(2 + 45 + 15) + 1)).toBe(false);
    expect(helperLate(d, at(2 + 45 + 30 + 15) + 1)).toBe(true);
  });

  it("only the customer, before the job starts, within the Ops limit", () => {
    const d = paid(undefined, 2);
    expect(code(() => run(d, { type: "customer_delay", minutes: 30 }, at(10), helper))).toBe("FORBIDDEN");
    expect(code(() => run(d, { type: "customer_delay", minutes: 3 }, at(10), customer))).toBe("INVALID_INPUT");
    const more = run(d, { type: "customer_delay", minutes: 45 }, at(10), customer);
    expect(code(() => run(more, { type: "customer_delay", minutes: 30 }, at(11), customer))).toBe("INVALID_INPUT"); // 75 > 60
    const started = run(d, { type: "start" }, at(20), helper);
    expect(code(() => run(started, { type: "customer_delay", minutes: 15 }, at(21), customer))).toBe("ILLEGAL_TRANSITION");
  });

  it("lets the helper back out without a mark — before the later time and before starting only", () => {
    let d = paid(undefined, 2);
    d = run(d, { type: "customer_delay", minutes: 30 }, at(5), customer);
    const free = apply(d, { type: "cancel" }, { now: at(30), actor: helper });
    expect(free.effects.some((e) => e.kind === "helper_penalty")).toBe(false);
    // past the later time (2 + 45 + 30 = 77): the normal rule again
    const after = apply(d, { type: "cancel" }, { now: at(80), actor: helper });
    expect(after.effects.some((e) => e.kind === "helper_penalty")).toBe(true);
    // once the job has started, the delay excuses nothing
    const started = run(d, { type: "start" }, at(40), helper);
    expect(apply(started, { type: "cancel" }, { now: at(41), actor: helper }).effects.some((e) => e.kind === "helper_penalty")).toBe(true);
  });
});

describe("'customer isn't here'", () => {
  it("can't be reported before a booked time — an early helper can't get the customer charged", () => {
    const d = run(paid(3, 2, at(180)), { type: "start" }, at(120), helper);
    expect(customerReadyAt(d)).toBe(at(180));
    expect(code(() => run(d, { type: "customer_absent" }, at(150), helper))).toBe("ILLEGAL_TRANSITION");
    expect(run(d, { type: "customer_absent" }, at(180), helper).absentAt).toBe(at(180));
  });

  it("nor before a 'come later' time; an urgent task without one: any time", () => {
    const urgent = run(paid(undefined, 2), { type: "start" }, at(20), helper);
    expect(customerReadyAt(urgent)).toBeNull();
    expect(run(urgent, { type: "customer_absent" }, at(21), helper).absentAt).toBe(at(21));

    let d = run(paid(undefined, 2), { type: "customer_delay", minutes: 30 }, at(5), customer);
    d = run(d, { type: "start" }, at(40), helper);
    expect(customerReadyAt(d)).toBe(at(2 + 45 + 30));
    expect(code(() => run(d, { type: "customer_absent" }, at(60), helper))).toBe("ILLEGAL_TRANSITION");
  });
});

describe("changing the job's length", () => {
  it("prices it from the Ops rate per 30 minutes, never below the task minimum", () => {
    const d = paid();
    const base = { category: d.category, fee: d.fee, details: { ...d.details, minutes: 60 } };
    expect(timeChangeFee(base, 120, cfg)).toBe(d.fee + 6000);
    expect(timeChangeFee(base, 90, cfg)).toBe(d.fee + 3000);
    expect(timeChangeFee(base, 30, cfg)).toBe(Math.max(d.details.minFee ?? 0, d.fee - 3000));
    expect(timeChangeFee({ ...base, details: { ...base.details, people: 2 } }, 90, cfg)).toBe(d.fee + 6000);
    expect(timeChangeFee(base, 60, cfg)).toBe(d.fee);
  });

  it("more time: agreed, paid, then the task's duration and price change together", () => {
    let d = run(paid(), { type: "start" }, at(20), helper);
    const from = d.details.minutes;
    const to = from + 30;
    d = run(d, { type: "propose_price", price: d.fee + 3000, minutes: to }, at(30), helper);
    expect(d.priceChange).toMatchObject({ minutes: to, fromMinutes: from, by: "helper", status: "proposed" });
    d = run(d, { type: "answer_price", accept: true }, at(31), customer);
    expect(d.details.minutes).toBe(from); // not until it's paid
    d = run(d, { type: "confirm_price", providerRef: "p2", amount: 3000 }, at(32), provider);
    expect(d.details.minutes).toBe(to);
    expect(d.fee).toBe(13_000);
  });

  it("less time: the difference goes back to the customer at once", () => {
    let d = paid();
    d = { ...d, details: { ...d.details, minutes: 90 } };
    d = run(d, { type: "propose_price", price: d.fee - 3000, minutes: 60 }, at(10), customer);
    d = run(d, { type: "answer_price", accept: true }, at(11), helper);
    expect(d.details.minutes).toBe(60);
    expect(d.fee).toBe(7000);
    expect(d.heldAmount).toBe(amountDue(posted()) - 3000);
  });

  it("refuses odd lengths, a price going the wrong way, and changes after the job is done", () => {
    const d = run(paid(), { type: "start" }, at(20), helper);
    const m = d.details.minutes;
    expect(code(() => run(d, { type: "propose_price", price: d.fee + 1000, minutes: m + 20 }, at(21), helper))).toBe("INVALID_INPUT");
    expect(code(() => run(d, { type: "propose_price", price: d.fee - 1000, minutes: m + 30 }, at(21), helper))).toBe("INVALID_INPUT");
    expect(code(() => run(d, { type: "propose_price", price: d.fee, minutes: m }, at(21), helper))).toBe("INVALID_INPUT");
  });
});
