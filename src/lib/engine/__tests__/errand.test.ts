import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  HOUR_MS,
  MINUTE_MS,
  amountDue,
  apply,
  cancelSplit,
  createErrand,
  errandSplit,
  ext,
  payable,
  type ErrandDeal,
} from "../index";
import { T0, World, admin, customer, helper, provider, system } from "./helpers";

const c1 = customer("c1");
const h1 = helper("h1");
const h2 = helper("h2");

/** Posts a shopping errand with an item budget and takes it to the check window. */
function toCheck(w: World, opts: { receipt?: number } = {}) {
  const id = w.post({ itemBudget: 38000, fee: 9000 });
  w.do(id, { type: "accept" }, h1);
  w.pay(id);
  w.do(id, { type: "start" }, h1);
  w.do(id, { type: "record_receipt", amount: opts.receipt ?? 35500 }, h1);
  w.do(id, { type: "record_handover" }, h1);
  w.do(id, { type: "finish" }, h1);
  return id;
}

describe("errand happy path (Now)", () => {
  it("post → pay → accept → start → proof → done → confirm releases the exact split", () => {
    const w = new World();
    const id = toCheck(w);
    const d = w.get(id) as ErrandDeal;
    expect(d.status).toBe("check");
    expect(d.heldAmount).toBe(48000);
    expect(d.checkUntil).toBe(w.now + 24 * HOUR_MS);

    w.do(id, { type: "confirm" }, c1);
    expect(w.get(id).status).toBe("released");
    expect(w.get(id).heldAmount).toBe(0);
    expect(w.bal(payable("h1"))).toBe(9000 - 900 + 35500);
    expect(w.bal("platform")).toBe(1000 + 900);
    // customer paid 48000 and got 2500 unspent budget back
    expect(w.bal(ext("c1"))).toBe(-48000 + 2500);
    expect(w.bal("hold")).toBe(0);
    expect(w.codes(id)).toEqual([
      "posted",
      "helpers_notified",
      "accepted",
      "paid",
      "started",
      "receipt_recorded",
      "handover_recorded",
      "done",
      "released",
    ]);
  });

  it("is first-to-accept: a second helper is turned away", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.reject(id, { type: "accept" }, h2, "ILLEGAL_TRANSITION");
    expect((w.get(id) as ErrandDeal).helperId).toBe("h1");
  });

  it("only lets approved helpers in the right category accept, never the customer", () => {
    const w = new World();
    const id = w.post({ category: "repair", fee: 15000 });
    w.reject(id, { type: "accept" }, helper("h3", { helperApproved: false }), "FORBIDDEN");
    w.reject(id, { type: "accept" }, helper("h2", { categories: ["shop"] }), "FORBIDDEN");
    w.reject(id, { type: "accept" }, c1, "FORBIDDEN");
    w.reject(id, { type: "accept" }, helper("c1"), "FORBIDDEN"); // customer in helper mode
  });

  it("posting is free; accepting asks the customer to pay within 10 min; work starts only after payment", () => {
    const w = new World();
    const id = w.post();
    expect(w.get(id)).toMatchObject({ status: "open", heldAmount: 0, payBy: null });
    w.do(id, { type: "accept" }, h1);
    expect(w.get(id)).toMatchObject({ status: "awaiting_payment", helperId: "h1", payBy: T0 + 10 * MINUTE_MS });
    w.reject(id, { type: "start" }, h1, "ILLEGAL_TRANSITION");
    w.reject(id, { type: "accept" }, h2, "ILLEGAL_TRANSITION");
    w.pay(id);
    expect(w.get(id)).toMatchObject({ status: "matched", heldAmount: 11000, payBy: null });
    w.do(id, { type: "start" }, h1);
  });

  it("a match not paid within 10 min releases the helper and searches again", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.now += 9 * MINUTE_MS;
    expect(w.tick()).toBe(0);
    w.now += MINUTE_MS;
    expect(w.tick()).toBe(1);
    expect(w.get(id)).toMatchObject({ status: "open", helperId: null, payBy: null });
    expect(w.codes(id)).toContain("payment_timeout");
    expect(w.ledger).toEqual([]);
    // a late bank confirmation is rejected (the provider must refund it)
    w.reject(id, { type: "confirm_payment", providerRef: "late", amount: 11000 }, provider, "ILLEGAL_TRANSITION");
    w.do(id, { type: "accept" }, h2);
    expect((w.get(id) as ErrandDeal).helperId).toBe("h2");
  });

  it("a lapse after the match deadline expires the task instead", () => {
    const w = new World();
    const id = w.post();
    w.now += 25 * MINUTE_MS;
    w.do(id, { type: "accept" }, h1); // pay by 35 min; match deadline is 30 min
    w.now += 10 * MINUTE_MS;
    expect(w.tick()).toBe(1);
    expect(w.get(id).status).toBe("expired");
    expect(w.codes(id)).toContain("payment_expired");
  });

  it("before payment the helper may withdraw without a penalty; the task searches again", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    const t = w.do(id, { type: "cancel" }, h1);
    expect(t.effects).toEqual([]);
    expect(w.get(id)).toMatchObject({ status: "open", helperId: null });
    expect(w.codes(id)).toContain("helper_withdrew");
  });
});

describe("scheduled errands", () => {
  it("takes up to 5 applicants, then the customer chooses one", () => {
    const w = new World();
    const id = w.post({ mode: "schedule", scheduledAt: T0 + 30 * HOUR_MS, category: "carry", fee: 40000 });
    w.reject(id, { type: "accept" }, h1, "ILLEGAL_TRANSITION");
    for (let i = 1; i <= 5; i++) w.do(id, { type: "apply", note: "I can come" }, helper(`h${i}`));
    w.reject(id, { type: "apply", note: "me too" }, helper("h6"), "ILLEGAL_TRANSITION");
    w.reject(id, { type: "choose", helperId: "h6" }, c1, "INVALID_INPUT");
    w.reject(id, { type: "choose", helperId: "h3" }, helper("h3"), "FORBIDDEN");
    w.do(id, { type: "choose", helperId: "h3" }, c1);
    const d = w.get(id) as ErrandDeal;
    expect(d.status).toBe("awaiting_payment");
    expect(d.helperId).toBe("h3");
    w.pay(id);
    expect(w.get(id).status).toBe("matched");
  });

  it("quotes: choosing a helper's price sets what is held; a lapse restores the posted fee", () => {
    const w = new World();
    const id = w.post({ mode: "schedule", scheduledAt: T0 + 30 * HOUR_MS, category: "repair", fee: 15000 });
    w.reject(id, { type: "apply", note: "", price: 4000 }, h1, "INVALID_INPUT"); // below the minimum
    w.do(id, { type: "apply", note: "Have the tools", price: 22000 }, h1);
    w.do(id, { type: "apply", note: "" }, h2); // no price = the posted fee
    w.do(id, { type: "choose", helperId: "h1" }, c1);
    expect(w.get(id)).toMatchObject({ fee: 22000, postedFee: 15000 });
    expect(amountDue(w.get(id))).toBe(23000);
    w.now += 30 * MINUTE_MS; // booked tasks: 30 minutes to pay (V1 spec C5)
    w.tick(); // not paid → h1's offer is dropped, fee restored
    const d = w.get(id) as ErrandDeal;
    expect(d).toMatchObject({ status: "open", fee: 15000 });
    expect(d.offers.map((o) => o.helperId)).toEqual(["h2"]);
    w.do(id, { type: "choose", helperId: "h2" }, c1);
    w.pay(id);
    expect(w.get(id).heldAmount).toBe(16000);
  });

  it("rejects a duplicate application", () => {
    const w = new World();
    const id = w.post({ mode: "schedule", scheduledAt: T0 + 30 * HOUR_MS });
    w.do(id, { type: "apply", note: "" }, h1);
    w.reject(id, { type: "apply", note: "" }, h1, "INVALID_INPUT");
  });

  it("expires at the scheduled time if nobody was chosen", () => {
    const w = new World();
    const id = w.post({ mode: "schedule", scheduledAt: T0 + 30 * HOUR_MS });
    expect((w.get(id) as ErrandDeal).matchBy).toBe(T0 + 30 * HOUR_MS);
    w.advance(29);
    expect(w.tick()).toBe(0);
    w.advance(1);
    expect(w.tick()).toBe(1);
    expect(w.get(id).status).toBe("expired");
  });

  it("refuses a scheduled time in the past", () => {
    expect(() =>
      createErrand(
        {
          id: "X",
          title: "t",
          description: "",
          category: "shop",
          mode: "schedule",
          scheduledAt: T0 - 1,
          address: "a",
          itemBudget: 0,
          fee: 5000,
          customerId: "c1",
        },
        { now: T0, actor: c1 },
      ),
    ).toThrow(/future/);
  });
});

describe("UI-FLOWS rules", () => {
  it("a paid task does not expire on the payment window", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.advance(5);
    expect(w.tick()).toBe(0);
    expect(w.get(id).status).toBe("matched");
  });

  it("applies the ₮6,000 night minimum to tasks starting 22:00–07:00 Ulaanbaatar time", () => {
    const w = new World();
    // T0 is 16:00 in Ulaanbaatar; 22:00 UB = 14:00 UTC
    const night = Date.UTC(2026, 10, 12, 14, 0);
    const morning = Date.UTC(2026, 10, 12, 23, 0); // 07:00 UB next day
    const deliver = { category: "deliver" as const }; // base 5,000 = the day minimum
    expect(() => w.post({ ...deliver, scheduledAt: night, fee: 5500 })).toThrow(/Minimum fee is ₮6000/);
    expect(() => w.post({ ...deliver, scheduledAt: night, fee: 6000 })).not.toThrow();
    expect(() => w.post({ ...deliver, scheduledAt: morning, fee: 5000 })).not.toThrow();
    w.now = night + HOUR_MS; // posting "Now" at 23:00 UB
    expect(() => w.post({ ...deliver, fee: 5000 })).toThrow(/Minimum fee is ₮6000/);
  });

  it("limits title to 40 and description to 500 characters, and keeps the pickup address", () => {
    const w = new World();
    expect(() => w.post({ title: "x".repeat(41) })).toThrow(/40/);
    expect(() => w.post({ description: "x".repeat(501) })).toThrow(/500/);
    const id = w.post({ pickupAddress: "  Nomin supermarket, Zaisan  " });
    expect((w.get(id) as ErrandDeal).pickupAddress).toBe("Nomin supermarket, Zaisan");
    expect((w.get(w.post()) as ErrandDeal).pickupAddress).toBeNull();
  });
});

describe("recommended price (quoteFee)", () => {
  it("doesn't bind the customer: any price at or above the minimum (5,000 by day, 6,000 at night)", () => {
    const w = new World(DEFAULT_CONFIG);
    // our estimate here is 11,000 (5th floor, no lift) — the customer may still ask 5,000 or 50,000
    const details = { floor: 5, lift: "no" as const, carryByHelper: true };
    expect(() => w.post({ category: "carry", fee: 4500, details })).toThrow(/Minimum fee is ₮5000/);
    expect(() => w.post({ category: "carry", fee: 5000, details })).not.toThrow();
    expect(() => w.post({ category: "carry", fee: 50000, details })).not.toThrow();
  });

  it("heavy item, no lift, above the 2nd floor needs 2 people (labour charged twice)", () => {
    const w = new World();
    const details = { floor: 5, lift: "no" as const, heavy: true, carryByHelper: true };
    expect(() => w.post({ category: "carry", fee: 50000, details })).toThrow(/2 people/);
    const id = w.post({ category: "carry", fee: 36000, details: { ...details, people: 2 } });
    expect((w.get(id) as ErrandDeal).details).toMatchObject({ floor: 5, people: 2, heavy: true });
    expect(() => w.post({ category: "carry", fee: 50000, details: { ...details, lift: "yes" } })).not.toThrow();
  });

  it("rejects nonsense details", () => {
    const w = new World();
    expect(() => w.post({ details: { floor: -1 } })).toThrow(/Floor/);
    expect(() => w.post({ details: { km: 500 } })).toThrow(/Distance/);
    expect(() => w.post({ details: { people: 3 as 1 } })).toThrow(/People/);
  });

  it("an instant task can be scheduled; the no-helper deadline is the scheduled time", () => {
    const w = new World();
    const id = w.post({ scheduledAt: T0 + 5 * HOUR_MS });
    expect((w.get(id) as ErrandDeal).matchBy).toBe(T0 + 5 * HOUR_MS);
  });
});

describe("posting rules", () => {
  it("enforces the minimum fee and integer money", () => {
    const w = new World();
    expect(() => w.post({ fee: 4999 })).toThrow(/Minimum fee/);
    expect(() => w.post({ fee: 5000.5 })).toThrow(/integer/);
    expect(() => w.post({ itemBudget: -100 })).toThrow(/integer/);
    expect(() => w.post({ customerId: "c2" }, c1)).toThrow(/yourself/);
  });

  it("snapshots fee terms so later config changes don't affect the deal", () => {
    const w = new World();
    const id = w.post();
    const d = w.get(id) as ErrandDeal;
    expect(d).toMatchObject({ serviceFee: 1000, commissionBps: 1000, cancelFee: 3000, checkHours: 24, maxApplicants: 5 });
  });
});

describe("payment webhook", () => {
  it("is idempotent: the same provider event twice moves money once", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id, "qpay-123");
    const again = w.do(id, { type: "confirm_payment", providerRef: "qpay-123", amount: 11000 }, provider);
    expect(again.duplicate).toBe(true);
    expect(again.ledger).toEqual([]);
    expect(w.bal("hold")).toBe(11000);
    // still idempotent after the deal has moved on
    w.do(id, { type: "start" }, h1);
    expect(w.do(id, { type: "confirm_payment", providerRef: "qpay-123", amount: 11000 }, provider).duplicate).toBe(true);
  });

  it("rejects a second, different payment for an already-paid deal", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id, "qpay-1");
    w.reject(id, { type: "confirm_payment", providerRef: "qpay-2", amount: 11000 }, provider, "ILLEGAL_TRANSITION");
  });

  it("rejects wrong amounts and anyone but the provider (no screenshots)", () => {
    const w = new World();
    const id = w.post();
    w.reject(id, { type: "confirm_payment", providerRef: "q", amount: 11000 }, provider, "ILLEGAL_TRANSITION"); // nobody matched yet
    w.do(id, { type: "accept" }, h1);
    w.reject(id, { type: "confirm_payment", providerRef: "q", amount: 10999 }, provider, "PAYMENT_MISMATCH");
    w.reject(id, { type: "confirm_payment", providerRef: "q", amount: 11000 }, c1, "FORBIDDEN");
    w.reject(id, { type: "confirm_payment", providerRef: "q", amount: 11000 }, system, "FORBIDDEN");
    // a replayed ref from a user is still forbidden, not silently accepted
    w.pay(id, "q");
    w.reject(id, { type: "confirm_payment", providerRef: "q", amount: 11000 }, c1, "FORBIDDEN");
  });
});

describe("proof before done", () => {
  it("needs a handover photo, and a receipt when there is an item budget", () => {
    const w = new World();
    const id = w.post({ itemBudget: 20000 });
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.do(id, { type: "start" }, h1);
    w.reject(id, { type: "finish" }, h1, "PROOF_MISSING");
    w.do(id, { type: "record_handover" }, h1);
    w.reject(id, { type: "finish" }, h1, "PROOF_MISSING");
    w.do(id, { type: "record_receipt", amount: 18000 }, h1);
    w.do(id, { type: "finish" }, h1);
    expect(w.get(id).status).toBe("check");
  });

  it("only the assigned helper can start, add proof and finish", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.reject(id, { type: "start" }, h2, "FORBIDDEN");
    w.reject(id, { type: "start" }, c1, "FORBIDDEN");
    w.do(id, { type: "start" }, h1);
    w.reject(id, { type: "record_handover" }, h2, "FORBIDDEN");
    w.reject(id, { type: "record_receipt", amount: 100 }, h1, "INVALID_INPUT"); // no item budget
  });
});

describe("cancellation", () => {
  it("before payment: cancelled, no money moved", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "cancel" }, c1);
    expect(w.get(id).status).toBe("cancelled");
    expect(w.ledger).toEqual([]);
  });

  it("matched but not paid yet: free, nothing moves", () => {
    const w = new World();
    const id = w.post({ itemBudget: 38000, fee: 9000 });
    w.do(id, { type: "accept" }, h1);
    w.do(id, { type: "cancel" }, c1);
    expect(w.get(id).status).toBe("cancelled");
    expect(w.ledger).toEqual([]);
  });

  it("paid but the helper not on the way yet: no trip fee, our service fee kept, the rest refunded (2026-12-02)", () => {
    const w = new World();
    const id = w.post({ fee: 10000 });
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    const fee = (w.get(id) as ErrandDeal).serviceFee;
    const t = w.do(id, { type: "cancel" }, c1);
    expect(w.get(id).status).toBe("cancelled");
    expect(w.bal(payable("h1"))).toBe(0);
    expect(w.bal("platform")).toBe(fee);
    expect(w.bal(ext("c1"))).toBe(-fee);
    expect(t.events.map((e) => e.code)).not.toContain("cancel_fee_paid");
  });

  it('tapping "on my way" right after payment doesn\'t lock the trip fee in: it needs a few minutes on the way', () => {
    const w = new World();
    const id = w.post({ fee: 10000 });
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.do(id, { type: "on_my_way" }, h1);
    const minutes = (w.get(id) as ErrandDeal).details.rules?.cancelFeeEnRouteMinutes ?? 0;
    expect(minutes).toBeGreaterThan(0);
    w.now += minutes * MINUTE_MS - 1;
    expect(cancelSplit(w.get(id) as ErrandDeal, w.now).helperFee).toBe(0);
    w.now += 1;
    expect(cancelSplit(w.get(id) as ErrandDeal, w.now).helperFee).toBe(3000);
  });

  it("after the helper has been on the way: ₮3,000 to the helper, our service fee kept, the rest refunded", () => {
    const w = new World();
    const id = w.post({ fee: 10000 });
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.do(id, { type: "on_my_way" }, h1);
    w.now += ((w.get(id) as ErrandDeal).details.rules?.cancelFeeEnRouteMinutes ?? 0) * MINUTE_MS;
    const fee = (w.get(id) as ErrandDeal).serviceFee;
    expect(fee).toBeGreaterThan(0);
    const t = w.do(id, { type: "cancel" }, c1);
    expect(w.get(id).status).toBe("cancelled");
    expect(w.bal(payable("h1"))).toBe(3000);
    expect(w.bal("platform")).toBe(fee); // the payment was processed (2026-11-27)
    expect(w.bal(ext("c1"))).toBe(-3000 - fee);
    expect(t.events.map((e) => e.code)).toEqual(expect.arrayContaining(["cancel_fee_paid", "fee_kept", "refunded"]));
  });

  it("a task posted before the rule still refunds our service fee on that cancel", () => {
    const w = new World();
    const id = w.post({ fee: 10000 });
    const d = w.get(id) as ErrandDeal;
    delete d.details.rules?.keepFeeOnCancel; // as stored by tasks posted before 2026-11-27
    delete d.details.rules?.cancelFeeEnRouteMinutes; // …and before 2026-12-02: the trip fee from payment
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.do(id, { type: "cancel" }, c1);
    expect(w.bal(payable("h1"))).toBe(3000);
    expect(w.bal("platform")).toBe(0);
    expect(w.bal(ext("c1"))).toBe(-3000);
  });

  it("the cancel sheet's numbers are the engine's", () => {
    const w = new World();
    const id = w.post({ fee: 10000 });
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    const d = w.get(id) as ErrandDeal;
    const split = cancelSplit(d, w.now);
    expect(split.helperFee + split.kept + split.refund).toBe(d.heldAmount);
    w.do(id, { type: "cancel" }, c1);
    expect(w.bal(ext("c1"))).toBe(-(split.helperFee + split.kept));
  });

  it("the sheet says free when the helper asked for more time, as the engine does", () => {
    const w = new World();
    const id = w.post({ fee: 10000 });
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.do(id, { type: "need_time", minutes: 10 }, h1);
    const d = w.get(id) as ErrandDeal;
    expect(cancelSplit(d, w.now)).toEqual({ helperFee: 0, kept: 0, refund: d.heldAmount });
    w.do(id, { type: "cancel" }, c1);
    expect(w.bal(ext("c1"))).toBe(0);
  });

  it("customer cannot cancel once the helper has started", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.do(id, { type: "start" }, h1);
    w.reject(id, { type: "cancel" }, c1, "ILLEGAL_TRANSITION");
  });

  it("the system releases a helper booked elsewhere: searching again, no penalty, only the system may", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.advance(0.5); // well past the back-out grace: a helper cancel now would be penalised
    w.reject(id, { type: "release_helper" }, h1, "FORBIDDEN");
    const t = w.do(id, { type: "release_helper" }, system);
    const d = w.get(id) as ErrandDeal;
    expect(d).toMatchObject({ status: "open", helperId: null, heldAmount: 0 });
    expect(d.offers.map((o) => o.helperId)).not.toContain("h1");
    expect(t.effects).toEqual([]);
    expect(t.events.map((e) => e.code)).toContain("helper_withdrew");
    expect(t.events.map((e) => e.code)).not.toContain("helper_backed_out");
    w.reject(id, { type: "release_helper" }, system, "ILLEGAL_TRANSITION"); // only while waiting for payment
  });

  it("helper backs out after the grace: full refund, the task is posted anew, and a penalty", () => {
    const w = new World();
    const id = w.post({ itemBudget: 5000 });
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.do(id, { type: "start" }, h1);
    w.advance(0.5); // 30 min after being chosen
    const t = w.do(id, { type: "cancel" }, h1);
    const d = w.get(id) as ErrandDeal;
    expect(d.status).toBe("open");
    expect(d).toMatchObject({
      helperId: null,
      assignedAt: null,
      heldAmount: 0,
      receiptAmount: null,
      handoverProofAt: null,
      topUp: null,
      paymentRef: null,
    });
    expect(d.offers.map((o) => o.helperId)).not.toContain("h1"); // can't be chosen again
    expect(d.matchBy).toBe(w.now + 30 * MINUTE_MS); // a fresh search window
    expect(w.bal(ext("c1"))).toBe(0);
    expect(w.bal(payable("h1"))).toBe(0);
    expect(t.effects).toEqual([{ kind: "helper_penalty", helperId: "h1", dealId: id }]);
    expect(t.events.map((e) => e.code)).toContain("helper_backed_out");
  });

  it("within 10 minutes of being chosen, backing out is free (even after payment)", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.now += 9 * MINUTE_MS;
    const t = w.do(id, { type: "cancel" }, h1);
    expect(w.get(id).status).toBe("open");
    expect(w.bal(ext("c1"))).toBe(0);
    expect(t.effects).toEqual([]);
    expect(t.events.map((e) => e.code)).toContain("helper_withdrew");
    // past 10 minutes it counts, even before the customer paid
    const id2 = w.post();
    w.do(id2, { type: "accept" }, h1);
    w.now += 11 * MINUTE_MS;
    expect(w.do(id2, { type: "cancel" }, h1).effects).toEqual([{ kind: "helper_penalty", helperId: "h1", dealId: id2 }]);
  });

  it("a direct request opens to everyone when the invited helper backs out", () => {
    const w = new World();
    const id = w.post({ invite: { helperId: "h1", openAfter: false } });
    w.do(id, { type: "apply", note: "" }, h1);
    w.do(id, { type: "choose", helperId: "h1" }, customer("c1"));
    w.pay(id);
    w.do(id, { type: "cancel" }, h1);
    const d = w.get(id) as ErrandDeal;
    expect(d.status).toBe("open");
    expect(d.invite).toMatchObject({ helperId: "h1", openAfter: true, until: w.now });
  });

  it("strangers cannot cancel", () => {
    const w = new World();
    const id = w.post();
    w.reject(id, { type: "cancel" }, h2, "FORBIDDEN");
    w.reject(id, { type: "cancel" }, customer("c2"), "FORBIDDEN");
  });
});

describe("no-match expiry", () => {
  it("Now task with no helper after 30 min → expired, nothing was ever charged", () => {
    const w = new World();
    const id = w.post({ itemBudget: 10000 });
    expect((w.get(id) as ErrandDeal).matchBy).toBe(T0 + 30 * MINUTE_MS);
    w.reject(id, { type: "expire" }, system, "ILLEGAL_TRANSITION"); // too early
    w.now += 29 * MINUTE_MS;
    expect(w.tick()).toBe(0);
    w.now += MINUTE_MS;
    expect(w.tick()).toBe(1);
    expect(w.get(id).status).toBe("expired");
    expect(w.bal(ext("c1"))).toBe(0);
    expect(w.tick()).toBe(0);
  });

  it("a matched task never expires", () => {
    const w = new World();
    const id = w.post();
    w.do(id, { type: "accept" }, h1);
    w.pay(id);
    w.advance(48);
    expect(w.tick()).toBe(0);
    expect(w.get(id).status).toBe("matched");
  });

  it("only the system can expire", () => {
    const w = new World();
    const id = w.post();
    w.advance(1);
    w.reject(id, { type: "expire" }, c1, "FORBIDDEN");
  });
});

describe("release", () => {
  it("auto-release fires exactly once, only after the window", () => {
    const w = new World();
    const id = toCheck(w);
    w.reject(id, { type: "auto_release" }, system, "ILLEGAL_TRANSITION");
    w.advance(23);
    expect(w.tick()).toBe(0);
    w.advance(1);
    expect(w.tick()).toBe(1);
    expect(w.get(id).status).toBe("released");
    expect(w.tick()).toBe(0);
    w.advance(100);
    expect(w.tick()).toBe(0);
    w.reject(id, { type: "auto_release" }, system, "ILLEGAL_TRANSITION");
    expect(w.ledger.filter((e) => e.kind === "release_fee")).toHaveLength(1);
    expect(w.codes(id).filter((c) => c === "released")).toHaveLength(1);
  });

  it("no double release: confirm twice, or confirm after auto-release", () => {
    const w = new World();
    const a = toCheck(w);
    w.do(a, { type: "confirm" }, c1);
    w.reject(a, { type: "confirm" }, c1, "ILLEGAL_TRANSITION");

    const b = toCheck(w);
    w.advance(24);
    w.tick();
    w.reject(b, { type: "confirm" }, c1, "ILLEGAL_TRANSITION");
    w.reject(b, { type: "resolve", outcome: "release" }, admin(), "ILLEGAL_TRANSITION");
    expect(w.ledger.filter((e) => e.kind === "release_fee")).toHaveLength(2);
  });

  it("applying a stale copy of the deal cannot double-release either", () => {
    const w = new World();
    const id = toCheck(w);
    const stale = w.get(id);
    w.do(id, { type: "confirm" }, c1);
    // The engine itself can't see the DB; a stale read would succeed, which is why callers
    // must persist with optimistic locking on `version`.
    const replay = apply(stale, { type: "confirm" }, { now: w.now, actor: c1 });
    expect(replay.deal.version).toBe(w.get(id).version);
  });

  it("only the customer can confirm or dispute", () => {
    const w = new World();
    const id = toCheck(w);
    w.reject(id, { type: "confirm" }, h1, "FORBIDDEN");
    w.reject(id, { type: "confirm" }, admin(), "FORBIDDEN");
    w.reject(id, { type: "dispute", reason: "x" }, h1, "FORBIDDEN");
  });
});

describe("disputes", () => {
  it("pauses release: the check window passing does nothing", () => {
    const w = new World();
    const id = toCheck(w);
    w.do(id, { type: "dispute", reason: "Wrong items or receipt", note: "Got skim milk" }, c1);
    w.advance(500);
    expect(w.tick()).toBe(0);
    expect(w.get(id).status).toBe("disputed");
    expect(w.get(id).heldAmount).toBe(48000);
    w.reject(id, { type: "confirm" }, c1, "ILLEGAL_TRANSITION");
  });

  it("Ops refund returns the full held amount to the customer", () => {
    const w = new World();
    const id = toCheck(w);
    w.do(id, { type: "dispute", reason: "Task not done" }, c1);
    w.reject(id, { type: "resolve", outcome: "refund" }, h1, "FORBIDDEN");
    w.do(id, { type: "dispute_reply", note: "I brought what the list said" }, h1);
    w.do(id, { type: "resolve", outcome: "refund" }, admin());
    expect(w.get(id).status).toBe("refunded");
    expect(w.bal(ext("c1"))).toBe(0);
    expect(w.bal(payable("h1"))).toBe(0);
    expect(w.get(id).dispute).toMatchObject({ outcome: "refund", decidedBy: "ops" });
  });

  it("Ops release pays the normal split", () => {
    const w = new World();
    const id = toCheck(w, { receipt: 38000 });
    w.do(id, { type: "dispute", reason: "Done badly" }, c1);
    w.do(id, { type: "resolve", outcome: "release" }, admin());
    expect(w.get(id).status).toBe("released");
    expect(w.bal(payable("h1"))).toBe(8100 + 38000);
    expect(w.bal(ext("c1"))).toBe(-48000);
  });

  it("requires a reason", () => {
    const w = new World();
    const id = toCheck(w);
    w.reject(id, { type: "dispute", reason: "  " }, c1, "INVALID_INPUT");
  });

  it("the helper gets their say first: no refund or split before they reply or the window ends; paying them never waits", () => {
    const w = new World();
    const id = toCheck(w);
    w.do(id, { type: "dispute", reason: "Task not done" }, c1);
    const hours = (w.get(id) as ErrandDeal).details.rules?.disputeReplyHours ?? 0;
    expect(hours).toBe(12);
    w.reject(id, { type: "resolve", outcome: "refund" }, admin(), "ILLEGAL_TRANSITION");
    w.reject(id, { type: "resolve", outcome: "split", refund: 1000 }, admin(), "ILLEGAL_TRANSITION");
    w.advance(hours);
    w.do(id, { type: "resolve", outcome: "refund" }, admin());
    expect(w.get(id).status).toBe("refunded");

    const paid = toCheck(w);
    w.do(paid, { type: "dispute", reason: "Done badly" }, c1);
    w.do(paid, { type: "resolve", outcome: "release" }, admin());
    expect(w.get(paid).status).toBe("released");
  });

  it("a safety or fraud case (urgent) refunds or splits at once, only for Ops, and the event says so", () => {
    const w = new World();
    const id = toCheck(w);
    w.do(id, { type: "dispute", reason: "Helper threatened me" }, c1);
    w.reject(id, { type: "resolve", outcome: "refund", urgent: true }, c1, "FORBIDDEN");
    w.reject(id, { type: "resolve", outcome: "refund", urgent: true }, h1, "FORBIDDEN");
    const t = w.do(id, { type: "resolve", outcome: "refund", urgent: true }, admin());
    expect(w.get(id).status).toBe("refunded");
    expect(w.get(id).heldAmount).toBe(0);
    expect(t.events.find((e) => e.code === "dispute_resolved")?.data).toMatchObject({ outcome: "refund", urgent: 1 });
    expect(w.bal(ext("c1"))).toBe(0); // everything back to the customer

    // a split: the helper gets exactly 1,000₮ less than on a plain release, and nothing stays held
    const released = toCheck(w);
    w.do(released, { type: "dispute", reason: "Done badly" }, c1);
    const before = w.bal(payable("h1"));
    w.do(released, { type: "resolve", outcome: "release" }, admin());
    const fullPay = w.bal(payable("h1")) - before;
    const split = toCheck(w);
    w.do(split, { type: "dispute", reason: "Fake receipt" }, c1);
    const mid = w.bal(payable("h1"));
    w.do(split, { type: "resolve", outcome: "split", refund: 1000, urgent: true }, admin());
    expect(w.get(split).status).toBe("released");
    expect(w.get(split).heldAmount).toBe(0);
    expect(w.bal(payable("h1")) - mid).toBe(fullPay - 1000);
  });

  it("urgent is recorded only when the reply window was really skipped", () => {
    const w = new World();
    const id = toCheck(w);
    w.do(id, { type: "dispute", reason: "Task not done" }, c1);
    w.do(id, { type: "dispute_reply", note: "I did it, see the photos" }, h1);
    const t = w.do(id, { type: "resolve", outcome: "refund", urgent: true }, admin());
    expect(t.events.find((e) => e.code === "dispute_resolved")?.data).not.toHaveProperty("urgent");
  });

  it("only the assigned helper replies, once, with a real note", () => {
    const w = new World();
    const id = toCheck(w);
    w.reject(id, { type: "dispute_reply", note: "Too early" }, h1, "ILLEGAL_TRANSITION"); // not disputed yet
    w.do(id, { type: "dispute", reason: "Task not done" }, c1);
    w.reject(id, { type: "dispute_reply", note: "Not my task" }, c1, "FORBIDDEN");
    w.reject(id, { type: "dispute_reply", note: "ok" }, h1, "INVALID_INPUT");
    const t = w.do(id, { type: "dispute_reply", note: "Shop was out of skim milk, I asked in chat" }, h1);
    expect(t.events.map((e) => e.code)).toEqual(["dispute_replied"]);
    expect(w.get(id).dispute).toMatchObject({ reply: "Shop was out of skim milk, I asked in chat", replyAt: w.now });
    w.reject(id, { type: "dispute_reply", note: "Another go at it" }, h1, "ILLEGAL_TRANSITION");
  });

  it("a split refunds part of the helper's fee: items still repaid, unspent budget back, our fee kept, ledger balanced", () => {
    const w = new World();
    const id = toCheck(w, { receipt: 38000 });
    w.do(id, { type: "dispute", reason: "Done badly" }, c1);
    w.do(id, { type: "dispute_reply", note: "One item was swapped, I told them" }, h1);
    const before = w.get(id) as ErrandDeal;
    const s = errandSplit({
      fee: before.fee,
      itemBudget: before.itemBudget,
      receipt: 38000,
      serviceFee: before.serviceFee,
      commissionBps: before.commissionBps,
    });
    const t = w.do(id, { type: "resolve", outcome: "split", refund: 3000 }, admin());
    expect(w.get(id).status).toBe("released");
    expect(w.get(id).heldAmount).toBe(0);
    expect(w.bal(payable("h1"))).toBe(s.helperFeeNet - 3000 + 38000);
    expect(w.bal(ext("c1"))).toBe(-(s.held - s.refund - 3000));
    expect(w.bal("platform")).toBe(s.platform);
    expect(w.get(id).dispute).toMatchObject({ outcome: "split", refundAmount: 3000 });
    expect(t.events.map((e) => e.code)).toEqual(expect.arrayContaining(["released", "dispute_resolved"]));
  });

  it("a split must leave something on both sides (0 is a release, the whole fee is a refund)", () => {
    const w = new World();
    const id = toCheck(w);
    w.do(id, { type: "dispute", reason: "Done badly" }, c1);
    w.do(id, { type: "dispute_reply", note: "It was done as agreed" }, h1);
    const d = w.get(id) as ErrandDeal;
    const net = errandSplit({
      fee: d.fee,
      itemBudget: d.itemBudget,
      receipt: d.receiptAmount,
      serviceFee: d.serviceFee,
      commissionBps: d.commissionBps,
    }).helperFeeNet;
    for (const refund of [0, -1, net, net + 1, 1.5]) w.reject(id, { type: "resolve", outcome: "split", refund }, admin(), "INVALID_INPUT");
    w.reject(id, { type: "resolve", outcome: "split" }, admin(), "INVALID_INPUT");
    w.do(id, { type: "resolve", outcome: "split", refund: net - 1 }, admin());
    expect(w.bal(payable("h1"))).toBe(1 + (w.get(id) as ErrandDeal).receiptAmount!);
  });

  it("tasks posted before the reply window let Ops decide at once", () => {
    const w = new World();
    const id = toCheck(w);
    delete (w.get(id) as ErrandDeal).details.rules?.disputeReplyHours;
    w.do(id, { type: "dispute", reason: "Task not done" }, c1);
    w.do(id, { type: "resolve", outcome: "refund" }, admin());
    expect(w.get(id).status).toBe("refunded");
  });
});

describe("purity", () => {
  it("never mutates the input deal and bumps version once per transition", () => {
    const w = new World();
    const id = w.post();
    const before = w.get(id);
    const snapshot = structuredClone(before);
    const t = apply(before, { type: "accept" }, { now: T0, actor: h1 });
    expect(before).toEqual(snapshot);
    expect(t.deal.version).toBe(before.version + 1);
  });
});
