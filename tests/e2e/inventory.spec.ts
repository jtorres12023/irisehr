import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
const details = (page: Page, title: string) =>
  page.locator("details").filter({ has: page.getByText(title, { exact: true }) });
async function create(page: Page) {
  await signIn(page);
  await page.goto("/inventory");
  const suffix = Date.now(),
    name = "Synthetic frame " + suffix,
    sku = "frame-" + suffix,
    form = page.locator("#new-inventory-item");
  await form.getByLabel("SKU", { exact: true }).fill(sku);
  await form.getByLabel("Item name", { exact: true }).fill(name);
  await form.getByLabel("Stock unit", { exact: true }).fill("frame");
  await form.getByLabel("Manufacturer", { exact: true }).fill("Synthetic maker");
  await form.getByLabel("Model", { exact: true }).fill("Demo model");
  await form.getByLabel("Variant", { exact: true }).fill("Blue / 52-18");
  await form
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Synthetic stock catalog setup");
  await form.getByRole("button", { name: "Create inventory item", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const path = new URL(page.url()).pathname;
  return { name, sku: sku.toUpperCase(), path };
}
async function track(page: Page) {
  const add = details(page, "Add stock location");
  await add.locator("summary").click();
  await add.getByLabel("Track at location", { exact: true }).selectOption({ label: "Main office" });
  await add
    .getByLabel("Location setup reason", { exact: true })
    .fill("Synthetic opening preparation");
  await add.getByRole("button", { name: "Track item at location", exact: true }).click();
  await expect(page.getByText("Opening balance not recorded", { exact: true })).toBeVisible();
}
async function prepareOpening(page: Page, quantity: string, reason: string) {
  const opening = details(page, "Record opening balance");
  await opening.locator("summary").click();
  await opening.getByLabel("Opening quantity", { exact: true }).fill(quantity);
  await opening.getByLabel("Opening source / reason", { exact: true }).fill(reason);
  await opening
    .getByRole("checkbox", {
      name: "I reviewed the item, unit, location and opening quantity",
      exact: true,
    })
    .check();
  return opening;
}
test("inventory records an explicit zero opening with immutable units, readable history and staff read access", async ({
  page,
}) => {
  const f = await create(page);
  await track(page);
  const opening = await prepareOpening(page, "0", "Synthetic verified empty frame stock");
  await opening.getByRole("button", { name: "Record opening balance", exact: true }).click();
  await expect(page.getByText("Opening · 0 frame", { exact: true })).toBeVisible();
  await expect(page.getByText("Opening balance not recorded", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Synthetic verified empty frame stock", { exact: false }).first(),
  ).toBeVisible();
  const edit = details(page, "Edit catalog item");
  await edit.locator("summary").click();
  await expect(edit.getByLabel("SKU", { exact: true })).toBeDisabled();
  await expect(edit.getByLabel("Stock unit", { exact: true })).toBeDisabled();
  await edit.getByLabel("Item name", { exact: true }).fill(f.name + " reviewed");
  await edit
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Reviewed synthetic frame description");
  await edit.getByRole("button", { name: "Save catalog item", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: f.name + " reviewed", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(f.sku + " · " + f.name + " · Main office", { exact: true }),
  ).toBeVisible();
  await page.goto("/inventory");
  await page.getByLabel("Find inventory", { exact: true }).fill(f.sku);
  await page.getByLabel("Catalog category", { exact: true }).selectOption("FRAMES");
  await page.getByLabel("Catalog location", { exact: true }).selectOption({ label: "Main office" });
  await page.getByRole("button", { name: "Search inventory", exact: true }).click();
  await expect(page.getByRole("link", { name: f.name + " reviewed", exact: true })).toBeVisible();
  await expect(page.getByText("0 frame", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: f.name + " reviewed", exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/inventory-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".app-shell:visible")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/inventory-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, "tech@iris.test");
  await page.goto(f.path);
  await expect(page.getByText("Opening · 0 frame", { exact: true })).toBeVisible();
  await expect(page.getByText("Edit catalog item", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Add stock location", { exact: true })).toHaveCount(0);
  await page.goto("/inventory");
  await expect(
    page.getByRole("button", { name: "Create inventory item", exact: true }),
  ).toHaveCount(0);
});
test("concurrent openings post once and stale item edits retain local drafts", async ({ page }) => {
  const f = await create(page);
  await track(page);
  const other = await page.context().newPage();
  await other.goto(f.path);
  const mine = await prepareOpening(page, "10", "Synthetic counted frame opening"),
    theirs = await prepareOpening(other, "15", "Keep competing opening evidence");
  await mine.getByRole("button", { name: "Record opening balance", exact: true }).click();
  await expect(page.getByText("Opening · 10 frame", { exact: true })).toBeVisible();
  await theirs.getByRole("button", { name: "Record opening balance", exact: true }).click();
  await expect(theirs.getByRole("status")).toContainText("Stock record changed");
  await expect(theirs.getByLabel("Opening quantity", { exact: true })).toHaveValue("15");
  await expect(theirs.getByLabel("Opening source / reason", { exact: true })).toHaveValue(
    "Keep competing opening evidence",
  );
  other.once("dialog", (d) => d.accept());
  await other.reload();
  const first = details(page, "Edit catalog item"),
    second = details(other, "Edit catalog item");
  await first.locator("summary").click();
  await second.locator("summary").click();
  await second.getByLabel("Item name", { exact: true }).fill(f.name + " local draft");
  await second
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Keep stale inventory draft");
  await first.getByLabel("Item name", { exact: true }).fill(f.name + " current");
  await first
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Reviewed current catalog update");
  await first.getByRole("button", { name: "Save catalog item", exact: true }).click();
  await expect(page.getByRole("heading", { name: f.name + " current", exact: true })).toBeVisible();
  await second.getByRole("button", { name: "Save catalog item", exact: true }).click();
  await expect(second.getByRole("status")).toContainText("Catalog item changed");
  await expect(second.getByLabel("Item name", { exact: true })).toHaveValue(
    f.name + " local draft",
  );
  await expect(second.getByLabel("Reason for catalog change", { exact: true })).toHaveValue(
    "Keep stale inventory draft",
  );
  await other.close();
});

test("untouched stock setup and opening forms use the latest reviewed catalog after descriptive edits", async ({
  page,
}) => {
  const f = await create(page),
    edit = details(page, "Edit catalog item");
  await edit.locator("summary").click();
  await edit.getByLabel("Item name", { exact: true }).fill(f.name + " prepared");
  await edit
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Description prepared before tracking");
  await edit.getByRole("button", { name: "Save catalog item", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: f.name + " prepared", exact: true }),
  ).toBeVisible();
  await track(page);
  await edit.getByLabel("Variant", { exact: true }).fill("Updated blue frame variant");
  await edit
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Variant reviewed before counting");
  await edit.getByRole("button", { name: "Save catalog item", exact: true }).click();
  await expect(edit.getByRole("status")).toContainText("Inventory saved");
  const opening = await prepareOpening(page, "4", "Synthetic reviewed opening after catalog edits");
  await opening.getByRole("button", { name: "Record opening balance", exact: true }).click();
  await expect(page.getByText("Opening · 4 frame", { exact: true })).toBeVisible();
  await expect(
    page.getByText(f.sku + " · " + f.name + " prepared · Main office", { exact: true }),
  ).toBeVisible();
});
