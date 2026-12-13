import { test, expect } from "@playwright/test";
import { setup } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
test("patient activation, scoped documents, uncertain payment lookup, contact choices and staff-published dispute reply", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const f = await setup(page);
  await page.goto(f.patientPath);
  await page.getByRole("button", { name: "Edit patient details", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("synthetic-portal@example.test");
  await page.getByLabel("Phone", { exact: true }).fill("+12085550123");
  await page
    .getByLabel("I reviewed possible duplicates and confirm this is the intended patient record.", {
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Save patient details", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Patient details updated");
  await page.goto(`${f.patientPath}/checkout`);
  await page.getByRole("tab", { name: "Statements", exact: true }).click();
  await page
    .getByLabel(
      "I reviewed balances, available credit, disputes, arrangements, and the additional payment requested",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Issue statement PDF", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Statement issued");
  await page.goto(`${f.patientPath}/portal`);
  await page
    .getByLabel(
      "I verified this adult patient and current email; this replaces any existing portal access",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Issue activation link", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Activation link created");
  const activation = await page.getByLabel("Activation link", { exact: true }).inputValue();
  const patientContext = await browser.newContext({ baseURL: process.env.APP_ORIGIN }),
    patient = await patientContext.newPage();
  const errors: string[] = [];
  patient.on("pageerror", (e) => errors.push(e.message));
  await patient.goto(activation);
  await patient.getByLabel("New portal password", { exact: true }).fill("Synthetic-Portal-2026!");
  await patient
    .getByLabel("Confirm portal password", { exact: true })
    .fill("Synthetic-Portal-2026!");
  await patient.getByRole("button", { name: "Activate portal access", exact: true }).click();
  await expect(patient.getByRole("heading", { name: /^Hello, Synthetic/ })).toBeVisible();
  expect((await patientContext.cookies()).some((c) => c.name === "iris_session")).toBe(false);
  await patient.goto(f.patientPath);
  await expect(patient).toHaveURL(/\/login$/);
  await patient.goto("/portal");
  await patient.getByRole("tab", { name: "Statements & receipts", exact: true }).click();
  const pdfLink = patient.getByRole("link", { name: "View statement PDF", exact: true });
  const pdf = await patient.request.get((await pdfLink.getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  expect((await patient.request.get("/api/portal/documents/statement/nonexistent")).status()).toBe(
    404,
  );
  expect((await patient.request.get("/api/portal/payments/webhook")).status()).toBe(405);
  await patient.getByRole("tab", { name: "Account & payments", exact: true }).click();
  await patient.getByLabel("Payment amount (USD, optional)", { exact: true }).fill("10.00");
  await patient.getByRole("button", { name: "Prepare sandbox payment", exact: true }).click();
  await expect(patient.getByRole("status")).toContainText("Sandbox payment prepared");
  await patient.getByText("Sandbox test outcome", { exact: true }).click();
  await patient.getByLabel("Simulation result", { exact: true }).selectOption("TIMEOUT");
  await patient.getByRole("button", { name: "Run sandbox payment", exact: true }).click();
  await expect(
    patient.getByRole("button", { name: "Check original payment", exact: true }),
  ).toBeVisible();
  await expect(
    patient.getByRole("button", { name: "Prepare sandbox payment", exact: true }),
  ).toBeDisabled();
  await patient.getByRole("button", { name: "Check original payment", exact: true }).click();
  await expect(
    patient.getByRole("link", { name: "Original payment receipt", exact: true }),
  ).toBeVisible();
  await expect(patient.locator(".billing-metrics")).toContainText("$15.00");
  const receipt = await patient.request.get(
    (await patient
      .getByRole("link", { name: "Original payment receipt", exact: true })
      .getAttribute("href"))!,
  );
  expect(receipt.headers()["content-type"]).toContain("application/pdf");
  await expect(patient.locator(".portal-shell:visible")).toHaveCount(1);
  await expect(patient.locator(".portal-header:visible")).toHaveCount(1);
  await patient.setViewportSize({ width: 1440, height: 1100 });
  await patient.evaluate(() => window.scrollTo(0, 0));
  await patient.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await patient.screenshot({
    path: ".local/portal-desktop.png",
    fullPage: false,
    animations: "disabled",
  });
  await patient.setViewportSize({ width: 390, height: 844 });
  expect(await patient.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await patient.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await patient.screenshot({
    path: ".local/portal-mobile.png",
    fullPage: false,
    animations: "disabled",
  });
  await patient.getByRole("tab", { name: "Contact choices", exact: true }).click();
  await patient.getByLabel("Email billing notifications", { exact: true }).selectOption("REVOKED");
  await patient.getByRole("button", { name: "Save contact choices", exact: true }).click();
  await expect(patient.getByRole("status")).toContainText("Billing notification choices saved");
  await patient.getByLabel("Email billing notifications", { exact: true }).selectOption("GRANTED");
  await patient
    .getByLabel("I confirm my contact choices and agree to the billing notifications I selected", {
      exact: true,
    })
    .check();
  await page.goto(`${f.patientPath}/checkout`);
  await page.getByRole("tab", { name: "Contact preferences", exact: true }).click();
  await page.getByLabel("Email billing consent", { exact: true }).selectOption("REVOKED");
  await page
    .getByLabel("Consent source / revocation reference", { exact: true })
    .fill("Synthetic updated staff contact choice");
  await page.getByRole("button", { name: "Save billing preferences", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Billing preferences saved");
  await patient.getByRole("button", { name: "Refresh account", exact: true }).click();
  await expect(patient.getByRole("status")).toContainText("Account refreshed");
  await patient.getByRole("button", { name: "Save contact choices", exact: true }).click();
  await expect(patient.locator(".portal-main").getByRole("alert")).toContainText(
    "Preferences changed",
  );
  await expect(patient.getByLabel("Email billing notifications", { exact: true })).toHaveValue(
    "GRANTED",
  );
  patient.once("dialog", (dialog) => dialog.accept());
  await patient.reload();
  await page.goto(`${f.patientPath}/portal`);
  await patient.getByRole("tab", { name: "Billing questions", exact: true }).click();
  await patient.getByLabel("Request type", { exact: true }).selectOption("DISPUTE");
  await patient.getByLabel("Related invoice", { exact: true }).selectOption({ index: 1 });
  await patient.getByLabel("Subject", { exact: true }).fill("Please review this charge");
  await patient
    .getByLabel("Your billing message", { exact: true })
    .fill("Can we review my service charge together?");
  await patient
    .getByLabel("For a dispute, place this invoice's patient balance on hold for staff review", {
      exact: true,
    })
    .check();
  await patient.getByRole("button", { name: "Submit billing request", exact: true }).click();
  await expect(patient.getByRole("status")).toContainText("recorded for practice review");
  await page.reload();
  await page
    .getByLabel("Patient-visible reply", { exact: true })
    .fill("We will review your charge together.");
  await page.getByLabel("Publish this reply to the patient's portal", { exact: true }).check();
  await page.getByRole("button", { name: "Publish portal reply", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Reply published");
  await patient.reload();
  await patient.getByRole("tab", { name: "Billing questions", exact: true }).click();
  await expect(
    patient.getByText("We will review your charge together.", { exact: false }),
  ).toBeVisible();
  await patient.getByRole("tab", { name: "Account & payments", exact: true }).click();
  await expect(
    patient.getByRole("button", { name: "Prepare sandbox payment", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Revoke current portal access and flag pending sandbox payments for review", {
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Disable portal access", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("sessions revoked");
  await patient.reload();
  await expect(patient).toHaveURL(/\/portal\/login/);
  expect(errors).toEqual([]);
  await patientContext.close();
});
