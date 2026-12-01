"use client";

import { useState } from "react";
import { Eye, FileText } from "lucide-react";
import { Ico } from "@/components/icon";
import { btn } from "@/components/ui";
import { useT } from "@/i18n/client";
import { KYC_DOCS, type KycDoc } from "@/lib/kyc-rules";
import { revealKycDocs } from "../actions";

type Files = Partial<Record<KycDoc, { url: string; pdf: boolean }>>;

/**
 * ID photos stay hidden until Ops taps "Show" (2026-12-01): nothing appears on screen by accident,
 * and every look is written to the Ops audit log. Links last 5 minutes; after that, Show again.
 */
export function KycDocs({ appId, docs }: { appId: string; docs: Partial<Record<KycDoc, { pdf: boolean }>> }) {
  const t = useT();
  const [files, setFiles] = useState<Files | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function show() {
    setBusy(true);
    setError(null);
    try {
      const r = await revealKycDocs(appId);
      if ("error" in r) setError(r.error);
      else setFiles(r.files);
    } catch {
      setError(t("error.generic"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        {KYC_DOCS.map((d) => {
          const f = files?.[d];
          return (
            <figure key={d} className="flex flex-col gap-1">
              {f ? (
                f.pdf ? (
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className={`${btn.secondary} aspect-[4/3] w-full`}>
                    <Ico as={FileText} /> {t("ops.openPdf")}
                  </a>
                ) : (
                  <a href={f.url} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- 5-minute signed URL */}
                    <img
                      src={f.url}
                      alt={t(`kyc.docs.${d}`)}
                      className="aspect-[4/3] w-full rounded-input bg-fill object-cover"
                      onError={() => setFiles(null)}
                    />
                  </a>
                )
              ) : (
                <div className="aspect-[4/3] w-full rounded-input bg-fill" />
              )}
              <figcaption className="text-small text-ink-2">
                {t(`kyc.docs.${d}`)}
                {!docs[d] && ` · ${t("ops.docMissing")}`}
              </figcaption>
            </figure>
          );
        })}
      </div>
      {!files && (
        <>
          <button type="button" onClick={show} disabled={busy} className={`${btn.secondary} w-full`}>
            <Ico as={Eye} /> {t("ops.showDocs")}
          </button>
          <p className="text-small text-ink-2">{t("ops.showDocsNote")}</p>
        </>
      )}
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
