import "server-only";
import { dealFromRow, type DealRow } from "@/lib/db/mapping";
import { fmtClock } from "@/lib/format";
import { notify } from "@/lib/push";
import { getRules } from "@/lib/rules";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Remind the customer before a finished task confirms itself (owner, 2026-12-02). The requester is the
 * real check (they call or video the helper), so auto-confirm should follow a real chance to look, not
 * silence. One push per check window, `platform_rules.check_remind_minutes` before it ends (0 = off);
 * skipped when the window is so short the "done" push just went out. Idempotent via `deal_reminders`.
 */
export async function remindCheckEnding(now = Date.now()): Promise<number> {
  const lead = (await getRules()).checkRemindMinutes * 60_000;
  if (lead <= 0) return 0;
  const db = createAdminClient();
  const { data } = await db
    .from("deals")
    .select("*")
    .eq("type", "errand")
    .eq("status", "check")
    .gt("check_until", new Date(now).toISOString())
    .lte("check_until", new Date(now + lead).toISOString())
    .order("check_until")
    .limit(200)
    .returns<DealRow[]>()
    .throwOnError();
  let n = 0;
  for (const row of data ?? []) {
    const d = dealFromRow(row);
    if (d.type !== "errand" || d.checkUntil === null) continue;
    // a window shorter than the lead (+15 min): the "done" push is reminder enough
    const startedAt = d.checkUntil - d.checkHours * 3_600_000;
    if (now - startedAt < 15 * 60_000) continue;
    const { data: fresh } = await db
      .from("deal_reminders")
      .upsert({ deal_id: d.id, kind: `check_ending:${d.checkUntil}` }, { onConflict: "deal_id,kind", ignoreDuplicates: true })
      .select("kind");
    if (!fresh?.length) continue; // already reminded for this window
    await notify([d.customerId], {
      title: "push.checkEndingTitle",
      body: "push.checkEndingBody",
      params: { title: d.title, time: fmtClock(d.checkUntil) },
      url: `/tasks/${d.id}`,
      tag: `task-${d.id}`,
    }).catch(() => undefined);
    n++;
  }
  return n;
}
