/**
 * Map helpers (docs/decisions.md): our maps are MapLibre on open tiles; turn-by-turn directions
 * hand off to Google Maps via its public "Maps URLs" (no API key; opens the Google Maps app on
 * phones). Pure functions — usable on server and client.
 */
export interface LatLng {
  lat: number;
  lng: number;
}

const pt = (p: LatLng) => `${p.lat},${p.lng}`;

/**
 * Google Maps directions from the user's current position (or `origin`, e.g. where the helper is).
 * `via` (e.g. the store to pick up from) becomes a waypoint; text works too — Google geocodes it.
 */
export function googleDirectionsUrl(
  destination: LatLng | string,
  via?: LatLng | string | null | readonly (LatLng | string)[],
  origin?: LatLng | null,
): string {
  const q = new URLSearchParams({
    api: "1",
    destination: typeof destination === "string" ? destination : pt(destination),
    travelmode: "driving",
  });
  // several stops (2026-12-08): Google takes them in order, separated by "|"
  const stops = (Array.isArray(via) ? via : via ? [via] : []) as (LatLng | string)[];
  if (stops.length) q.set("waypoints", stops.map((s) => (typeof s === "string" ? s.replaceAll("|", " ") : pt(s))).join("|"));
  if (origin) q.set("origin", pt(origin)); // otherwise Google starts from the phone's own position
  return `https://www.google.com/maps/dir/?${q}`;
}

/** Google Maps showing one place. */
export function googlePlaceUrl(place: LatLng | string): string {
  const q = new URLSearchParams({ api: "1", query: typeof place === "string" ? place : pt(place) });
  return `https://www.google.com/maps/search/?${q}`;
}

/**
 * Where a helper starts the job: the pickup when it's pinned, else the task pin. "Nearby" for
 * dispatch, the feeds and the job map is measured from here (same rule as the SQL functions).
 */
export function helperStart(d: { pickupLocation?: LatLng | null; location: LatLng | null }): LatLng | null {
  return d.pickupLocation ?? d.location;
}

/** The route's waypoints for directions: the pickup, then each stop — a pin beats its text. */
export function routeWaypoints(d: {
  pickupLocation?: LatLng | null;
  pickupAddress?: string | null;
  details?: { stops?: readonly { address: string; lat: number | null; lng: number | null }[] };
}): (LatLng | string)[] {
  const first = d.pickupLocation ?? d.pickupAddress ?? null;
  const stops = (d.details?.stops ?? []).map((s) => (s.lat !== null && s.lng !== null ? { lat: s.lat, lng: s.lng } : s.address));
  return [...(first ? [first] : []), ...stops];
}

/** Approximate a pin to a ~300 m grid so helpers can't see a home before they're matched. */
export const FUZZ_METERS = 300;
export function fuzz(p: LatLng): LatLng {
  const step = 0.003; // ≈ 330 m north-south, ≈ 220 m east-west at UB's latitude
  const snap = (v: number) => Math.round(Math.round(v / step) * step * 1e6) / 1e6;
  return { lat: snap(p.lat), lng: snap(p.lng) };
}
