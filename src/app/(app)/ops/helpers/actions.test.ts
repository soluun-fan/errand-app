import { beforeEach, expect, it, vi } from "vitest";

/** ID photos only for Ops, and every look is in the Ops log (2026-12-01, docs/data-access.md). */
const { getViewer, kycDocLinks, audit } = vi.hoisted(() => ({ getViewer: vi.fn(), kycDocLinks: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/i18n/server", () => ({ getT: async () => (key: string) => key }));
vi.mock("@/lib/auth", () => ({ getViewer }));
vi.mock("@/lib/push", () => ({ notify: vi.fn() }));
vi.mock("@/lib/safety", () => ({ audit }));
vi.mock("@/lib/kyc", () => ({
  kycDocLinks,
  applicationForOps: vi.fn(),
  decide: vi.fn(),
  reopenVerification: vi.fn(),
  revokeHelper: vi.fn(),
  setComputerAllowed: vi.fn(),
}));

import { revealKycDocs } from "./actions";

const APP = "11111111-1111-4111-8111-111111111111";
const files = { selfie: { url: "https://signed/selfie", pdf: false } };

beforeEach(() => {
  vi.resetAllMocks();
  kycDocLinks.mockResolvedValue({ userId: "helper", files });
});

it("a signed-out visitor is sent to log in", async () => {
  getViewer.mockResolvedValue(null);
  await expect(revealKycDocs(APP)).rejects.toThrow("redirect:/login");
  expect(kycDocLinks).not.toHaveBeenCalled();
});

it("anyone who isn't Ops gets no links", async () => {
  getViewer.mockResolvedValue({ profile: { id: "someone", role: "helper" } });
  expect(await revealKycDocs(APP)).toEqual({ error: "ops.notAdmin" });
  expect(kycDocLinks).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
});

it("Ops gets the links and the look is logged with who and whose ID", async () => {
  getViewer.mockResolvedValue({ profile: { id: "owner", role: "admin" } });
  expect(await revealKycDocs(APP)).toEqual({ files });
  expect(audit).toHaveBeenCalledWith("owner", "kyc.docs_viewed", "helper", { appId: APP });
});

it("an unknown application gives no links and no log line", async () => {
  getViewer.mockResolvedValue({ profile: { id: "owner", role: "admin" } });
  kycDocLinks.mockResolvedValue(null);
  expect(await revealKycDocs(APP)).toEqual({ error: "error.changed" });
  expect(audit).not.toHaveBeenCalled();
});
