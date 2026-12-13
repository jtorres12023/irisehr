import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./helpers/claims";
function fixture(): { practiceId: string; practiceName: string; itemId: string; stockId: string } {
  return JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/valuation-fixture.ts"], {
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
  await page.goto("/inventory/valuation");
}
async function approve(form: ReturnType<Page["locator"]>) {
  await form
    .getByLabel("Evidence / reason", { exact: true })
    .fill("Synthetic reviewed acquisition evidence");
  await form
    .getByRole("checkbox", { name: "I reviewed the cost evidence and this action", exact: true })
    .check();
}
test("administrator adopts FIFO, reviews opening costs and captures a stable valuation export", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await expect(
    page.getByRole("heading", { name: "Complete inventory value", exact: true }).locator(".."),
  ).toContainText("Unavailable");
  const policy = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Adopt FIFO policy", exact: true }) });
  await approve(policy);
  await policy.getByRole("button", { name: "Adopt FIFO policy", exact: true }).click();
  const cost = page
    .locator("details")
    .filter({ has: page.locator("summary").filter({ hasText: "10 frame" }) });
  await cost.locator("summary").click();
  const form = cost.locator("form");
  await form.getByLabel("Unit cost USD", { exact: true }).fill("invalid");
  await approve(form);
  await form.getByRole("button", { name: "Save reviewed cost", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(form.getByLabel("Unit cost USD", { exact: true })).toHaveValue("invalid");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("main").getByRole("link", { name: "Inventory", exact: true }).click();
  await expect(page).toHaveURL(/inventory\/valuation/);
  await form.getByLabel("Unit cost USD", { exact: true }).fill("2.00");
  await form.getByRole("button", { name: "Save reviewed cost", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Complete inventory value", exact: true }).locator(".."),
  ).toContainText("$20.00");
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Review fresh valuation capture", exact: true }).click();
  const capture = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save valuation capture", exact: true }) });
  await approve(capture);
  await capture.getByRole("button", { name: "Save valuation capture", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Frozen valuation capture", exact: true }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "stocks CSV", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("inventory-valuation-stocks.csv");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/inventory-valuation-mobile.png", fullPage: true });
});
test("cost reporting remains private to administrators", async ({ page }) => {
  const f = fixture();
  await open(page, f, "frontdesk@iris.test");
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
});
