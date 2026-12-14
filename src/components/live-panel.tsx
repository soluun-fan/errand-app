import Link from "next/link";
import { ChevronRight, MessageCircle, Phone } from "lucide-react";
import type { T } from "@/i18n";
import { CategoryIcon } from "@/components/category-icon";
import { PROGRESS } from "@/components/deal-card";
import { TaskMap, type MapMarker } from "@/components/task-map";
import { btn } from "@/components/ui";
import { fmtClock } from "@/lib/format";
import { freshPosition, type JobLocation } from "@/lib/location-rules";
import { googleDirectionsUrl } from "@/lib/maps";
import type { LiveTask } from "@/lib/live-task";

const square = "press flex h-14 w-14 flex-none items-center justify-center rounded-cta border border-line bg-bg text-ink";

/** The sentence at the top of the panel and in the "back to your task" bar, said from each side. */
export function liveSentence(live: LiveTask, t: T): { line: string; sub: string | null } {
  const who = live.otherName || t("deal.newHelper");
  const side = live.role === "customer" ? "cust" : "helper";
  const line = t(`live.${side}.${live.line}`, { helper: who });
  const time = live.arriveBy !== null ? fmtClock(live.arriveBy) : null;
  if (live.line === "working") return { line, sub: null };
  if (live.line === "late") return { line, sub: t("live.lateHint") };
  return { line, sub: time ? t(live.role === "customer" ? "live.arrives" : "live.arriveBy", { time }) : null };
}

/**
 * The live task, first and big on Home (customer) and Jobs (helper) while it is under way (owner,
 * 2026-12-01: "like Google Maps takes the screen for directions"). Map, one sentence, progress,
 * then open the task / chat / call. The full task screen stays the place for every action.
 */
export function LivePanel({
  live,
  extras,
  t,
  serverNow,
}: {
  live: LiveTask;
  extras: { unread: number; canCall: boolean; tracking: JobLocation | null };
  t: T;
  serverNow: number;
}) {
  const { deal, role } = live;
  const { line, sub } = liveSentence(live, t);
  const helperDot = role === "customer" ? freshPosition(extras.tracking?.position ?? null, serverNow) : null;
  const markers: MapMarker[] = [
    ...(deal.pickupLocation ? [{ ...deal.pickupLocation, kind: "pickup" as const, label: deal.pickupAddress ?? t("map.pickup") }] : []),
    ...(deal.location ? [{ ...deal.location, kind: "task" as const, label: deal.address }] : []),
    ...(helperDot ? [{ ...helperDot, kind: "helper" as const, label: live.otherName }] : []),
  ];
  const stops = [...(deal.pickupLocation ? [deal.pickupLocation] : []), ...(deal.location ? [deal.location] : [])];
  const helper = role === "helper";

  return (
    <section
      aria-label={t("live.label")}
      // phones: the whole first screen above the tab bar, like Google Maps navigating (owner,
      // 2026-12-01: "that amount"); the web: map and status side by side
      className="flex h-[calc(100svh-6.5rem-env(safe-area-inset-bottom))] min-h-[30rem] flex-col overflow-hidden rounded-card bg-bg shadow-float md:grid md:h-[62svh] md:min-h-96 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
    >
      {markers.length > 0 ? (
        <TaskMap
          rounded={false}
          className="min-h-0 flex-1 md:h-full"
          markers={markers}
          route={helperDot ? [helperDot, ...stops] : stops}
          // the helper sees their own position and the way there; a tap opens Google Maps directions
          showMe={helper}
          routeFromMe={helper}
          openUrl={helper ? googleDirectionsUrl(deal.location ?? deal.address, deal.pickupLocation ?? deal.pickupAddress) : undefined}
        />
      ) : (
        <div aria-hidden className="flex min-h-0 flex-1 items-center justify-center bg-fill text-ink-3">
          <CategoryIcon id={deal.category} size={48} />
        </div>
      )}
      {/* the status sits on the bottom of the map, like Google's arrival bar */}
      <div className="relative z-10 -mt-5 flex min-w-0 flex-col gap-2.5 rounded-t-sheet bg-bg p-4 md:mt-0 md:justify-center md:rounded-none">
        <span className="flex items-center gap-2 text-meta font-semibold text-brand-ink">
          <span aria-hidden className="h-2.5 w-2.5 flex-none rounded-full bg-brand motion-safe:animate-pulse" />
          {t("live.label")}
          <span className="min-w-0 truncate font-medium text-ink-2">· {deal.title}</span>
        </span>
        <div className="flex flex-col gap-0.5" role="status">
          <b className="text-title-lg leading-tight [overflow-wrap:anywhere]">{line}</b>
          {sub && <span className={`text-body ${live.line === "late" ? "font-semibold text-warn" : "text-ink-2"}`}>{sub}</span>}
        </div>
        <span className="h-1.5 overflow-hidden rounded-full bg-fill" aria-hidden>
          <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.round(PROGRESS[deal.status] * 100)}%` }} />
        </span>
        {/* one row: open the task, then chat and call as square buttons (both open the chat, where calls start) */}
        <div className="flex gap-2">
          <Link href={live.href} className={`${btn.primary} min-w-0 flex-1`}>
            {t("live.open")} <ChevronRight aria-hidden size={20} />
          </Link>
          <Link href={`/chat/${deal.id}`} aria-label={t("chat.open")} className={`${square} relative`}>
            <MessageCircle aria-hidden size={22} />
            {extras.unread > 0 && (
              <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-danger px-1.5 text-center text-caption font-bold text-white">
                {extras.unread}
              </span>
            )}
          </Link>
          {extras.canCall && (
            <Link href={`/chat/${deal.id}`} aria-label={t("call.voice")} className={square}>
              <Phone aria-hidden size={22} />
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
