import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
function fixture(closed = false): {
  employee: string;
  manager: string;
  employeeId: string;
  managerId: string;
  day: string;
  sessionId: string;
  locationId: string;
} {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/timesheet-fixture.ts", ...(closed ? ["closed"] : [])],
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
async function review(form: ReturnType<Page["locator"]>) {
  await form
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic reviewed corrected time evidence");
  await form
    .getByRole("checkbox", { name: "I reviewed this time and action", exact: true })
    .check();
}
const form = (page: Page, name: string) =>
  page.locator("form").filter({ has: page.getByRole("button", { name, exact: true }) });
test("employee and independent manager resolve a missing clock-out, acknowledge and approve then reopen a timesheet", async ({
  browser,
}) => {
  const f = fixture(),
    employeeContext = await browser.newContext(),
    managerContext = await browser.newContext(),
    employee = await employeeContext.newPage(),
    manager = await managerContext.newPage();
  try {
    await login(employee, f.employee, "/timesheets");
    await employee.getByLabel("Shift to correct", { exact: true }).selectOption({ index: 1 });
    await employee.getByLabel("Corrected end", { exact: true }).fill(f.day + "T17:00");
    await employee.getByRole("button", { name: "Add actual break", exact: true }).click();
    await employee.getByLabel("Break 1 start", { exact: true }).fill(f.day + "T12:00");
    await employee.getByLabel("Break 1 end", { exact: true }).fill(f.day + "T12:30");
    await review(form(employee, "Submit correction request"));
    await employee.getByRole("button", { name: "Submit correction request", exact: true }).click();
    await expect(employee.getByRole("heading", { name: "REQUESTED", exact: true })).toBeVisible();
    await login(manager, f.manager, `/timekeeping?employee=${f.employeeId}`);
    await manager.getByText("Review correction", { exact: true }).click();
    await review(form(manager, "Approve correction"));
    await manager.getByRole("button", { name: "Approve correction", exact: true }).click();
    await expect(manager.getByRole("heading", { name: "APPROVED", exact: true })).toBeVisible();
    await employee.reload();
    await review(form(employee, "Acknowledge approved correction"));
    await employee
      .getByRole("button", { name: "Acknowledge approved correction", exact: true })
      .click();
    await expect(
      employee.getByRole("heading", { name: "APPROVED · acknowledged", exact: true }),
    ).toBeVisible();
    await employee.getByText("Create a timesheet period", { exact: true }).click();
    const create = form(employee, "Create timesheet");
    await create.getByLabel("Period from", { exact: true }).fill(f.day);
    await create.getByLabel("Period through", { exact: true }).fill(f.day);
    await review(create);
    await create.getByRole("button", { name: "Create timesheet", exact: true }).click();
    await expect(employee).toHaveURL(/sheet=/);
    const sheetId = new URL(employee.url()).searchParams.get("sheet")!;
    await employee
      .getByRole("button", { name: "Review fresh timesheet evidence", exact: true })
      .click();
    await review(form(employee, "Submit timesheet for review"));
    await employee
      .getByRole("button", { name: "Submit timesheet for review", exact: true })
      .click();
    await expect(
      employee.getByRole("heading", { name: "Selected timesheet · SUBMITTED", exact: true }),
    ).toBeVisible();
    await manager.goto(`/timekeeping?employee=${f.employeeId}&sheet=${sheetId}`);
    await manager
      .getByRole("button", { name: "Review fresh timesheet evidence", exact: true })
      .click();
    await review(form(manager, "Approve submitted timesheet"));
    await manager.getByRole("button", { name: "Approve submitted timesheet", exact: true }).click();
    await expect(
      manager.getByRole("heading", { name: "Selected timesheet · APPROVED", exact: true }),
    ).toBeVisible();
    await expect(manager.getByText(/Working 7h 30m 00s/).first()).toBeVisible();
    await manager.setViewportSize({ width: 390, height: 844 });
    expect(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await manager.screenshot({ path: "/tmp/timesheet-review-mobile.png", fullPage: true });
    await manager.getByText("Reopen approved timesheet", { exact: true }).click();
    await review(form(manager, "Reopen timesheet"));
    await manager.getByRole("button", { name: "Reopen timesheet", exact: true }).click();
    await expect(
      manager.getByRole("heading", { name: "Selected timesheet · DRAFT", exact: true }),
    ).toBeVisible();
    await expect(manager.locator("summary").filter({ hasText: /APPROVE · v3/ })).toBeVisible();
    await employee.goto("/time-clock");
    await expect(employee.getByRole("heading", { name: "Clocked out", exact: true })).toBeVisible();
  } finally {
    await employeeContext.close();
    await managerContext.close();
  }
});
test("stale correction drafts retain inputs and ordinary employees cannot enter manager review", async ({
  page,
  context,
}) => {
  const f = fixture(true);
  await login(page, f.employee, "/timesheets");
  await page.getByLabel("Shift to correct", { exact: true }).selectOption({ index: 1 });
  const request = form(page, "Submit correction request");
  await review(request);
  const clock = await context.newPage();
  await clock.goto("/time-clock");
  await clock.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(clock.getByRole("heading", { name: "Working", exact: true })).toBeVisible();
  await request.getByRole("button", { name: "Submit correction request", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("changed");
  await expect(request.getByLabel("Corrected end", { exact: true })).toHaveValue(f.day + "T17:00");
  await expect(request.getByLabel("Reason", { exact: true })).toHaveValue(
    "Synthetic reviewed corrected time evidence",
  );
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("link", { name: "My time clock", exact: true }).last().click();
  await expect(page).toHaveURL(/timesheets/);
  await clock.getByRole("button", { name: "Clock out", exact: true }).click();
  await expect(clock.getByRole("heading", { name: "Clocked out", exact: true })).toBeVisible();
  await clock.goto("/timekeeping");
  await expect(
    clock.getByRole("heading", { name: "Access is limited", exact: true }),
  ).toBeVisible();
  await clock.goto(`/timesheets?employee=${f.managerId}`);
  await expect(
    clock.getByRole("heading", { name: "Access is limited", exact: true }),
  ).toBeVisible();
});
