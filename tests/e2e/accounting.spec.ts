import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
function fixture(): { practiceId: string; practiceName: string; operationId: string; day: string } {
  return JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/accounting-fixture.ts"], {
      encoding: "utf8",
    })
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
  await page.goto("/accounting");
}
async function adopt(page: Page) {
  const setup = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Set up this practice", exact: true }) });
  await setup.getByText("Review demo accounts and mappings", { exact: true }).click();
  await expect(setup).toContainText("Patient receivables");
  await setup.getByLabel("Reason", { exact: true }).fill("Synthetic reviewed demo configuration");
  await setup
    .getByRole("checkbox", {
      name: "I reviewed and adopt the demo accounts and mappings",
      exact: true,
    })
    .check();
  await setup.getByRole("button", { name: "Adopt reviewed demo setup", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Accounting change saved");
  await expect(
    page.getByRole("heading", { name: "Set up this practice", exact: true }),
  ).toHaveCount(0);
}
async function preview(page: Page, id: string) {
  await page.getByRole("button", { name: "Preview source " + id, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Review journal preview", exact: true }),
  ).toBeVisible();
}
async function reviewPost(page: Page) {
  const panel = page.locator("#accounting-preview");
  await panel
    .getByLabel("Posting reason", { exact: true })
    .fill("Synthetic verified accounting source");
  await panel
    .getByRole("checkbox", {
      name: "I reviewed source evidence, account mapping revisions and balanced journal lines",
      exact: true,
    })
    .check();
  await panel.getByRole("button", { name: "Post reviewed journal", exact: true }).click();
}
test("administrator adopts mappings, reviews and posts balanced source journals with stable evidence at desktop and mobile sizes", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await expect(page.getByRole("link", { name: "Accounting", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await adopt(page);
  await preview(page, f.operationId);
  await expect(page.locator("#accounting-preview")).toContainText(
    "Debit $100.00 · Credit $100.00 · Difference $0.00",
  );
  await expect(page.locator("#accounting-preview")).toContainText("1100 · Patient receivables");
  await reviewPost(page);
  await expect(page.getByRole("status")).toContainText("Balanced journal posted");
  const journal = page.locator("#accounting-journal");
  await expect(journal).toContainText("Difference $0.00");
  await expect(journal).toContainText("Mapping revision 1");
  await journal.getByText("Preserved source evidence · 2 records", { exact: true }).click();
  await expect(journal).toContainText("sourceSchemaVersion");
  await expect(journal).not.toContainText("Private financial description");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/accounting-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/accounting-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("stale account previews preserve posting drafts and require a fresh source review", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await adopt(page);
  await preview(page, f.operationId);
  execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/e2e/helpers/accounting-fixture.ts", "rename", f.practiceId],
    { encoding: "utf8" },
  );
  await reviewPost(page);
  await expect(page.getByRole("status")).toContainText("changed after preview");
  await expect(page.getByLabel("Posting reason", { exact: true })).toHaveValue(
    "Synthetic verified accounting source",
  );
  page.once("dialog", (d) => d.accept());
  await preview(page, f.operationId);
  await expect(page.locator("#accounting-preview")).toContainText(
    "Synthetic concurrently renamed revenue",
  );
  await reviewPost(page);
  await expect(page.getByRole("status")).toContainText("Balanced journal posted");
});
test("account and mapping edits preserve history, retain invalid drafts and guard navigation", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await adopt(page);
  await page.getByText("Chart of accounts · 11 accounts", { exact: true }).click();
  const account = page
    .locator("form")
    .filter({ has: page.getByRole("heading", { name: "New account", exact: true }) });
  await account.getByLabel("Account code", { exact: true }).fill("4010");
  await account.getByLabel("Account name", { exact: true }).fill("Synthetic optical revenue");
  await account.getByLabel("Account type", { exact: true }).selectOption("REVENUE");
  await account.getByLabel("Reason", { exact: true }).fill("Synthetic new revenue mapping account");
  await account
    .getByRole("checkbox", { name: "I reviewed this accounting change", exact: true })
    .check();
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(account.getByLabel("Account name", { exact: true })).toHaveValue(
    "Synthetic optical revenue",
  );
  await account.getByRole("button", { name: "Save reviewed account", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "4010 · Synthetic optical revenue", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Account code", { exact: true })).toHaveValue("");
  await account.getByLabel("Account code", { exact: true }).fill("4010");
  await account.getByLabel("Account name", { exact: true }).fill("Synthetic optical revenue");
  await account.getByLabel("Account type", { exact: true }).selectOption("REVENUE");
  await account.getByLabel("Reason", { exact: true }).fill("Synthetic new revenue mapping account");
  await account
    .getByRole("checkbox", { name: "I reviewed this accounting change", exact: true })
    .check();
  await account.getByRole("button", { name: "Save reviewed account", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("already in use");
  await expect(account.getByLabel("Account code", { exact: true })).toHaveValue("4010");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "New account", exact: true }).click();
  await page.getByText("Source-to-account mappings", { exact: true }).click();
  await page.getByLabel("Source mapping", { exact: true }).selectOption("CHARGE_PATIENT");
  const mapping = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save mapping revision", exact: true }) });
  await mapping
    .getByLabel("Credit account", { exact: true })
    .selectOption({ label: "4010 · Synthetic optical revenue" });
  await mapping
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic reviewed revenue mapping change");
  await mapping
    .getByRole("checkbox", { name: "I reviewed this accounting change", exact: true })
    .check();
  await mapping.getByRole("button", { name: "Save mapping revision", exact: true }).click();
  await expect(
    page.getByRole("option", { name: "Patient charge · revision 2", exact: true }),
  ).toHaveCount(1);
  await preview(page, f.operationId);
  await expect(page.locator("#accounting-preview")).toContainText(
    "4010 · Synthetic optical revenue",
  );
  await expect(page.locator("#accounting-preview")).toContainText("Mapping revision 2");
});
test("front desk cannot access accounting or its setup controls", async ({ page }) => {
  const f = fixture();
  await open(page, f, "frontdesk@iris.test");
  await expect(page.getByRole("link", { name: "Accounting", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Adopt reviewed demo setup", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Your practice role does not include this workspace.", { exact: true }),
  ).toBeVisible();
});
