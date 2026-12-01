import { expect, test } from "@playwright/test";
import { insertDeal, runCommand } from "@/lib/db/deals";
import { actorFromProfile } from "@/lib/db/mapping";
import { amountDue, createErrand } from "@/lib/engine";
import { pricingConfig } from "@/lib/pricing";
import { NAMES, PHONES, cancelIfOpen, db, errand, ledgerClean, loginAs, profile } from "./support";

/**
 * Sharing your own number for a live job (2026-12-01): a normal phone call when data runs out.
 * The other person sees it only after you choose to share, and only while the job is live.
 */
test.describe.configure({ mode: "serial" });

const created: string[] = [];
test.afterAll(async () => {
  await cancelIfOpen(created);
  expect(await ledgerClean()).toEqual([]);
});

test("the customer shares their number; the helper can call it; stopping hides it again", async ({ browser }, info) => {
  const [sol, bat] = await Promise.all([profile(NAMES.solongo), profile(NAMES.bat)]);
  const cfg = await pricingConfig();
  const now = Date.now();
  const t = createErrand(
    {
      id: crypto.randomUUID(),
      title: "[verify] share number",
      description: "x",
      category: "queue",
      mode: "now",
      address: "Test",
      itemBudget: 0,
      fee: cfg.minFee + 1000,
      customerId: sol.id,
    },
    { now, actor: actorFromProfile(sol, now) },
    cfg,
  );
  await insertDeal(db, t);
  const id = t.deal.id;
  created.push(id);
  await runCommand(db, id, { type: "apply", note: "" }, actorFromProfile(bat, Date.now()));
  await runCommand(db, id, { type: "choose", helperId: bat.id }, actorFromProfile(sol, Date.now()));
  await runCommand(
    db,
    id,
    { type: "confirm_payment", providerRef: `e2e-${id}`, amount: amountDue(await errand(id)) },
    { kind: "provider" },
  );

  const h = await browser.newContext();
  await loginAs(h, PHONES.bat);
  const hp = await h.newPage();
  await hp.goto(`/jobs/${id}`);
  await expect(hp.getByRole("link", { name: /залгах · 8800 0001/ })).toHaveCount(0); // not shared yet

  const c = await browser.newContext();
  await loginAs(c, PHONES.solongo);
  const cp = await c.newPage();
  await cp.goto(`/tasks/${id}`);
  await cp.getByRole("button", { name: "Энэ ажилд утасны дугаараа хуваалцах" }).click();
  await cp.screenshot({ path: info.outputPath("customer-share-sheet.png") });
  await cp.locator("dialog[open]").getByRole("button", { name: "Дугаараа хуваалцах" }).click();
  await expect(cp.getByText(/дугаараа хуваалцсан/)).toBeVisible();

  await hp.reload();
  const call = hp.getByRole("link", { name: /залгах · 8800 0001/ });
  await expect(call).toHaveAttribute("href", "tel:+97688000001");
  await hp.screenshot({ path: info.outputPath("helper-call-link.png"), fullPage: true });

  await cp.getByRole("button", { name: "Болих" }).click();
  await expect(cp.getByRole("button", { name: "Энэ ажилд утасны дугаараа хуваалцах" })).toBeVisible();
  await hp.reload();
  await expect(hp.getByRole("link", { name: /залгах · 8800 0001/ })).toHaveCount(0);
  await Promise.all([c.close(), h.close()]);
});
