import type { NextRequest } from "next/server";
import { googleAutocomplete, googleLocation, googlePlacesKey } from "@/lib/google-places";
import { createClient } from "@/lib/supabase/server";

/**
 * Google place search for the pin picker, off unless GOOGLE_PLACES_KEY is set (lib/google-places.ts).
 * GET                       → { enabled }
 * GET ?q=&s=&lat=&lng=&lang= → { results: [{ id, name, detail }] }   (autocomplete)
 * GET ?id=&s=               → { lat, lng }                          (ends the session)
 * Signed-in users only, so the key can't be spent by strangers.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" };
const SESSION = /^[A-Za-z0-9-]{8,64}$/;

export async function GET(req: NextRequest) {
  const key = googlePlacesKey();
  const p = req.nextUrl.searchParams;
  if (!p.has("q") && !p.has("id")) return Response.json({ enabled: !!key }, { headers: NO_STORE });
  if (!key) return Response.json({ error: "off" }, { status: 404, headers: NO_STORE });

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return Response.json({ error: "auth" }, { status: 401, headers: NO_STORE });

  const session = p.get("s") ?? "";
  if (!SESSION.test(session)) return Response.json({ error: "session" }, { status: 400, headers: NO_STORE });

  try {
    const id = p.get("id");
    if (id) {
      if (id.length > 300) return Response.json({ error: "id" }, { status: 400, headers: NO_STORE });
      const at = await googleLocation(key, id, session);
      if (!at) return Response.json({ error: "none" }, { status: 404, headers: NO_STORE });
      return Response.json(at, { headers: NO_STORE });
    }
    const q = (p.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
    if (q.length < 3) return Response.json({ results: [] }, { headers: NO_STORE });
    const lat = Number(p.get("lat"));
    const lng = Number(p.get("lng"));
    const near = p.has("lat") && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    const lang = p.get("lang") === "en" ? "en" : "mn";
    return Response.json({ results: await googleAutocomplete(key, q, near, session, lang) }, { headers: NO_STORE });
  } catch (e) {
    console.error("[places/google]", (e as Error).message);
    return Response.json({ error: "upstream" }, { status: 502, headers: NO_STORE });
  }
}
