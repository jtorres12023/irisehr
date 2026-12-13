import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { parse } from "csv-parse/sync";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
function fixture(): {
  practiceId: string;
  practiceName: string;
  locationId: string;
  missingId: string;
  day: string;
} {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/operations-report-fixture.ts"],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function open(page: Page, f: ReturnType<typeof fixture>, email = "doctor@iris.test") {
  await signIn(page, email);
  if (!(await page.locator(".breadcrumb").innerText()).includes(f.practiceName)) {
    await page.getByLabel("Practice", { exact: true }).selectOption(f.practiceId);
    await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  }
  await expect(page.locator(".breadcrumb")).toContainText(f.practiceName);
  await page.goto("/reports");
}
async function run(page: Page, f: ReturnType<typeof fixture>, title: string) {
  await page.getByLabel("Report title", { exact: true }).fill(title);
  await page.getByLabel("From clinic date", { exact: true }).fill(f.day);
  await page.getByLabel("Through clinic date", { exact: true }).fill(f.day);
  await page
    .getByRole("checkbox", {
      name: "I reviewed the metric definitions, filters and clinic timezone",
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Save report snapshot", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}
test("schedule preset exposes utilization evidence and complete exports at desktop and mobile sizes", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic schedule operations " + Date.now();
  await open(page, f);
  await page.getByRole("button", { name: "Schedule operations", exact: true }).click();
  await page.getByLabel("Report location", { exact: true }).selectOption(f.locationId);
  await run(page, f, title);
  const card = page
    .locator(".report-metric")
    .filter({ has: page.getByRole("heading", { name: "Appointment utilization", exact: true }) });
  await expect(card).toContainText("12.5%");
  await expect(card).toContainText("Reserved 60 / bookable 480 minutes");
  await card.getByRole("link", { name: "Review source records", exact: true }).click();
  await expect(page.locator("#report-sources")).toContainText("Reserved 60 / bookable 480 minutes");
  const id = new URL(page.url()).searchParams.get("run")!;
  const response = await page.request.get(`/api/reports/${id}/export?kind=sources`);
  expect(response.status()).toBe(200);
  const rows = parse(await response.text(), { columns: true }) as Record<string, string>[];
  expect(
    rows.find((r) => r.metric_id === "schedule.utilization" && r.bookable_minutes === "480"),
  ).toMatchObject({ reserved_minutes: "60", contribution_unit: "minutes" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/operations-reports-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/operations-reports-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("missing capacity is unavailable in cards and exports while staff coverage stays separate", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic unavailable operations " + Date.now();
  await open(page, f);
  await page.getByRole("button", { name: "Schedule operations", exact: true }).click();
  await page.getByLabel("Report location", { exact: true }).selectOption(f.missingId);
  await page.getByLabel("Report provider", { exact: true }).selectOption("user-doctor");
  await run(page, f, title);
  const card = page
    .locator(".report-metric")
    .filter({ has: page.getByRole("heading", { name: "Appointment utilization", exact: true }) });
  await expect(card).toContainText("Unavailable");
  await expect(card).toContainText("no explicit hours");
  const id = new URL(page.url()).searchParams.get("run")!;
  const rows = parse(
    await (await page.request.get(`/api/reports/${id}/export?kind=summary`)).text(),
    { columns: true },
  ) as Record<string, string>[];
  expect(rows.find((r) => r.metric_id === "schedule.utilization")?.value).toBe("");
  await page.goto("/reports");
  await page.getByRole("button", { name: "Staff coverage", exact: true }).click();
  await run(page, f, title + " coverage");
  const gap = page.locator(".report-metric").filter({
    has: page.getByRole("heading", { name: "Uncovered target staff time", exact: true }),
  });
  await expect(gap).toContainText("Unavailable");
  await expect(gap).toContainText("No active coverage targets");
});
test("front desk gets operational quantities and tasks without purchasing costs, clinical backlog or manager coverage", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f, "frontdesk@iris.test");
  await expect(page.getByRole("button", { name: "Staff coverage", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("checkbox", { name: "Recorded gross receipt cost", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("checkbox", { name: "Current clinical task aging", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Stock & purchasing", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Stock positions with known openings", exact: true }),
  ).toBeChecked();
  await run(page, f, "Synthetic front desk stock " + Date.now());
  await expect(page.locator(".report-metric")).toHaveCount(2);
  await expect(page.locator(".report-metric").first()).toContainText("0 stock positions");
});
