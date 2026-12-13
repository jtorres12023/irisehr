import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
function fixture(setup = false): {
  employee: string;
  manager: string;
  employeeId: string;
  day: string;
  locationId: string;
} {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/pay-time-fixture.ts", ...(setup ? ["setup"] : [])],
      { encoding: "utf8" },
    )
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
async function payReview(f: ReturnType<Page["locator"]>) {
  await f.getByLabel("Reason", { exact: true }).fill("Synthetic reviewed pay-time evidence");
  await f
    .getByRole("checkbox", { name: "I reviewed this category, time and action", exact: true })
    .check();
}
async function sheetReview(f: ReturnType<Page["locator"]>) {
  await f.getByLabel("Reason", { exact: true }).fill("Synthetic reviewed categorized timesheet");
  await f.getByRole("checkbox", { name: "I reviewed this time and action", exact: true }).check();
}
async function fillPto(page: Page, f: ReturnType<typeof fixture>) {
  await page
    .getByRole("combobox", { name: "Hour category", exact: true })
    .selectOption({ label: "PTO / vacation · v1" });
  await page.getByLabel("Entry start", { exact: true }).fill(f.day + "T13:00");
  await page.getByLabel("Entry end", { exact: true }).fill(f.day + "T17:00");
  await payReview(form(page, "Submit hours entry"));
}
test("manager configures categories and a holiday, and reviewed PTO stays separate in a frozen timesheet", async ({
  browser,
}) => {
  const f = fixture(),
    ec = await browser.newContext(),
    mc = await browser.newContext(),
    employee = await ec.newPage(),
    manager = await mc.newPage();
  try {
    await login(manager, f.manager, `/timekeeping/pay-time?employee=${f.employeeId}`);
    await payReview(form(manager, "Adopt demo hour categories"));
    await manager.getByRole("button", { name: "Adopt demo hour categories", exact: true }).click();
    await expect(
      manager.locator("summary").filter({ hasText: "PTO / vacation · v1" }),
    ).toBeVisible();
    await manager.getByText("Add a holiday date", { exact: true }).click();
    const holiday = form(manager, "Save holiday version");
    await holiday.getByLabel("Holiday date", { exact: true }).fill(f.day);
    await holiday.getByLabel("Holiday name", { exact: true }).fill("Synthetic office holiday");
    await payReview(holiday);
    await holiday.getByRole("button", { name: "Save holiday version", exact: true }).click();
    await expect(
      manager.locator("summary").filter({ hasText: "Synthetic office holiday" }),
    ).toBeVisible();
    await login(employee, f.employee, "/pay-time");
    await fillPto(employee, f);
    await employee.getByRole("button", { name: "Submit hours entry", exact: true }).click();
    await expect(
      employee.getByRole("heading", { name: "PTO / vacation · REQUESTED", exact: true }),
    ).toBeVisible();
    await manager.reload();
    await manager.getByText("Review hours entry", { exact: true }).click();
    await payReview(form(manager, "Approve hours entry"));
    await manager.getByRole("button", { name: "Approve hours entry", exact: true }).click();
    await expect(
      manager.getByRole("heading", { name: "PTO / vacation · APPROVED", exact: true }),
    ).toBeVisible();
    await employee.reload();
    await payReview(form(employee, "Acknowledge approved hours entry"));
    await employee
      .getByRole("button", { name: "Acknowledge approved hours entry", exact: true })
      .click();
    await expect(
      employee.getByRole("heading", {
        name: "PTO / vacation · APPROVED · acknowledged",
        exact: true,
      }),
    ).toBeVisible();
    await employee.goto("/timesheets");
    await employee.getByText("Create a timesheet period", { exact: true }).click();
    const create = form(employee, "Create timesheet");
    await create.getByLabel("Period from", { exact: true }).fill(f.day);
    await create.getByLabel("Period through", { exact: true }).fill(f.day);
    await sheetReview(create);
    await create.getByRole("button", { name: "Create timesheet", exact: true }).click();
    await expect(employee).toHaveURL(/sheet=/);
    const id = new URL(employee.url()).searchParams.get("sheet")!;
    await employee
      .getByRole("button", { name: "Review fresh timesheet evidence", exact: true })
      .click();
    await sheetReview(form(employee, "Submit timesheet for review"));
    await employee
      .getByRole("button", { name: "Submit timesheet for review", exact: true })
      .click();
    await expect(
      employee.getByRole("heading", { name: "Selected timesheet · SUBMITTED", exact: true }),
    ).toBeVisible();
    await manager.goto(`/timekeeping?employee=${f.employeeId}&sheet=${id}`);
    await manager
      .getByRole("button", { name: "Review fresh timesheet evidence", exact: true })
      .click();
    await sheetReview(form(manager, "Approve submitted timesheet"));
    await manager.getByRole("button", { name: "Approve submitted timesheet", exact: true }).click();
    await expect(
      manager.getByRole("heading", { name: "Selected timesheet · APPROVED", exact: true }),
    ).toBeVisible();
    const selected = manager.locator("#timesheet-review");
    await expect(selected).toContainText("Working 4h 00m 00s");
    await expect(
      selected
        .getByRole("heading", { name: "Paid non-worked time", exact: true })
        .locator("..")
        .first(),
    ).toContainText("4h 00m 00s");
    await manager.setViewportSize({ width: 390, height: 844 });
    expect(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await manager.screenshot({ path: "/tmp/pay-time-mobile.png", fullPage: true });
  } finally {
    await ec.close();
    await mc.close();
  }
});
test("stale pay requests retain their draft and ordinary employees cannot open pay configuration", async ({
  browser,
}) => {
  const f = fixture(true),
    ec = await browser.newContext(),
    mc = await browser.newContext(),
    employee = await ec.newPage(),
    manager = await mc.newPage();
  try {
    await login(employee, f.employee, "/pay-time");
    await fillPto(employee, f);
    await login(manager, f.manager, `/timekeeping/pay-time?employee=${f.employeeId}`);
    const details = manager
      .locator("details")
      .filter({ has: manager.locator("summary").filter({ hasText: "PTO / vacation · v1" }) });
    await details.locator("summary").click();
    const category = details.locator("form");
    await category.getByLabel("Payroll export code", { exact: true }).fill("PTO_REVISED");
    await payReview(category);
    await category.getByRole("button", { name: "Save category version", exact: true }).click();
    await expect(
      manager.locator("summary").filter({ hasText: "PTO / vacation · v2" }),
    ).toBeVisible();
    await employee.getByRole("button", { name: "Submit hours entry", exact: true }).click();
    await expect(employee.getByRole("main").getByRole("alert")).toContainText("changed");
    await expect(employee.getByLabel("Entry end", { exact: true })).toHaveValue(f.day + "T17:00");
    await expect(
      form(employee, "Submit hours entry").getByLabel("Reason", { exact: true }),
    ).toHaveValue("Synthetic reviewed pay-time evidence");
    employee.once("dialog", (d) => d.dismiss());
    await employee.getByRole("link", { name: "My timesheets", exact: true }).last().click();
    await expect(employee).toHaveURL(/pay-time/);
    await manager.goto("/timekeeping/pay-time");
    await employee.goto("/timekeeping/pay-time");
    await expect(
      employee.getByRole("heading", { name: "Access is limited", exact: true }),
    ).toBeVisible();
  } finally {
    await ec.close();
    await mc.close();
  }
});
