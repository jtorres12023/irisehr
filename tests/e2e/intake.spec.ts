import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(mode = "") {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/intake-fixture.ts", ...(mode ? [mode] : [])],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function staffLogin(p: Page, email: string) {
  await p.goto("/login");
  await p.getByLabel("Email address").fill(email);
  await p.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(p).not.toHaveURL(/login/);
}
async function patientLogin(p: Page, id: string) {
  await p.goto("/portal/login");
  await p.getByLabel("Portal access ID", { exact: true }).fill(id);
  await p.getByLabel("Portal password", { exact: true }).fill("Synthetic-Intake-2026!");
  await p.getByRole("button", { name: "Sign in to patient portal", exact: true }).click();
  await expect(p).toHaveURL(/\/portal$/);
}
async function attest(p: Page) {
  await p.getByRole("checkbox", { name: /I am the adult patient/ }).check();
  await p.getByRole("button", { name: "Submit for staff review", exact: true }).click();
  await expect(p.getByRole("status")).toContainText("original responses are saved");
}
async function review(
  d: Locator,
  note = "Private staff note must never appear in the patient portal",
) {
  await d.getByLabel("Staff reconciliation note", { exact: true }).fill(note);
  await d.getByRole("checkbox", { name: /I reviewed the original submission/ }).check();
}
const labels = [
  "Allergies",
  "Medications",
  "Medical history",
  "Ocular history",
  "Family history",
  "Eye surgeries & injuries",
];
test("adult submits visit intake, clinical staff reconcile a field and portal retains originals without private notes", async ({
  page,
  browser,
}) => {
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await patientLogin(page, f.loginId);
  await page.getByRole("link", { name: "Previsit intake", exact: true }).click();
  await page.getByLabel("Visit for this intake", { exact: true }).selectOption(f.appointmentId);
  await page
    .getByLabel("Reason for visit", { exact: true })
    .fill("Synthetic patient previsit concern");
  for (const label of labels)
    await page
      .getByLabel(`${label} response`, { exact: true })
      .selectOption(label === "Medications" ? "REPORTED" : "UNKNOWN");
  await page
    .getByLabel("Medications details", { exact: true })
    .fill("Original patient-reported medication text");
  await attest(page);
  await expect(
    page.getByRole("heading", { name: "Your submitted intake · 1", exact: true }),
  ).toBeVisible();
  const id = new URL(page.url()).searchParams.get("submitted")!;
  await page
    .locator("details")
    .filter({ has: page.locator(":scope > summary", { hasText: "Health questionnaire ·" }) })
    .locator(":scope > summary")
    .click();
  await expect(
    page.getByText("Original patient-reported medication text", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "/tmp/intake-portal-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/intake-portal-mobile.png", fullPage: true });
  const c = await browser.newContext(),
    tech = await c.newPage();
  await staffLogin(tech, f.technician);
  await tech.goto(`/patients/${f.patientId}/intake?submission=${id}&field=medications`);
  const d = tech.getByRole("region", { name: "Review selected intake field", exact: true });
  await d.getByLabel("Field decision", { exact: true }).selectOption("ACCEPT");
  await d
    .getByLabel("Reconciled chart text", { exact: true })
    .fill("PRIVATE reconciled clinical medication narrative");
  await review(d);
  await tech.screenshot({ path: "/tmp/intake-staff-desktop.png", fullPage: true });
  await d.getByRole("button", { name: "Record field reconciliation", exact: true }).click();
  await expect(
    tech
      .getByRole("row")
      .filter({ has: tech.getByRole("cell", { name: "Medications", exact: true }) })
      .getByText("Reviewed", { exact: true }),
  ).toBeVisible();
  const exported = await tech.request.get(`/patients/${f.patientId}/export`);
  expect(exported.status()).toBe(200);
  const record = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await exported.body()))["record.json"]),
  );
  expect(record.intake.submissions[0].data.medications.text).toBe(
    "Original patient-reported medication text",
  );
  expect(record.intake.reviews[0].after.text).toBe(
    "PRIVATE reconciled clinical medication narrative",
  );
  expect(record.intake.reviews[0].historyRevisionId).toBeTruthy();
  await c.close();
  await page.reload();
  await page
    .locator("details")
    .filter({ has: page.locator(":scope > summary", { hasText: "Health questionnaire ·" }) })
    .locator(":scope > summary")
    .click();
  await expect(
    page.getByText("Original patient-reported medication text", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("PRIVATE reconciled");
  await expect(page.locator("body")).not.toContainText("Private staff note");
  expect(errors).toEqual([]);
});
test("registration sees only contact requests and verified acceptance requires portal reverification", async ({
  page,
  browser,
}) => {
  const f = fixture("history");
  await patientLogin(page, f.loginId);
  await page.goto("/portal/intake?kind=CONTACT");
  await page.getByRole("checkbox", { name: "Propose a phone change", exact: true }).check();
  await page.getByLabel("Proposed phone", { exact: true }).fill("+12085550777");
  await attest(page);
  const id = new URL(page.url()).searchParams.get("submitted")!;
  const c = await browser.newContext(),
    desk = await c.newPage();
  await staffLogin(desk, f.desk);
  await desk.goto(`/intake?q=${f.mrn}`);
  await expect(
    desk.getByRole("heading", { name: "1 matching submissions", exact: true }),
  ).toBeVisible();
  await expect(desk.getByRole("cell", { name: "Health questionnaire", exact: true })).toHaveCount(
    0,
  );
  await desk.getByRole("link", { name: "Synthetic Problems", exact: true }).click();
  const d = desk.getByRole("region", { name: "Review selected intake field", exact: true });
  await d.getByLabel("Field decision", { exact: true }).selectOption("ACCEPT");
  await expect(d.getByLabel("Verified reconciled contact value", { exact: true })).toHaveValue(
    "+12085550777",
  );
  await d
    .getByRole("checkbox", {
      name: "I verified the patient and the new contact information.",
      exact: true,
    })
    .check();
  await review(d, "Verified actual patient identity and new phone with the patient");
  await d.getByRole("button", { name: "Record field reconciliation", exact: true }).click();
  await expect(
    desk.getByRole("heading", { name: "Staff review complete", exact: true }),
  ).toBeVisible();
  await desk.goto(`/patients/${f.patientId}/intake?submission=${f.historyId}`);
  await expect(desk.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  await c.close();
  await page.reload();
  await expect(page).toHaveURL(/\/portal\/login/);
  await expect(page.getByRole("heading", { name: "Patient sign-in", exact: true })).toBeVisible();
});
test("a corrected patient submission preserves originals and rejects stale reconciliation without losing staff edits", async ({
  page,
  browser,
}) => {
  const f = fixture("history");
  await staffLogin(page, f.doctor);
  await page.goto(`/patients/${f.patientId}/intake?submission=${f.historyId}&field=medications`);
  const d = page.getByRole("region", { name: "Review selected intake field", exact: true });
  await d.getByLabel("Field decision", { exact: true }).selectOption("ACCEPT");
  await d
    .getByLabel("Reconciled chart text", { exact: true })
    .fill("Retain this staff reconciliation draft");
  await review(d);
  const c = await browser.newContext(),
    patient = await c.newPage();
  await patientLogin(patient, f.loginId);
  await patient.goto(`/portal/intake?kind=HISTORY&correct=${f.historyId}`);
  await patient
    .getByLabel("Medications details", { exact: true })
    .fill("Corrected original patient medication response");
  await attest(patient);
  await d.getByRole("button", { name: "Record field reconciliation", exact: true }).click();
  await expect(d.getByRole("alert")).toContainText("changed");
  await expect(d.getByLabel("Reconciled chart text", { exact: true })).toHaveValue(
    "Retain this staff reconciliation draft",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/intake-staff-mobile.png", fullPage: true });
  await expect(
    patient.locator("details > summary").filter({ hasText: "Replaced by a newer submission" }),
  ).toBeVisible();
  await c.close();
});
