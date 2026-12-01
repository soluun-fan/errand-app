/**
 * Place search for the pin picker (2026-11-24, key-free): Photon by komoot, an OpenStreetMap-based
 * search service. Limited to Mongolia. Sent: the typed text and, since 2026-11-30, the area the map
 * is showing rounded to ~1 km (owner's choice) — never the exact pin or the phone's GPS position.
 * Photon's own location bias is weak (the city centre wins on name matches), so we ask for a wide
 * batch and re-sort it ourselves: same-name places nearest-first (`rankNear`).
 */
import { expandShorthand, queryVariants } from "@/lib/place-query";

export const PHOTON_URL = "https://photon.komoot.io/api/";
/** Mongolia's bounding box (west, south, east, north). */
export const MONGOLIA_BBOX = [87.7, 41.5, 119.95, 52.2] as const;
const UB = { lat: 47.9186, lng: 106.9177 };
/** How many candidates to fetch before re-sorting, and how many to show. */
const FETCH = 30;
const SHOW = 6;

export interface LatLng {
  lat: number;
  lng: number;
}

/** Rounds to 0.01° (~1.1 km north–south, ~0.75 km east–west in UB) so the exact spot never leaves the phone. */
export function coarse(p: LatLng): LatLng {
  return { lat: Math.round(p.lat * 100) / 100, lng: Math.round(p.lng * 100) / 100 };
}

export interface PlaceResult {
  id: string;
  /** What the place is called (a shop, a building, a street). */
  name: string;
  /** Where it is: street, district, city — whatever is known. */
  detail: string;
  lat: number;
  lng: number;
  /** Set for Google results: they only move the map; the pin saved is where the person leaves it. */
  source?: "google";
}

interface PhotonFeature {
  geometry?: { type?: string; coordinates?: [number, number] };
  properties?: Record<string, string | number | undefined>;
}

/** OSM names often carry the traditional script too, and some say "Улан-Батор" (Russian): tidy both. */
const RENAME: Record<string, string> = { "Улан-Батор": "Улаанбаатар" };
export function tidy(s: unknown): string {
  const t = String(s ?? "")
    .replace(/[\u1800-\u18AF\u202F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return RENAME[t] ?? t;
}

/** Turns Photon's answer into short, deduplicated results. Pure, so it is unit-tested. */
export function parsePhoton(body: unknown): PlaceResult[] {
  const features = (body as { features?: PhotonFeature[] })?.features ?? [];
  const out: PlaceResult[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    const c = f.geometry?.coordinates;
    const p = f.properties ?? {};
    if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const [lng, lat] = c;
    if (lng < MONGOLIA_BBOX[0] || lng > MONGOLIA_BBOX[2] || lat < MONGOLIA_BBOX[1] || lat > MONGOLIA_BBOX[3]) continue;
    const street = tidy([p.street, p.housenumber].filter(Boolean).join(" "));
    const name = tidy(p.name) || street;
    if (!name) continue;
    const detail = [p.name ? street : "", p.district, p.locality, p.city ?? p.county, p.state]
      .map(tidy)
      .filter((x, i, all) => x && x !== name && all.indexOf(x) === i)
      .slice(0, 3)
      .join(", ");
    const key = `${name}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: `${p.osm_type ?? "x"}${p.osm_id ?? out.length}`, name, detail, lat, lng });
  }
  return out;
}

/** Rough distance in km (equirectangular — plenty for sorting within a country). */
function km(a: LatLng, b: LatLng): number {
  const x = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(x, b.lat - a.lat) * 111.32;
}

/**
 * Keeps Photon's order between different names (it knows which name matches the text best) but puts
 * places with the same name nearest-first, so "CU" lists the CU around the corner, not the city
 * centre's. Groups are ordered by their first appearance. Pure, so it is unit-tested.
 */
export function rankNear(results: PlaceResult[], near: LatLng): PlaceResult[] {
  const groups = new Map<string, PlaceResult[]>();
  for (const r of results) {
    const key = r.name.toLocaleLowerCase();
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  return [...groups.values()].flatMap((g) => g.sort((a, b) => km(near, a) - km(near, b)));
}

async function photon(q: string, at: LatLng, locale: "mn" | "en", signal?: AbortSignal): Promise<PlaceResult[]> {
  const url = new URL(PHOTON_URL);
  url.searchParams.set("q", q);
  url.searchParams.set("limit", String(FETCH));
  url.searchParams.set("lat", String(at.lat));
  url.searchParams.set("lon", String(at.lng));
  url.searchParams.set("zoom", "14");
  // Without `lang`, Photon answers in the browser's language, so an English-language phone got
  // "Peace Avenue" in the Mongolian app. "default" = the local (Mongolian) names.
  url.searchParams.set("lang", locale === "en" ? "en" : "default");
  url.searchParams.set("bbox", MONGOLIA_BBOX.join(","));
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`search ${res.status}`);
  return parsePhoton(await res.json());
}

/** Places from several searches, first search first, without the same place twice. */
export function mergeResults(lists: PlaceResult[][]): PlaceResult[] {
  const seen = new Set<string>();
  return lists.flat().filter((r) => {
    const key = `${r.name.toLocaleLowerCase()}|${r.lat.toFixed(4)}|${r.lng.toFixed(4)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Fewer than this many places → also try other ways of writing the text (`queryVariants`). */
const RETRY_BELOW = 3;

/**
 * Search places by text (3+ characters), ranked around `near` (the map's centre; coarsened here)
 * or central UB when unknown, with addresses in the app's language. When little is found, the
 * text is tried again written another way ("nomin" → "номин", "13 хор" → "13-р хороолол";
 * at most two extra searches). Throws on network errors of the first search only.
 */
export async function searchPlaces(query: string, signal?: AbortSignal, near?: LatLng, locale: "mn" | "en" = "mn"): Promise<PlaceResult[]> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 100);
  if (q.length < 3) return [];
  const at = near && Number.isFinite(near.lat) && Number.isFinite(near.lng) ? coarse(near) : UB;
  // clear shorthand ("13 хор") means the full words: search those first
  const full = expandShorthand(q);
  const main = full !== q.toLocaleLowerCase() ? full : q;
  const first = await photon(main, at, locale, signal);
  if (first.length >= RETRY_BELOW) return rankNear(first, at).slice(0, SHOW);
  const others = queryVariants(q).filter((v) => v !== main);
  const more = await Promise.all(others.map((v) => photon(v, at, locale, signal).catch(() => [])));
  return rankNear(mergeResults([first, ...more]), at).slice(0, SHOW);
}
