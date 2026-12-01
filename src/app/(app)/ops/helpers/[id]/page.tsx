import { notFound } from "next/navigation";
import { CategoryIcon } from "@/components/category-icon";
import { ConfirmSheet } from "@/components/sheet";
import { Card, FlowHeader, Note, PrimaryBar, btn, field, fieldLabel } from "@/components/ui";
import Link from "next/link";
import { getLocale, getT } from "@/i18n/server";
import { getViewer } from "@/lib/auth";
import { CATEGORIES } from "@/lib/engine";
import { fmtDateTime } from "@/lib/format";
import { applicationForOps, duplicateApplications, noteApplicationViewed } from "@/lib/kyc";
import { decideKyc, reopenKyc } from "../actions";
import { KycDocs } from "./kyc-docs";
import { titled } from "@/lib/page-title";

export const generateMetadata = titled("ops.title");

const CHECKS = ["name", "last4", "age", "selfie", "payout"] as const;

/**
 * One application for Ops: documents through 5-minute links, the entered details, a checklist, and
 * Approve / Ask for changes / Reject. Admins only (others get a 404).
 */
export default async function OpsApplicationPage({ params }: PageProps<"/ops/helpers/[id]">) {
  const viewer = await getViewer();
  if (!viewer || viewer.profile.role !== "admin") notFound();
  const { id } = await params;
  const [t, locale, app] = await Promise.all([getT(), getLocale(), applicationForOps(id)]);
  if (!app) notFound();
  const [, dupes] = await Promise.all([noteApplicationViewed(viewer.profile.id, app.userId, app.id), duplicateApplications(app)]);
  const fields = { appId: app.id };
  const note = (
    <label className={fieldLabel}>
      {t("ops.note")}
      <textarea name="note" rows={3} maxLength={500} className={field} />
    </label>
  );
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-4 text-body">
      <span className="text-ink-2">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );

  return (
    <>
      <FlowHeader href="/ops/helpers" label={t("common.back")} title={app.legalName} />
      <p className="text-small text-ink-2">
        {/* a customer's ID check (2026-11-26) is reviewed the same way, but verifies the person only */}
        <span className="mr-2 rounded-full bg-fill px-2 py-0.5 text-caption font-semibold text-ink">
          {t(app.purpose === "identity" ? "ops.purposeIdentity" : "ops.purposeHelper")}
        </span>
        {t("ops.submitted", { when: fmtDateTime(app.submittedAt, locale) })}
      </p>

      {dupes.length > 0 && (
        <Note tone="bad">
          <b>{t("ops.dupeTitle", { n: dupes.length })}</b>
          <br />
          {t("ops.dupeBody")}{" "}
          {dupes.map((d, i) => (
            <Link key={d.id} href={`/ops/helpers/${d.id}`} className="font-semibold underline">
              {i > 0 ? ", " : ""}
              {t("ops.dupeOpen", { n: i + 1 })}
            </Link>
          ))}
        </Note>
      )}

      <KycDocs appId={app.id} docs={app.docs} />

      <Card>
        <h2 className="font-bold">{t("ops.person")}</h2>
        {row(t("kyc.legalName"), app.legalName)}
        {row(t("kyc.birthDate"), app.birthDate ?? "—")}
        {row(t("kyc.idLast4"), app.idLast4)}
        {row(t("profile.title"), app.profileName || "—")}
      </Card>
      {app.payout && (
        <Card>
          <h2 className="font-bold">{t("ops.payout")}</h2>
          {row(t("kyc.bank"), app.payout.bank)}
          {row(t("kyc.account"), app.payout.accountMasked)}
          {row(t("kyc.holder"), app.payout.holderName)}
        </Card>
      )}
      <Card>
        <h2 className="font-bold">{t("ops.checklist")}</h2>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-body">
          {CHECKS.filter((c) => app.purpose === "helper" || c !== "payout").map((c) => (
            <li key={c}>{t(`ops.checks.${c}`)}</li>
          ))}
        </ul>
      </Card>

      {app.status === "submitted" && (
        <PrimaryBar>
          <ConfirmSheet
            action={decideKyc}
            fields={{ ...fields, decision: "approve" }}
            trigger={t("ops.approve")}
            triggerClass={`${btn.primary} w-full`}
            title={t("ops.approve")}
            body={t(app.purpose === "identity" ? "ops.approveIdentityBody" : "ops.approveBody", { name: app.legalName })}
            confirmLabel={t("ops.approve")}
          >
            {app.purpose === "helper" && (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-body font-medium text-ink-2">{t("ops.categories")}</legend>
                <div className="flex flex-wrap gap-3">
                  {CATEGORIES.map((c) => (
                    <label key={c.id} className="flex min-h-11 items-center gap-2 text-body">
                      <input
                        type="checkbox"
                        name="categories"
                        value={c.id}
                        defaultChecked={app.categories.includes(c.id)}
                        className="h-5 w-5 accent-ink"
                      />
                      <CategoryIcon id={c.id} size={16} /> {t(`categoryShort.${c.id}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </ConfirmSheet>
          <div className="flex flex-wrap justify-center gap-1">
            <ConfirmSheet
              action={decideKyc}
              fields={{ ...fields, decision: "changes_requested" }}
              trigger={t("ops.changes")}
              triggerClass={btn.text}
              title={t("ops.changes")}
              confirmLabel={t("ops.changes")}
            >
              {note}
            </ConfirmSheet>
            <ConfirmSheet
              action={decideKyc}
              fields={{ ...fields, decision: "reject" }}
              trigger={t("ops.reject")}
              triggerClass={btn.textDanger}
              title={t("ops.reject")}
              body={t("ops.rejectBody", { name: app.legalName })}
              confirmLabel={t("ops.reject")}
              confirmClass={btn.danger}
            >
              {note}
            </ConfirmSheet>
          </div>
        </PrimaryBar>
      )}
      {/* an approval made with wrong (e.g. test) details: undo it so the person verifies again */}
      {app.status === "approved" && (
        <PrimaryBar>
          <ConfirmSheet
            action={reopenKyc}
            fields={fields}
            trigger={t("ops.reopen")}
            triggerClass={`${btn.secondary} w-full`}
            title={t("ops.reopenTitle", { name: app.legalName })}
            body={t("ops.reopenBody")}
            confirmLabel={t("ops.reopen")}
            confirmClass={btn.danger}
          >
            {note}
          </ConfirmSheet>
        </PrimaryBar>
      )}
    </>
  );
}
