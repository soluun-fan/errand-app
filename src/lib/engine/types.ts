import type { JobVariety } from "./job-varieties";
import type { CategoryId } from "./config";

export type ErrandStatus =
  "awaiting_payment" | "open" | "matched" | "in_progress" | "check" | "disputed" | "released" | "refunded" | "cancelled" | "expired";

export type GoodsStatus = "awaiting_payment" | "held" | "check" | "disputed" | "released" | "refunded" | "cancelled";

export type DealStatus = ErrandStatus | GoodsStatus;

export const TERMINAL_STATUSES: readonly DealStatus[] = ["released", "refunded", "cancelled", "expired"];

export type Mode = "now" | "schedule";
export type Lift = "yes" | "no" | "unknown";

/** Task details that drive the system price and eligibility (docs/rules.md, DESIGN §8.2). */
/**
 * A place the helper passes between the pickup and the drop-off (another shop, a second
 * address). Only with a pickup; the pin is optional, like the other two (2026-12-08).
 */
export interface RouteStop {
  address: string;
  lat: number | null;
  lng: number | null;
}

export interface ErrandDetails {
  variety?: JobVariety;
  /**
   * Stops between the pickup and the drop-off, in order (at most MAX_STOPS). Absent on older tasks
   * and on one-place tasks. Exact addresses: shown only to the matched helper, like the other two.
   */
  stops?: RouteStop[];
  /** Distance pickup → drop-off: from the two pins when both are set, else the customer's estimate; 0 for single-location tasks. */
  km: number;
  entrance: string | null;
  floor: number | null;
  unit: string | null;
  lift: Lift | null;
  /** Carry jobs: can the helper park near the entrance? (UB apartment yards; 2026-11-26) */
  parking?: Lift | null;
  /** Can be done without meeting the customer (left at the door, with the guard…); helpers can filter for it. */
  contactless?: boolean;
  /** "Ж: Орцны код, хаалганы өнгө…" */
  note: string | null;
  people: 1 | 2;
  /** Carry: the helper carries it (true) or the customer brings it down (false). */
  carryByHelper: boolean;
  /** Carry: big / heavy item (decides the 2-person rule). */
  heavy: boolean;
  /** Helper comes back to the start (e.g. take keys and return). Needs a distance. */
  roundTrip: boolean;
  /** Buy-for-me: customer allowed going up to 10% over the budget; the extra is held too. */
  budgetBuffer: boolean;
  /** "Choose for me": if the customer hasn't picked, the system picks the best applicant. */
  autoPick: boolean;
  /** About how long the job takes (30-minute steps). Prices the time beyond the base. */
  minutes: number;
  /** The helper must bring tools. */
  tools: boolean;
  /** Set by the engine at posting: the recommended (system) price; 0 on older deals. */
  quotedFee: number;
  /** No longer used (bargaining has no cap since 2026-11-16); kept for older deals. */
  counterMax: number;
  /**
   * Set by the engine at posting: this task's lowest price (its kind's minimum or hourly floor ×
   * hours, plus distance and night). Every later price is checked against it. 0 on older deals.
   */
  minFee?: number;
  /**
   * Set by the engine at posting: the timings this task runs by (Ops settings at that moment), so a
   * later change never moves a running task. Absent on older tasks (the engine defaults apply).
   */
  rules?: TaskRules;
  /** Set by the engine at posting: the extra service fee for posting beyond the free active tasks (0 = none). */
  extraFee?: number;
  /** The customer's first task: the service fee was waived (2026-11-22). */
  freeFirst?: boolean;
  /** Highest job total (price + shopping budget) when posted (managed-service pilot cap, Ops: pricing). */
  maxTotal?: number;
  /** What the customer requires of the helper (set at posting; docs/decisions.md 2026-11-18 "Task conditions"). */
  require?: TaskConditions;
}

/** Languages a helper can list and a customer can require (Mongolian is assumed). */
export const LANGUAGES = ["en", "ru", "zh", "ko", "ja", "de", "kk"] as const;
export type Language = (typeof LANGUAGES)[number];

export const CONDITION_FLAGS = [
  "driver",
  "car",
  "checked",
  "onTime",
  "call",
  "handoverCode",
  "priorExperience",
  "elderCareExperience",
  "childCareExperience",
  "insulatedBag",
  "askSubstitutions",
  "protectSurfaces",
  "updates",
  "fragranceFree",
  "references",
  "followRoutine",
] as const;
export type ConditionFlag = (typeof CONDITION_FLAGS)[number];
export const POSTABLE_CONDITION_FLAGS: readonly Exclude<ConditionFlag, "checked">[] = CONDITION_FLAGS.filter(
  (flag): flag is Exclude<ConditionFlag, "checked"> => flag !== "checked",
);
export const CUSTOM_CONDITION_LIMIT = 5;
export const CUSTOM_CONDITION_LENGTH = 48;

export interface TaskConditions {
  /** Experience and custom requests are discussed with the customer, not verified credentials. */
  insulatedBag?: boolean;
  askSubstitutions?: boolean;
  protectSurfaces?: boolean;
  updates?: boolean;
  fragranceFree?: boolean;
  references?: boolean;
  followRoutine?: boolean;
  priorExperience?: boolean;
  elderCareExperience?: boolean;
  childCareExperience?: boolean;
  custom?: string[];
  /** a driver's licence checked by Ops */
  driver?: boolean;
  /** an own car, its registration checked by Ops */
  car?: boolean;
  /** Legacy task requirement; no longer accepted for new tasks. */
  checked?: boolean;
  /** a good on-time record on booked-for-later jobs */
  onTime?: boolean;
  /** the customer talks to the helper on a call before choosing them */
  call?: boolean;
  /** the helper finishes only by entering the customer's 4-digit code */
  handoverCode?: boolean;
  /** speaks this language */
  language?: Language | null;
}

/** What a helper has, worked out by the server (badges checked by Ops, the record, languages). */
export interface HelperBadges {
  driver: boolean;
  car: boolean;
  checked: boolean;
  onTimeOk: boolean;
  languages: readonly Language[];
}

export type PayMode = "held" | "direct";

/** Timings copied onto a task when it's posted (platform_rules via the engine config). */
export interface TaskRules {
  paymentWindowMinutes: number;
  backOutGraceMinutes: number;
  /** Search window when a helper backs out and the task is posted anew. */
  rematchWindowMinutes: number;
  applicationMinutes: number;
  autoPickMinutes: number;
  /** Helper standards (2026-11-22): a paid helper should arrive (start) this long after being chosen… */
  arriveMinutes?: number;
  /** …and counts as late this long after that (scheduled tasks: after the booked time). */
  lateGraceMinutes?: number;
  /** After "done": an unanswered partial-refund offer goes to Ops after this long (2026-11-24). */
  settleHours?: number;
  /** After "customer isn't here", the customer has this long to answer before the task is cancelled. */
  absentGraceMinutes?: number;
  /** "Need more time?": at most this many minutes in total per job. */
  maxDelayMinutes?: number;
  /** Arrive-by from distance (2026-12-01): minutes to get ready… */
  arrivePrepMinutes?: number;
  /** …plus this many minutes per km to the start… */
  travelMinPerKm?: number;
  /** …at most this long in total (a far-away or faked position can't make the customer wait for hours). */
  arriveMaxMinutes?: number;
  /** "Come later" from the customer: at most this many minutes in total per job. */
  maxCustomerDelayMinutes?: number;
  /**
   * 1 = our service fee is kept when the customer cancels after a helper was chosen and paid
   * (2026-11-27, it covers the payment processing already paid). Tasks posted before: 0 (refunded).
   */
  keepFeeOnCancel?: number;
  /** A request to pay extra for items over budget lapses after this long without an answer. */
  topUpWaitMinutes?: number;
  /**
   * Set (2026-12-02): the customer's cancel fee applies only once the helper tapped "on my way" and has
   * been on the way this many minutes. Absent on older tasks: the fee applied from payment.
   */
  cancelFeeEnRouteMinutes?: number;
  /** After a dispute opens, the helper has this long to answer before Ops may refund or split (2026-12-02). */
  disputeReplyHours?: number;
}

export const DEFAULT_DETAILS: ErrandDetails = {
  km: 0,
  entrance: null,
  floor: null,
  unit: null,
  lift: null,
  note: null,
  people: 1,
  carryByHelper: true,
  heavy: false,
  roundTrip: false,
  budgetBuffer: false,
  autoPick: false,
  minutes: 30,
  tools: false,
  quotedFee: 0,
  counterMax: 0,
};

/**
 * Receipt over the item budget (docs/rules.md §Buy-for-me): the customer approves and pays the
 * difference as a second held payment, or declines and the helper returns the items.
 */
export interface TopUp {
  amount: number;
  status: "pending" | "paid" | "declined";
  /** Provider reference of the top-up payment, once paid (makes the webhook idempotent). */
  providerRef: string | null;
  at: number;
}
export type DisputeOutcome = "release" | "refund" | "split";

export interface Offer {
  helperId: string;
  /** The organisation the helper applied through (specialized work); its account is paid on release. */
  orgId: string | null;
  note: string;
  /**
   * The price on the table between this helper and the customer (null = the customer's posted
   * price). Bargaining is open both ways, any number of rounds (docs/decisions.md 2026-11-16).
   */
  price: number | null;
  /** Who named `price` last — the other side may accept it. "helper" when price is null. */
  proposedBy: "helper" | "customer";
  at: number;
}

/** WGS84 pin for the task (drop-off / where it happens). Drives distance-based dispatch. */
export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Dispute {
  openedBy: string;
  reason: string;
  note: string;
  at: number;
  outcome: DisputeOutcome | null;
  decidedBy: string | null;
  decidedAt: number | null;
  /** A split (2026-12-02): this much of the helper's fee went back to the customer. */
  refundAmount?: number | null;
  /** The helper's side of the story (2026-12-02), once. */
  reply?: string | null;
  replyAt?: number | null;
}

interface DealBase {
  id: string;
  /** Incremented on every successful transition; use for optimistic locking when persisting. */
  version: number;
  title: string;
  description: string;
  /** Money currently in the bank hold for this deal. */
  heldAmount: number;
  /** Provider reference of the pay-in; used to make the webhook idempotent. */
  paymentRef: string | null;
  /**
   * Every provider reference booked on this deal (pay-in, top-up, each price change). A webhook
   * replayed with any of them is a no-op, even after later payments replaced the latest ref.
   */
  providerRefs: string[];
  /** Check window length, snapshotted at creation. */
  checkHours: number;
  checkUntil: number | null;
  dispute: Dispute | null;
  createdAt: number;
}

export interface ErrandDeal extends DealBase {
  type: "errand";
  status: ErrandStatus;
  category: CategoryId;
  mode: Mode;
  scheduledAt: number | null;
  /** Optional: where the helper picks something up (store, office). */
  pickupAddress: string | null;
  /** Map pin for the pickup; with `location` it sets `details.km` (fixed at posting). */
  pickupLocation: GeoPoint | null;
  address: string;
  /** Map pin for `address`; null when the customer typed an address only. */
  location: GeoPoint | null;
  /** After a helper is matched, the customer must pay by this time (null otherwise). */
  payBy: number | null;
  /** When the current helper was chosen (null while nobody is). Backing out later than the grace counts against them. */
  assignedAt: number | null;
  /** The helper tapped "On my way" (2026-11-24): their location is shared from now, not only at Start. */
  enRouteAt?: number | null;
  /** Minutes the helper added to arrive-by ("Need more time?", e.g. traffic). No late mark within them. */
  arriveExtendMinutes?: number;
  /**
   * Minutes this helper has to arrive (2026-12-01): getting ready + travel for their distance when
   * chosen, never less than the task's arrive minutes. Null on older tasks (the rule applies).
   */
  arriveMinutes?: number | null;
  /** When the arrive clock started: the customer's payment (the helper doesn't go before it). Null: assignedAt. */
  arriveFrom?: number | null;
  /** Extra minutes the customer asked for ("Come later"). Moves arrive-by and when they must be ready; never a late mark. */
  customerDelayMinutes?: number;
  /** The helper reported the customer isn't there; the customer has a short time to answer. */
  absentAt?: number | null;
  /**
   * How money moves (owner, 2026-11-18): "held" — the whole amount is held until the customer
   * confirms (we are the seller of the service, not an escrow); "direct" — only our service fee goes through the payment provider and the
   * customer pays the helper themselves after the job. Fixed at posting.
   */
  payMode: PayMode;
  details: ErrandDetails;
  itemBudget: number;
  /** The helper fee to be held: the posted fee, or the chosen helper's quote. */
  fee: number;
  /** The fee the customer posted; restored when a match lapses unpaid. */
  postedFee: number;
  /** Fee terms snapshotted at posting so config changes don't alter existing deals. */
  serviceFee: number;
  commissionBps: number;
  cancelFee: number;
  maxApplicants: number;
  matchWindowMinutes: number;
  customerId: string;
  helperId: string | null;
  offers: Offer[];
  /** Deadline for finding a helper; set at posting. */
  matchBy: number | null;
  receiptAmount: number | null;
  /** Pending / paid / declined over-budget top-up, if the receipt ever exceeded the budget. */
  topUp: TopUp | null;
  /** A price change after matching (proposed by either side, accepted by the other). */
  priceChange: PriceChange | null;
  /** Sent straight to one helper from their profile (docs/decisions.md 2026-11-16 "Direct requests"). */
  invite: Invite | null;
  /**
   * Set when a helper working through an organisation is assigned (specialized work): the fee,
   * item money and any cancel fee go to that organisation's account, not the worker's.
   */
  payeeOrgId: string | null;
  handoverProofAt: number | null;
}

/**
 * A direct request: only `helperId` may apply while it stands. It stands until `until` when
 * `openAfter` (then every helper may apply), or for the task's whole life when not (declining
 * then ends the task). Nothing is held while a task is open, so ending it moves no money.
 */
export interface Invite {
  helperId: string;
  until: number;
  openAfter: boolean;
}

export interface GoodsDeal extends DealBase {
  type: "goods";
  status: GoodsStatus;
  price: number;
  buyerFee: number;
  sellerId: string;
  buyerId: string | null;
  /** 6-character code the seller shares; deals open only inside the app by code. */
  code: string;
  handedOverAt: number | null;
}

export type Deal = ErrandDeal | GoodsDeal;

/* ---------- actors ---------- */

export type Role = "customer" | "helper" | "admin";

export interface UserActor {
  kind: "user";
  id: string;
  role: Role;
  /** Only relevant for helpers. */
  helperApproved?: boolean;
  categories?: readonly CategoryId[];
  /**
   * Specialized kinds this helper may take, and through whom: `orgId` = an approved organisation
   * vouches for them (paid to the organisation); null = their own certificate (paid to them).
   * Worked out by the server from organisation memberships and certificates.
   */
  qualified?: readonly Qualification[];
  /** Badges for task conditions (server-computed); absent = none. */
  badges?: HelperBadges;
}

export interface Qualification {
  category: CategoryId;
  orgId: string | null;
}

/** The payment provider's verified webhook. */
export interface ProviderActor {
  kind: "provider";
}

/** Background jobs (auto-release, expiry). */
export interface SystemActor {
  kind: "system";
}

export type Actor = UserActor | ProviderActor | SystemActor;

export interface Ctx {
  now: number;
  actor: Actor;
}

/**
 * Changing the price after a helper is chosen and paid (docs/decisions.md 2026-11-16): one side
 * proposes `fee`, the other accepts or declines. Lower → the difference is refunded at once;
 * higher → the customer pays the difference (held like the rest) before it counts.
 */
export interface PriceChange {
  fee: number;
  /** The helper's fee when it was proposed. */
  from: number;
  /** A change of the job's length (2026-12-01): the new duration in minutes; the price follows the Ops rate. */
  minutes?: number | null;
  /** The duration when it was proposed. */
  fromMinutes?: number | null;
  by: "customer" | "helper";
  status: "proposed" | "awaiting_payment" | "paid";
  /** Set when the extra was paid (makes the webhook idempotent). */
  providerRef: string | null;
  at: number;
}

/* ---------- commands ---------- */

export type Command =
  | { type: "confirm_payment"; providerRef: string; amount: number }
  | { type: "claim" } // goods: buyer attaches to the deal before paying
  | { type: "accept"; arriveKm?: number } // errand now-mode: first helper wins (arriveKm: their distance to the start)
  | { type: "apply"; note: string; price?: number } // helper: take the posted price, or name their own
  | { type: "reprice"; price: number } // helper: name a new price on their own offer
  | { type: "counter"; helperId: string; price: number } // customer: answer one helper with a price
  | { type: "accept_counter"; arriveKm?: number } // helper: accept the customer's price → matched, customer pays
  | { type: "set_price"; price: number } // customer: change the posted price while still open
  | { type: "propose_price"; price: number; minutes?: number } // after matching: a new fee (and, with minutes, a new duration)
  | { type: "answer_price"; accept: boolean } // the other side accepts or declines it
  | { type: "withdraw_price" } // drop a proposal (or an accepted increase not paid yet)
  | { type: "confirm_price"; providerRef: string; amount: number } // provider webhook: the extra was paid
  | { type: "decline_invite" } // the invited helper says no (opens the task, or ends it)
  | { type: "open_to_all" } // customer: stop waiting for the invited helper, let everyone apply
  | { type: "choose"; helperId: string; arriveKm?: number } // customer — or the system for "Choose for me"
  | { type: "withdraw_offer"; helperId?: string } // helper takes back an application (or the system, once they're busy elsewhere)
  | { type: "cancel"; reason?: string } // customer may say why (CANCEL_REASONS, 2026-11-22)
  /** System only: the helper got booked (paid) elsewhere before this task was paid — no penalty. */
  | { type: "release_helper" }
  | { type: "expire" }
  | { type: "start" }
  | { type: "on_my_way" } // helper: set off; location shared from now
  | { type: "need_time"; minutes: number } // helper: running late (traffic) — arrive-by moves, no late mark
  | { type: "customer_absent" } // helper at the place, the customer doesn't respond
  | { type: "customer_delay"; minutes: number } // customer: "come later" — arrive-by and ready-by move, never a late mark
  | { type: "customer_present" } // customer: "I'm here" — stops the countdown
  | { type: "absent_cancel" } // system: the customer never answered — cancelled, the helper is paid the trip
  | { type: "escalate_offer" } // system: a partial-refund offer after "done" went unanswered — Ops decides
  | { type: "mark_late" } // system: the paid helper hasn't started by the arrive-by time + grace
  | { type: "replace_helper" } // customer: the helper is late — drop them and search again (no fee)
  | { type: "record_receipt"; amount: number }
  | { type: "confirm_topup"; providerRef: string; amount: number } // provider webhook for the top-up
  | { type: "decline_topup" } // customer: don't pay more, helper returns the items
  /** System: an extra-money request nobody answered in time lapses like a "no" (2026-11-27). */
  | { type: "lapse_topup" }
  /** Helper: the customer paid the shop themselves (QR at the counter) — no receipt to repay. */
  | { type: "customer_paid_shop" }
  | { type: "record_handover" }
  | { type: "finish" }
  | { type: "handover" } // goods: seller handed the item over
  | { type: "confirm" }
  | { type: "dispute"; reason: string; note?: string }
  // Ops; `refund` (of the helper's fee) for a split; `urgent`: a safety or fraud case, decided without waiting for the helper's reply
  | { type: "resolve"; outcome: DisputeOutcome; refund?: number; urgent?: boolean }
  | { type: "dispute_reply"; note: string } // the helper answers a dispute, once
  | { type: "auto_release" };

export type CommandType = Command["type"];

/* ---------- outputs ---------- */

/**
 * Ledger accounts.
 * - `ext:<userId>`     the user's own bank account outside our system (pay-in source, refund target)
 * - `hold`             the partner bank's hold account (entries carry dealId)
 * - `payable:<userId>` money released to a helper/seller, awaiting withdrawal
 * - `platform`         platform revenue
 */
export type Account = `ext:${string}` | "hold" | `payable:${string}` | "platform";

export type LedgerKind =
  | "pay_in"
  | "release_fee"
  | "item_reimburse"
  | "budget_refund"
  | "platform_fee"
  | "release_seller"
  | "cancel_fee"
  | "refund"
  | "withdrawal";

export interface LedgerEntry {
  dealId: string | null;
  kind: LedgerKind;
  /** Always a positive integer; direction is from → to. */
  amount: number;
  from: Account;
  to: Account;
  providerRef: string | null;
  at: number;
}

/** Timeline events carry a code + params so the UI can render them in Mongolian or English. */
export interface TimelineEvent {
  dealId: string;
  code: string;
  data: Record<string, string | number>;
  at: number;
}

export type Effect = { kind: "helper_penalty"; helperId: string; dealId: string };

export interface Transition<D extends Deal = Deal> {
  deal: D;
  events: TimelineEvent[];
  ledger: LedgerEntry[];
  effects: Effect[];
  /** True when the command was a duplicate (e.g. a replayed webhook) and nothing changed. */
  duplicate: boolean;
}
