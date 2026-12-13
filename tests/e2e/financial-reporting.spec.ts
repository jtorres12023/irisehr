import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { parse } from "csv-parse/sync";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
function fixture(): {
  practiceId: string;
  practiceName: string;
  invoiceId: string;
  patientId: string;
  day: string;
} {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/financial-report-fixture.ts"],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function open(page: Page, f: ReturnType<typeof fixture>) {
  await signIn(page);
  if (!(await page.locator(".breadcrumb").innerText()).includes(f.practiceName)) {
    await page.getByLabel("Practice", { exact: true }).selectOption(f.practiceId);
    await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  }
  await expect(page.locator(".breadcrumb")).toContainText(f.practiceName);
  await page.goto("/reports");
}
async function run(page: Page, title: string) {
  await page
    .getByRole("button", { name: "Financial overview · practice-wide", exact: true })
    .click();
  await page.getByLabel("Report title", { exact: true }).fill(title);
  await page.getByLabel("From clinic date", { exact: true }).fill("2026-06-14");
  await page.getByLabel("Through clinic date", { exact: true }).fill("2026-06-15");
  await page
    .getByRole("checkbox", {
      name: "I reviewed the metric definitions, filters and clinic timezone",
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Save report snapshot", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}
test("billing staff capture a financial overview with explicit receipt origins, aging, controls and exact exports", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic finance overview " + Date.now();
  await open(page, f);
  await run(page, title);
  const cards = page.locator(".report-metric");
  await expect(cards).toHaveCount(11);
  await expect(
    cards.filter({
      has: page.getByRole("heading", { name: "Patient responsibility at cutoff", exact: true }),
    }),
  ).toContainText("$80.00");
  await expect(
    cards.filter({
      has: page.getByRole("heading", { name: "Unapplied patient credit at cutoff", exact: true }),
    }),
  ).toContainText("$10.00");
  const proof = page.locator("#financial-reconciliation");
  await expect(proof).toContainText("Equation difference: $0.00");
  await expect(proof).toContainText("Manual synthetic receipts: $40.00");
  await expect(proof).toContainText("Portal simulations: $20.00");
  await expect(proof).toContainText("Payer remittance simulations: $80.00");
  await proof.getByText("Aging and collection controls at cutoff", { exact: true }).click();
  await expect(proof).toContainText("Held by disputes: $80.00");
  await proof.getByText("Daily ledger reconciliation · 2 clinic days", { exact: true }).click();
  await expect(proof).toContainText("Difference $0.00");
  const id = new URL(page.url()).searchParams.get("run")!,
    summary = parse(
      await (await page.request.get(`/api/reports/${id}/export?kind=summary`)).text(),
      { columns: true },
    ) as Record<string, string>[];
  expect(summary.find((r) => r.metric_id === "financial.patient_balance")).toMatchObject({
    value: "8000",
    value_decimal: "80.00",
    currency: "USD",
  });
  const evidence = await page.request.get(`/api/reports/${id}/export?kind=financial`);
  expect(evidence.status()).toBe(200);
  expect(await evidence.text()).toContain("REMITTANCE_SANDBOX");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/financial-reports-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/financial-reports-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("financial snapshots stay unchanged after later received-payment evidence and daily history paginates", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic historical cutoff " + Date.now();
  await open(page, f);
  await run(page, title);
  const id = new URL(page.url()).searchParams.get("run")!,
    before = await (await page.request.get(`/api/reports/${id}/export?kind=financial`)).text();
  execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/e2e/helpers/financial-report-fixture.ts", "later", f.invoiceId],
    { encoding: "utf8" },
  );
  await page.reload();
  expect(await (await page.request.get(`/api/reports/${id}/export?kind=financial`)).text()).toBe(
    before,
  );
  await expect(page.locator("#financial-reconciliation")).toContainText("net $130.00");
  await page.getByText("Generate another report", { exact: true }).click();
  await page
    .getByRole("button", { name: "Financial overview · practice-wide", exact: true })
    .click();
  await page.getByLabel("Report title", { exact: true }).fill(title + " extended");
  await page.getByLabel("From clinic date", { exact: true }).fill("2026-05-01");
  await page.getByLabel("Through clinic date", { exact: true }).fill("2026-06-16");
  await page
    .getByRole("checkbox", {
      name: "I reviewed the metric definitions, filters and clinic timezone",
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Save report snapshot", exact: true }).click();
  await expect(page.getByRole("heading", { name: title + " extended", exact: true })).toBeVisible();
  await expect(page.locator("#financial-reconciliation")).toContainText("net $120.00");
  await page.getByText("Daily ledger reconciliation · 47 clinic days", { exact: true }).click();
  await page
    .getByRole("navigation", { name: "Daily reconciliation pages", exact: true })
    .getByRole("link", { name: "Next", exact: true })
    .click();
  await expect(
    page.getByRole("navigation", { name: "Daily reconciliation pages", exact: true }),
  ).toContainText("Page 2");
});
test("financial scopes are explicit and technicians have no finance picker or access to private evidence", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic private financial report " + Date.now();
  await open(page, f);
  await run(page, title);
  const id = new URL(page.url()).searchParams.get("run")!;
  await page.getByText("Generate another report", { exact: true }).click();
  await page.getByLabel("Report provider", { exact: true }).selectOption("user-doctor");
  await expect(
    page.getByRole("alert").filter({ hasText: "cannot use the selected" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save report snapshot", exact: true }),
  ).toBeDisabled();
  await signIn(page, "tech@iris.test");
  await page.goto("/reports");
  await expect(
    page.getByRole("button", { name: "Financial overview · practice-wide", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("Financial measures", { exact: true })).toHaveCount(0);
  expect((await page.request.get(`/api/reports/${id}/export?kind=financial`)).status()).toBe(404);
});
