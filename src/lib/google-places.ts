import "server-only";
import { coarse, MONGOLIA_BBOX, type LatLng, type PlaceResult } from "@/lib/geocode";

/**
 * Google Places (New) fallback for the pin picker (2026-11-30). OFF unless GOOGLE_PLACES_KEY is set.
 * The key stays on the server; the browser calls /api/places/google, signed in only.
 *
 * Kept inside Google's Places policies (developers.google.com/maps/documentation/places/web-service/policies):
 * - results are shown with "Google Maps" attribution, apart from the free results;
 * - nothing from Google is stored: we fetch only `location` to move the map, and the saved pin is
 *   the spot the person leaves the map on (lat/lng may be cached 30 days at most; names never);
 * - autocomplete runs in a session that ends with one Place Details call, so typing is not billed
 *   per keystroke. Open question for the owner: Google's service terms on use beside a non-Google map.
 */
const BASE = "https://places.googleapis.com/v1";

export function googlePlacesKey(): string | null {
  const k = process.env.GOOGLE_PLACES_KEY?.trim();
  return k ? k : null;
}

interface Prediction {
  placeId?: string;
  structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } };
  text?: { text?: string };
}

/** Turns Google's autocomplete answer into our results (no position yet). Pure, so it is unit-tested. */
export function parseGoogleAutocomplete(body: unknown): Omit<PlaceResult, "lat" | "lng">[] {
  const list = (body as { suggestions?: { placePrediction?: Prediction }[] })?.suggestions ?? [];
  const out: Omit<PlaceResult, "lat" | "lng">[] = [];
  for (const s of list) {
    const p = s.placePrediction;
    const name = (p?.structuredFormat?.mainText?.text ?? p?.text?.text ?? "").trim();
    if (!p?.placeId || !name) continue;
    out.push({ id: p.placeId, name, detail: (p.structuredFormat?.secondaryText?.text ?? "").trim() });
  }
  return out.slice(0, 6);
}

export async function googleAutocomplete(key: string, q: string, near: LatLng | null, session: string, lang: string) {
  const at = coarse(near ?? { lat: 47.9186, lng: 106.9177 });
  const res = await fetch(`${BASE}/places:autocomplete`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-Goog-Api-Key": key },
    body: JSON.stringify({
      input: q,
      sessionToken: session,
      includedRegionCodes: ["mn"],
      languageCode: lang,
      locationBias: { circle: { center: { latitude: at.lat, longitude: at.lng }, radius: 15000 } },
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`google autocomplete ${res.status}`);
  return parseGoogleAutocomplete(await res.json());
}

/** Only the position (cheapest field), and only inside Mongolia. Ends the billing session. */
export async function googleLocation(key: string, placeId: string, session: string): Promise<LatLng | null> {
  const url = `${BASE}/places/${encodeURIComponent(placeId)}?sessionToken=${encodeURIComponent(session)}`;
  const res = await fetch(url, { headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "location" }, cache: "no-store" });
  if (!res.ok) throw new Error(`google details ${res.status}`);
  const loc = ((await res.json()) as { location?: { latitude?: number; longitude?: number } }).location;
  const lat = Number(loc?.latitude);
  const lng = Number(loc?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lng < MONGOLIA_BBOX[0] || lng > MONGOLIA_BBOX[2] || lat < MONGOLIA_BBOX[1] || lat > MONGOLIA_BBOX[3]) return null;
  return { lat, lng };
}
