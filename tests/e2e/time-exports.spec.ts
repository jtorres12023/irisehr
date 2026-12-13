import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
function fixture(args: string[] = []) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/time-export-fixture.ts", ...args],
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
async function selection(page: Page, f: ReturnType<typeof fixture>) {
  await page.getByLabel("Report from", { exact: true }).fill(f.from);
  await page.getByLabel("Report through", { exact: true }).fill(f.through);
  await page
    .getByRole("listbox", { name: "Employees for report", exact: true })
    .selectOption(f.employeeId);
  await page.getByRole("button", { name: "Review current sources", exact: true }).click();
  await expect(page.getByText("All selected employees reconcile", { exact: true })).toBeVisible();
}
async function review(page: Page) {
  await page
    .getByLabel("Export review reason", { exact: true })
    .fill("Synthetic employee and clinic export review");
  await page
    .getByRole("checkbox", {
      name: "I reviewed all employees, clinic totals and approval evidence; this records hours, not payroll payment",
      exact: true,
    })
    .check();
}
test("manager captures, downloads and revises a frozen approved time export", async ({ page }) => {
  const f = fixture();
  await login(page, f.manager, `/timekeeping/reports?employee=${f.employeeId}`);
  await selection(page, f);
  await expect(page.getByRole("region", { name: "Live time report" })).toContainText("5.00 h");
  await review(page);
  await page.getByRole("button", { name: "Capture reviewed export", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Saved time export · v1", exact: true }),
  ).toBeVisible();
  const id = new URL(page.url()).searchParams.get("export")!;
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download evidence bundle", exact: true }).click();
  const d = await download,
    bytes = await readFile((await d.path())!),
    files = unzipSync(bytes),
    manifest = JSON.parse(strFromU8(files["manifest.json"]));
  expect(manifest.version).toBe(1);
  expect(strFromU8(files["categories.csv"])).toContain('"18000000","5.00000000"');
  fixture(["revise", f.sheetId, f.managerId]);
  await page.reload();
  await expect(
    page.getByText(/An included timesheet has been reopened or reapproved/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Review current sources", exact: true }).click();
  await review(page);
  await page.getByRole("button", { name: "Capture revised export", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Saved time export · v2", exact: true }),
  ).toBeVisible();
  const old = await page.request.get(`/api/timekeeping/exports/${id}?kind=bundle`);
  expect(old.ok()).toBe(true);
  expect(await old.body()).toEqual(bytes);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await page.locator("#saved-time-export").evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.locator("#saved-time-export").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/time-export-mobile.png", fullPage: false });
});
test("stale capture retains its review draft and staff cannot view export workspace or artifacts", async ({
  browser,
}) => {
  const f = fixture(),
    mc = await browser.newContext(),
    ec = await browser.newContext(),
    manager = await mc.newPage(),
    employee = await ec.newPage();
  try {
    await login(manager, f.manager, "/timekeeping/reports");
    await selection(manager, f);
    await review(manager);
    fixture(["schedule", f.employeeId]);
    await manager.getByRole("button", { name: "Capture reviewed export", exact: true }).click();
    await expect(manager.getByRole("main").getByRole("alert")).toContainText("changed");
    await expect(manager.getByLabel("Export review reason", { exact: true })).toHaveValue(
      "Synthetic employee and clinic export review",
    );
    manager.once("dialog", (d) => d.dismiss());
    await manager.getByRole("link", { name: "Timekeeping review", exact: true }).last().click();
    await expect(manager).toHaveURL(/timekeeping\/reports/);
    await login(employee, f.employee, "/timekeeping/reports");
    await expect(
      employee.getByRole("heading", { name: "Access is limited", exact: true }),
    ).toBeVisible();
    const denied = await employee.request.get("/api/timekeeping/exports/unknown?kind=bundle");
    expect(denied.status()).toBe(403);
  } finally {
    await mc.close();
    await ec.close();
  }
});
