import { type PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { applyTransitionArgs, insertDealArgs } from "@/lib/db/mapping";
import {
  MINUTE_MS,
  amountDue,
  apply,
  arriveBy,
  createErrand,
  type Command,
  type ErrandDeal,
  type Transition,
  type UserActor,
} from "@/lib/engine";
import { as, createTestDb, loadDeal, rpc, sqlError } from "./pg";

/** Migration 20261201010000: fair time — arrive minutes from distance, clock from payment, "come later". */
const customerId = "00000000-0000-4000-8000-0000000000f1";
const helperId = "00000000-0000-4000-8000-0000000000f2";
const helper: UserActor = { kind: "user", id: helperId, role: "helper", helperApproved: true, categories: ["shop"] };
const customer: UserActor = { kind: "user", id: customerId, role: "customer" };
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
  for (const [i, id] of [customerId, helperId].entries())
    await db.query("insert into auth.users (id, phone) values ($1, $2)", [id, `9922100${i}`]);
  await db.query(
    "update public.profiles set role = 'helper', helper_status = 'approved', kyc_level = 3, categories = '{shop}' where id = $1",
    [helperId],
  );
  await db.query(
    "insert into public.payout_accounts (user_id, bank, account_number, holder_name) values ($1, 'Хаан банк', 'MN500005005012345678', 'Test Helper')",
    [helperId],
  );
});
afterAll(async () => {
  await db?.close();
});

async function persist(before: ErrandDeal | null, t: Transition, now: number) {
  await as(db, "service_role", null, (tx) =>
    rpc(tx, before ? "apply_transition" : "insert_deal", before ? applyTransitionArgs(before, t, now) : insertDealArgs(t)),
  );
  return (await loadDeal(db, t.deal.id)) as ErrandDeal;
}
const step = (d: ErrandDeal, cmd: Command, actor: UserActor | { kind: "provider" }, now: number) =>
  persist(d, apply(d, cmd, { now, actor }), now);

it("keeps this helper's arrive minutes, the payment time and the customer's 'come later'", async () => {
  const t0 = Date.now();
  const t = createErrand(
    {
      id: crypto.randomUUID(),
      title: "Buy milk",
      description: "",
      category: "shop",
      mode: "now",
      scheduledAt: null,
      address: "Test",
      customerId,
      fee: 10_000,
      itemBudget: 0,
      invite: null,
    },
    { now: t0, actor: customer },
  );
  let d = await step(await persist(null, t, t0), { type: "accept", arriveKm: 12 }, helper, t0);
  expect(d.arriveMinutes).toBe(55); // 15 getting ready + 12 km × 3 → 51 → 55
  expect(d.arriveFrom).toBeNull(); // not paid yet
  const paidAt = t0 + 8 * MINUTE_MS;
  d = await step(d, { type: "confirm_payment", providerRef: `p-${d.id}`, amount: amountDue(d) }, { kind: "provider" }, paidAt);
  expect(d.arriveFrom).toBe(paidAt);
  d = await step(d, { type: "customer_delay", minutes: 30 }, customer, paidAt + MINUTE_MS);
  expect(d.customerDelayMinutes).toBe(30);
  expect(arriveBy(d)).toBe(paidAt + (55 + 30) * MINUTE_MS);
});

it("an agreed change of the job's length is saved with the price, through payment", async () => {
  const t0 = Date.now() + 60_000;
  const t = createErrand(
    {
      id: crypto.randomUUID(),
      title: "Queue",
      description: "",
      category: "shop",
      mode: "now",
      scheduledAt: null,
      address: "Test",
      customerId,
      fee: 10_000,
      itemBudget: 0,
      invite: null,
    },
    { now: t0, actor: customer },
  );
  let d = await step(await persist(null, t, t0), { type: "accept" }, helper, t0);
  d = await step(d, { type: "confirm_payment", providerRef: `p-${d.id}`, amount: amountDue(d) }, { kind: "provider" }, t0 + 1);
  d = await step(d, { type: "start" }, helper, t0 + 2);
  const from = d.details.minutes;
  d = await step(d, { type: "propose_price", price: d.fee + 3000, minutes: from + 30 }, helper, t0 + 3);
  expect(d.priceChange).toMatchObject({ minutes: from + 30, fromMinutes: from, status: "proposed" }); // survives the round trip
  d = await step(d, { type: "answer_price", accept: true }, customer, t0 + 4);
  d = await step(d, { type: "confirm_price", providerRef: `pc-${d.id}`, amount: 3000 }, { kind: "provider" }, t0 + 5);
  expect(d.details.minutes).toBe(from + 30);
  expect(d.fee).toBe(13_000);
});

it("Ops limits for the new settings are enforced", async () => {
  expect((await sqlError(db.query("update public.platform_rules set arrive_prep_minutes = 500"))).message).toMatch(/check constraint/);
  expect((await sqlError(db.query("update public.platform_rules set arrive_max_minutes = 5"))).message).toMatch(/check constraint/);
  expect((await sqlError(db.query("update public.platform_rules set max_customer_delay_minutes = 999"))).message).toMatch(
    /check constraint/,
  );
  expect((await sqlError(db.query("update public.platform_rules set late_warn_minutes = 90"))).message).toMatch(/check constraint/);
});

it("reminders: once per kind per task, and only the server can see them", async () => {
  const id = (await db.query<{ id: string }>("select id from public.deals limit 1")).rows[0].id;
  await db.query("insert into public.deal_reminders (deal_id, kind) values ($1, 'late_warn:1')", [id]);
  const again = await db.query(
    "insert into public.deal_reminders (deal_id, kind) values ($1, 'late_warn:1') on conflict do nothing returning kind",
    [id],
  );
  expect(again.rows).toEqual([]);
  const seen = await sqlError(as(db, "authenticated", customerId, (tx) => tx.query("select * from public.deal_reminders")));
  expect(seen.message).toMatch(/permission denied/);
});
