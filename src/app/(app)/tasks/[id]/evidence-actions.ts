"use server";

import { refresh } from "next/cache";
import { getT } from "@/i18n/server";
import { getViewer } from "@/lib/auth";
import { loadDeal } from "@/lib/db/deals";
import { MAX_PROOF_BYTES, PROOF_MIME, createUploadSlot, proofCount, recordProof, type UploadSlot } from "@/lib/proofs";
import { createAdminClient } from "@/lib/supabase/admin";

/** Photos each side may add to a dispute (2026-12-02); shown to both and to our team. */
const MAX_EVIDENCE = 4;

/** The customer or the chosen helper of a disputed task, or null. */
async function party(dealId: string): Promise<{ userId: string } | null> {
  const viewer = await getViewer();
  if (!viewer || !/^[0-9a-f-]{36}$/i.test(dealId)) return null;
  const deal = await loadDeal(createAdminClient(), dealId);
  if (!deal || deal.type !== "errand" || deal.status !== "disputed") return null;
  const id = viewer.profile.id;
  return id === deal.customerId || id === deal.helperId ? { userId: id } : null;
}

export async function prepareEvidence(dealId: string, mime: string, bytes: number): Promise<UploadSlot | { error: string }> {
  const t = await getT();
  const p = await party(dealId);
  if (!p) return { error: t("error.changed") };
  if (!(PROOF_MIME as readonly string[]).includes(mime) || !mime.startsWith("image/")) return { error: t("proof.badType") };
  if (!(typeof bytes === "number" && bytes > 0 && bytes <= MAX_PROOF_BYTES)) return { error: t("proof.tooBig") };
  if ((await proofCount(dealId, "evidence", p.userId)) >= MAX_EVIDENCE) return { error: t("evidence.full", { n: MAX_EVIDENCE }) };
  return createUploadSlot(dealId, "evidence", mime);
}

export async function submitEvidence(raw: {
  dealId: string;
  path: string;
  mime: string;
  bytes: number;
  sha256: string | null;
  dhash: string | null;
  takenAt: number | null;
}): Promise<{ error?: string }> {
  const t = await getT();
  const dealId = String(raw?.dealId ?? "");
  const p = await party(dealId);
  if (!p) return { error: t("error.changed") };
  if ((await proofCount(dealId, "evidence", p.userId)) >= MAX_EVIDENCE) return { error: t("evidence.full", { n: MAX_EVIDENCE }) };
  const clean = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : null);
  const mime = String(raw.mime);
  if (!(PROOF_MIME as readonly string[]).includes(mime) || !mime.startsWith("image/")) return { error: t("proof.badType") };
  try {
    await recordProof({
      dealId,
      kind: "evidence",
      path: String(raw.path),
      mime,
      bytes: Number(raw.bytes),
      sha256: clean(raw.sha256, /^[0-9a-f]{64}$/),
      dhash: clean(raw.dhash, /^[0-9a-f]{16}$/),
      amount: null,
      lat: null,
      lng: null,
      takenAt: Number.isFinite(raw.takenAt) ? raw.takenAt : null,
      uploadedBy: p.userId,
    });
  } catch {
    return { error: t("proof.failed") };
  }
  refresh();
  return {};
}
