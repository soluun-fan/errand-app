import type { Pin } from "@/components/pin-map";
import type { AddressKind, SavedAddress } from "@/lib/addresses";
import {
  MAX_STOPS,
  MULTI_STOP_CATEGORIES,
  TWO_POINT_CATEGORIES,
  type CategoryId,
  type Lift,
  type RouteStop,
  type TaskConditions,
} from "@/lib/engine";
import { type JobVariety } from "@/lib/engine/job-varieties";
import { toUbLocal } from "@/lib/format";
import type { LucideIcon } from "lucide-react";
import { Briefcase, House, MapPin } from "lucide-react";

/**
 * One decision per screen (redesign; 2026-12-08 audit U1: "where & when" was ~15 decisions on one
 * screen): kind of task → what exactly (with the shopping money) → where → when & how long → review.
 */
export const STEPS = ["type", "what", "where", "when", "review"] as const;
export type StepName = (typeof STEPS)[number];
/**
 * Quick kinds (2026-12-02, owner: shopping, delivery, rubbish): no screen of their own for the time —
 * "now" and the usual length, changeable in one line on the places screen; the extras (kind of job,
 * conditions, photos) behind "More options". The server action is the same.
 */
export const QUICK_KINDS: readonly CategoryId[] = ["shop", "deliver", "trash"];
const QUICK_STEPS: readonly StepName[] = ["type", "what", "where", "review"];
export const stepsFor = (category: CategoryId): readonly StepName[] => (QUICK_KINDS.includes(category) ? QUICK_STEPS : STEPS);
/** The screen showing a full-flow step index (server errors and links use those); a merged step lands on "where". */
export function stepIndex(steps: readonly StepName[], full: number): number {
  const i = steps.indexOf(STEPS[full] ?? "review");
  return i >= 0 ? i : steps.indexOf("where");
}
/** What the helper does when an item is missing; added to the request as one line (shopping). */
export const SUBSTITUTES = ["call", "similar", "skip"] as const;
export type Substitute = (typeof SUBSTITUTES)[number];
export const KM = [1, 3, 5, 10];
/** "About how long?" choices, in minutes. */
export const DURATIONS = [30, 60, 90, 120, 180, 240, 360, 480];

/** "flexible": not urgent — the post stays open for the Ops search window (24 h), offers don't lapse. */
type When = "now" | "today" | "tomorrow" | "pick" | "flexible";
export const KIND_ICON: Record<AddressKind, LucideIcon> = { home: House, work: Briefcase, other: MapPin };

export interface Draft {
  variety?: JobVariety;
  category: CategoryId;
  title: string;
  /** An explicitly chosen title is preserved; otherwise it follows the request message. */
  customTitle?: boolean;
  description: string;
  pickup: string;
  address: string;
  showDetails: boolean;
  entrance: string;
  floor: string;
  unit: string;
  lift: Lift | null;
  /** Carry: can the helper park near the entrance? */
  parking?: Lift | null;
  /** The job can be done without meeting (leave at the door, with the guard…). */
  contactless?: boolean;
  note: string;
  km: number;
  when: When;
  time: string;
  date: string;
  carryByHelper: boolean;
  heavy: boolean;
  roundTrip: boolean;
  buyForMe: boolean;
  itemBudget: string;
  budgetBuffer: boolean;
  people: 1 | 2;
  /** The customer's own price as typed ("" = not set yet → the minimum). We only set the floor. */
  price: string;
  /** About how long (minutes); null = the category's usual. */
  minutes: number | null;
  /** The helper must bring tools. */
  tools: boolean;
  /** What the customer requires of the helper (docs/decisions.md 2026-11-18 "Task conditions"). */
  require: TaskConditions;
  /** Save the drop-off address as Home / Work / Other when posting ("" = don't). */
  saveAs: AddressKind | "";
  /** Map pin for the drop-off / task place (drives nearby dispatch). */
  pin: Pin | null;
  /** Two-point tasks: map pin for the pickup. With both pins the distance is measured, not guessed. */
  pickupPin: Pin | null;
  /** One place or two (pickup → drop-off), chosen by the customer; unset = the kind's usual (2026-11-26). */
  places?: 1 | 2;
  /** Stops between the pickup and the drop-off, in order (2026-12-08; route kinds only). */
  stops?: DraftStop[];
  /** "Choose for me": pick the best applicant if I haven't chosen in a few minutes. */
  autoPick: boolean;
  /** Shopping: if an item is missing. Unset = say nothing. */
  substitute?: Substitute;
}

/** The address fields a saved address fills in. */
export function fromSaved(a: SavedAddress): Partial<Draft> {
  return {
    address: a.address,
    entrance: a.entrance ?? "",
    floor: a.floor === null ? "" : String(a.floor),
    unit: a.unit ?? "",
    lift: a.lift,
    note: a.note ?? "",
    showDetails: false,
    saveAs: "",
    pin: a.lat !== null && a.lng !== null ? { lat: a.lat, lng: a.lng } : null,
  };
}

/** A stop as the form holds it: its text and optional pin. */
export interface DraftStop {
  address: string;
  pin: Pin | null;
}

/** The stops the task is posted with: only on a route, only those with an address. */
export function routeStops(d: Pick<Draft, "places" | "category" | "stops">): RouteStop[] {
  if (!twoPlaces(d) || !MULTI_STOP_CATEGORIES.includes(d.category)) return [];
  return (d.stops ?? [])
    .filter((s) => s.address.trim() !== "")
    .slice(0, MAX_STOPS)
    .map((s) => ({ address: s.address.trim(), lat: s.pin?.lat ?? null, lng: s.pin?.lng ?? null }));
}

/** Can another stop go on this route? */
export const canAddStop = (d: Pick<Draft, "places" | "category" | "stops">): boolean =>
  twoPlaces(d) && MULTI_STOP_CATEGORIES.includes(d.category) && (d.stops ?? []).length < MAX_STOPS;

/** Does this task have a pickup and a drop-off? The customer's choice, else the kind's usual. */
export const twoPlaces = (d: Pick<Draft, "places" | "category">): boolean =>
  d.places ? d.places === 2 : TWO_POINT_CATEGORIES.includes(d.category);

/** Kinds that can be done without meeting the customer; in-home and care work always meet. */
export const CONTACTLESS_KINDS: readonly CategoryId[] = ["shop", "deliver", "queue", "other", "trash"];

export const digits = (s: string) => s.replace(/[^\d]/g, "");

/** The scheduled start as a UB wall-time string, or "" for "now". */
export function startString(d: Draft, now: number): string {
  if (d.when === "now" || d.when === "flexible") return "";
  if (d.when === "pick") return d.date;
  const day = toUbLocal(now + (d.when === "tomorrow" ? 86_400_000 : 0)).slice(0, 10);
  return d.time ? `${day}T${d.time}` : "";
}

/**
 * Post a task in 3 steps (DESIGN §5.2–5.5): what → where & details → review & confirm.
 * Prices on screen come from the engine's quoteFee — the server re-runs the same function.
 */
/** A direct request: the helper it goes to first (from their profile). */
export interface InviteTarget {
  id: string;
  name: string;
  categories: CategoryId[];
}
