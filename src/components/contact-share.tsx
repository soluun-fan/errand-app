import { Phone } from "lucide-react";
import type { T } from "@/i18n";
import type { ContactShareView } from "@/lib/contact-share";
import { InlineAction } from "./inline-action";
import { ConfirmSheet, type FormAction } from "./sheet";
import { btn } from "./ui";

/**
 * "Share my number for this job" (2026-12-01): a normal phone call when data runs out. The other
 * person's number appears only if THEY chose to share it; yours only if you do. Live jobs only.
 */
export function ContactShare({
  dealId,
  view,
  otherName,
  action,
  t,
}: {
  dealId: string;
  view: ContactShareView;
  otherName: string;
  action: FormAction;
  t: T;
}) {
  const fields = { dealId };
  return (
    <div className="flex flex-col gap-2">
      {view.theirs && (
        <a href={`tel:${view.theirs.tel}`} className={`${btn.secondary} w-full`}>
          <Phone aria-hidden size={18} /> {t("contactShare.call", { name: otherName, phone: view.theirs.display })}
        </a>
      )}
      {view.mine ? (
        <p className="flex flex-wrap items-center gap-x-2 text-small text-ink-2">
          {t("contactShare.youShared", { name: otherName })}
          <InlineAction
            action={action}
            fields={{ ...fields, intent: "unshare_number" }}
            label={t("contactShare.stop")}
            className={`${btn.text} min-h-10 px-1`}
          />
        </p>
      ) : (
        <ConfirmSheet
          action={action}
          fields={{ ...fields, intent: "share_number" }}
          trigger={t("contactShare.share")}
          triggerClass={`${btn.text} min-h-10 self-start px-1 text-brand-ink`}
          title={t("contactShare.title", { name: otherName })}
          body={t("contactShare.body", { name: otherName })}
          confirmLabel={t("contactShare.confirm")}
        />
      )}
    </div>
  );
}
