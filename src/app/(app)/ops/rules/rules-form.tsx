"use client";

import { useActionState, useState } from "react";
import { SubmitButton, keepEntries, type ActionResult } from "@/components/sheet";
import { Note, field, fieldLabel } from "@/components/ui";
import { useT } from "@/i18n/client";
import type { PlatformRules } from "@/lib/rules";
import { saveRules } from "../actions";

type NumKey = Exclude<keyof PlatformRules, "dispatchWaves" | "payMode">;

const GROUPS: {
  title: "money" | "payouts" | "search" | "backOut" | "standards" | "care";
  fields: [NumKey, "min" | "h" | "days" | "sec" | "people" | "hour" | "mnt" | "times" | "m"][];
}[] = [
  {
    title: "money",
    fields: [
      ["paymentWindowMinutes", "min"],
      ["paymentWindowBookedMinutes", "min"],
      ["checkHours", "h"],
    ],
  },
  {
    title: "payouts",
    fields: [
      ["withdrawMin", "mnt"],
      ["withdrawalsPerDay", "times"],
      ["autoPayoutDays", "days"],
      ["dayjobPairMonthCap", "times"],
    ],
  },
  {
    title: "search",
    fields: [
      ["nowMatchWindowMinutes", "min"],
      ["scheduleMatchWindowHours", "h"],
      ["applicationMinutes", "min"],
      ["autoPickMinutes", "min"],
      ["inviteMinutes", "min"],
      ["inviteMinutesScheduled", "min"],
      ["maxApplicants", "people"],
      ["nudgeAfterMinutes", "min"],
      ["maxPendingApplications", "times"],
    ],
  },
  {
    title: "backOut",
    fields: [
      ["backOutGraceMinutes", "min"],
      ["pauseDaysFirst", "days"],
      ["pauseDaysSecond", "days"],
      ["pauseDaysMore", "days"],
      ["carePauseDays", "days"],
    ],
  },
  {
    title: "standards",
    fields: [
      ["arriveMinutes", "min"],
      ["arrivePrepMinutes", "min"],
      ["arriveMaxMinutes", "min"],
      ["lateGraceMinutes", "min"],
      ["lateWarnMinutes", "min"],
      ["maxDelayMinutes", "min"],
      ["maxCustomerDelayMinutes", "min"],
      ["absentGraceMinutes", "min"],
      ["topUpWaitMinutes", "min"],
      ["cancelFeeEnRouteMinutes", "min"],
      ["checkRemindMinutes", "min"],
      ["settleHours", "h"],
      ["disputeReplyHours", "h"],
      ["arriveRadiusM", "m"],
      ["positionMaxAgeSeconds", "sec"],
      ["locationStaleMinutes", "min"],
      ["routeRetentionDays", "days"],
      ["marksWindowDays", "days"],
      ["marksRankLower", "times"],
      ["marksPause", "times"],
      ["marksPauseDays", "days"],
      ["marksReview", "times"],
      ["readyPositionMinutes", "min"],
      ["sosRepingMinutes", "min"],
      ["sosRepingForMinutes", "min"],
      ["chatRetentionDays", "days"],
    ],
  },
  {
    title: "care",
    fields: [
      ["careDayStartHour", "hour"],
      ["careDayEndHour", "hour"],
      ["careMaxMinutes", "min"],
      ["careCallMinSeconds", "sec"],
    ],
  },
];

/** Timings and limits Ops can tune. New tasks use them; tasks already posted keep theirs. */
export function RulesForm({ r }: { r: PlatformRules }) {
  const t = useT();
  const [state, action, pending] = useActionState<ActionResult, FormData>(saveRules, {});
  const [waves, setWaves] = useState(r.dispatchWaves);
  return (
    // sent by hand so a refused save keeps every edit (React resets <form action> forms)
    <form onSubmit={keepEntries(action)} className="flex flex-col gap-6">
      {GROUPS.map((g) => (
        <section key={g.title} className="flex flex-col gap-3">
          <h2 className="font-bold">{t(`opsRules.g.${g.title}`)}</h2>
          <div className="grid grid-cols-2 gap-3">
            {g.fields.map(([k, unit]) => (
              <label key={k} className={fieldLabel}>
                {t(`opsRules.f.${k}`)}
                <span className="flex items-center gap-2">
                  <input name={k} inputMode="numeric" defaultValue={r[k]} className={field} />
                  <span className="w-10 text-small text-ink-2">{t(`opsRules.u.${unit}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </section>
      ))}

      <section className="flex flex-col gap-3">
        <h2 className="font-bold">{t("opsRules.g.waves")}</h2>
        <p className="text-small text-ink-2">{t("opsRules.wavesHelp")}</p>
        <input type="hidden" name="waveCount" value={waves.length} />
        {waves.map((w, i) => (
          <div key={i} className="grid grid-cols-[2rem_1fr_1fr_1fr] items-end gap-2">
            <span className="pb-3 text-small font-semibold text-ink-2">{i + 1}</span>
            <label className={fieldLabel}>
              {t("opsRules.waveKm")}
              <input name={`waveKm${i}`} inputMode="numeric" defaultValue={w.radiusKm} className={field} />
            </label>
            <label className={fieldLabel}>
              {t("opsRules.waveMax")}
              <input name={`waveMax${i}`} inputMode="numeric" defaultValue={w.max} className={field} />
            </label>
            <label className={fieldLabel}>
              {t("opsRules.waveSec")}
              <input name={`waveSec${i}`} inputMode="numeric" defaultValue={w.seconds} className={field} />
            </label>
          </div>
        ))}
        <div className="flex gap-3">
          {waves.length < 8 && (
            <button
              type="button"
              className="text-small font-semibold text-brand-ink underline"
              onClick={() => setWaves([...waves, { radiusKm: 1000, max: 100, seconds: 0 }])}
            >
              {t("opsRules.waveAdd")}
            </button>
          )}
          {waves.length > 1 && (
            <button type="button" className="text-small font-semibold text-danger underline" onClick={() => setWaves(waves.slice(0, -1))}>
              {t("opsRules.waveRemove")}
            </button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-bold">{t("opsRules.g.pay")}</h2>
        <label className={fieldLabel}>
          {t("opsRules.payMode")}
          <select name="payMode" defaultValue={r.payMode} className={field}>
            <option value="direct">{t("opsRules.payDirect")}</option>
            <option value="held">{t("opsRules.payHeld")}</option>
          </select>
        </label>
        <p className="text-small text-ink-2">{t("opsRules.payHelp")}</p>
      </section>

      <Note tone="info">{t("opsRules.appliesNew")}</Note>
      {state.error && (
        <p role="alert" className="text-small text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-small text-held">{t("opsRules.saved")}</p>}
      <SubmitButton className="min-h-12 rounded-input bg-ink px-4 font-bold text-white" busy={pending}>
        {t("opsRules.save")}
      </SubmitButton>
    </form>
  );
}
