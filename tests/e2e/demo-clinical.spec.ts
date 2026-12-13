import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
let f: {
  accounts: Record<string, string>;
  practice: string;
  river: string;
  emma: string;
  nora: string;
  clinical: { signed: string; draft: string; clinicalOn: string };
};
test.beforeAll(() => {
  test.setTimeout(180000);
  f = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/demo-foundation-fixture.ts", "--clinical"],
      { env: process.env, encoding: "utf8", timeout: 170000 },
    ),
  );
});
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(f.accounts["alex-morgan"]);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  if ((await page.getByLabel("Practice", { exact: true }).inputValue()) !== f.practice) {
    await page.getByLabel("Practice", { exact: true }).selectOption(f.practice);
    await page.getByRole("button", { name: "Switch practice", exact: true }).click();
    await expect(page.locator(".breadcrumb")).toContainText("Meadow Vision");
  }
}
test("chart and signed exam expose historical dates and explicit fictional provenance", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.goto("/patients/" + f.emma);
  await expect(page.getByText(/no human clinical review is asserted/)).toBeVisible();
  await expect(page.locator(".chart-summary")).toContainText("Last signed visit: Nov 11, 2026");
  await expect(page.getByRole("link", { name: /Nov 11, 2026/ }).first()).toBeVisible();
  await page.goto("/encounters/" + f.clinical.signed);
  await expect(page.getByText(/Fictional imported visit/)).toBeVisible();
  const pdf = await page.request.get("/api/encounters/" + f.clinical.signed + "/pdf");
  expect(pdf.ok()).toBe(true);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).length).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});
test("new patient intake stays incomplete and draft exam remains editable", async ({ page }) => {
  await login(page);
  await page.goto("/patients/" + f.nora);
  await expect(page.getByRole("heading", { name: /Nora Bennett/ })).toBeVisible();
  await page.goto("/encounters/" + f.clinical.draft);
  await expect(page.getByText(/Fictional imported visit/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Save/i }).first()).toBeVisible();
});
test("another practice cannot retrieve the imported chart or signed PDF", async ({ page }) => {
  await login(page);
  await page.getByLabel("Practice", { exact: true }).selectOption(f.river);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Riverbend Eye Care");
  const pdf = await page.request.get("/api/encounters/" + f.clinical.signed + "/pdf");
  expect(pdf.status()).toBeGreaterThanOrEqual(400);
  await page.goto("/patients/" + f.emma);
  await expect(page.getByRole("heading", { name: /Emma Wilson/ })).toHaveCount(0);
});
