import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
test.use({ actionTimeout: 10000 });
async function signIn(page: Page, email = "doctor@iris.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
async function addLine(page: Page, code: string, responsibility: string) {
  await page.getByRole("button", { name: "Add charge line", exact: true }).click();
  const line = page.locator(".billing-charge").last();
  await line.getByLabel("Service", { exact: true }).selectOption({ label: code });
  await line.getByLabel("Date of service", { exact: true }).fill("2026-01-10");
  await line.getByLabel("Responsibility", { exact: true }).selectOption(responsibility);
}
async function issue(page: Page) {
  await page
    .getByLabel("Responsibility basis", { exact: true })
    .fill("Synthetic explicit self-pay election; remaining services pending insurer review.");
  await page.getByRole("button", { name: "Save charge draft", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Draft saved");
  await page
    .getByLabel(
      "I reviewed the patient, services, codes, fees, provider, dates, and responsibility basis.",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Mark reviewed", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Review recorded");
  await page
    .getByLabel("Issue these saved charges to the patient account", { exact: true })
    .check();
  await page.getByRole("button", { name: "Issue invoice", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Invoice issued");
}
test("staff review charges, issue invoices, record received payments and apply credit with immutable financial exports", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const suffix = Date.now(),
    code = `EYE-${suffix}`,
    pendingCode = `PENDING-${suffix}`,
    schedule = `Synthetic Fees ${suffix}`;
  await page.goto("/billing/catalog");
  // The add form is always opened explicitly, including on an empty catalog.
  const add = page
    .locator("details")
    .filter({ has: page.getByText("Add service", { exact: true }) });
  if (!(await add.evaluate((el) => (el as HTMLDetailsElement).open)))
    await add.locator("summary").click();
  await add.getByLabel("Local service code", { exact: true }).fill(code);
  await add.getByLabel("Service name", { exact: true }).fill("Synthetic patient service");
  await add.getByRole("button", { name: "Add service", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Catalog saved");
  await add.getByLabel("Local service code", { exact: true }).fill(pendingCode);
  await add.getByLabel("Service name", { exact: true }).fill("Synthetic pending service");
  await add.getByRole("button", { name: "Add service", exact: true }).click();
  await expect(page.locator("summary").filter({ hasText: pendingCode })).toBeVisible();
  await page.getByLabel("New schedule name", { exact: true }).fill(schedule);
  await page.getByRole("button", { name: "Add fee schedule", exact: true }).click();
  await expect(page.getByText(`${schedule} · revision 1`, { exact: true })).toBeVisible();
  for (const [label, amount] of [
    [`${code} · Synthetic patient service`, "30.00"],
    [`${pendingCode} · Synthetic pending service`, "50.00"],
  ]) {
    await page.getByLabel("Fee schedule", { exact: true }).selectOption({ label: schedule });
    await page.getByLabel("Service", { exact: true }).selectOption({ label });
    await page.getByLabel("Effective from", { exact: true }).fill("2026-01-01");
    await page.getByLabel("Price (USD)", { exact: true }).fill(amount);
    await page.getByRole("button", { name: "Save price revision", exact: true }).click();
    await expect(page.getByLabel("Price (USD)", { exact: true })).toHaveValue("");
  }
  await signIn(page, "frontdesk@iris.test");
  await page.goto("/patients/new");
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(`Billing-${suffix}`);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Synthetic Billing-${suffix}`, exact: true }),
  ).toBeVisible();
  const patientPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Manage billing", exact: true }).click();
  await page.getByRole("link", { name: "New invoice", exact: true }).click();
  await page.getByRole("button", { name: "Review charges", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Charge review", exact: true })).toBeVisible();
  await page.getByLabel("Fee schedule", { exact: true }).selectOption({ label: schedule });
  await addLine(page, `${code} · Synthetic patient service`, "PATIENT");
  await addLine(page, `${pendingCode} · Synthetic pending service`, "INSURANCE_PENDING");
  await issue(page);
  const invoicePath = new URL(page.url()).pathname,
    invoiceId = invoicePath.split("/").pop()!;
  const pdf = await page.request.get(`/api/billing/invoice/${invoiceId}/pdf`);
  expect(pdf.ok()).toBe(true);
  const originalPdf = await pdf.body();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/billing-invoice.png", fullPage: false });
  await page.getByRole("link", { name: "Patient account", exact: true }).click();
  await page.getByLabel("Amount received (USD)", { exact: true }).fill("40.00");
  await page.getByLabel("Apply to invoice", { exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Payment note", { exact: true }).fill("Synthetic cash received at desk");
  await page
    .getByLabel("I confirm this payment has already been received", { exact: true })
    .check();
  await page.getByRole("button", { name: "Record received payment", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Payment recorded");
  await expect(page.locator(".billing-metrics")).toContainText("$0.00");
  await expect(page.locator(".billing-metrics")).toContainText("$50.00");
  await expect(page.locator(".billing-metrics")).toContainText("$10.00");
  const receiptHref = await page
    .getByRole("link", { name: "Open original receipt", exact: true })
    .getAttribute("href");
  expect((await page.request.get(receiptHref!)).ok()).toBe(true);
  await page.getByRole("link", { name: "New invoice", exact: true }).click();
  await page.getByRole("button", { name: "Review charges", exact: true }).click();
  await page.getByLabel("Fee schedule", { exact: true }).selectOption({ label: schedule });
  await addLine(page, `${code} · Synthetic patient service`, "PATIENT");
  await issue(page);
  await page.getByRole("link", { name: "Patient account", exact: true }).click();
  const credit = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Apply existing credit", exact: true }) });
  await credit.getByLabel("Amount to apply (USD)", { exact: true }).fill("10.00");
  await credit.getByRole("button", { name: "Apply credit", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Account updated");
  await expect(page.locator(".billing-metrics")).toContainText("$20.00");
  await expect(page.locator(".billing-metrics")).toContainText("$0.00");
  await page.reload();
  await expect(page.locator(".billing-metrics")).toContainText("$20.00");
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/billing-account.png", fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.screenshot({ path: ".local/billing-account-mobile.png", fullPage: false });
  expect((await page.request.get(`${patientPath}/export`)).status()).toBe(403);
  await signIn(page);
  const exported = await page.request.get(`${patientPath}/export`);
  expect(exported.ok()).toBe(true);
  const archive = unzipSync(await exported.body()),
    record = JSON.parse(strFromU8(archive["record.json"]));
  expect(record.schemaVersion).toBe(7);
  expect(record.billing.entries.filter((e: { kind: string }) => e.kind === "PAYMENT")).toHaveLength(
    1,
  );
  expect(archive[`billing/invoices/${invoiceId}-original.pdf`]).toBeDefined();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(invoicePath);
  await page.getByText("Void invoice", { exact: true }).first().click();
  await page.getByLabel("Reason", { exact: true }).fill("Synthetic duplicate service correction");
  await page
    .getByLabel("I have reviewed the effect of voiding this invoice", { exact: true })
    .check();
  await page.getByRole("button", { name: "Void invoice", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Invoice voided");
  expect(await (await page.request.get(`/api/billing/invoice/${invoiceId}/pdf`)).body()).toEqual(
    originalPdf,
  );
  await signIn(page, "tech@iris.test");
  expect((await page.request.get(`/api/billing/invoice/${invoiceId}/pdf`)).status()).toBe(403);
  expect((await page.request.get(receiptHref!)).status()).toBe(403);
  await page.goto("/billing");
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  expect(await page.getByRole("link", { name: "Billing", exact: true }).count()).toBe(0);
  const limited = await page.request.get(`${patientPath}/export`);
  expect(limited.ok()).toBe(true);
  const limitedRecord = JSON.parse(strFromU8(unzipSync(await limited.body())["record.json"]));
  expect(limitedRecord.billing).toBeUndefined();
  expect(limitedRecord.billingVersion).toBeUndefined();
  expect(
    limitedRecord.activityLinks.some((l: { event: { action: string } }) =>
      l.event.action.startsWith("BILLING_"),
    ),
  ).toBe(false);
  expect(errors).toEqual([]);
});
