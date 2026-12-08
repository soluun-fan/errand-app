"use client";

import { Bell, MapPin, Share, Smartphone } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { reportPosition, savePush } from "@/app/(app)/jobs/actions";
import { reportClientError } from "@/app/report-error";
import { useT } from "@/i18n/client";
import { isMobileDevice } from "@/lib/work-ready-rules";
import { btn } from "./ui";
import { useVapidKey } from "@/lib/use-vapid-key";
import { PinMap, type Pin } from "./pin-map";
import { getCurrentPositionWithFallback } from "@/lib/location-client";

/**
 * "failed": asked but it didn't work (no location found, the browser refused quietly) — said, with a retry.
 * "nokey": this site has no notification key configured (a server setting, not the person's browser).
 */
type Perm = "loading" | "on" | "off" | "denied" | "unsupported" | "failed" | "nokey";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/**
 * "Ready to work" (owner, 2026-11-18: errands run on phones, location and notifications on — or
 * no errand). Shows its children (online switch, apply / start buttons) only when this device is a
 * phone with notifications and location on; otherwise a checklist with one button per step. The
 * server checks the same (src/lib/work-ready.ts). `enforce` is false only for browser tests.
 */
export function WorkReady({
  enforce,
  computerOk = false,
  positionSaved = false,
  children,
}: {
  enforce: boolean;
  /** Ops let this helper work from a computer: the phone step counts as done (2026-11-27). */
  computerOk?: boolean;
  /** Computer helpers: a position from the last 12 h is on file (often marked on the map by hand). */
  positionSaved?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const [mounted, setMounted] = useState(false);
  const [phone, setPhone] = useState(true);
  const [ios, setIos] = useState(false);
  const [installed, setInstalled] = useState(true);
  const [push, setPush] = useState<Perm>("loading");
  const [geo, setGeo] = useState<Perm>("loading");
  const [checked, setChecked] = useState(false);
  // computers often can't locate themselves: mark where you work on the map instead
  const [picking, setPicking] = useState(false);
  const [pin, setPin] = useState<Pin | null>(null);
  // the map reports its starting point on load: only a spot the helper chose (moved to) is saved
  const [touched, setTouched] = useState(false);
  const pinBox = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = pinBox.current;
    if (!picking || !box) return;
    box.scrollIntoView({ block: "center", behavior: "smooth" });
    const touch = () => setTouched(true);
    for (const ev of ["pointerdown", "wheel", "keydown"] as const) box.addEventListener(ev, touch);
    return () => {
      for (const ev of ["pointerdown", "wheel", "keydown"] as const) box.removeEventListener(ev, touch);
    };
  }, [picking]);
  // why notifications or location didn't work, in plain technical words: shown small, and sent to the
  // Ops error log so a "nothing happens" report can be diagnosed without the person's computer
  const [why, setWhy] = useState<string | null>(null);
  const explain = useCallback((what: string, detail: string) => {
    const text = `${what}: ${detail}`;
    setWhy(text);
    void reportClientError(`work-ready ${text} · ${navigator.userAgent.slice(0, 160)}`, null, location.pathname).catch(() => undefined);
  }, []);
  const publicKey = useVapidKey();

  const sendPosition = useCallback(() => {
    if (!navigator.geolocation) {
      setGeo("unsupported");
      return;
    }
    setGeo("loading");
    getCurrentPositionWithFallback(
      async (p) => {
        try {
          const saved = await reportPosition(p.coords.latitude, p.coords.longitude);
          setGeo(saved ? "on" : "failed");
          if (!saved) explain("location", "the server did not accept the position");
        } catch (e) {
          setGeo("failed");
          explain("location", `saving failed (${e instanceof Error ? e.message : String(e)})`);
        }
      },
      // no position (computer location services off, no Wi-Fi) or too slow: say so, never a silent "off"
      (e) => {
        setGeo(e.code === e.PERMISSION_DENIED ? "denied" : "failed");
        if (e.code !== e.PERMISSION_DENIED)
          explain("location", `${e.code === e.TIMEOUT ? "timeout" : "unavailable"} (${e.message || "no message"})`);
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }, [explain]);

  /* eslint-disable react-hooks/set-state-in-effect -- Read device permissions after hydration; these capabilities are owned by the browser. */
  useEffect(() => {
    if (!enforce || publicKey === undefined) return; // wait for the key (from the build, or the server)
    setMounted(true);
    const uaMobile = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
    setPhone(computerOk || uaMobile === true || isMobileDevice(navigator.userAgent));
    setIos(isIos());
    setInstalled(!isIos() || isStandalone());
    // notifications: subscribed on this device (and saved on the server again, in case it was lost)
    const missingApi = !("serviceWorker" in navigator)
      ? "serviceWorker"
      : !("PushManager" in window)
        ? "PushManager"
        : !("Notification" in window)
          ? "Notification"
          : null;
    if (!publicKey) setPush("nokey");
    else if (missingApi) {
      setPush("unsupported");
      explain("notifications", `this browser has no ${missingApi}`);
    } else if (Notification.permission === "denied") setPush("denied");
    else
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => reg.pushManager.getSubscription())
        .then(async (sub) => {
          if (sub) {
            const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
            await savePush({ endpoint: j.endpoint, keys: j.keys });
          }
          setPush(sub ? "on" : "off");
        })
        .catch((e: unknown) => {
          // the browser has the features but setting up the notification worker failed: a retry may help
          setPush("failed");
          explain("notifications", `setup failed (${e instanceof Error ? e.message : String(e)})`);
        });
    // location: already allowed → send a fresh position (the server needs one from the last 15 min);
    // a computer helper with a position from the last 12 h is ready as it is
    if (computerOk && positionSaved) setGeo("on");
    else if (!("geolocation" in navigator)) setGeo("unsupported");
    else if (navigator.permissions?.query)
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((s) => {
          if (s.state === "granted") sendPosition();
          else setGeo(s.state === "denied" ? "denied" : "off");
        })
        .catch(() => setGeo("off"));
    else setGeo("off");
  }, [enforce, computerOk, positionSaved, publicKey, sendPosition, explain]);
  useEffect(() => {
    if (!checked && push !== "loading" && geo !== "loading") setChecked(true);
  }, [checked, push, geo]);
  /* eslint-enable react-hooks/set-state-in-effect */

  async function savePin() {
    if (!pin) return;
    setGeo("loading");
    try {
      const saved = await reportPosition(pin.lat, pin.lng);
      setGeo(saved ? "on" : "failed");
      if (saved) setPicking(false);
      else explain("location", "the server did not accept the marked position");
    } catch (e) {
      setGeo("failed");
      explain("location", `saving the marked position failed (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  async function turnOnPush() {
    setPush("loading");
    try {
      if ((await Notification.requestPermission()) !== "granted") return setPush("denied");
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey as string) }));
      const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await savePush({ endpoint: j.endpoint, keys: j.keys });
      setPush("on");
    } catch (e) {
      setPush("failed");
      explain("notifications", `turning on failed (${e instanceof Error ? `${e.name}: ${e.message}` : String(e)})`);
    }
  }

  if (!enforce) return <>{children}</>;
  // the placeholder only before the first check: a step being retried shows "checking…" in place
  if (!mounted || (!checked && (push === "loading" || geo === "loading")))
    return <div aria-busy className="min-h-24 rounded-card bg-fill" />;
  const ready = phone && installed && push === "on" && geo === "on";
  const retry = (s: Perm) => s === "off" || s === "failed";
  if (ready) return <>{children}</>;

  const step = (icon: ReactNode, title: string, body: string, done: boolean, action: ReactNode) => (
    <li className="flex items-start gap-3 py-3">
      <span
        aria-hidden
        className={`flex h-10 w-10 flex-none items-center justify-center rounded-full ${done ? "bg-held-bg text-held" : "bg-brand-bg text-brand-ink"}`}
      >
        {done ? "✓" : icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold">{title}</span>
        <span className="block text-meta leading-snug text-ink-2">{body}</span>
        {!done && action && <span className="mt-2 block">{action}</span>}
      </span>
    </li>
  );

  // The switch is always in sight (2026-12-08 audit U5: new helpers couldn't find how to start).
  // Off until every step is done; a tap does the next step that a tap can do, or points to it.
  const missing = [!phone, ios && !installed, push !== "on", geo !== "on"].filter(Boolean).length;
  const nextStep = () => {
    if (phone && installed && push !== "on" && (retry(push) || push === "loading")) return void turnOnPush();
    if (phone && geo !== "on" && geo !== "denied" && geo !== "unsupported" && !computerOk) return sendPosition();
    document.getElementById("ready-title")?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const toggle = (
    <div className="mb-3 flex items-center gap-3 rounded-card bg-fill p-3">
      <span aria-hidden className="h-3 w-3 flex-none rounded-full bg-ink-3" />
      <span className="min-w-0 flex-1">
        <span className="block text-title font-bold">{t("job.offline")}</span>
        <span className="block text-small text-ink-2">{t("workReady.stepsLeft", { n: missing })}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={false}
        aria-label={t("workReady.goOnline")}
        onClick={nextStep}
        className="relative h-9 w-16 flex-none rounded-full bg-ink-3"
      >
        <span className="absolute left-1 top-1 h-7 w-7 rounded-full bg-white shadow" />
      </button>
    </div>
  );

  return (
    <section
      aria-labelledby="ready-title"
      // grows while the location map is open, so the map is never cut off inside the card
      className={`flex flex-col rounded-card border-2 border-brand bg-bg p-4 text-left shadow-card ${picking ? "" : "max-h-[70vh] overflow-y-auto"}`}
    >
      {toggle}
      <h2 id="ready-title" className="scroll-mt-24 text-title font-bold">
        {t("workReady.title")}
      </h2>
      <p className="text-small text-ink-2">{t("workReady.sub")}</p>
      <ol className="flex flex-col divide-y divide-line">
        {step(
          <Smartphone size={18} />,
          t("workReady.phone"),
          phone ? t(computerOk ? "workReady.computerOk" : "workReady.phoneOk") : t("workReady.phoneBody"),
          phone,
          null,
        )}
        {phone &&
          ios &&
          step(
            <Share size={18} />,
            t("workReady.install"),
            installed ? t("workReady.installOk") : t("workReady.installBody"),
            installed,
            null,
          )}
        {step(
          <Bell size={18} />,
          t("workReady.notifications"),
          push === "denied"
            ? t(ios ? "workReady.notifDeniedIos" : "workReady.notifDenied")
            : push === "nokey"
              ? t("workReady.notifNoKey")
              : push === "unsupported"
                ? t(ios && !installed ? "workReady.notifAfterInstall" : "workReady.notifUnsupported")
                : push === "failed"
                  ? t("workReady.notifFailed")
                  : push === "loading"
                    ? t("workReady.checking")
                    : t("workReady.notifBody"),
          push === "on",
          (retry(push) || push === "loading") && phone && installed ? (
            <button type="button" onClick={turnOnPush} disabled={push === "loading"} className={`${btn.primary} w-full`}>
              {push === "loading" ? t("workReady.checking") : t("workReady.notifGo")}
            </button>
          ) : null,
        )}
        {step(
          <MapPin size={18} />,
          t("workReady.location"),
          geo === "denied"
            ? t(ios ? "workReady.geoDeniedIos" : "workReady.geoDenied")
            : geo === "unsupported"
              ? t("workReady.geoUnsupported")
              : geo === "failed"
                ? t(computerOk ? "workReady.geoFailedComputer" : "workReady.geoFailed")
                : geo === "loading"
                  ? t("workReady.checking")
                  : t("workReady.geoBody"),
          geo === "on",
          (retry(geo) || geo === "loading" || (computerOk && geo !== "on")) && phone ? (
            <span className="flex flex-col gap-2">
              {geo !== "denied" && geo !== "unsupported" && (
                <button type="button" onClick={sendPosition} disabled={geo === "loading"} className={`${btn.primary} w-full`}>
                  {geo === "loading" ? t("workReady.checking") : t("workReady.geoGo")}
                </button>
              )}
              {/* a computer that can't locate itself: mark where you work (counts for 12 h) */}
              {computerOk &&
                (picking ? (
                  <span className="flex flex-col gap-2">
                    <span className="block text-meta text-ink-2">{t("workReady.pinHint")}</span>
                    <span ref={pinBox} className="block">
                      <PinMap value={pin} onChange={setPin} height={240} />
                    </span>
                    <button
                      type="button"
                      onClick={savePin}
                      disabled={!pin || !touched || geo === "loading"}
                      className={`${btn.primary} w-full`}
                    >
                      {t("workReady.pinSave")}
                    </button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setPicking(true)} className={`${btn.secondary} w-full`}>
                    {t("workReady.pinGo")}
                  </button>
                ))}
            </span>
          ) : null,
        )}
      </ol>
      {why && <p className="mt-2 break-words text-caption text-ink-2">{t("workReady.why", { why })}</p>}
    </section>
  );
}
