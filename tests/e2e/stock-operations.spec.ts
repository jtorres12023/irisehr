import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./helpers/claims";
async function fixture(receive = false): Promise<{ path: string; a: string; b: string }> {
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/e2e/helpers/stock-fixture.ts", receive ? "receive" : ""],
    { encoding: "utf8" },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!);
}
async function open(p: Page, f: Awaited<ReturnType<typeof fixture>>) {
  await signIn(p);
  await p.goto(f.path + "/operations?stock=" + f.a);
}
async function post(p: Page, label: string, reason: string) {
  await p.getByLabel("Stock source / reason", { exact: true }).fill(reason);
  await p
    .getByRole("checkbox", {
      name: "I reviewed the item, stock unit, locations and quantity effect",
      exact: true,
    })
    .check();
  await p.getByRole("button", { name: "Post " + label, exact: true }).click();
  await expect(p.getByRole("status")).toHaveText("Stock operation recorded.");
}
test("counts, paired transfers and reversals preserve visible history at desktop and mobile sizes", async ({
  page,
}) => {
  const f = await fixture();
  await open(page, f);
  await page.getByLabel("Observed count", { exact: true }).fill("8");
  await post(page, "cycle count", "Synthetic shelf count evidence");
  await expect(page.getByText("8 frame on hand", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Book 10 · Observed 8 · Difference -2 frame", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Operation", { exact: true }).selectOption("TRANSFER");
  await page.getByLabel("Stock quantity", { exact: true }).fill("3");
  await page.getByLabel("Destination location", { exact: true }).selectOption(f.b);
  await post(page, "location transfer", "Synthetic goods moved to annex");
  await expect(page.getByText("5 frame on hand", { exact: true })).toBeVisible();
  await page.getByLabel("Operation", { exact: true }).selectOption("REVERSAL");
  const original = await page
    .getByLabel("Original operation", { exact: true })
    .locator("option")
    .evaluateAll(
      (options) =>
        (options.find((o) => o.textContent?.includes("Location transfer")) as HTMLOptionElement)
          .value,
    );
  await page.getByLabel("Original operation", { exact: true }).selectOption(original);
  await post(page, "reverse an operation", "Synthetic transfer correction");
  await expect(page.getByText("8 frame on hand", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Location transfer · No reference · Reversed", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/stock-operations-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/stock-operations-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel("Stock location", { exact: true }).selectOption(f.b);
  await page.getByRole("button", { name: "Show stock", exact: true }).click();
  await expect(page.getByText("0 frame on hand", { exact: true })).toBeVisible();
});
test("returns use original deliveries and can be compensated without changing delivered quantities", async ({
  page,
}) => {
  const f = await fixture(true);
  await open(page, f);
  await page.getByLabel("Operation", { exact: true }).selectOption("RETURN");
  await page.getByLabel("Stock quantity", { exact: true }).fill("2");
  await page.getByLabel("Received delivery", { exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Supplier return reference", { exact: true }).fill("RMA-" + Date.now());
  await post(page, "supplier return", "Synthetic returned damaged delivery");
  await expect(page.getByText("13 frame on hand", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Received delivery", { exact: true })).toContainText(
    "3 frame eligible",
  );
  await page.getByLabel("Operation", { exact: true }).selectOption("REVERSAL");
  await page.getByLabel("Original operation", { exact: true }).selectOption({ index: 1 });
  await post(page, "reverse an operation", "Synthetic return canceled before collection");
  await expect(page.getByText("15 frame on hand", { exact: true })).toBeVisible();
  await page.getByLabel("Operation", { exact: true }).selectOption("RETURN");
  await expect(page.getByLabel("Received delivery", { exact: true })).toContainText(
    "5 frame eligible",
  );
  await page.goto(f.path);
  await expect(
    page.getByText("Ordered: 5 · Received: 5 · On order: 0 frame", { exact: true }),
  ).toBeVisible();
});
test("stale stock drafts keep evidence and staff have readonly inventory access", async ({
  page,
}) => {
  const f = await fixture();
  await open(page, f);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByLabel("Observed count", { exact: true }).fill("9");
  await other.getByLabel("Stock source / reason", { exact: true }).fill("Retain stale count draft");
  await other.getByRole("checkbox").check();
  await page.getByLabel("Operation", { exact: true }).selectOption("DAMAGE");
  await page.getByLabel("Stock quantity", { exact: true }).fill("2");
  await post(page, "damaged stock", "Synthetic broken frame removed");
  await other.getByRole("button", { name: "Post cycle count", exact: true }).click();
  await expect(other.getByRole("status")).toContainText("changed");
  await expect(other.getByLabel("Observed count", { exact: true })).toHaveValue("9");
  await expect(other.getByLabel("Stock source / reason", { exact: true })).toHaveValue(
    "Retain stale count draft",
  );
  await other.close();
  await signIn(page, "frontdesk@iris.test");
  await page.goto(f.path);
  await expect(
    page.getByRole("link", { name: "Counts & stock operations", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("8 frame", { exact: true })).toBeVisible();
  await page.goto(f.path + "/operations");
  await expect(page.getByRole("button", { name: "Post cycle count", exact: true })).toHaveCount(0);
});
