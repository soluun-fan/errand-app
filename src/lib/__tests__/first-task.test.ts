import { beforeEach, expect, it, vi } from "vitest";

/** First task free (2026-11-22), one open at a time (money review 2026-11-30). */
const mocks = vi.hoisted(() => ({ counts: {} as Record<string, { count: number | null; error: { message: string } | null }> }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/deals", () => ({ DbError: class extends Error {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        contains: () => q,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(mocks.counts[table]).then(resolve),
      };
      return q;
    },
  }),
}));

import { isFirstTask } from "../safety";

const set = (payIns: number | null, freeOpen: number | null, error = false) => {
  mocks.counts.ledger_entries = { count: payIns, error: error ? { message: "down" } : null };
  mocks.counts.deals = { count: freeOpen, error: null };
};

beforeEach(() => {
  mocks.counts = {};
});

it("a customer who never paid and has no free task open gets the waiver", async () => {
  set(0, 0);
  await expect(isFirstTask("c")).resolves.toBe(true);
});

it("a second post while the free one is still open pays the normal fee", async () => {
  set(0, 1);
  await expect(isFirstTask("c")).resolves.toBe(false);
});

it("a customer who has paid before never gets it", async () => {
  set(1, 0);
  await expect(isFirstTask("c")).resolves.toBe(false);
});

it("a failed lookup charges the normal fee", async () => {
  set(null, 0, true);
  await expect(isFirstTask("c")).resolves.toBe(false);
  set(0, null);
  await expect(isFirstTask("c")).resolves.toBe(false);
});
