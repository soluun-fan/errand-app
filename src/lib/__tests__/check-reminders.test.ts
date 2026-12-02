import { beforeEach, expect, it, vi } from "vitest";
import { createErrand, type ErrandDeal } from "@/lib/engine";
import { dealToRow } from "@/lib/db/mapping";

const m = vi.hoisted(() => ({ rows: [] as unknown[], reminded: new Set<string>(), notify: vi.fn(), remindMinutes: 60 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/push", () => ({ notify: m.notify }));
vi.mock("@/lib/rules", () => ({ getRules: async () => ({ checkRemindMinutes: m.remindMinutes }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "deals") {
        const q = {
          select: () => q,
          eq: () => q,
          gt: () => q,
          lte: () => q,
          order: () => q,
          limit: () => q,
          returns: () => q,
          throwOnError: async () => ({ data: m.rows }),
        };
        return q;
      }
      // deal_reminders: an upsert that ignores duplicates returns only new rows
      return {
        upsert: (row: { deal_id: string; kind: string }) => ({
          select: async () => {
            const key = `${row.deal_id}|${row.kind}`;
            if (m.reminded.has(key)) return { data: [] };
            m.reminded.add(key);
            return { data: [{ kind: row.kind }] };
          },
        }),
      };
    },
  }),
}));
import { remindCheckEnding } from "../check-reminders";

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 2, 4, 0);

function inCheck(checkUntil: number, checkHours = 3): ErrandDeal {
  const d = createErrand(
    { id: "R1", title: "Bread", description: "d", category: "shop", mode: "now", address: "a", itemBudget: 0, fee: 6000, customerId: "c1" },
    { now: T0, actor: { kind: "user", id: "c1", role: "customer" } },
  ).deal;
  return { ...d, status: "check", helperId: "h1", checkHours, checkUntil };
}

beforeEach(() => {
  m.rows = [];
  m.reminded.clear();
  m.notify.mockReset().mockResolvedValue(undefined);
  m.remindMinutes = 60;
});

it("pushes the customer once, with the clock time, before the task confirms itself", async () => {
  const now = T0 + 2 * H + 5 * 60_000; // 55 minutes left of a 3-hour window
  m.rows = [dealToRow(inCheck(T0 + 3 * H))];
  expect(await remindCheckEnding(now)).toBe(1);
  expect(m.notify).toHaveBeenCalledWith(["c1"], expect.objectContaining({ title: "push.checkEndingTitle", url: "/tasks/R1" }));
  expect(await remindCheckEnding(now + 60_000)).toBe(0); // the next tick: already reminded
  expect(m.notify).toHaveBeenCalledOnce();
});

it("stays quiet when the window only just opened (the done push is enough) or Ops turned it off", async () => {
  m.rows = [dealToRow(inCheck(T0 + H, 1))]; // a 1-hour window, 5 minutes in
  expect(await remindCheckEnding(T0 + 5 * 60_000)).toBe(0);
  m.remindMinutes = 0;
  m.rows = [dealToRow(inCheck(T0 + 3 * H))];
  expect(await remindCheckEnding(T0 + 2 * H + 5 * 60_000)).toBe(0);
  expect(m.notify).not.toHaveBeenCalled();
});
