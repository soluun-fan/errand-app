import { ChevronRight, Star } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { T } from "@/i18n";
import { Avatar } from "./ui";

export interface OfferPerson {
  name: string;
  rating: number | null;
  ratingCount: number;
  completed: number;
  verified: boolean;
}

/** UI-FLOWS C4 offer card: name, ✓ level, ★ rating (count), jobs done, message, Choose. */
export function OfferCard({
  person,
  note,
  t,
  action,
  badge,
  badgeNote,
  href,
  organization,
}: {
  /** Why it's recommended, e.g. "closest · best rated". */
  badgeNote?: string;
  person: OfferPerson;
  note?: string;
  t: T;
  action?: ReactNode;
  /** e.g. "Санал болгосон" on the best-ranked applicant. */
  badge?: string;
  /** The helper's public profile (reviews, badges, jobs done). */
  href?: string;
  organization?: { id: string; name: string };
}) {
  return (
    <div className={`flex flex-col gap-2 rounded-card bg-bg p-4 shadow-card ${badge ? "border-2 border-brand" : ""}`}>
      {badge && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-bg px-2.5 py-0.5 text-caption font-bold text-brand-ink">
            <Star aria-hidden size={12} className="fill-brand text-brand" /> {badge}
          </span>
          {badgeNote && <span className="text-meta text-ink-2">{badgeNote}</span>}
        </p>
      )}
      {/* who: name gets the full width; badges wrap under it */}
      <div className="flex items-center gap-3">
        <Avatar name={person.name} size={52} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-title font-semibold">{person.name}</p>
          <p className="mt-0.5 flex flex-wrap gap-1">
            <span
              className={`rounded-full px-1.5 py-0.5 text-tiny font-bold ${person.verified ? "bg-held-bg text-held" : "bg-warn-bg text-warn"}`}
            >
              {person.verified ? t("kyc.badgeVerified") : t("kyc.badgeUnverified")}
            </span>
          </p>
          <p className="text-small text-ink-2">
            {person.rating !== null ? (
              <>
                <span className="text-warn">★</span> {person.rating} ({person.ratingCount})
              </>
            ) : (
              t("deal.newHelper")
            )}{" "}
            · {t("deal.tasks", { n: person.completed })}
          </p>
        </div>
      </div>
      {organization && (
        <Link href={`/orgs/${organization.id}`} className="text-small font-semibold text-brand-ink">
          {t("org.payee", { name: organization.name })}
        </Link>
      )}
      {note && <p className="rounded-input bg-fill p-2.5 text-body text-ink [text-indent:-0.42em]">“{note}”</p>}
      {href && (
        <Link href={href} className="flex min-h-10 items-center gap-1 self-start text-small font-semibold text-brand-ink">
          {t("care.viewApplicant")} <ChevronRight aria-hidden size={16} />
        </Link>
      )}
      {/* actions on their own row, so buttons never squeeze the name */}
      {action && <div className="border-t border-line pt-3 [&>*]:w-full">{action}</div>}
    </div>
  );
}
