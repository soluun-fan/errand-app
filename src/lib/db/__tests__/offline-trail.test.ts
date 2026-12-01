import { type PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { applyTransitionArgs, insertDealArgs } from "@/lib/db/mapping";
import { amountDue, apply, createErrand, type Command, type ErrandDeal, type Transition, type UserActor } from "@/lib/engine";
import { as, createTestDb, loadDeal, rpc, sqlError } from "./pg";

/** Migration 20261201020000: positions sent late, and sharing your own number. */
const customerId = "00000000-0000-4000-8000-0000000000e1";
const helperId = "00000000-0000-4000-8000-0000000000e2";
const otherHelper = "00000000-0000-4000-8000-0000000000e3";
const helper: UserActor = { kind: "user", id: helperId, role: "helper", helperApproved: true, categories: ["shop"] };
const customer: UserActor = { kind: "user", id: customerId, role: "customer" };
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
  for (const [i, id] of [customerId, helperId, otherHelper].entries())
    await db.query("insert into auth.users (id, phone) values ($1, $2)", [id, `9922200${i}`]);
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
const trail = (helper: string, points: { lat: number; lng: number; at: string }[]) =>
  as(db, "service_role", null, (tx) => rpc(tx, "record_job_trail", { p_helper: helper, p_points: points }));
const count = async (id: string) =>
  (await db.query<{ n: number }>("select count(*)::int as n from public.job_location_points where deal_id = $1 and sent_late", [id]))
    .rows[0].n;

it("late points are kept only from when sharing began, one per 20 seconds, only for this helper's job", async () => {
  const t0 = Date.now() - 30 * 60_000;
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
  let d = await step(await persist(null, t, t0), { type: "accept" }, helper, t0);
  d = await step(d, { type: "confirm_payment", providerRef: `p-${d.id}`, amount: amountDue(d) }, { kind: "provider" }, t0 + 1000);
  const enRoute = Date.now() - 10 * 60_000;
  d = await step(d, { type: "on_my_way" }, helper, enRoute);
  await db.query("update public.deals set en_route_at = $2 where id = $1", [d.id, new Date(enRoute).toISOString()]);
  await db.query("insert into public.job_locations (deal_id, helper_id) values ($1, $2) on conflict do nothing", [d.id, helperId]);
  const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const n = await trail(helperId, [
    { lat: 47.9, lng: 106.9, at: at(20 * 60_000) }, // before "On my way": never stored
    { lat: 47.9, lng: 106.9, at: at(5 * 60_000) },
    { lat: 47.91, lng: 106.9, at: at(5 * 60_000 - 5_000) }, // 5 s later: too close
    { lat: 47.92, lng: 106.9, at: at(4 * 60_000) },
    { lat: 47.93, lng: 106.9, at: new Date(Date.now() + 10 * 60_000).toISOString() }, // future
  ]);
  expect(n).toBe(2);
  expect(await count(d.id)).toBe(2);
  expect(await trail(otherHelper, [{ lat: 47.9, lng: 106.9, at: at(60_000) }])).toBe(0); // not their job
  expect(
    (await sqlError(as(db, "authenticated", helperId, (tx) => rpc(tx, "record_job_trail", { p_helper: helperId, p_points: [] })))).message,
  ).toMatch(/permission denied/);
});

it("shared numbers are server-only", async () => {
  const seen = await sqlError(as(db, "authenticated", customerId, (tx) => tx.query("select * from public.contact_shares")));
  expect(seen.message).toMatch(/permission denied/);
});
