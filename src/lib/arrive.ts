import "server-only";
import { getPresence } from "@/lib/deals/queries";
import { roadKm, type ErrandDeal } from "@/lib/engine";
import { helperStart } from "@/lib/maps";

/** A position older than this doesn't say where the helper is now (money review: an old far-away position would buy hours). */
const POSITION_MAX_AGE_MS = 15 * 60_000;

/**
 * Fair time (2026-12-01): a helper's road distance to where the job starts, from their last saved
 * position (≤ 15 min old), so their arrive-by includes the trip (`arriveAllowance`). Undefined when unknown (no
 * pin, no recent position): the usual arrive minutes apply — never a guess against the helper.
 */
export async function arriveKmFor(
  helperId: string,
  deal: Pick<ErrandDeal, "pickupLocation" | "location">,
  now = Date.now(),
): Promise<number | undefined> {
  const start = helperStart(deal);
  if (!start) return undefined;
  const p = await getPresence(helperId).catch(() => null);
  if (!p || p.lat === null || p.lng === null || now - p.updatedAt > POSITION_MAX_AGE_MS) return undefined;
  return roadKm({ lat: p.lat, lng: p.lng }, start);
}
