import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./helpers/claims";
function fixture(clockOnly = false): {
  practiceId: string;
  practiceName: string;
  email: string;
  locationId: string;
  secondLocation: string;
} {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "tests/e2e/helpers/time-clock-fixture.ts",
        ...(clockOnly ? ["clock-only"] : []),
      ],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function open(page: Page, f: ReturnType<typeof fixture>) {
  await signIn(page);
  await page.getByLabel("Practice", { exact: true }).selectOption(f.practiceId);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText(f.practiceName);
  await page.goto("/time-clock");
}
test("employee records work, breaks and a final punch with personal history at mobile sizes", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await expect(page.getByRole("heading", { name: "Clocked out", exact: true })).toBeVisible();
  await page.getByLabel("Work location", { exact: true }).selectOption(f.locationId);
  await page.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Working", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start break", exact: true }).click();
  await expect(page.getByRole("heading", { name: "On break", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "End break", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Working", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clock out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Clocked out", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "View punches", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Original punch history", exact: true }),
  ).toBeVisible();
  const history = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Original punch history", exact: true }) });
  await expect(history.locator("li")).toHaveCount(4);
  await expect(history).toContainText("Start break");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/time-clock-mobile.png", fullPage: true });
});
test("a stale tab cannot record a duplicate clock action", async ({ page, context }) => {
  const f = fixture();
  await open(page, f);
  await page.getByLabel("Work location", { exact: true }).selectOption(f.locationId);
  const stale = await context.newPage();
  await stale.goto("/time-clock");
  await stale.getByLabel("Work location", { exact: true }).selectOption(f.locationId);
  await page.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Working", exact: true })).toBeVisible();
  await stale.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(stale.getByRole("main").getByRole("alert")).toContainText("open shift");
  await stale.getByRole("button", { name: "Refresh clock", exact: true }).click();
  await expect(stale.getByRole("heading", { name: "Working", exact: true })).toBeVisible();
  await stale.getByRole("button", { name: "Clock out", exact: true }).click();
  await expect(stale.getByRole("heading", { name: "Clocked out", exact: true })).toBeVisible();
});
test("clock-only accounts enter timekeeping without clinical or financial access", async ({
  page,
}) => {
  const f = fixture(true);
  await page.goto("/login");
  await page.getByLabel("Email address").fill(f.email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/time-clock$/);
  await expect(page.getByRole("heading", { name: "My time clock", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Patients", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Find a patient", exact: true })).toHaveCount(0);
  for (const path of ["/patients", "/accounting", "/staff"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/time-clock$/);
  }
  const response = await page.request.get("/api/reports/not-a-report/export", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toBe("/time-clock");
  await page.getByLabel("Work location", { exact: true }).selectOption(f.locationId);
  await page.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Working", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clock out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Clocked out", exact: true })).toBeVisible();
});
