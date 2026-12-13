import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./helpers/claims";
async function fixture(): Promise<{ path: string; a: string; b: string; sku: string }> {
  return JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/stock-fixture.ts"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
test.use({ actionTimeout: 10000 });
const detail = (p: Page, title: string) =>
  p.locator("details").filter({ has: p.getByText(title, { exact: true }) });
const url = (f: Awaited<ReturnType<typeof fixture>>) =>
  `/inventory/reporting?stock=${f.a}&q=${f.sku}`;
async function save(form: Locator, label: string, reason: string) {
  await form.getByLabel("Source / reason", { exact: true }).fill(reason);
  await form
    .getByRole("checkbox", {
      name: "I reviewed the stock unit, quantities and source",
      exact: true,
    })
    .check();
  await form.getByRole("button", { name: label, exact: true }).click();
}
async function enterPreview(page: Page, text: string) {
  const p = detail(page, "Preview count file");
  if (!(await p.evaluate((e) => (e as HTMLDetailsElement).open)))
    await p.locator(":scope > summary").click();
  await p.getByLabel("Count CSV", { exact: true }).fill(text);
  await p.getByRole("button", { name: "Preview count CSV", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Count preview ·/ })).toBeVisible();
  return p;
}
const csv = (f: Awaited<ReturnType<typeof fixture>>, observed = "8") =>
  `stock_id,sku,unit,location_id,observed,lot_id\n${f.a},${f.sku},frame,practice-meadow-main,${observed},\n`;
test("manager sets reorder guidance, attributes expired lots and inspects reconciling reports on mobile", async ({
  page,
}) => {
  const f = await fixture();
  await signIn(page);
  await page.goto(url(f));
  const policy = detail(page, "Reorder policy");
  await policy.getByRole("checkbox", { name: "Enable reorder guidance", exact: true }).check();
  await policy.getByLabel("Reorder minimum", { exact: true }).fill("6");
  await policy.getByLabel("Reorder target", { exact: true }).fill("12");
  await save(policy, "Save reorder policy", "Synthetic replenishment review");
  await expect(policy.getByLabel("Reorder minimum", { exact: true })).toHaveValue("6");
  const lot = detail(page, "Record lot identity");
  await lot.locator(":scope > summary").click();
  await lot.getByLabel("Lot code", { exact: true }).fill("EXPIRED-UI");
  await lot.getByLabel("Lot expiry (optional)", { exact: true }).fill("2020-01-01");
  await save(lot, "Record lot", "Synthetic expiry evidence");
  await expect(lot.getByRole("status")).toContainText("saved");
  const assignment = detail(page, "Assign or release lot quantities");
  await assignment.locator(":scope > summary").click();
  await assignment.getByLabel("Stock lot", { exact: true }).selectOption({ index: 1 });
  await assignment.getByLabel("Lot quantity", { exact: true }).fill("4");
  await save(assignment, "Save lot attribution", "Synthetic lot verified against packaging");
  await expect(assignment.getByRole("status")).toContainText("saved");
  await expect(page.getByText("On hand 10 · Unassigned 6 frame", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Main office · 4 frame · Expired 2020-01-01", { exact: true }),
  ).toBeVisible();
  const row = page
    .locator("article")
    .filter({ hasText: f.sku })
    .filter({ has: page.getByText("Main office · Reorder suggested", { exact: true }) });
  await expect(row).toContainText("Suggested: 6 frame");
  await row.getByText("Reconcile movements", { exact: true }).click();
  await expect(row).toContainText("before 10 + change 0 = closing 10 frame");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/inventory-reporting-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/inventory-reporting-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const exportResponse = await page.request.get(`/api/inventory/export?kind=balances&q=${f.sku}`);
  expect(exportResponse.status()).toBe(200);
  expect(await exportResponse.text()).toContain('"10","0","4","6","6"');
});
test("count CSV exposes row exceptions, posts a reviewed batch once and preserves the preview", async ({
  page,
}) => {
  const f = await fixture();
  await signIn(page);
  await page.goto(url(f));
  await enterPreview(page, csv(f, ""));
  await expect(page.getByText(/Exception: Enter a whole stock-unit count/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Post reviewed count batch", exact: true }),
  ).toHaveCount(0);
  await enterPreview(page, csv(f));
  await expect(
    page.getByText("Book 10 → Observed 8 frame · Difference -2 · Unassigned", { exact: true }),
  ).toBeVisible();
  const commit = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Post reviewed count batch", exact: true }) });
  await save(commit, "Post reviewed count batch", "Synthetic reviewed CSV cycle count");
  await expect(
    page.getByText("This count batch was posted. Original preview retained.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Book 10 → Observed 8 frame · Difference -2 · Unassigned", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Post reviewed count batch", exact: true }),
  ).toHaveCount(0);
  const template = await page.request.get(`/api/inventory/export?kind=counts&q=${f.sku}`);
  expect(template.status()).toBe(200);
  expect(await template.text()).toContain('"observed","lot_id"');
  await page.goto(f.path);
  await expect(page.getByText("8 frame", { exact: true })).toBeVisible();
});
test("stale previews and policy drafts remain visible, while staff exports exclude management workflows", async ({
  page,
}) => {
  const f = await fixture();
  await signIn(page);
  await page.goto(url(f));
  await enterPreview(page, csv(f));
  const other = await page.context().newPage();
  await other.goto(url(f));
  const stalePolicy = detail(other, "Reorder policy");
  await stalePolicy.getByLabel("Reorder minimum", { exact: true }).fill("7");
  await stalePolicy.getByLabel("Reorder target", { exact: true }).fill("14");
  await stalePolicy
    .getByLabel("Source / reason", { exact: true })
    .fill("Retain stale stock policy");
  const policy = detail(page, "Reorder policy");
  await policy.getByLabel("Reorder target", { exact: true }).fill("20");
  await save(policy, "Save reorder policy", "Synthetic changed policy source");
  await expect(
    page.getByText("Preview source changed. Create a new preview before posting.", { exact: true }),
  ).toBeVisible();
  await stalePolicy
    .getByRole("checkbox", {
      name: "I reviewed the stock unit, quantities and source",
      exact: true,
    })
    .check();
  await stalePolicy.getByRole("button", { name: "Save reorder policy", exact: true }).click();
  await expect(stalePolicy.getByRole("status")).toContainText("source changed");
  await expect(stalePolicy.getByLabel("Reorder minimum", { exact: true })).toHaveValue("7");
  await other.close();
  await signIn(page, "frontdesk@iris.test");
  await page.goto(url(f));
  await expect(
    page.getByRole("heading", { name: "Replenishment & stock reports", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save reorder policy", exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("heading", { name: "Reviewed CSV cycle counts", exact: true }),
  ).toHaveCount(0);
  expect((await page.request.get("/api/inventory/export?kind=counts")).status()).toBe(403);
  expect((await page.request.get(`/api/inventory/export?kind=balances&q=${f.sku}`)).status()).toBe(
    200,
  );
});
