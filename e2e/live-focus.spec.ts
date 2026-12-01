import { expect, test } from "@playwright/test";
import { insertDeal, runCommand } from "@/lib/db/deals";
import { actorFromProfile } from "@/lib/db/mapping";
import { amountDue, createErrand } from "@/lib/engine";
import { pricingConfig } from "@/lib/pricing";
import { NAMES, PHONES, cancelIfOpen, db, errand, ledgerClean, loginAs, profile } from "./support";

/**
 * A task under way leads the app on both sides (owner, 2026-12-01, "like Google Maps directions"):
 * opening the app goes straight to it, Home / Jobs start with a big live panel, and the other tabs
 * show a "back to your task" bar.
 */
test.describe.configure({ mode: "serial" });

const created: string[] = [];
let id = "";

test.beforeAll(async () => {
  const [sol, bat] = await Promise.all([profile(NAMES.solongo), profile(NAMES.bat)]);
  const cfg = await pricingConfig();
  const now = Date.now();
  const t = createErrand(
    {
      id: crypto.randomUUID(),
      title: "[verify] live focus",
      description: "x",
      category: "queue",
      mode: "now",
      address: "Test",
      location: { lat: 47.9186, lng: 106.9177 },
      itemBudget: 0,
      fee: cfg.minFee + 1000,
      customerId: sol.id,
    },
    { now, actor: actorFromProfile(sol, now) },
    cfg,
  );
  await insertDeal(db, t);
  id = t.deal.id;
  created.push(id);
  await runCommand(db, id, { type: "apply", note: "" }, actorFromProfile(bat, Date.now()));
  await runCommand(db, id, { type: "choose", helperId: bat.id }, actorFromProfile(sol, Date.now()));
  await runCommand(
    db,
    id,
    { type: "confirm_payment", providerRef: `e2e-${id}`, amount: amountDue(await errand(id)) },
    { kind: "provider" },
  );
  expect((await errand(id)).status).toBe("matched");
});
test.afterAll(async () => {
  await cancelIfOpen(created);
  expect(await ledgerClean()).toEqual([]);
});

test("the customer: opening the app goes to the task; Home leads with it; other tabs show the bar", async ({ browser }, info) => {
  const ctx = await browser.newContext();
  await loginAs(ctx, PHONES.solongo);
  const page = await ctx.newPage();
  await page.goto("/");
  await page.waitForURL(new RegExp(`/tasks/${id}`));
  // once per task per session: Home now stays Home
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Яг одоо" });
  await expect(panel.getByText("ирэхээр бэлдэж байна")).toBeVisible();
  await expect(panel.getByText(/гэхэд ирнэ/)).toBeVisible();
  await page.waitForTimeout(3000); // map tiles
  await page.screenshot({ path: info.outputPath("customer-home.png"), fullPage: false });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath("customer-home-1280.png"), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/profile");
  const bar = page.getByRole("link", { name: /^Даалгавар руугаа буцах:/ });
  await expect(bar).toBeVisible();
  await page.screenshot({ path: info.outputPath("customer-profile-bar.png"), fullPage: false });
  await bar.click();
  await page.waitForURL(new RegExp(`/tasks/${id}`));
  await ctx.close();
});

test("the helper: opening the app goes to the job; Jobs leads with it", async ({ browser }, info) => {
  const ctx = await browser.newContext({ permissions: ["geolocation"], geolocation: { latitude: 47.918, longitude: 106.917 } });
  await loginAs(ctx, PHONES.bat);
  const page = await ctx.newPage();
  await page.goto("/jobs");
  await page.waitForURL(new RegExp(`/jobs/${id}`));
  await page.goto("/jobs");
  const panel = page.getByRole("region", { name: "Яг одоо" });
  await expect(panel.getByText("Ажил руугаа явна уу")).toBeVisible();
  await expect(panel.getByRole("link", { name: /Даалгаврыг нээх/ })).toHaveAttribute("href", `/jobs/${id}`);
  await page.waitForTimeout(3000); // map tiles
  await page.screenshot({ path: info.outputPath("helper-jobs.png"), fullPage: false });
  await page.goto("/earnings");
  await expect(page.getByRole("link", { name: /^Даалгавар руугаа буцах:/ })).toBeVisible();
  await ctx.close();
});

test("when the job ends, the panel and the bar go away", async ({ browser }) => {
  await cancelIfOpen(created);
  const ctx = await browser.newContext();
  await loginAs(ctx, PHONES.solongo);
  const page = await ctx.newPage();
  await page.goto("/profile");
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^Даалгавар руугаа буцах:/ })).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Яг одоо" })).toHaveCount(0);
  await ctx.close();
});
