import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
function fixture(): {
  employee: string;
  manager: string;
  employeeId: string;
  anchor: string;
  sheetId: string;
} {
  return JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/overtime-fixture.ts"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function login(page: Page, email: string, path: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/time-clock/);
  await page.goto(path);
}
const form = (page: Page, name: string) =>
  page.locator("form").filter({ has: page.getByRole("button", { name, exact: true }) });
async function fillPolicy(page: Page, anchor: string) {
  await page.getByText("Assign employee pay-hour policy", { exact: true }).click();
  const f = form(page, "Save pay-hour policy");
  await f.getByLabel("Effective workweek start (with offset)", { exact: true }).fill(anchor);
  await f.getByLabel("Fixed workweek anchor (with offset)", { exact: true }).fill(anchor);
  await f.getByLabel("Display timezone", { exact: true }).fill("UTC");
  await f
    .getByRole("combobox", { name: "Employee overtime eligibility", exact: true })
    .selectOption("ELIGIBLE");
  await f
    .getByRole("combobox", { name: "Recorded break compensation", exact: true })
    .selectOption("UNPAID");
  await f.getByLabel("I reviewed employer scope:", { exact: false }).check();
  await f
    .getByLabel("Policy review reason", { exact: true })
    .fill("Synthetic complete weekly policy review");
  await f
    .getByLabel("I reviewed eligibility, scope, break treatment and effective boundaries", {
      exact: true,
    })
    .check();
  return f;
}
async function review(f: ReturnType<Page["locator"]>) {
  await f.getByLabel("Reason", { exact: true }).fill("Synthetic complete workweek evidence review");
  await f.getByLabel("I reviewed this time and action", { exact: true }).check();
}
test("manager assigns weekly rules and approves a partial timesheet with the full workweek overtime counter", async ({
  browser,
}) => {
  const f = fixture(),
    mc = await browser.newContext(),
    ec = await browser.newContext(),
    manager = await mc.newPage(),
    employee = await ec.newPage();
  try {
    await login(manager, f.manager, `/timekeeping/pay-time?employee=${f.employeeId}`);
    const p = await fillPolicy(manager, f.anchor);
    await p.getByRole("button", { name: "Save pay-hour policy", exact: true }).click();
    await expect(
      manager.getByText("Policy assignment history · 1 versions", { exact: true }),
    ).toBeVisible();
    await login(employee, f.employee, `/timesheets?sheet=${f.sheetId}`);
    await employee
      .getByRole("button", { name: "Review fresh timesheet evidence", exact: true })
      .click();
    const submit = form(employee, "Submit timesheet for review");
    await expect(
      submit
        .getByRole("heading", { name: "Overtime hours in selected period", exact: true })
        .locator(".."),
    ).toContainText("5.00 h");
    await expect(
      submit
        .getByRole("heading", { name: "Regular hours in selected period", exact: true })
        .locator(".."),
    ).toContainText("4.00 h");
    await review(submit);
    await submit.getByRole("button", { name: "Submit timesheet for review", exact: true }).click();
    await expect(
      employee.getByRole("heading", { name: "Selected timesheet · SUBMITTED", exact: true }),
    ).toBeVisible();
    await manager.goto(`/timekeeping?employee=${f.employeeId}&sheet=${f.sheetId}`);
    await manager
      .getByRole("button", { name: "Review fresh timesheet evidence", exact: true })
      .click();
    const approve = form(manager, "Approve submitted timesheet");
    await review(approve);
    await approve.getByRole("button", { name: "Approve submitted timesheet", exact: true }).click();
    await expect(
      manager.getByRole("heading", { name: "Selected timesheet · APPROVED", exact: true }),
    ).toBeVisible();
    await manager.setViewportSize({ width: 390, height: 844 });
    expect(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await manager.screenshot({ path: "/tmp/overtime-mobile.png", fullPage: false });
  } finally {
    await mc.close();
    await ec.close();
  }
});
test("invalid policy boundary keeps the review draft and staff cannot open manager policy controls", async ({
  browser,
}) => {
  const f = fixture(),
    mc = await browser.newContext(),
    ec = await browser.newContext(),
    manager = await mc.newPage(),
    employee = await ec.newPage();
  try {
    await login(manager, f.manager, `/timekeeping/pay-time?employee=${f.employeeId}`);
    const p = await fillPolicy(manager, f.anchor);
    await p
      .getByLabel("Effective workweek start (with offset)", { exact: true })
      .fill(new Date(Date.parse(f.anchor) + 3600000).toISOString());
    await p.getByRole("button", { name: "Save pay-hour policy", exact: true }).click();
    await expect(manager.getByRole("main").getByRole("alert")).toContainText("168-hour");
    await expect(p.getByLabel("Policy review reason", { exact: true })).toHaveValue(
      "Synthetic complete weekly policy review",
    );
    manager.once("dialog", (d) => d.dismiss());
    await manager.getByRole("link", { name: "Timesheet review", exact: true }).click();
    await expect(manager).toHaveURL(/timekeeping\/pay-time/);
    await login(employee, f.employee, "/pay-time");
    await expect(
      employee.getByText("Provisional · not ready for categorized export", { exact: true }),
    ).toBeVisible();
    await expect(
      employee.getByRole("button", { name: "Save pay-hour policy", exact: true }),
    ).toHaveCount(0);
    await employee.goto("/timekeeping/pay-time");
    await expect(
      employee.getByRole("heading", { name: "Access is limited", exact: true }),
    ).toBeVisible();
  } finally {
    await mc.close();
    await ec.close();
  }
});
