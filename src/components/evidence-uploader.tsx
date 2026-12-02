"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { prepareEvidence, submitEvidence } from "@/app/(app)/tasks/[id]/evidence-actions";
import { useT } from "@/i18n/client";
import { compressImage, dhashOfBitmap, sha256Hex } from "@/lib/image-client";
import { browserClient } from "@/lib/supabase/browser";
import { UserError, shownError } from "@/lib/user-error";
import { btn } from "./ui";

/** "Add photos" to a dispute (2026-12-02), for either side: compress → fingerprint → signed upload → record. */
export function EvidenceUploader({ dealId }: { dealId: string }) {
  const t = useT();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const c = await compressImage(file);
      const blob = c.blob;
      const mime = "image/jpeg";
      const slot = await prepareEvidence(dealId, mime, blob.size);
      if ("error" in slot) throw new UserError(slot.error);
      const up = await browserClient().storage.from("proofs").uploadToSignedUrl(slot.path, slot.token, blob, { contentType: mime });
      if (up.error) throw new UserError(t("proof.failed"));
      const r = await submitEvidence({
        dealId,
        path: slot.path,
        mime,
        bytes: blob.size,
        sha256: await sha256Hex(blob),
        dhash: dhashOfBitmap(c.bitmap) || null,
        takenAt: file.lastModified || null,
      });
      if (r.error) throw new UserError(r.error);
      router.refresh();
    } catch (e) {
      setError(shownError(e, t("proof.failed")));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <input ref={input} type="file" accept="image/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`${btn.secondary} w-full`}>
        {busy ? t("proof.uploading") : t("evidence.add")}
      </button>
      <p className="text-small text-ink-2">{t("evidence.help")}</p>
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
