import "../support/environment";
import { expect, type Page } from "@playwright/test";
export async function signIn(page: Page, email = "doctor@iris.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
export async function setup(page: Page) {
  await signIn(page);
  const suffix = Date.now(),
    code = `CLAIM-${suffix}`,
    schedule = `Claim Fees ${suffix}`;
  await page.goto("/billing/catalog");
  const add = page
    .locator("details")
    .filter({ has: page.getByText("Add service", { exact: true }) });
  if (!(await add.evaluate((el) => (el as HTMLDetailsElement).open)))
    await add.locator("summary").click();
  await add.getByLabel("Local service code", { exact: true }).fill(code);
  await add.getByLabel("Service name", { exact: true }).fill("Synthetic claim service");
  await add.getByLabel("Procedure code (optional)", { exact: true }).fill("TEST1");
  await add.getByRole("button", { name: "Add service", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Catalog saved");
  await page.getByLabel("New schedule name", { exact: true }).fill(schedule);
  await page.getByRole("button", { name: "Add fee schedule", exact: true }).click();
  await expect(page.getByText(`${schedule} · revision 1`, { exact: true })).toBeVisible();
  await page.getByLabel("Fee schedule", { exact: true }).selectOption({ label: schedule });
  await page
    .getByLabel("Service", { exact: true })
    .selectOption({ label: `${code} · Synthetic claim service` });
  await page.getByLabel("Effective from", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Price (USD)", { exact: true }).fill("25.00");
  await page.getByRole("button", { name: "Save price revision", exact: true }).click();
  await expect(page.getByLabel("Price (USD)", { exact: true })).toHaveValue("");
  await signIn(page, "frontdesk@iris.test");
  await page.goto("/patients/new");
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(`Claims-${suffix}`);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Synthetic Claims-${suffix}`, exact: true }),
  ).toBeVisible();
  const patientPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Manage insurance", exact: true }).click();
  await page.getByRole("button", { name: "Add coverage", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Coverage details" });
  await dialog.getByLabel("Payer name", { exact: true }).fill("Synthetic Claims Payer");
  await dialog.getByLabel("Payer routing ID (optional)", { exact: true }).fill("SYNTHETIC-CLAIMS");
  await dialog.getByLabel("Plan name", { exact: true }).fill("Synthetic Plan");
  await dialog.getByLabel("Member / subscriber ID", { exact: true }).fill("SYN-0001");
  await dialog.getByRole("button", { name: "Save insurance record", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.goto(`${patientPath}/billing`);
  await page.getByRole("link", { name: "New invoice", exact: true }).click();
  await page.getByRole("button", { name: "Review charges", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Charge review", exact: true })).toBeVisible();
  await page.getByLabel("Fee schedule", { exact: true }).selectOption({ label: schedule });
  for (const responsibility of ["PATIENT", "INSURANCE_PENDING"]) {
    await page.getByRole("button", { name: "Add charge line", exact: true }).click();
    const line = page.locator(".billing-charge").last();
    await line
      .getByLabel("Service", { exact: true })
      .selectOption({ label: `${code} · Synthetic claim service` });
    await line.getByLabel("Date of service", { exact: true }).fill("2026-01-10");
    await line.getByLabel("Responsibility", { exact: true }).selectOption(responsibility);
  }
  await page
    .getByLabel("Responsibility basis", { exact: true })
    .fill("Synthetic self-pay charge and separate insurance-pending service");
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
  const invoicePath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Prepare / view claim", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Claim · INV-/ })).toBeVisible();
  const claimPath = new URL(page.url()).pathname;
  await expect(
    page.getByRole("button", { name: "Mark claim reviewed", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Coverage", { exact: true }).selectOption({ index: 1 });
  for (const prefix of ["Patient", "Billing provider"]) {
    await page.getByLabel(`${prefix} street address`, { exact: true }).fill("100 Synthetic Street");
    await page.getByLabel(`${prefix} city`, { exact: true }).fill("Boise");
    await page.getByLabel(`${prefix} state`, { exact: true }).fill("ID");
    await page.getByLabel(`${prefix} ZIP code`, { exact: true }).fill("83701");
  }
  await page.getByLabel("Billing provider NPI", { exact: true }).fill("1234567890");
  await page.getByLabel("Billing provider tax ID", { exact: true }).fill("123456789");
  await page.getByLabel("Rendering NPI 1", { exact: true }).fill("1234567890");
  await page.getByRole("button", { name: "Copy billing address to facility", exact: true }).click();
  await page.getByLabel("Diagnosis code references", { exact: true }).fill("TESTDX1");
  await page.getByLabel("Service 1 place of service", { exact: true }).fill("11");
  await page.getByLabel("Service 1 diagnosis 1", { exact: true }).check();
  await page.getByRole("button", { name: "Save claim draft", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Claim draft saved");
  return { patientPath, invoicePath, claimPath };
}
export async function reviewQueue(page: Page, scenario: string) {
  await page
    .getByLabel(
      "I reviewed patient and subscriber identity, coverage, provider identifiers, service codes, amounts, and diagnosis pointers.",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Mark claim reviewed", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Review recorded");
  await page.getByLabel("Simulation outcome", { exact: true }).selectOption(scenario);
  await page
    .getByLabel("Queue this reviewed claim for the local simulator only", { exact: true })
    .check();
  await page.getByRole("button", { name: "Queue simulated claim", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Claim queued");
  await page.getByRole("button", { name: "Run queued simulation", exact: true }).click();
}
