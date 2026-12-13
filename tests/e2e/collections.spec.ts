import { writeFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { setup, signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
async function contactDetails(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole("button", { name: "Edit patient details", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("synthetic-statements@example.test");
  await page.getByLabel("Phone", { exact: true }).fill("+12085550123");
  await page
    .getByLabel("I reviewed possible duplicates and confirm this is the intended patient record.", {
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Save patient details", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Patient details updated");
}
async function preference(page: Page, path: string, status: string) {
  await page.goto(`${path}/checkout`);
  await page.getByRole("tab", { name: "Contact preferences", exact: true }).click();
  await page.getByLabel("Email billing consent", { exact: true }).selectOption(status);
  await page
    .getByLabel("Consent source / revocation reference", { exact: true })
    .fill(`Synthetic documented ${status.toLowerCase()} consent`);
  if (status === "GRANTED")
    await page
      .getByLabel("I verified the current recipient and documented billing notification consent", {
        exact: true,
      })
      .check();
  await page.getByRole("button", { name: "Save billing preferences", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Billing preferences saved");
}
async function issue(page: Page) {
  await page.getByRole("tab", { name: "Statements", exact: true }).click();
  await page
    .getByLabel("Patient-facing statement note", { exact: true })
    .fill("Please call the practice with statement questions.");
  await page
    .getByLabel(
      "I reviewed balances, available credit, disputes, arrangements, and the additional payment requested",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Issue statement PDF", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Statement issued");
  const href = await page
    .getByRole("link", { name: "Open issued statement", exact: true })
    .getAttribute("href");
  return href!;
}
async function payment(page: Page, amount: string, apply: boolean) {
  await page.getByLabel("Amount received (USD)", { exact: true }).fill(amount);
  if (apply) await page.getByLabel("Apply to invoice", { exact: true }).selectOption({ index: 1 });
  await page
    .getByLabel("Payment note", { exact: true })
    .fill("Synthetic payment received at checkout");
  await page
    .getByLabel("I confirm this payment has already been received", { exact: true })
    .check();
  await page.getByRole("button", { name: "Record received payment", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Payment recorded");
}
test("checkout records received money, issues credit-aware statements, rechecks delivery consent and protects original PDFs and exports", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await setup(page);
  await contactDetails(page, f.patientPath);
  await page.goto(`${f.patientPath}/checkout`);
  await expect(page.getByRole("heading", { name: /· Checkout$/ })).toBeVisible();
  await payment(page, "10.00", true);
  await expect(page.locator(".chart-panel:not([hidden]) .billing-metrics")).toContainText("$15.00");
  await payment(page, "5.00", false);
  await expect(page.locator(".chart-panel:not([hidden]) .billing-metrics")).toContainText("$10.00");
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/checkout-desktop.png", fullPage: false });
  const statementPath = await issue(page);
  await page.getByRole("link", { name: "Open issued statement", exact: true }).click();
  const statementId = statementPath.split("/").pop()!,
    pdfPath = `/api/statements/${statementId}/pdf`,
    sourcePath = `/api/statements/${statementId}`,
    pdf = await page.request.get(pdfPath);
  expect(pdf.ok()).toBe(true);
  const original = await pdf.body();
  await writeFile(".local/statement-qa.pdf", original);
  const source = await (await page.request.get(sourcePath)).json();
  expect(source.snapshot.summary.requestedMinor).toBe(1000);
  expect(source.snapshot.summary.insuranceMinor).toBe(2500);
  expect(source.snapshot.summary.creditMinor).toBe(500);
  await page.getByRole("button", { name: "Prepare email preview", exact: true }).click();
  await expect(page.locator(".collections-workspace").getByRole("alert")).toContainText("consent");
  await preference(page, f.patientPath, "GRANTED");
  await page.goto(statementPath);
  await page.getByRole("button", { name: "Prepare email preview", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Notification preview prepared");
  await expect(page.locator(".statement-delivery")).toContainText("prepared");
  await preference(page, f.patientPath, "REVOKED");
  await page.goto(statementPath);
  await page.getByRole("button", { name: "Run local delivery simulation", exact: true }).click();
  await expect(page.locator(".statement-delivery")).toContainText("blocked");
  await preference(page, f.patientPath, "GRANTED");
  await page.goto(statementPath);
  await page.getByRole("button", { name: "Prepare email preview", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Notification preview prepared");
  await page.getByRole("button", { name: "Run local delivery simulation", exact: true }).click();
  await expect(page.locator(".statement-delivery").first()).toContainText("simulated");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/statement-desktop.png", fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.screenshot({ path: ".local/statement-mobile.png", fullPage: false });
  expect(await (await page.request.get(pdfPath)).body()).toEqual(original);
  expect((await page.request.get(`${f.patientPath}/export`)).status()).toBe(403);
  await signIn(page);
  const record = JSON.parse(
    strFromU8(
      unzipSync(await (await page.request.get(`${f.patientPath}/export`)).body())["record.json"],
    ),
  );
  expect(record.billing.statements).toHaveLength(1);
  expect(record.billing.statements[0].deliveries).toHaveLength(2);
  expect(record.billing.billingContactPreferences).toHaveLength(1);
  await page.goto(statementPath);
  await page.getByText("Void statement", { exact: true }).first().click();
  await page
    .getByLabel("Reason for voiding", { exact: true })
    .fill("Synthetic statement corrected; retain original");
  await page
    .getByLabel("Void this statement while preserving its original PDF and history", {
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Void statement", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Statement voided");
  expect(await (await page.request.get(pdfPath)).body()).toEqual(original);
  await signIn(page, "tech@iris.test");
  expect((await page.request.get(pdfPath)).status()).toBe(403);
  expect((await page.request.get(sourcePath)).status()).toBe(403);
  await page.goto(`${f.patientPath}/checkout`);
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  const limited = JSON.parse(
    strFromU8(
      unzipSync(await (await page.request.get(`${f.patientPath}/export`)).body())["record.json"],
    ),
  );
  expect(limited.billing).toBeUndefined();
  expect(limited.collectionsVersion).toBeUndefined();
  expect(
    limited.activityLinks.some(
      (l: { event: { action: string } }) =>
        l.event.action.startsWith("BILLING_STATEMENT_") ||
        l.event.action.startsWith("BILLING_COLLECTION_"),
    ),
  ).toBe(false);
  expect(errors).toEqual([]);
});
async function addTask(page: Page, kind: string, title: string) {
  const add = page
    .locator("details")
    .filter({ has: page.getByText("Add follow-up task", { exact: true }) });
  if (!(await add.evaluate((e) => (e as HTMLDetailsElement).open)))
    await add.locator("summary").click();
  await add.getByLabel("Task kind", { exact: true }).selectOption(kind);
  await add.getByLabel("Task invoice", { exact: true }).selectOption({ index: 1 });
  await add.getByLabel("Assigned staff", { exact: true }).selectOption({ index: 1 });
  if (kind === "PAYMENT_ARRANGEMENT")
    await add.getByLabel("Agreed installment (USD)", { exact: true }).fill("10.00");
  await add.getByLabel("Task title", { exact: true }).fill(title);
  await add
    .getByLabel("Task note / agreement terms", { exact: true })
    .fill("Synthetic agreed terms and follow-up evidence");
  await add.getByRole("button", { name: "Create follow-up task", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Follow-up task saved");
}
test("staff manage installment guidance, dispute holds and contact evidence without rewriting account balances", async ({
  page,
}) => {
  const f = await setup(page);
  await page.goto(`${f.patientPath}/checkout`);
  const mrn = await page.locator(".page-heading .eyebrow").innerText();
  await page.getByRole("tab", { name: "Follow-up", exact: true }).click();
  await addTask(page, "PAYMENT_ARRANGEMENT", "Synthetic installment");
  await page.getByRole("tab", { name: "Checkout", exact: true }).click();
  await expect(page.locator(".chart-panel:not([hidden]) .billing-metrics")).toContainText("$10.00");
  await expect(page.locator(".chart-panel:not([hidden]) .billing-metrics")).toContainText("$15.00");
  await page.getByRole("tab", { name: "Follow-up", exact: true }).click();
  await addTask(page, "DISPUTE", "Synthetic disputed invoice");
  await page.getByRole("tab", { name: "Checkout", exact: true }).click();
  await expect(page.locator(".chart-panel:not([hidden]) .billing-metrics")).toContainText("$0.00");
  const st = await issue(page),
    source = await (await page.request.get(`/api/statements/${st.split("/").pop()}`)).json();
  expect(source.snapshot.summary.requestedMinor).toBe(0);
  expect(source.snapshot.summary.patientMinor).toBe(2500);
  expect(source.snapshot.summary.heldMinor).toBe(2500);
  await page.getByRole("tab", { name: "Follow-up", exact: true }).click();
  const contact = page.locator("details").filter({
    has: page.getByText("Record contact · Synthetic disputed invoice", { exact: true }),
  });
  await contact.locator("summary").click();
  await contact
    .getByLabel("Contact note", { exact: true })
    .fill("Synthetic phone discussion: patient disputed balance");
  await contact
    .getByLabel("I confirm this contact attempt already occurred", { exact: true })
    .check();
  await contact.getByRole("button", { name: "Record contact attempt", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Contact attempt recorded");
  const edit = page.locator("details").filter({
    has: page.getByText("Synthetic disputed invoice · Dispute / statement hold", { exact: true }),
  });
  await edit.locator("summary").click();
  await edit.getByLabel(/^Task status /).selectOption("RESOLVED");
  await edit.getByRole("button", { name: "Save task changes", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Follow-up task saved");
  await page.getByRole("tab", { name: "Checkout", exact: true }).click();
  await expect(page.locator(".chart-panel:not([hidden]) .billing-metrics")).toContainText("$10.00");
  await page.goto(`/collections?q=${encodeURIComponent(mrn)}&filter=tasks`);
  await expect(page.getByText(/Synthetic installment/)).toBeVisible();
  await page.goto(`/collections?q=${encodeURIComponent(mrn)}&filter=holds`);
  await expect(page.getByText("No accounts match this view.", { exact: true })).toBeVisible();
  await page.goto(`${f.patientPath}/checkout`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Follow-up", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
});
