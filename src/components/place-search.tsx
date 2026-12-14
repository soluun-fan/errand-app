"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { searchPlaces, type LatLng, type PlaceResult } from "@/lib/geocode";

/**
 * "Search here" over the pin picker (2026-11-24, Google-Maps-like). Typing 3+ characters lists
 * places from OpenStreetMap; picking one moves the map there, and the person still fine-tunes the
 * pin by moving the map. Results are ranked around where the map is looking (`near`, read when the
 * search runs); only the typed text and that area rounded to ~1 km leave the phone (lib/geocode.ts).
 *
 * 2026-11-30: when the server has a Google key, a last row "Not here? Search on Google" switches the
 * list to Google Places (via /api/places/google, so the key never reaches the phone). Only on that
 * tap, so free search does the everyday work and Google stays inside its free monthly allowance.
 */

/** Asked once per page load: is the Google fallback switched on? */
let googleProbe: Promise<boolean> | null = null;
function googleEnabled(): Promise<boolean> {
  googleProbe ??= fetch("/api/places/google", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { enabled: false }))
    .then((b: { enabled?: boolean }) => b.enabled === true)
    .catch(() => false);
  return googleProbe;
}

async function googleSearch(q: string, session: string, near: LatLng | undefined, lang: string, signal: AbortSignal) {
  const u = new URLSearchParams({ q, s: session, lang });
  if (near) {
    u.set("lat", String(near.lat));
    u.set("lng", String(near.lng));
  }
  const res = await fetch(`/api/places/google?${u}`, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(`google ${res.status}`);
  const body = (await res.json()) as { results?: { id: string; name: string; detail: string }[] };
  // positions come only when one is picked (that call ends Google's billing session)
  return (body.results ?? []).map((r) => ({ ...r, lat: NaN, lng: NaN, source: "google" as const }));
}

export function PlaceSearch({ onPick, near }: { onPick: (p: PlaceResult) => void; near?: () => LatLng | undefined }) {
  const nearRef = useRef(near);
  useEffect(() => {
    nearRef.current = near;
  });
  const t = useT();
  const locale = useLocale();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const [open, setOpen] = useState(false);
  const [canGoogle, setCanGoogle] = useState(false);
  /** Google's session token while the list shows Google results; null = free results. */
  const [session, setSession] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    googleEnabled().then((on) => live && setCanGoogle(on));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 3) return;
    const ctl = new AbortController();
    const timer = window.setTimeout(() => {
      setState("busy");
      const where = nearRef.current?.();
      (session ? googleSearch(text, session, where, locale, ctl.signal) : searchPlaces(text, ctl.signal, where, locale))
        .then((r) => {
          setResults(r);
          setState("idle");
        })
        .catch((e) => {
          if ((e as Error).name !== "AbortError") setState("failed");
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [q, session, locale]);

  // close the list when tapping elsewhere
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const pick = async (r: PlaceResult) => {
    setQ(r.name);
    setOpen(false);
    if (r.source !== "google") return onPick(r);
    const s = session;
    setSession(null); // the session ends with this lookup; a new search starts a new one
    try {
      const res = await fetch(`/api/places/google?${new URLSearchParams({ id: r.id, s: s ?? "" })}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const at = (await res.json()) as LatLng;
      onPick({ ...r, lat: at.lat, lng: at.lng });
    } catch {
      setOpen(true);
      setState("failed");
    }
  };

  const showList = open && q.trim().length >= 3;
  const showGoogleRow = canGoogle && !session && state !== "busy" && results !== null;
  return (
    <div ref={box} className="absolute inset-x-3 top-3 z-20">
      <label className="flex h-11 items-center gap-2 rounded-full bg-white px-4 shadow-[0_2px_6px_rgb(0_0_0/0.2)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-ink">
        <Search size={18} aria-hidden className="flex-none text-ink-2" />
        <input
          id="place-search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setResults(null);
            setState("idle");
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          placeholder={t("map.search")}
          aria-label={t("map.search")}
          autoComplete="off"
          enterKeyHint="search"
          className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-3"
        />
        {q && (
          <button
            type="button"
            aria-label={t("map.searchClear")}
            onClick={() => {
              setQ("");
              setResults(null);
              setSession(null);
            }}
            className="flex h-8 w-8 flex-none items-center justify-center text-ink-2"
          >
            <X size={16} aria-hidden />
          </button>
        )}
      </label>
      {showList && (
        <ul
          role="listbox"
          aria-label={t("map.search")}
          className="mt-1.5 max-h-64 overflow-y-auto rounded-2xl bg-white py-1 shadow-[0_4px_12px_rgb(0_0_0/0.2)]"
        >
          {state === "busy" && !results && <li className="px-4 py-3 text-small text-ink-2">…</li>}
          {state === "failed" && <li className="px-4 py-3 text-small text-ink-2">{t("map.searchFailed")}</li>}
          {state !== "failed" && results?.length === 0 && <li className="px-4 py-3 text-small text-ink-2">{t("map.searchNone")}</li>}
          {results?.map((r) => (
            <li key={r.id} role="option" aria-selected={false}>
              <button
                type="button"
                className="flex w-full flex-col items-start gap-0.5 px-4 py-2.5 text-left hover:bg-fill focus-visible:bg-fill"
                onClick={() => void pick(r)}
              >
                <span className="text-body font-medium text-ink">{r.name}</span>
                {r.detail && <span className="text-meta text-ink-2">{r.detail}</span>}
              </button>
            </li>
          ))}
          {showGoogleRow && (
            <li className="border-t border-line">
              <button
                type="button"
                className="flex w-full items-center gap-2 px-4 py-3 text-left text-small font-medium text-brand hover:bg-fill focus-visible:bg-fill"
                onClick={() => {
                  setResults(null);
                  setState("idle");
                  setSession(crypto.randomUUID());
                }}
              >
                <Search size={16} aria-hidden className="flex-none" />
                {t("map.searchGoogle")}
              </button>
            </li>
          )}
          {session && results !== null && (
            // Google's attribution rule: say clearly that these results come from Google Maps
            <li className="border-t border-line px-4 py-2 text-right text-meta text-ink-2">{t("map.searchGoogleBy")}</li>
          )}
        </ul>
      )}
    </div>
  );
}
