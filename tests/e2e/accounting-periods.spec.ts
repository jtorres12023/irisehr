import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./helpers/claims";
function fixture(): { practiceId: string; practiceName: string; day: string } {
  return JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/period-fixture.ts"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function open(page: Page, f: ReturnType<typeof fixture>, email = "doctor@iris.test") {
  await signIn(page, email);
  await page.getByLabel("Practice", { exact: true }).selectOption(f.practiceId);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText(f.practiceName);
  await page.goto("/accounting/periods");
}
async function approve(form: ReturnType<Page["locator"]>) {
  await form.getByLabel("Reason", { exact: true }).fill("Synthetic reviewed period action");
  await form
    .getByRole("checkbox", { name: "I reviewed the evidence and this action", exact: true })
    .check();
}
test("administrator reviews, closes, exports and reopens with preserved capture history", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await page.getByText("Create a period", { exact: true }).click();
  const create = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Create period", exact: true }) });
  await create.getByLabel("Period name").fill("Synthetic closed period");
  await create.getByLabel("From", { exact: true }).fill(f.day);
  await create.getByLabel("Through", { exact: true }).fill(f.day);
  await approve(create);
  await create.getByRole("button", { name: "Create period", exact: true }).click();
  await expect(page).toHaveURL(/period=/);
  await page.getByRole("button", { name: "Review fresh period evidence", exact: true }).click();
  await expect(page.getByText("No source or journal integrity blockers found.")).toBeVisible();
  const close = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Close period", exact: true }) });
  await approve(close);
  await close.getByRole("button", { name: "Close period", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Frozen capture", exact: true })).toBeVisible();
  await expect(page.getByText("CLOSED", { exact: true })).toHaveCount(2);
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download ZIP bundle", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/accounting-.*\.zip/);
  const captureUrl = page.url();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Frozen capture", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/accounting-periods-mobile.png", fullPage: true });
  await page.getByText("Reopen for corrections", { exact: true }).click();
  const reopen = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Reopen period", exact: true }) });
  await approve(reopen);
  await reopen.getByRole("button", { name: "Reopen period", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Review fresh period evidence", exact: true }),
  ).toBeVisible();
  await page.goto(captureUrl);
  await expect(page.getByRole("heading", { name: "Frozen capture", exact: true })).toBeVisible();
  await expect(page.getByText("REOPEN · v3", { exact: true })).toBeVisible();
});
test("non-administrators cannot access period accounting", async ({ page }) => {
  const f = fixture();
  await open(page, f, "frontdesk@iris.test");
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
});
