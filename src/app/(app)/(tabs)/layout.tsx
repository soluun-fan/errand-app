import { AppTabs } from "@/components/app-tabs";
import { LiveBar } from "@/components/live-bar";
import { liveSentence } from "@/components/live-panel";
import { space } from "@/components/ui";
import { getT } from "@/i18n/server";
import { getViewer } from "@/lib/auth";
import { liveTaskFor } from "@/lib/live-task";
import { getMode } from "@/lib/mode";

/**
 * Root tabs on phones (the web has its top bar). Customers: Нүүр · Захиалах · Даалгавар · Профайл;
 * helpers: Ажил · Орлого · Профайл (owner, 2026-11-24). Inside a flow (post, task, chat) there is no
 * tab bar — those pages show ✕ / ←. While a task is live, a "back to your task" bar sits above the
 * tabs (2026-12-01).
 */
export default async function TabsLayout({ children }: LayoutProps<"/">) {
  const viewer = await getViewer();
  if (!viewer) return null;
  const mode = await getMode();
  // the saved mode's live task first; a helper's job also shows while they browse as a customer
  // (the tabs follow the screen, e.g. /earnings is helper even when the saved mode is customer)
  const first = mode === "helper" ? "helper" : "customer";
  const findLive = async () =>
    (await liveTaskFor(viewer.profile.id, first)) ??
    (viewer.profile.role !== "customer" ? await liveTaskFor(viewer.profile.id, first === "helper" ? "customer" : "helper") : null);
  const [live, t] = await Promise.all([
    findLive().catch((e) => {
      console.error("live task failed", e);
      return null;
    }),
    getT(),
  ]);
  const sentence = live ? liveSentence(live, t) : null;
  return (
    <>
      <div className={`flex flex-1 flex-col ${space.blocks} ${live ? "pb-44 md:pb-24" : "pb-28 md:pb-8"}`}>{children}</div>
      {live && sentence && <LiveBar href={live.href} line={sentence.line} sub={sentence.sub} label={t("live.back")} />}
      <AppTabs mode={mode} />
    </>
  );
}
