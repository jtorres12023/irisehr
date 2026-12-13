import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { shiftDay } from "../../src/lib/scheduling/calendar";
async function signIn(page: Page, email = "frontdesk@iris.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
async function newPatient(page: Page) {
  await page.goto("/patients/new");
  const lastName = `Insurance-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(lastName);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${lastName}` })).toBeVisible();
  return { path: new URL(page.url()).pathname, lastName };
}
async function addCoverage(page: Page) {
  await page.getByRole("button", { name: "Add coverage", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Coverage details" });
  await dialog.getByLabel("Payer name", { exact: true }).fill("Synthetic VSP");
  await dialog.getByLabel("Plan name", { exact: true }).fill("Synthetic Vision Plan");
  await dialog.getByLabel("Member / subscriber ID", { exact: true }).fill("000012345");
  await dialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("region", { name: "Synthetic VSP vision coverage" })).toBeVisible();
}
function monday() {
  let d = `${2300 + Math.floor(Math.random() * 500)}-04-01`;
  while (new Date(d + "T12:00Z").getUTCDay() !== 1) d = shiftDay(d, 1);
  return d;
}
test("staff prepare vision benefits and authorizations for an appointment, retain evidence, and export structured insurance", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const patient = await newPatient(page),
    patientId = patient.path.split("/").pop()!,
    day = monday();
  await page.goto(`/schedule?patient=${patientId}&date=${day}&view=day`);
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page
    .getByRole("region", { name: "Available appointments" })
    .locator(".schedule-slot")
    .first()
    .click();
  await page.getByRole("button", { name: "Schedule appointment", exact: true }).click();
  await expect(page.locator(".schedule-booking").getByRole("status")).toContainText(
    "Appointment scheduled",
  );
  const card = page.locator(".schedule-appointment").filter({ hasText: patient.lastName });
  const insurance = card.getByRole("link", { name: "Insurance details missing", exact: true });
  await expect(insurance).toBeVisible();
  const insurancePath = await insurance.getAttribute("href");
  await insurance.click();
  await expect(page.getByRole("region", { name: "Appointment insurance readiness" })).toContainText(
    "Insurance details missing",
  );
  await addCoverage(page);
  await page.getByRole("button", { name: "Set appointment needs" }).click();
  let dialog = page.getByRole("dialog", { name: "Appointment insurance needs" });
  await dialog.getByLabel("Coverage to review", { exact: true }).selectOption("VISION");
  await dialog.getByLabel("Authorization required for this appointment").check();
  await dialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "Record verification", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Record benefit verification" });
  await expect(dialog.getByLabel("Date of service", { exact: true })).toHaveValue(day);
  await dialog.getByLabel("Reported coverage status", { exact: true }).selectOption("ACTIVE");
  await dialog.getByLabel("Source reference", { exact: true }).fill("Synthetic portal report");
  await dialog.getByLabel("Copay (USD)", { exact: true }).fill("0.00");
  await dialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(dialog).not.toBeVisible();
  const readiness = page.getByRole("region", { name: "Appointment insurance readiness" });
  await expect(readiness).toContainText("Record an approved authorization");
  await page.getByRole("button", { name: "Record authorization", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Record authorization" });
  await dialog.getByLabel("Authorization number", { exact: true }).fill("SYNTHETIC-VSP-001");
  await dialog.getByLabel("Authorization status", { exact: true }).selectOption("APPROVED");
  await dialog.getByLabel("Authorization valid from", { exact: true }).fill(day);
  await dialog.getByLabel("Authorization valid through", { exact: true }).fill(shiftDay(day, 30));
  await dialog
    .getByLabel("Source reference", { exact: true })
    .fill("Synthetic authorization report");
  await dialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(readiness).toContainText("Benefits checked · authorization on file");
  // Attachments remain quarantined and do not become a verified source merely by uploading.
  const coverage = page.getByRole("region", { name: "Synthetic VSP vision coverage" });
  await coverage.getByText("Insurance documents (0)", { exact: true }).click();
  await coverage.getByLabel("Attach a document", { exact: true }).setInputFiles({
    name: "synthetic-insurance-card.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\nSynthetic insurance fixture\n%%EOF"),
  });
  await coverage.getByRole("button", { name: "Upload to quarantine", exact: true }).click();
  await expect(coverage.getByRole("status")).toContainText("Uploaded to quarantine");
  await expect(coverage).toContainText("synthetic-insurance-card.pdf");
  await expect(coverage).toContainText("quarantined");
  await page.reload();
  await expect(readiness).toContainText("Benefits checked · authorization on file");
  await page.goto(`/insurance?date=${day}&filter=all`);
  const row = page.locator(".insurance-queue-row").filter({ hasText: patient.lastName });
  await expect(row).toContainText("Benefits checked · authorization on file");
  await row.getByRole("link", { name: "Review insurance" }).click();
  await expect(
    page.getByRole("heading", { name: "Insurance & benefits", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.screenshot({ path: ".local/insurance-foundation.png", fullPage: false });
  expect((await page.request.get(`/api${patient.path}/activity`)).status()).toBe(403);
  expect((await page.request.get("/api/encounters/encounter-emma-prior/pdf")).status()).toBe(403);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Record verification", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Record benefit verification" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(errors).toEqual([]);
  await signIn(page, "doctor@iris.test");
  const exported = await page.request.get(`${patient.path}/export`);
  expect(exported.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await exported.body())["record.json"]));
  expect(record.insurancePolicies).toHaveLength(1);
  expect(record.insuranceEvidence).toHaveLength(2);
  expect(record.insurancePolicies[0].data.memberId).toBe("000012345");
  expect(record.insuranceEvidence[0].policySnapshot.data.payerName).toBe("Synthetic VSP");
});
test("stale coverage changes preserve local inputs and explicit self-pay preserves policies", async ({
  page,
  context,
}) => {
  await signIn(page);
  const patient = await newPatient(page);
  await page.getByRole("link", { name: "Manage insurance", exact: true }).click();
  await addCoverage(page);
  const path = new URL(page.url()).pathname;
  const second = await context.newPage();
  await second.goto(path);
  await page.getByRole("button", { name: "Edit coverage", exact: true }).click();
  const firstDialog = page.getByRole("dialog", { name: "Coverage details" });
  await firstDialog.getByLabel("Group number", { exact: true }).fill("LOCAL-UNSAVED");
  await second.getByRole("button", { name: "Edit coverage", exact: true }).click();
  const secondDialog = second.getByRole("dialog", { name: "Coverage details" });
  await secondDialog.getByLabel("Group number", { exact: true }).fill("SAVED-OTHER-SESSION");
  await secondDialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(secondDialog).not.toBeVisible();
  await firstDialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(firstDialog.getByRole("alert")).toContainText(
    "Insurance changed in another session",
  );
  await expect(firstDialog.getByLabel("Group number", { exact: true })).toHaveValue(
    "LOCAL-UNSAVED",
  );
  page.once("dialog", (d) => d.accept());
  await firstDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "Insurance choice", exact: true }).click();
  const status = page.getByRole("dialog", { name: "Insurance choice" });
  await status.getByLabel("Insurance choice", { exact: true }).selectOption("SELF_PAY");
  await status
    .getByLabel("Reason / caller confirmation", { exact: true })
    .fill("Synthetic caller elects self pay");
  await status.getByRole("button", { name: "Save insurance record" }).click();
  await expect(status).not.toBeVisible();
  await expect(page.locator(".insurance-status-line")).toContainText("self pay");
  await expect(page.getByRole("region", { name: "Synthetic VSP vision coverage" })).toBeVisible();
  await second.close();
});
