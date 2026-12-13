import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { parse } from "csv-parse/sync";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
function fixture(): {
  day: string;
  locationId: string;
  locationName: string;
  appointmentId: string;
} {
  return JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/report-fixture.ts"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function setup(page: Page, f: ReturnType<typeof fixture>, title: string) {
  await page.getByLabel("Report title", { exact: true }).fill(title);
  await page.getByLabel("From clinic date", { exact: true }).fill(f.day);
  await page.getByLabel("Through clinic date", { exact: true }).fill(f.day);
  await page.getByLabel("Report location", { exact: true }).selectOption(f.locationId);
}
async function run(page: Page, title: string) {
  await page
    .getByRole("checkbox", {
      name: "I reviewed the metric definitions, filters and clinic timezone",
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Save report snapshot", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}
test("staff capture defined reports, trace source pages and export complete synthetic evidence at desktop and mobile sizes", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic source review " + Date.now();
  await signIn(page);
  await page.getByRole("link", { name: "Reports", exact: true }).click();
  await expect(page.getByRole("link", { name: "Reports", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await setup(page, f, title);
  await page
    .getByRole("checkbox", { name: "Unsigned encounters created in period", exact: true })
    .check();
  await run(page, title);
  const cards = page.locator(".report-metric");
  await expect(cards).toHaveCount(2);
  await expect(
    cards.filter({
      has: page.getByRole("heading", { name: "Appointments starting in period", exact: true }),
    }),
  ).toContainText("21 appointments");
  await expect(
    cards.filter({
      has: page.getByRole("heading", {
        name: "Unsigned encounters created in period",
        exact: true,
      }),
    }),
  ).toContainText("1 encounter");
  await expect(page.locator("#report-sources .work-row")).toHaveCount(20);
  await page
    .getByRole("navigation", { name: "Report source pages", exact: true })
    .getByRole("link", { name: "Next", exact: true })
    .click();
  await expect(page.locator("#report-sources .work-row")).toHaveCount(1);
  const id = new URL(page.url()).searchParams.get("run")!;
  const response = await page.request.get(`/api/reports/${id}/export?kind=sources`);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const rows = parse(await response.text(), { columns: true }) as Record<string, string>[];
  expect(rows).toHaveLength(22);
  expect(rows.every((r) => r.data_mode === "SYNTHETIC_LOCAL")).toBe(true);
  await cards.first().getByText("Definition & interpretation", { exact: true }).click();
  await expect(cards.first()).toContainText("including cancelled and no-show");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/reports-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/reports-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("unsupported scopes and invalid dates keep local report settings while other staff cannot open a private snapshot", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic retained settings " + Date.now();
  await signIn(page, "frontdesk@iris.test");
  await page.goto("/reports");
  await expect(
    page.getByRole("checkbox", { name: "Unsigned encounters created in period", exact: true }),
  ).toHaveCount(0);
  await setup(page, f, title);
  await page
    .getByRole("checkbox", { name: "Active operational tasks due in period", exact: true })
    .check();
  await expect(
    page.getByRole("alert").filter({ hasText: "cannot use the selected" }),
  ).toContainText("cannot use the selected");
  await expect(
    page.getByRole("button", { name: "Save report snapshot", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: "Active operational tasks due in period", exact: true })
    .uncheck();
  await page.getByLabel("Through clinic date", { exact: true }).fill("2020-01-01");
  await page
    .getByRole("checkbox", {
      name: "I reviewed the metric definitions, filters and clinic timezone",
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Save report snapshot", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("1–366 days");
  await expect(page.getByLabel("Report title", { exact: true })).toHaveValue(title);
  await expect(page.getByLabel("Report location", { exact: true })).toHaveValue(f.locationId);
  await page.getByLabel("Through clinic date", { exact: true }).fill(f.day);
  await run(page, title);
  const saved = page.url(),
    id = new URL(saved).searchParams.get("run")!;
  await signIn(page);
  await page.goto(saved);
  await expect(
    page.getByRole("heading", { name: "Saved report unavailable", exact: true }),
  ).toBeVisible();
  expect((await page.request.get(`/api/reports/${id}/export?kind=summary`)).status()).toBe(404);
});
test("saved CSVs remain stable after source edits and a new run captures the updated cohort", async ({
  page,
}) => {
  const f = fixture(),
    title = "Synthetic frozen snapshot " + Date.now();
  await signIn(page);
  await page.goto("/reports");
  await setup(page, f, title);
  await run(page, title);
  const id = new URL(page.url()).searchParams.get("run")!,
    before = await (await page.request.get(`/api/reports/${id}/export?kind=summary`)).text();
  execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/e2e/helpers/report-fixture.ts", "move", f.appointmentId],
    { encoding: "utf8" },
  );
  await page.reload();
  await expect(page.locator(".report-metric")).toContainText("21 appointments");
  expect(await (await page.request.get(`/api/reports/${id}/export?kind=summary`)).text()).toBe(
    before,
  );
  await page.getByText("Generate another report", { exact: true }).click();
  await setup(page, f, title + " updated");
  await run(page, title + " updated");
  await expect(page.locator(".report-metric")).toContainText("20 appointments");
  await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();
});
