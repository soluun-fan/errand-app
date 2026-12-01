import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { ConditionChips } from "./conditions";
import { CategoryIcon } from "@/components/category-icon";
import type { ReactNode } from "react";
import type { Locale, T } from "@/i18n";
import type { ErrandDeal } from "@/lib/engine/types";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { StatusBadge } from "./status-badge";

/** How far along a task is, for the live card's bar. */
export const PROGRESS: Record<ErrandDeal["status"], number> = {
  open: 0.15,
  awaiting_payment: 0.3,
  matched: 0.45,
  in_progress: 0.7,
  check: 0.9,
  disputed: 0.9,
  released: 1,
  refunded: 1,
  cancelled: 1,
  expired: 1,
};

/** Live task card on Home (dark, progress bar) — or a compact list row (past tasks). */
export function DealCard({
  deal,
  offerCount = 0,
  t,
  locale,
  row = false,
  rowAction,
  thumb = null,
}: {
  deal: ErrandDeal;
  offerCount?: number;
  t: T;
  locale: Locale;
  row?: boolean;
  /** Row only: a button beside the row (e.g. "Дахин захиалах"); links can't nest inside the row link. */
  rowAction?: ReactNode;
  /** Row only: the task's first photo (or its kind's cover) instead of the icon. */
  thumb?: string | null;
}) {
  const when = deal.scheduledAt ? fmtDateTime(deal.scheduledAt, locale) : fmtDateTime(deal.createdAt, locale);
  if (row) {
    const link = (
      <Link
        href={`/tasks/${deal.id}`}
        className={`press flex items-center gap-3 py-3 ${rowAction ? "" : "border-b border-line last:border-b-0"}`}
      >
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed / public storage URL
          <img src={thumb} alt="" loading="lazy" className="h-11 w-11 flex-none rounded-input bg-fill object-cover" />
        ) : (
          <CategoryIcon id={deal.category} tile size={22} />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold">{deal.title}</span>
          <ConditionChips variety={deal.details.variety} require={deal.details.require} t={t} />
          <span className="block text-meta text-ink-2">{when}</span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <span className="text-body font-bold tabular-nums text-brand-ink">{fmtMoney(deal.fee + deal.itemBudget + deal.serviceFee)}</span>
          <StatusBadge status={deal.status} t={t} />
        </span>
      </Link>
    );
    if (!rowAction) return link;
    return (
      <div className="flex flex-col border-b border-line pb-2 last:border-b-0">
        {link}
        {/* lined up under the title (past the 44 px picture), compact — not a full extra row */}
        <div className="-mt-2 flex pl-14">{rowAction}</div>
      </div>
    );
  }
  // live card (redesign): dark, one line of status, an orange progress bar, then the details
  return (
    <Link href={`/tasks/${deal.id}`} className="press flex flex-col gap-2.5 rounded-card bg-ink p-4 text-white shadow-float">
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-full bg-white/12 px-2.5 py-1 text-caption font-semibold">{t(`status.${deal.status}`)}</span>
        <ChevronRight aria-hidden size={18} className="text-white/70" />
      </div>
      <b className="truncate text-title">{deal.title}</b>
      <ConditionChips variety={deal.details.variety} require={deal.details.require} t={t} />
      <span className="h-1.5 overflow-hidden rounded-full bg-white/15" aria-hidden>
        <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.round(PROGRESS[deal.status] * 100)}%` }} />
      </span>
      <span className="flex items-center gap-1.5 text-meta text-white/75">
        <CategoryIcon id={deal.category} size={14} />
        {t(`categoryShort.${deal.category}`)} ·{" "}
        {deal.scheduledAt
          ? when
          : deal.mode === "schedule" && deal.matchBy
            ? t("task.whenFlexibleUntil", { time: fmtDateTime(deal.matchBy, locale) })
            : t("task.whenNow")}
        {deal.status === "open" && deal.mode === "schedule" ? ` · ${t("deal.offers", { n: offerCount, max: deal.maxApplicants })}` : ""}
      </span>
    </Link>
  );
}
