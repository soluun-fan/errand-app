"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { AutoRefresh } from "./auto-refresh";

/** Home and Jobs show the big live panel instead of the bar. */
const PANEL_PAGES = ["/", "/jobs"];

/**
 * "Back to your task" while a task is live (2026-12-01), on every tab screen without the big panel —
 * like the green bar of a phone call in progress. Sits just above the tab bar on phones, bottom
 * centre on the web. Refreshes now and then so it disappears when the job ends.
 */
export function LiveBar({ href, line, sub, label }: { href: string; line: string; sub: string | null; label: string }) {
  const path = usePathname();
  if (PANEL_PAGES.includes(path) || path.startsWith(href)) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-4 md:bottom-6">
      <AutoRefresh seconds={30} />
      <Link
        href={href}
        aria-label={`${label}: ${line}`}
        className="press pointer-events-auto flex min-h-12 w-full max-w-sm items-center gap-3 rounded-full bg-ink py-2 pl-4 pr-3 text-white shadow-float"
      >
        <span aria-hidden className="h-2.5 w-2.5 flex-none rounded-full bg-brand motion-safe:animate-pulse" />
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-small font-semibold">{line}</span>
          {sub && <span className="truncate text-meta text-white/70">{sub}</span>}
        </span>
        <ChevronRight aria-hidden size={18} className="flex-none text-white/70" />
      </Link>
    </div>
  );
}

let checked = false;

/**
 * Opening the app while a task is live goes straight to it (owner, 2026-12-01). Only on the first
 * page this browser tab loads, and once per task per session — tapping Home afterwards shows Home.
 */
export function LiveLaunch({ href, dealId }: { href: string; dealId: string }) {
  const router = useRouter();
  useEffect(() => {
    if (checked) return;
    checked = true;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    // only when this page is what the app/browser opened — not after moving around inside the app
    if (!nav || new URL(nav.name).pathname !== window.location.pathname) return;
    const key = `live-opened:${dealId}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      return; // no storage: never risk a loop
    }
    router.push(href);
  }, [href, dealId, router]);
  return null;
}
