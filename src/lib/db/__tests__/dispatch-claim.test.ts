import { type PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { insertDealArgs } from "@/lib/db/mapping";
import { createErrand } from "@/lib/engine";
import { as, createTestDb, rpc, sqlError } from "./pg";

/** Migration 20261202050000: each dispatch wave is claimed once, so parallel runs never push twice. */
const customerId = "00000000-0000-4000-8000-0000000000d1";
const dealId = "00000000-0000-4000-8000-0000000000d9";
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
  await db.query("insert into auth.users (id, phone) values ($1, '99333000')", [customerId]);
  const t = createErrand(
    {
      id: dealId,
      title: "Bread",
      description: "Atar bread",
      category: "shop",
      mode: "now",
      address: "a",
      itemBudget: 0,
      fee: 6000,
      customerId,
    },
    { now: Date.UTC(2026, 11, 2, 4), actor: { kind: "user", id: customerId, role: "customer" } },
  );
  await as(db, "service_role", null, (tx) => rpc(tx, "insert_deal", insertDealArgs(t)));
});
afterAll(async () => {
  await db?.close();
});

const claim = (expected: number, next: number, added: number, role: "service_role" | "authenticated" = "service_role"): Promise<boolean> =>
  as(db, role, role === "service_role" ? null : customerId, (tx) =>
    tx.query<{ v: boolean }>("select public.claim_dispatch_wave($1::uuid, $2, $3, now(), $4) as v", [dealId, expected, next, added]),
  ).then((r) => (r as { rows: { v: boolean }[] }).rows[0].v);
const state = async () =>
  (await db.query<{ wave: number; notified: number }>("select wave, notified from public.dispatch_state where deal_id = $1", [dealId]))
    .rows[0];

it("two runs that read the same wave: only the first claims it", async () => {
  expect(await claim(-1, 0, 3)).toBe(true);
  expect(await claim(-1, 0, 3)).toBe(false); // a parallel run that also saw no row
  expect(await state()).toEqual({ wave: 0, notified: 3 });
  expect(await claim(0, 1, 2)).toBe(true);
  expect(await claim(0, 1, 2)).toBe(false); // the loser stops: no offers, no pushes
  expect(await state()).toEqual({ wave: 1, notified: 5 });
});

it("refuses going backwards, and is not callable from the app", async () => {
  expect((await sqlError(claim(1, 1, 0))).message).toMatch(/bad wave claim/);
  expect((await sqlError(claim(1, 2, 0, "authenticated"))).message).toMatch(/permission denied/);
});
