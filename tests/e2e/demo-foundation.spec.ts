import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
let f: {
  accounts: Record<string, string>;
  anchor: string;
  practice: string;
  river: string;
  boise: string;
  meridian: string;
  alex: string;
  emma: string;
};
test.beforeAll(() => {
  f = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/demo-foundation-fixture.ts"],
      { env: process.env, encoding: "utf8" },
    ),
  );
});
async function login(page: Page, account = "alex-morgan") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(f.accounts[account]);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  if (
    account === "alex-morgan" &&
    (await page.getByLabel("Practice", { exact: true }).inputValue()) !== f.practice
  ) {
    await page.getByLabel("Practice", { exact: true }).selectOption(f.practice);
    await page.getByRole("button", { name: "Switch practice", exact: true }).click();
    await expect(page.locator(".breadcrumb")).toContainText("Meadow Vision");
  }
}
test("curated roster and published staffing render without validation blockers", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.goto("/patients?q=Wilson");
  await expect(page.getByRole("link", { name: /Wilson, Emma/ }).first()).toBeVisible();
  await page.goto("/staff");
  await expect(page.getByText("Dr. Priya Shah", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Melissa Grant", { exact: true }).first()).toBeVisible();
  await page.goto("/staff/planning?week=2026-11-30");
  await expect(
    page.getByRole("heading", { name: "Published weekly roster", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Published revision 1", { exact: false }).first()).toBeVisible();
  await expect(
    page.getByText("Resolve roster conflicts before publishing", { exact: false }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("calendar shows populated day, open slots and alternate views", async ({ page }) => {
  await login(page, "taylor-reed");
  await page.goto(`/schedule?date=${f.anchor}&view=day&provider=${f.alex}&location=${f.boise}`);
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.getByText("Emma Wilson", { exact: false }).first()).toBeVisible();
  await page.goto(`/schedule?date=2090-01-02&view=day&provider=${f.alex}&location=${f.boise}`);
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(
    page.getByRole("region", { name: "Available appointments" }).locator(".schedule-slot").first(),
  ).toBeVisible();
  await page
    .getByRole("group", { name: "Calendar view" })
    .getByRole("button", { name: "Month", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "month calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page
    .getByRole("group", { name: "Calendar view" })
    .getByRole("button", { name: "Quarter", exact: true })
    .click();
  await expect(page.locator(".schedule-mini-month")).toHaveCount(3);
});
test("practice switching keeps the two patient rosters separate", async ({ page }) => {
  await login(page);
  await page.getByLabel("Practice", { exact: true }).selectOption(f.river);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Riverbend Eye Care");
  await page.goto("/patients?q=Wilson");
  await expect(page.getByRole("heading", { name: "No patients found" })).toBeVisible();
  await page.goto("/patients?q=Bennett");
  await expect(page.getByRole("link", { name: /Bennett, Noah/ }).first()).toBeVisible();
  await page.goto("/patients/" + f.emma);
  await expect(page.getByRole("heading", { name: "Record not found." })).toBeVisible();
});
test("reception can add a caller and book an open appointment in the test copy", async ({
  page,
}) => {
  await login(page, "taylor-reed");
  await page.goto(`/schedule?date=2090-01-02&view=day&provider=${f.alex}&location=${f.boise}`);
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.getByRole("button", { name: "New patient", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New patient for scheduling" });
  await dialog.getByLabel("First name", { exact: true }).fill("Casey");
  await dialog.getByLabel("Last name", { exact: true }).fill("Monroe");
  await dialog.getByLabel("Date of birth", { exact: true }).fill("1991-04-12");
  await dialog
    .getByLabel("I searched for an existing record and verified the caller’s identity details.")
    .check();
  await dialog.getByRole("button", { name: "Create patient and continue" }).click();
  await expect(page.locator(".selected-scheduling-patient")).toContainText("Casey");
  await page.getByLabel("Date & time (America/Boise)", { exact: true }).fill("2090-01-02T16:30");
  await page.getByRole("button", { name: "Schedule appointment", exact: true }).click();
  await expect(page.locator(".schedule-booking").getByRole("status")).toContainText(
    "Appointment scheduled for Casey",
  );
});
