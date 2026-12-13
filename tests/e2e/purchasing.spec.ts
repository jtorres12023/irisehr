import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
const details = (p: Page, title: string) =>
  p.locator("details").filter({ has: p.getByText(title, { exact: true }) });
async function setup(page: Page) {
  await signIn(page);
  const tag = Date.now(),
    sku = "BUY-" + tag,
    name = "Synthetic purchasing frame " + tag,
    supplier = "Synthetic vendor " + tag,
    reference = "PO-" + tag;
  await page.goto("/inventory");
  const item = page.locator("#new-inventory-item");
  await item.getByLabel("SKU", { exact: true }).fill(sku);
  await item.getByLabel("Item name", { exact: true }).fill(name);
  await item.getByLabel("Stock unit", { exact: true }).fill("frame");
  await item
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Synthetic receiving item");
  await item.getByRole("button", { name: "Create inventory item", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const itemPath = new URL(page.url()).pathname;
  const location = details(page, "Add stock location");
  await location.locator(":scope > summary").click();
  await location
    .getByLabel("Track at location", { exact: true })
    .selectOption({ label: "Main office" });
  await location
    .getByLabel("Location setup reason", { exact: true })
    .fill("Synthetic receiving location");
  await location.getByRole("button", { name: "Track item at location", exact: true }).click();
  const opening = details(page, "Record opening balance");
  await opening.locator(":scope > summary").click();
  await opening.getByLabel("Opening quantity", { exact: true }).fill("0");
  await opening
    .getByLabel("Opening source / reason", { exact: true })
    .fill("Synthetic zero opening before deliveries");
  await opening
    .getByRole("checkbox", {
      name: "I reviewed the item, unit, location and opening quantity",
      exact: true,
    })
    .check();
  await opening.getByRole("button", { name: "Record opening balance", exact: true }).click();
  await expect(page.getByText("Opening · 0 frame", { exact: true })).toBeVisible();
  await page.goto("/inventory/purchasing");
  const vendor = details(page, "Add supplier");
  await vendor.locator(":scope > summary").click();
  await vendor.getByLabel("Supplier code", { exact: true }).fill("VENDOR-" + tag);
  await vendor.getByLabel("Supplier name", { exact: true }).fill(supplier);
  await vendor.getByLabel("Contact person", { exact: true }).fill("Private supplier contact");
  await vendor
    .getByLabel("Supplier change reason", { exact: true })
    .fill("Synthetic supplier setup");
  await vendor.getByRole("button", { name: "Save supplier", exact: true }).click();
  await expect(vendor.getByRole("status")).toContainText("Purchasing saved");
  const order = details(page, "New purchase order");
  await order.locator(":scope > summary").click();
  await order.getByLabel("Purchase order reference", { exact: true }).fill(reference);
  await order.getByLabel("Order supplier", { exact: true }).selectOption({ label: supplier });
  await order
    .getByLabel("Receiving location", { exact: true })
    .selectOption({ label: "Main office" });
  const add = order
    .locator("details")
    .filter({ has: page.getByText("Add order line", { exact: true }) });
  await add.locator(":scope > summary").click();
  const stockId = await add
    .getByLabel("Order stock item", { exact: true })
    .locator("option")
    .evaluateAll(
      (options, sku) =>
        (
          options.find((o) => o.textContent?.startsWith(sku + " ·")) as
            HTMLOptionElement | undefined
        )?.value,
      sku,
    );
  expect(stockId).toBeTruthy();
  await add.getByLabel("Order stock item", { exact: true }).selectOption(stockId!);
  await add.getByLabel("Line quantity", { exact: true }).fill("10");
  await add.getByLabel("Line unit cost (USD)", { exact: true }).fill("5.00");
  await add.getByRole("button", { name: "Add to purchase order", exact: true }).click();
  await order
    .getByLabel("Order change reason", { exact: true })
    .fill("Synthetic purchase order review");
  await order.getByRole("button", { name: "Save draft purchase order", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: reference + " · DRAFT", exact: true }),
  ).toBeVisible();
  await expect(details(page, "New purchase order")).toHaveJSProperty("open", false);
  return {
    sku,
    name,
    supplier,
    reference,
    itemPath,
    orderPath: new URL(page.url()).pathname + new URL(page.url()).search,
  };
}
async function activate(page: Page) {
  const a = details(page, "Review and activate order");
  await a.locator(":scope > summary").click();
  await a
    .getByLabel("Activate purchase order reason", { exact: true })
    .fill("Synthetic activated order terms");
  await a
    .getByRole("checkbox", {
      name: "I reviewed the order, quantities, stock units and costs",
      exact: true,
    })
    .check();
  await a.getByRole("button", { name: "Activate purchase order", exact: true }).click();
}
async function prepareReceipt(
  page: Page,
  sku: string,
  reference: string,
  quantity: string,
  cost = "5.00",
) {
  const receive = details(page, "Receive delivery");
  await receive.locator(":scope > summary").click();
  await receive.getByLabel("Supplier delivery reference", { exact: true }).fill(reference);
  await receive.getByRole("checkbox", { name: new RegExp("^" + sku + " ·") }).check();
  await receive.getByLabel("Received quantity " + sku, { exact: true }).fill(quantity);
  await receive.getByLabel("Actual unit cost " + sku, { exact: true }).fill(cost);
  await receive
    .getByLabel("Post delivery receipt reason", { exact: true })
    .fill("Reviewed synthetic packing slip");
  await receive
    .getByRole("checkbox", {
      name: "I reviewed the order, quantities, stock units and costs",
      exact: true,
    })
    .check();
  return receive;
}
test("staff activate manual orders, receive partial stock with cost review, block duplicate deliveries and close remainders", async ({
  page,
}) => {
  const f = await setup(page);
  await activate(page);
  await expect(
    page.getByRole("heading", { name: f.reference + " · OPEN", exact: true }),
  ).toBeVisible();
  const slip = "PACK-" + Date.now(),
    receipt = await prepareReceipt(page, f.sku, slip, "3", "6.00");
  await receipt.getByRole("button", { name: "Post delivery receipt", exact: true }).click();
  await expect(receipt.getByRole("status")).toContainText("Acknowledge actual unit costs");
  await expect(receipt.getByLabel("Received quantity " + f.sku, { exact: true })).toHaveValue("3");
  await receipt
    .getByRole("checkbox", {
      name: "I acknowledge actual unit costs that differ from the order",
      exact: true,
    })
    .check();
  await receipt.getByRole("button", { name: "Post delivery receipt", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Delivery receipts · 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Ordered 10 · Received 3 · Unreceived 7 frame", { exact: true }),
  ).toBeVisible();
  await receipt.getByLabel("Supplier delivery reference", { exact: true }).fill(slip);
  await receipt.getByLabel("Received quantity " + f.sku, { exact: true }).fill("1");
  await receipt.getByLabel("Actual unit cost " + f.sku, { exact: true }).fill("5.00");
  await receipt
    .getByLabel("Post delivery receipt reason", { exact: true })
    .fill("Synthetic duplicate delivery check");
  await receipt
    .getByRole("checkbox", {
      name: "I reviewed the order, quantities, stock units and costs",
      exact: true,
    })
    .check();
  await receipt.getByRole("button", { name: "Post delivery receipt", exact: true }).click();
  await expect(receipt.getByRole("status")).toContainText("already recorded");
  const close = details(page, "Close unreceived remainder");
  await close.locator(":scope > summary").click();
  await close
    .getByRole("checkbox", {
      name: "I acknowledge the remaining units will no longer be on order",
      exact: true,
    })
    .check();
  await close
    .getByLabel("Close order remainder reason", { exact: true })
    .fill("Synthetic remaining units cancelled");
  await close
    .getByRole("checkbox", {
      name: "I reviewed the order, quantities, stock units and costs",
      exact: true,
    })
    .check();
  await close.getByRole("button", { name: "Close order remainder", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: f.reference + " · CLOSED", exact: true }),
  ).toBeVisible();
  await page.goto(f.itemPath);
  await expect(page.getByText("Receipt · 3 frame", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Ordered: 10 · Received: 3 · On order: 0 frame", { exact: true }),
  ).toBeVisible();
  await signIn(page, "frontdesk@iris.test");
  await page.goto(f.itemPath);
  await expect(page.getByText("Receipt · 3 frame", { exact: true })).toBeVisible();
  await expect(page.getByText("Private supplier contact", { exact: true })).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toContain("$6.00");
  await page.goto("/inventory");
  await expect(page.getByRole("link", { name: "Purchasing & receiving", exact: true })).toHaveCount(
    0,
  );
});
test("competing deliveries retain stale drafts and complete the order only after the final receipt", async ({
  page,
}) => {
  const f = await setup(page);
  await activate(page);
  await expect(
    page.getByRole("heading", { name: f.reference + " · OPEN", exact: true }),
  ).toBeVisible();
  const other = await page.context().newPage();
  await other.goto(f.orderPath);
  const a = await prepareReceipt(page, f.sku, "FIRST-" + Date.now(), "8"),
    b = await prepareReceipt(other, f.sku, "SECOND-" + Date.now(), "5");
  await a.getByRole("button", { name: "Post delivery receipt", exact: true }).click();
  await expect(
    page.getByText("Ordered 10 · Received 8 · Unreceived 2 frame", { exact: true }),
  ).toBeVisible();
  await b.getByRole("button", { name: "Post delivery receipt", exact: true }).click();
  await expect(b.getByRole("status")).toContainText("Purchase order changed");
  await expect(b.getByLabel("Received quantity " + f.sku, { exact: true })).toHaveValue("5");
  await other.close();
  await a.getByLabel("Supplier delivery reference", { exact: true }).fill("FINAL-" + Date.now());
  await a.getByLabel("Received quantity " + f.sku, { exact: true }).fill("2");
  await a
    .getByLabel("Post delivery receipt reason", { exact: true })
    .fill("Final synthetic delivery review");
  await a
    .getByRole("checkbox", {
      name: "I reviewed the order, quantities, stock units and costs",
      exact: true,
    })
    .check();
  await a.getByRole("button", { name: "Post delivery receipt", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: f.reference + " · RECEIVED", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Delivery receipts · 2", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/purchasing-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toHaveCount(1);
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/purchasing-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("unsaved order edits cannot be activated and changed catalog sources require a fresh review", async ({
  page,
}) => {
  const f = await setup(page),
    section = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: f.reference + " · DRAFT", exact: true }) });
  await section.getByLabel("Order quantity " + f.sku, { exact: true }).fill("12");
  const review = details(page, "Review and activate order");
  await review.locator(":scope > summary").click();
  await expect(
    review.getByRole("button", { name: "Activate purchase order", exact: true }),
  ).toBeDisabled();
  await section
    .getByLabel("Order change reason", { exact: true })
    .fill("Reviewed revised draft quantity");
  await section.getByRole("button", { name: "Save draft purchase order", exact: true }).click();
  await expect(section.getByRole("status").first()).toContainText("Purchasing saved");
  await review
    .getByLabel("Activate purchase order reason", { exact: true })
    .fill("Keep my old source review");
  await review
    .getByRole("checkbox", {
      name: "I reviewed the order, quantities, stock units and costs",
      exact: true,
    })
    .check();
  const other = await page.context().newPage();
  await other.goto(f.itemPath);
  const edit = details(other, "Edit catalog item");
  await edit.locator(":scope > summary").click();
  await edit.getByLabel("Item name", { exact: true }).fill(f.name + " corrected");
  await edit
    .getByLabel("Reason for catalog change", { exact: true })
    .fill("Concurrent source correction");
  await edit.getByRole("button", { name: "Save catalog item", exact: true }).click();
  await expect(
    other.getByRole("heading", { name: f.name + " corrected", exact: true }),
  ).toBeVisible();
  await other.close();
  await review.getByRole("button", { name: "Activate purchase order", exact: true }).click();
  await expect(review.getByRole("status")).toContainText("Supplier, stock or catalog changed");
  await expect(review.getByLabel("Activate purchase order reason", { exact: true })).toHaveValue(
    "Keep my old source review",
  );
});
