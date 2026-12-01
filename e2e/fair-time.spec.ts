import { expect, test, type Browser } from "@playwright/test";
import { insertDeal, runCommand } from "@/lib/db/deals";
import { actorFromProfile } from "@/lib/db/mapping";
import { amountDue, createErrand } from "@/lib/engine";
import { pricingConfig } from "@/lib/pricing";
import { NAMES, PHONES, cancelIfOpen, db, errand, ledgerClean, loginAs, profile } from "./support";

/**
 * Fair time (owner, 2026-12-01: "no wrongful penalty on both sides"): the helper sees their arrive
 * time before taking a job; the customer can ask them to come later; "customer isn't here" waits
 * for the booked time; either side can change the job's length, priced at the Ops rate.
 */
test.describe.configure({ mode: "serial" });

const created: string[] = [];
test.afterAll(async () => {
  await cancelIfOpen(created);
  expect(await ledgerClean()).toEqual([]);
});

async function task(opts: { title: string; scheduledAt?: number; chosen?: boolean; started?: boolean }): Promise<string> {
  const [sol, bat] = await Promise.all([profile(NAMES.solongo), profile(NAMES.bat)]);
  const cfg = await pricingConfig();
  const now = Date.now();
  const t = createErrand(
    {
      id: crypto.randomUUID(),
      title: opts.title,
      description: "x",
      category: "queue",
      mode: opts.scheduledAt ? "schedule" : "now",
      scheduledAt: opts.scheduledAt ?? null,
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
  const id = t.deal.id;
  created.push(id);
  if (opts.chosen === false) return id;
  await runCommand(db, id, { type: "apply", note: "" }, actorFromProfile(bat, Date.now()));
  await runCommand(db, id, { type: "choose", helperId: bat.id }, actorFromProfile(sol, Date.now()));
  await runCommand(
    db,
    id,
    { type: "confirm_payment", providerRef: `e2e-${id}`, amount: amountDue(await errand(id)) },
    { kind: "provider" },
  );
  if (opts.started) await runCommand(db, id, { type: "start" }, actorFromProfile(bat, Date.now()));
  return id;
}

async function as(browser: Browser, phone: string) {
  const ctx = await browser.newContext();
  await loginAs(ctx, phone);
  return { ctx, page: await ctx.newPage() };
}

test("before taking a job, the helper sees how long they'd have to arrive", async ({ browser }, info) => {
  const id = await task({ title: "[verify] fair time open", chosen: false });
  const h = await as(browser, PHONES.bat);
  await h.page.goto(`/jobs/${id}`);
  await expect(h.page.getByText(/^Сонгогдвол:/)).toBeVisible();
  await h.page.screenshot({ path: info.outputPath("helper-if-chosen.png"), fullPage: true });
  await h.ctx.close();
});

test("the customer asks the helper to come later; the helper is told it never counts against them", async ({ browser }, info) => {
  const id = await task({ title: "[verify] fair time later" });
  const c = await as(browser, PHONES.solongo);
  await c.page.goto(`/tasks/${id}`);
  await c.page.getByRole("button", { name: "Хойшлуулж ирүүлэх үү?" }).click();
  const sheet = c.page.locator("dialog[open]");
  await sheet.getByText("30 минут хойно").click();
  await c.page.screenshot({ path: info.outputPath("customer-come-later.png") });
  await sheet.getByRole("button", { name: "Хүсэх" }).click();
  await expect.poll(async () => (await errand(id)).customerDelayMinutes, { timeout: 30_000 }).toBe(30);
  await c.ctx.close();

  const h = await as(browser, PHONES.bat);
  await h.page.goto(`/jobs/${id}`);
  await expect(h.page.getByText(/Захиалагч хойно ирэхийг хүссэн/)).toBeVisible();
  await h.ctx.close();
});

test("'customer isn't here' waits for the booked time", async ({ browser }, info) => {
  const id = await task({ title: "[verify] fair time booked", scheduledAt: Date.now() + 3 * 3_600_000, started: true });
  const h = await as(browser, PHONES.bat);
  await h.page.goto(`/jobs/${id}`);
  await expect(h.page.getByText(/эхлэн мэдэгдэж болно/)).toBeVisible();
  await expect(h.page.getByRole("button", { name: "Захиалагч байхгүй байна" })).toHaveCount(0);
  await h.page.screenshot({ path: info.outputPath("helper-absent-later.png"), fullPage: true });
  await h.ctx.close();
});

test("the helper asks for more time at their own price; the customer sees the new length and price and agrees", async ({
  browser,
}, info) => {
  const id = await task({ title: "[verify] fair time length", started: true });
  const before = await errand(id);
  const h = await as(browser, PHONES.bat);
  await h.page.goto(`/jobs/${id}`);
  await h.page.getByRole("button", { name: "Ажлын хугацааг өөрчлөх" }).click();
  const sheet = h.page.locator("dialog[open]");
  await h.page.screenshot({ path: info.outputPath("helper-time-sheet.png") });
  // the helper names the price for the extra time themselves (owner: "the person should decide it")
  await sheet.getByLabel(/Шинэ үнэ/).fill(String(before.fee + 4000));
  await sheet.getByRole("button", { name: "Үнээ илгээх" }).click();
  await expect.poll(async () => (await errand(id)).priceChange?.fee, { timeout: 30_000 }).toBe(before.fee + 4000);
  await expect.poll(async () => (await errand(id)).priceChange?.minutes, { timeout: 30_000 }).toBe(before.details.minutes + 30);
  await h.ctx.close();

  const c = await as(browser, PHONES.solongo);
  await c.page.goto(`/tasks/${id}`);
  await expect(c.page.getByText(/^Хугацаа:/)).toBeVisible();
  await c.page.screenshot({ path: info.outputPath("customer-time-proposal.png"), fullPage: true });
  await c.page.getByRole("button", { name: "Зөвшөөрөх" }).click();
  await expect.poll(async () => (await errand(id)).priceChange?.status, { timeout: 30_000 }).toBe("awaiting_payment");
  await c.ctx.close();
});
