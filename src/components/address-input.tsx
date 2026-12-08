"use client";

import { Bookmark, BriefcaseBusiness, Check, ChevronDown, Clock3, House, Map as MapIcon, MapPin, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useT } from "@/i18n/client";
import type { PlaceResult } from "@/lib/geocode";
import { PinMap, UB_CENTER, type Pin, type PinKind } from "./pin-map";
import { PlaceResults, usePlaceSearch } from "./place-search";
import { btn } from "./ui";

export interface AddressChoice {
  id: string;
  label: string;
  address: string;
  kind: "home" | "work" | "other" | "recent";
}
const icons = { home: House, work: BriefcaseBusiness, other: Bookmark, recent: Clock3 };

/** "Name, detail" for a found place, kept within the address field's length. */
const placeText = (r: PlaceResult) => (r.detail ? `${r.name}, ${r.detail}` : r.name).slice(0, 200);

/**
 * One place of a task: its text, saved places and its map pin stay together (2026-12-08 rework).
 * Typing searches places as you go; picking one fills the text AND drops the pin, so most people
 * never open the map. The map opens on request to fine-tune: moving it sets the pin at once (no
 * separate confirm). Google results are the exception: Google's terms don't let us store its
 * position, so the map opens there and the person confirms the spot themselves.
 */
export function AddressInput({
  label,
  hint,
  placeholder,
  value,
  pin,
  kind = "drop",
  other,
  optional = false,
  rail = false,
  choices,
  onChange,
  onChoose,
  onPinChange,
  onPlace,
  onRemove,
  removeLabel,
}: {
  label: string;
  hint: string;
  placeholder: string;
  value: string;
  pin: Pin | null;
  kind?: PinKind;
  other?: (Pin & { kind: PinKind }) | null;
  optional?: boolean;
  /** inside a RouteStops card: no card of its own, and the stop icon comes from the route line */
  rail?: boolean;
  choices: AddressChoice[];
  onChange: (value: string) => void;
  onChoose: (choice: AddressChoice) => void;
  onPinChange: (pin: Pin | null) => void;
  /** A found place: its text and (unless it came from Google) its pin, set together. */
  onPlace: (address: string, pin: Pin | null) => void;
  /** A stop can be taken off the route. */
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const t = useT();
  const id = useId();
  const [focused, setFocused] = useState(false);
  const [allChoices, setAllChoices] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  /** Google pick: the map opens there and waits for the person to confirm the spot. */
  const [googleAt, setGoogleAt] = useState<Pin | null>(null);
  const center = useRef<Pin | null>(null);
  const box = useRef<HTMLElement>(null);
  const search = usePlaceSearch(focused ? value : "", () => pin ?? other ?? UB_CENTER);

  // close the suggestions when tapping elsewhere
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setFocused(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const query = value.trim().toLocaleLowerCase();
  const quick = choices.filter((c) => c.address.trim() !== value.trim()).slice(0, 3);
  const matches = choices.filter((a) => allChoices || !query || `${a.label} ${a.address}`.toLocaleLowerCase().includes(query));
  const searching = focused && !allChoices && query.length >= 3;
  // the saved list: on request, or the saved places matching what is typed
  const savedOpen = focused && matches.length > 0 && (allChoices || query.length > 0);

  const pick = async (r: PlaceResult) => {
    setFocused(false);
    const at = await search.resolve(r);
    if (!at) return;
    if (r.source === "google") {
      // Google's position only moves the map; the pin is where the person confirms it
      onPlace(placeText(r), null);
      setGoogleAt({ lat: at.lat, lng: at.lng });
      setMapOpen(true);
    } else {
      onPlace(placeText(r), { lat: Math.round(at.lat * 1e6) / 1e6, lng: Math.round(at.lng * 1e6) / 1e6 });
      setGoogleAt(null);
    }
  };

  return (
    <section ref={box} className={rail ? "" : "rounded-card bg-bg p-4 shadow-card"} aria-labelledby={`${id}-label`}>
      <div className={`mb-2 flex items-center gap-2 ${rail ? "min-h-8" : ""}`}>
        {!rail && (
          <span
            aria-hidden
            className={`flex h-7 w-7 items-center justify-center rounded-full ${kind === "pickup" ? "bg-ink text-white" : "bg-brand-bg text-brand-ink"}`}
          >
            <MapPin size={15} />
          </span>
        )}
        <label id={`${id}-label`} htmlFor={`${id}-address`} className="flex-1 text-lead font-bold">
          {label}
        </label>
        {optional && <span className="text-caption text-ink-2">{t("addressEntry.optional")}</span>}
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={removeLabel}
            className="-mr-2 flex h-11 w-11 items-center justify-center text-ink-2"
          >
            <X aria-hidden size={18} />
          </button>
        )}
      </div>
      <div className="relative">
        <Search aria-hidden size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
        <input
          id={`${id}-address`}
          type="text"
          autoComplete="off"
          enterKeyHint="search"
          value={value}
          maxLength={200}
          placeholder={placeholder}
          aria-describedby={`${id}-hint`}
          onFocus={() => {
            setFocused(true);
            setAllChoices(false);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            search.reset();
            setFocused(true);
            setAllChoices(false);
            setGoogleAt(null);
          }}
          className="min-h-12 w-full min-w-0 rounded-input border border-line bg-canvas/60 pl-10 pr-3 text-lead outline-none placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/15"
        />
      </div>
      {/* places found as you type: a pick fills the text and drops the pin */}
      {searching && (
        <PlaceResults
          results={search.results}
          state={search.state}
          google={search.google}
          onPick={(r) => void pick(r)}
          onGoogle={search.canGoogle ? search.searchGoogle : undefined}
          className="mt-1.5 max-h-64 overflow-y-auto rounded-input border border-line bg-bg py-1"
        />
      )}
      {/* saved and recent places as one-tap chips (PleaseHelp-style); the full list stays under "Saved" */}
      {!searching && quick.length > 0 && (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
          {quick.map((choice) => {
            const Icon = icons[choice.kind];
            return (
              <button
                key={choice.id}
                type="button"
                onClick={() => {
                  setGoogleAt(null);
                  onChoose(choice);
                  setFocused(false);
                }}
                className="press inline-flex min-h-11 max-w-[14rem] flex-none items-center gap-1.5 rounded-full border border-line bg-bg px-3 text-small font-medium"
              >
                <Icon aria-hidden size={15} className="flex-none text-brand-ink" />
                <span className="truncate">{choice.label}</span>
              </button>
            );
          })}
        </div>
      )}
      <p id={`${id}-hint`} className="mt-2 text-meta leading-relaxed text-ink-2">
        {hint}
      </p>
      {savedOpen && (
        <div id={`${id}-choices`} className="mt-1 border-t border-line pt-2">
          <div className="flex items-center justify-between text-caption font-semibold text-ink-2">
            {t("addressEntry.saved")}
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={() => setFocused(false)}
              className="flex h-11 w-11 items-center justify-center"
            >
              <X size={16} />
            </button>
          </div>
          <ul className="max-h-56 overflow-y-auto">
            {matches.map((choice) => {
              const Icon = icons[choice.kind];
              return (
                <li key={choice.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setGoogleAt(null);
                      onChoose(choice);
                      setFocused(false);
                    }}
                    className="flex min-h-14 w-full items-center gap-3 rounded-input px-2 py-2.5 text-left hover:bg-fill focus-visible:bg-fill"
                  >
                    <Icon aria-hidden size={18} className="flex-none text-ink-2" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-small font-semibold">{choice.label}</span>
                      {choice.label !== choice.address && <span className="block truncate text-meta text-ink-2">{choice.address}</span>}
                    </span>
                    {choice.address === value && <Check aria-hidden size={16} className="flex-none text-brand-ink" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {/* the pin: a status line, the saved list and the map one tap away */}
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        {pin ? (
          <span className="flex min-h-11 items-center gap-1 text-meta font-medium text-held">
            <Check aria-hidden size={15} />
            {t("addressEntry.pinConfirmed")}
          </span>
        ) : null}
        <button
          type="button"
          aria-expanded={mapOpen}
          onClick={() => setMapOpen(!mapOpen)}
          className="flex min-h-11 items-center gap-1.5 text-meta font-semibold text-brand-ink"
        >
          <MapIcon aria-hidden size={15} />
          {mapOpen ? t("addressEntry.mapClose") : pin ? t("addressEntry.pinAdjust") : t("addressEntry.addPin")}
        </button>
        {choices.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setFocused(!(focused && allChoices));
              setAllChoices(true);
            }}
            aria-label={t("addressEntry.saved")}
            aria-expanded={savedOpen}
            className="flex min-h-11 items-center gap-1.5 text-meta font-medium text-ink-2"
          >
            <Bookmark aria-hidden size={15} />
            {t("addressEntry.savedShort")}
            <ChevronDown aria-hidden size={14} />
          </button>
        )}
      </div>
      {mapOpen && (
        <div className="mt-1 space-y-2">
          <PinMap
            value={googleAt ? null : pin}
            kind={kind}
            other={other}
            start={googleAt ?? pin ?? other}
            search={false}
            onChange={(p, source) => {
              center.current = p;
              // moving the map is the choice itself; a move made by the app waits for the person
              if (source === "user") {
                setGoogleAt(null);
                onPinChange(p);
              }
            }}
            height={220}
          />
          <p className="text-meta text-ink-2">{t("addressEntry.pinHelp")}</p>
          {googleAt && (
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                onPinChange(center.current ?? googleAt);
                setGoogleAt(null);
              }}
            >
              {t("addressEntry.usePin")}
            </button>
          )}
          {pin && (
            <button type="button" onClick={() => onPinChange(null)} className="min-h-11 text-meta text-ink-2 underline underline-offset-2">
              {t("addressEntry.clearPin")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
