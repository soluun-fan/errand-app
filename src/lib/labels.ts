/**
 * Mapping from engine values to UI keys, tones and icons. All wording lives in src/i18n.
 */
import type { MessageKey, T } from "@/i18n";
import type { CategoryId } from "@/lib/engine/config";
import type { DealStatus } from "@/lib/engine/types";
import { fmtMoney } from "./format";

/**
 * Status colours mean status only (docs/ui.md): held = money held safely (green),
 * warn = needs attention / time running (amber), bad = dispute or error (red),
 * info = neutral information, grey = closed.
 */
export type Tone = "held" | "warn" | "bad" | "info" | "grey";

export const TONE_CLASS: Record<Tone, string> = {
  held: "bg-held-bg text-held border-held/20",
  warn: "bg-warn-bg text-warn border-warn/20",
  bad: "bg-danger-bg text-danger border-danger/20",
  info: "bg-fill text-ink border-line",
  grey: "bg-fill text-ink-2 border-line",
};

export const STATUS_TONE: Record<DealStatus, Tone> = {
  awaiting_payment: "warn",
  open: "held",
  matched: "held",
  in_progress: "held",
  held: "held",
  check: "warn",
  disputed: "bad",
  released: "held",
  refunded: "grey",
  cancelled: "grey",
  expired: "grey",
};

export const CATEGORY_ICON: Record<CategoryId, string> = {
  shop: "🛒",
  carry: "📦",
  queue: "⏳",
  deliver: "🚚",
  repair: "🔧",
  other: "✨",
  dayjob: "🧑‍💼",
  trash: "♻️",
  escort: "🚶",
  assembly: "🛠️",
  plumbing: "🚰",
  electrical: "💡",
  cleaning: "🧽",
  childcare: "🧸",
  eldercare: "🤝",
};

export const DISPUTE_REASONS = ["notDone", "doneBadly", "wrongItem", "damaged", "overcharged", "other"] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export const RATING_TAGS = ["onTime", "careful", "friendly", "communication", "late", "rude", "damaged"] as const;
export type RatingTag = (typeof RATING_TAGS)[number];

/** Why a customer cancels (2026-11-22) — tells Ops what to fix. */
export const CANCEL_REASONS = ["foundOther", "noLongerNeeded", "tooSlow", "price", "wrongDetails", "other"] as const;

/** What helpers can say about a customer (2026-11-22). */
export const CUSTOMER_TAGS = ["clear", "ready", "respectful", "unreachable", "wrongAddress", "rude"] as const;

/** A dispute reason is stored as its key; older rows may hold free text. */
export function disputeReasonLabel(reason: string, t: T): string {
  if (reason === "no_agreement") return t("settle.noAgreement"); // an unanswered offer after "done" (2026-11-24)
  return (DISPUTE_REASONS as readonly string[]).includes(reason) ? t(`dispute.reasons.${reason as DisputeReason}`) : reason;
}

/** Timeline line for an engine event. `name` resolves user ids to display names. */
export function describeEvent(code: string, data: Record<string, unknown>, t: T, name: (id: unknown) => string): string {
  const money = (k: string) => fmtMoney(Number(data[k] ?? 0));
  switch (code) {
    case "posted":
      return t("event.posted", { amount: money("amountDue") });
    case "paid":
      return t(data.direct ? "event.paidDirect" : "event.paid", { amount: money("amount") });
    case "helpers_notified":
      return t(data.mode === "now" ? "event.helpers_notified_now" : "event.helpers_notified_schedule");
    case "invite_sent":
      return t(data.open ? "event.invite_sent_open" : "event.invite_sent_only", { name: name(data.helperId) });
    case "invite_declined":
      return t(data.open ? "event.invite_declined_open" : "event.invite_declined_end", { name: name(data.helperId) });
    case "invite_opened":
      return t("event.invite_opened");
    case "applied":
      return data.price !== undefined
        ? t("event.applied_price", { name: name(data.helperId), amount: money("price") })
        : t("event.applied", { name: name(data.helperId) });
    case "offer_priced":
      return data.by === "customer"
        ? t("event.offer_priced_customer", { name: name(data.helperId), amount: money("price") })
        : t("event.offer_priced_helper", { name: name(data.helperId), amount: money("price") });
    case "price_changed":
      return t("event.price_changed", { amount: money("to") });
    case "price_proposed":
      return data.minutes !== undefined
        ? t("event.time_proposed", { minutes: Number(data.minutes), amount: money("price") })
        : t("event.price_proposed", { amount: money("price") });
    case "customer_delay":
      return t("event.customer_delay", { minutes: Number(data.minutes ?? 0) });
    case "price_agreed":
      return t("event.price_agreed", { from: money("from"), to: money("to") });
    case "price_agreed_pay":
      return t("event.price_agreed_pay", { to: money("to"), amount: money("amount") });
    case "price_paid":
      return t("event.price_paid", { to: money("to") });
    case "price_declined":
    case "price_withdrawn":
      return t(`event.${code}`);
    case "accepted":
    case "chosen":
    case "payment_timeout":
    case "helper_withdrew":
    case "helper_backed_out":
    case "helper_late":
    case "helper_no_show":
    case "helper_replaced":
    case "en_route":
    case "customer_absent":
      return t(`event.${code}`, { name: name(data.helperId) });
    case "helper_delay":
      return t("event.helper_delay", { name: name(data.helperId), minutes: Number(data.minutes ?? 0) });
    case "customer_responded":
    case "cancelled_after_delay":
      return t(`event.${code}`);
    case "receipt_recorded":
      return t("event.receipt_recorded", { amount: money("amount") });
    case "topup_requested":
    case "topup_paid":
      return t(`event.${code}`, { amount: money("amount") });
    case "topup_declined":
      return t("event.topup_declined");
    case "topup_lapsed":
      return t("event.topup_lapsed");
    case "shop_paid_by_customer":
      return t("event.shop_paid_by_customer");
    case "done":
      return t("event.done", { hours: Number(data.checkHours ?? 24) });
    case "released":
      return t(data.how === "auto" ? "event.released_auto" : data.how === "ops" ? "event.released_ops" : "event.released_confirmed");
    case "cancel_fee_paid":
      return t("event.cancel_fee_paid", { amount: money("amount"), name: data.orgId ? name(data.orgId) : name(data.helperId) });
    case "refunded":
      return t("event.refunded", { amount: money("amount") });
    case "offer_escalated":
      return t("event.offer_escalated", { amount: money("price") });
    case "cancelled": {
      const base = t(data.by === "helper" ? "event.cancelled_helper" : "event.cancelled");
      const why = String(data.reason ?? "");
      return (CANCEL_REASONS as readonly string[]).includes(why)
        ? `${base} · ${t(`cancelReason.${why as (typeof CANCEL_REASONS)[number]}`)}`
        : base;
    }
    case "disputed":
      return t("event.disputed", { reason: disputeReasonLabel(String(data.reason ?? ""), t) });
    case "dispute_resolved":
      return t(
        data.outcome === "refund"
          ? "event.dispute_resolved_refund"
          : data.outcome === "split"
            ? "event.dispute_resolved_split"
            : "event.dispute_resolved_release",
      );
    case "rated":
      return t("event.rated", { stars: Number(data.stars ?? 0) });
    case "started":
    case "handover_recorded":
    case "expired":
    case "payment_expired":
      return t(`event.${code}` as MessageKey);
    default:
      return code;
  }
}
