/**
 * Offline trail (2026-12-01): while a job's location is shared and the phone has no data, positions
 * wait on the phone and are sent when the connection returns, so the route history stays whole.
 * Pure, shared by the phone (queue) and the server (checks). The database re-checks everything.
 */
export interface TrailPoint {
  lat: number;
  lng: number;
  /** When the phone took it (ms). */
  at: number;
}

/** At most one point per this long (the live trail keeps the same spacing). */
export const TRAIL_SPACING_MS = 20_000;
/** Kept at most this long on the phone, and accepted at most this old. */
export const TRAIL_MAX_AGE_MS = 24 * 3_600_000;
/** At most this many points wait on the phone (≈ 2.8 h at one per 20 s). */
export const TRAIL_MAX_POINTS = 500;

const valid = (p: TrailPoint) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && Number.isFinite(p.at);

/** Adds a point to the waiting queue: spaced out, oldest dropped past the cap or the age limit. */
export function addTrailPoint(queue: readonly TrailPoint[], p: TrailPoint, now = Date.now()): TrailPoint[] {
  const kept = queue.filter((q) => valid(q) && now - q.at <= TRAIL_MAX_AGE_MS);
  if (!valid(p)) return kept;
  const last = kept[kept.length - 1];
  if (last && p.at - last.at < TRAIL_SPACING_MS) return kept;
  return [...kept, p].slice(-TRAIL_MAX_POINTS);
}

/** What the server accepts from a phone: valid, not from the future, not too old, in time order. */
export function cleanTrail(input: unknown, now = Date.now()): TrailPoint[] {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, TRAIL_MAX_POINTS)
    .filter((p): p is TrailPoint => typeof p === "object" && p !== null && valid(p as TrailPoint))
    .filter((p) => p.at <= now + 60_000 && now - p.at <= TRAIL_MAX_AGE_MS)
    .map((p) => ({ lat: p.lat, lng: p.lng, at: p.at }))
    .sort((a, b) => a.at - b.at);
}
