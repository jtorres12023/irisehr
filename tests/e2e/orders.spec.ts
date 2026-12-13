import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(mode = "") {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/order-fixture.ts", ...(mode ? [mode] : [])],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
}
async function review(form: Locator, reason = "Synthetic reviewed source evidence") {
  await form.getByLabel("Reason for this record", { exact: true }).fill(reason);
  await form.getByRole("checkbox", { name: /I reviewed the patient/ }).check();
}
async function result(page: Page, title: string) {
  const form = page
    .locator("details")
    .filter({ has: page.locator(":scope > summary", { hasText: "Record a manual result" }) });
  if (
    !(await form.locator("summary").evaluate((el) => (el.parentElement as HTMLDetailsElement).open))
  )
    await form.locator("summary").click();
  await form.getByLabel("Result title", { exact: true }).fill(title);
  await form.getByLabel("Result source", { exact: true }).fill("Synthetic manual outside result");
  await form
    .getByLabel("Original result text", { exact: true })
    .fill("Preserved raw result: not assessed / qualitative evidence");
  return form;
}
test("clinician orders from the exam, receives a linked result, exports and cancels without erasing history", async ({
  page,
}) => {
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.doctor);
  await page.goto(`/encounters/${f.encounterId}`);
  await page.getByRole("link", { name: "Test orders & results", exact: true }).click();
  const form = page.locator("#new-order");
  await expect(form.getByLabel("Exam context", { exact: true })).toHaveValue(f.encounterId);
  await form.getByLabel("Test catalog item", { exact: true }).selectOption(f.catalogId);
  await form.getByLabel("Eye", { exact: true }).selectOption("OU");
  await form
    .getByLabel("Clinical indication", { exact: true })
    .fill("Synthetic clinician indication");
  await form
    .getByLabel("Order instructions", { exact: true })
    .fill("Original reviewed test instructions");
  await review(form);
  await form.getByRole("button", { name: "Place reviewed test order", exact: true }).click();
  await expect(page).toHaveURL(/\/orders\?order=[a-z0-9]+$/);
  const id = new URL(page.url()).searchParams.get("order")!;
  const manual = await result(page, "Synthetic clean document result");
  await manual
    .getByLabel("Clean clinical document (optional)", { exact: true })
    .selectOption(f.documentId);
  await review(manual);
  await manual.getByRole("button", { name: "Record result receipt", exact: true }).click();
  const receipt = page.getByRole("article", {
    name: "Result Synthetic clean document result",
    exact: true,
  });
  await expect(receipt).toBeVisible();
  await expect(
    receipt.getByText("Received — awaiting clinical review", { exact: true }),
  ).toBeVisible();
  expect((await page.request.get(`/api/documents/${f.documentId}`)).status()).toBe(200);
  await page.screenshot({ path: "/tmp/orders-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/orders-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  const cancel = page
    .locator("details")
    .filter({ has: page.locator(":scope > summary", { hasText: "Cancel this order" }) });
  await cancel.locator("summary").click();
  await review(cancel, "Synthetic cancellation preserves result evidence");
  await cancel
    .getByRole("button", { name: "Cancel order and retain history", exact: true })
    .click();
  await expect(page.locator(".badge").filter({ hasText: /^cancelled$/i })).toBeVisible();
  await expect(receipt).toBeVisible();
  const response = await page.request.get(`/patients/${f.patientId}/export`);
  expect(response.status()).toBe(200);
  const record = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await response.body()))["record.json"]),
  );
  expect(record.clinicalOrders.orders.find((o: { id: string }) => o.id === id).status).toBe(
    "CANCELLED",
  );
  expect(record.clinicalOrders.results[0].documentId).toBe(f.documentId);
  expect(record.clinicalOrders.events.map((e: { kind: string }) => e.kind).sort()).toEqual([
    "CANCELLED",
    "CREATED",
    "RESULT_ADDED",
  ]);
  expect(record.encounters[0].status).toBe("SIGNED");
  expect(errors).toEqual([]);
});
test("technician records results while clinician alone corrects them and catalog changes preserve order identity", async ({
  page,
  browser,
}) => {
  const f = fixture("existing");
  await login(page, f.technician);
  await page.goto(`/patients/${f.patientId}/orders?order=${f.orderId}`);
  await expect(
    page.getByRole("button", { name: "Place reviewed test order", exact: true }),
  ).toHaveCount(0);
  const manual = await result(page, "Synthetic technician receipt");
  await review(manual);
  await manual.getByRole("button", { name: "Record result receipt", exact: true }).click();
  await expect(
    page.getByRole("article", { name: "Result Synthetic technician receipt", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Mark this result entered in error", { exact: true })).toHaveCount(0);
  const c = await browser.newContext(),
    doctor = await c.newPage();
  await login(doctor, f.doctor);
  await doctor.goto(`/patients/${f.patientId}/orders?order=${f.orderId}`);
  const voidForm = doctor.locator("details").filter({
    has: doctor.locator(":scope > summary", { hasText: "Mark this result entered in error" }),
  });
  await voidForm.locator("summary").click();
  await review(voidForm);
  await voidForm
    .getByRole("button", { name: "Retain original and mark entered in error", exact: true })
    .click();
  await expect(
    doctor.getByText("Entered in error — retained original", { exact: true }),
  ).toBeVisible();
  await expect(
    doctor.getByText("Preserved raw result: not assessed / qualitative evidence", { exact: true }),
  ).toBeVisible();
  await doctor.goto("/settings/order-catalog");
  await doctor.getByRole("button", { name: "Edit SYNTH-TEST", exact: true }).click();
  const editor = doctor.getByRole("region", { name: "Catalog editor", exact: true });
  await editor.getByLabel("Test name", { exact: true }).fill("Renamed synthetic test");
  await review(editor);
  await editor.getByRole("button", { name: "Save catalog version", exact: true }).click();
  await expect(doctor.getByRole("cell", { name: /Renamed synthetic test/ })).toBeVisible();
  await doctor.goto(`/patients/${f.patientId}/orders?order=${f.orderId}`);
  await expect(
    doctor.getByRole("heading", { name: "Synthetic visual field", exact: true }),
  ).toBeVisible();
  await c.close();
});
test("stale result review keeps the draft and front desk cannot access clinical orders", async ({
  page,
  browser,
}) => {
  const f = fixture("existing");
  await login(page, f.technician);
  await page.goto(`/patients/${f.patientId}/orders?order=${f.orderId}`);
  const draft = await result(page, "Retain this unsaved result");
  await review(draft);
  const context = await browser.newContext(),
    doctor = await context.newPage();
  await login(doctor, f.doctor);
  await doctor.goto(`/patients/${f.patientId}/orders?order=${f.orderId}`);
  const other = await result(doctor, "Competing current receipt");
  await review(other);
  await other.getByRole("button", { name: "Record result receipt", exact: true }).click();
  await expect(
    doctor.getByRole("article", { name: "Result Competing current receipt", exact: true }),
  ).toBeVisible();
  await draft.getByRole("button", { name: "Record result receipt", exact: true }).click();
  await expect(draft.getByRole("alert")).toContainText("changed");
  await expect(draft.getByLabel("Result title", { exact: true })).toHaveValue(
    "Retain this unsaved result",
  );
  await context.close();
  const deskContext = await browser.newContext(),
    desk = await deskContext.newPage();
  await login(desk, f.desk);
  await desk.goto(`/patients/${f.patientId}/orders`);
  await expect(desk.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  await deskContext.close();
});
