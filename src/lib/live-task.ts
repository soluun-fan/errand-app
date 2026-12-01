import "server-only";
import { cache } from "react";
import { dealFromRow, type DealRow } from "@/lib/db/mapping";
import { arriveBy, type ErrandDeal } from "@/lib/engine";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicProfiles } from "@/lib/deals/queries";
import { unreadCount } from "@/lib/chat";
import { callParty, callsEnabled } from "@/lib/calls";
import { customerJobLocation } from "@/lib/job-location";
import type { JobLocation } from "@/lib/location-rules";
import { LIVE_STATUSES, liveLine, pickLive, type LiveLine } from "@/lib/live-task-rules";

export type LiveRole = "customer" | "helper";

export interface LiveTask {
  deal: ErrandDeal;
  role: LiveRole;
  /** The task screen for this side. */
  href: string;
  /** The other person: the helper's name for the customer, the customer's for the helper. */
  otherName: string;
  line: LiveLine;
  arriveBy: number | null;
}

/**
 * The viewer's live task on this side, if any: one small query, run on every tab screen for the
 * "back to your task" bar. Cached per request, since the tabs layout and Home / Jobs both ask.
 */
export const liveTaskFor = cache(async function liveTaskFor(viewerId: string, role: LiveRole): Promise<LiveTask | null> {
  const now = Date.now();
  const { data, error } = await createAdminClient()
    .from("deals")
    .select("*")
    .eq("type", "errand")
    .eq(role === "customer" ? "customer_id" : "helper_id", viewerId)
    .in("status", LIVE_STATUSES)
    .order("created_at", { ascending: false })
    .limit(10)
    .returns<DealRow[]>();
  if (error) throw new Error(error.message);
  const deal = pickLive((data ?? []).map((r) => dealFromRow(r) as ErrandDeal));
  if (!deal) return null;
  const otherId = role === "customer" ? deal.helperId : deal.customerId;
  const other = (await publicProfiles([otherId])).get(otherId ?? "");
  return {
    deal,
    role,
    href: role === "customer" ? `/tasks/${deal.id}` : `/jobs/${deal.id}`,
    otherName: other?.name?.split(" ")[0] ?? "",
    line: liveLine(deal, now),
    arriveBy: arriveBy(deal),
  };
});

/** The extra the big panel on Home / Jobs shows: unread chat, whether a call is possible, the helper's dot. */
export async function livePanelExtras(
  live: LiveTask,
  viewerId: string,
): Promise<{ unread: number; canCall: boolean; tracking: JobLocation | null }> {
  const { deal } = live;
  const [unread, tracking] = await Promise.all([
    deal.helperId ? unreadCount(deal.id, deal.helperId, viewerId) : Promise.resolve(0),
    live.role === "customer" ? customerJobLocation(deal.id, viewerId).catch(() => null) : Promise.resolve(null),
  ]);
  return { unread, canCall: callsEnabled() && callParty(deal, viewerId) !== null, tracking };
}
