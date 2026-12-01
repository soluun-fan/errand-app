import "server-only";
import type { ErrandDeal } from "@/lib/engine";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatMnPhone, normalizeMnPhone } from "@/lib/phone";

/**
 * Sharing your own number for a live job (owner, 2026-12-01): so the two can talk by a normal phone
 * call when data runs out. Opt-in, one's OWN number only, shown to the other person only while the
 * job is matched or in progress. Otherwise phone numbers stay hidden (2026-11-18).
 */
export const SHARE_STATUSES = ["matched", "in_progress"] as const;
export const canShareOn = (d: Pick<ErrandDeal, "status" | "helperId">) =>
  d.helperId !== null && (SHARE_STATUSES as readonly string[]).includes(d.status);

const otherOf = (d: ErrandDeal, me: string) => (me === d.customerId ? d.helperId : me === d.helperId ? d.customerId : null);

export type ShareResult = "ok" | "not_allowed" | "no_phone";

export async function shareMyNumber(d: ErrandDeal, userId: string): Promise<ShareResult> {
  if (!canShareOn(d) || otherOf(d, userId) === null) return "not_allowed";
  const db = createAdminClient();
  const { data } = await db.from("profiles").select("phone").eq("id", userId).maybeSingle<{ phone: string | null }>();
  if (!data?.phone || !normalizeMnPhone(data.phone)) return "no_phone";
  await db
    .from("contact_shares")
    .upsert({ deal_id: d.id, user_id: userId }, { onConflict: "deal_id,user_id", ignoreDuplicates: true })
    .throwOnError();
  return "ok";
}

export async function stopSharing(dealId: string, userId: string): Promise<void> {
  await createAdminClient().from("contact_shares").delete().eq("deal_id", dealId).eq("user_id", userId).throwOnError();
}

export interface ContactShareView {
  /** I've shared mine. */
  mine: boolean;
  /** The other person shared theirs: dial link + display ("8800 0001"). */
  theirs: { tel: string; display: string } | null;
}

/** What the viewer sees on a live job; null when sharing doesn't apply (not a party, not live). */
export async function contactShareFor(d: ErrandDeal, viewerId: string): Promise<ContactShareView | null> {
  const other = otherOf(d, viewerId);
  if (!canShareOn(d) || other === null) return null;
  const db = createAdminClient();
  const { data: rows } = await db.from("contact_shares").select("user_id").eq("deal_id", d.id).returns<{ user_id: string }[]>();
  const sharers = new Set((rows ?? []).map((r) => r.user_id));
  let theirs: ContactShareView["theirs"] = null;
  if (sharers.has(other)) {
    const { data } = await db.from("profiles").select("phone").eq("id", other).maybeSingle<{ phone: string | null }>();
    const tel = data?.phone ? normalizeMnPhone(data.phone) : null;
    if (tel) theirs = { tel, display: formatMnPhone(tel) };
  }
  return { mine: sharers.has(viewerId), theirs };
}
