import "server-only";
import type { T } from "@/i18n";
import { fmtMoney } from "@/lib/format";
import { feeDescription } from "@/lib/fee-text";
import { lowestMinFee } from "@/lib/engine";
import { liveCategories } from "@/lib/orgs";
import { getPricing, pricingConfig } from "@/lib/pricing";
import { getRules } from "@/lib/rules";

/**
 * The live numbers the Terms and the Helper agreement quote — so the documents always say what the
 * app actually does (every amount is an Ops setting).
 */
export async function legalParams(t: T): Promise<Record<string, string | number>> {
  const [p, r, cfg, live] = await Promise.all([getPricing(), getRules(), pricingConfig(), liveCategories()]);
  const tiers = feeDescription(p, t, "; ");
  return {
    tiers,
    // the cheapest floor among the kinds open today (shopping 3,000₮), not the general base price
    minPrice: fmtMoney(lowestMinFee(live, cfg)),
    maxJob: fmtMoney(p.maxJobTotal),
    freeTasks: p.freeOpenTasks,
    extraFee: fmtMoney(p.extraTaskFee),
    tripFee: fmtMoney(p.cancelFee),
    payNow: r.paymentWindowMinutes,
    payBooked: r.paymentWindowBookedMinutes,
    checkHours: r.checkHours,
    grace: r.backOutGraceMinutes,
    pause1: r.pauseDaysFirst,
    pause2: r.pauseDaysSecond,
    pause3: r.pauseDaysMore,
    withdrawMin: fmtMoney(r.withdrawMin),
    perDay: r.withdrawalsPerDay,
    autoDays: r.autoPayoutDays,
    dayjobCap: r.dayjobPairMonthCap,
    routeDays: r.routeRetentionDays,
  };
}
