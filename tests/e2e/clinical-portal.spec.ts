import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
import { createHash } from "node:crypto";
function fixture() {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/clinical-portal-fixture.ts"],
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
test("clinician previews, publishes and withdraws an approved summary; patient download and original export stay protected", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await staffLogin(page, f.doctor);
  await page.goto(
    `/patients/${f.patientId}/clinical-portal?kind=VISIT_SUMMARY&source=${f.encounterId}`,
  );
  await page
    .getByLabel("Patient-facing summary", { exact: true })
    .fill("Only this approved explanation reaches the patient.");
  await page.getByLabel("Plan", { exact: true }).fill("Approved patient plan");
  await page
    .getByLabel("Follow-up instructions", { exact: true })
    .fill("Contact the practice to arrange follow-up");
  await page
    .getByLabel("Private publication reason", { exact: true })
    .fill("Private publication audit note");
  await page.getByRole("button", { name: "Preview patient copy", exact: true }).click();
  await expect(page.getByRole("region", { name: "Patient-facing preview" })).toContainText(
    "Only this approved explanation",
  );
  await page.screenshot({ path: "/tmp/iris-15b-staff-preview.png", fullPage: true });
  await page.getByRole("checkbox", { name: /I reviewed the signed source/ }).check();
  await page.getByRole("button", { name: "Publish patient copy", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved");
  await expect(page.locator("#publications")).toContainText("published");
  const pc = await browser.newContext(),
    patient = await pc.newPage();
  await patientLogin(patient, f.loginId);
  await patient.getByRole("link", { name: "Documents & consent", exact: true }).click();
  const link = patient.getByRole("link", { name: "Download approved PDF", exact: true }),
    href = await link.getAttribute("href");
  expect(href).toBeTruthy();
  const pdf = await patient.request.get(href!);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["cache-control"]).toContain("no-store");
  expect(pdf.headers()["x-content-type-options"]).toBe("nosniff");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await expect(patient.locator("body")).not.toContainText("Private publication audit note");
  await expect(patient.locator("body")).not.toContainText("Synthetic bilateral dry eye");
  const exportResult = await page.request.get(`/patients/${f.patientId}/export`);
  expect(exportResult.status()).toBe(200);
  const files = unzipSync(new Uint8Array(await exportResult.body())),
    record = JSON.parse(strFromU8(files["record.json"])),
    pub = record.clinicalPortal.publications[0];
  expect(createHash("sha256").update(files[`clinical-portal/${pub.id}.pdf`]).digest("hex")).toBe(
    pub.sha256,
  );
  expect(
    record.clinicalPortal.portalEvents.some(
      (e: { kind: string }) => e.kind === "CLINICAL_DOCUMENT_DOWNLOADED",
    ),
  ).toBe(true);
  await page
    .getByLabel("Private withdrawal reason", { exact: true })
    .fill("Withdraw this approved copy");
  await page.getByRole("checkbox", { name: /I reviewed this publication/ }).check();
  await page.getByRole("button", { name: "Withdraw patient copy", exact: true }).click();
  await expect(page.locator("#publications")).toContainText("withdrawn");
  expect((await patient.request.get(href!)).status()).toBe(404);
  await patient.reload();
  await expect(patient.getByRole("link", { name: "Download approved PDF" })).toHaveCount(0);
  await patient.setViewportSize({ width: 390, height: 844 });
  expect(
    await patient.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(errors).toEqual([]);
  await pc.close();
});
test("admin versions a form, patient accepts and withdraws, staff reviews without exposing private notes", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const f = fixture();
  await staffLogin(page, f.doctor);
  await page.goto("/settings/consent-forms");
  await page.getByText("Create a consent form", { exact: true }).click();
  await page.getByLabel("Stable code", { exact: true }).fill("SYNTHETIC-CONSENT");
  await page.getByLabel("Title", { exact: true }).fill("Synthetic patient consent");
  await page.getByLabel("Purpose", { exact: true }).fill("A synthetic patient-facing form purpose");
  await page
    .getByLabel("Exact patient-facing form text", { exact: true })
    .fill("Exact synthetic wording for the patient to read.\nThis second line is preserved.");
  await page
    .getByLabel("Private change reason", { exact: true })
    .fill("Private consent form administration reason");
  await page.getByRole("checkbox", { name: /I reviewed the exact text/ }).check();
  await page.getByRole("button", { name: "Create form", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Synthetic patient consent", exact: true }),
  ).toBeVisible();
  const pc = await browser.newContext(),
    patient = await pc.newPage();
  await patientLogin(patient, f.loginId);
  await patient.goto("/portal/clinical");
  await expect(
    patient.getByText("Exact synthetic wording for the patient to read.", { exact: false }),
  ).toBeVisible();
  await patient.screenshot({ path: "/tmp/iris-15b-patient-desktop.png", fullPage: true });
  await patient.setViewportSize({ width: 390, height: 844 });
  await patient.getByLabel("My decision", { exact: true }).scrollIntoViewIfNeeded();
  await patient.screenshot({
    path: "/tmp/iris-15b-patient-mobile.png",
    fullPage: false,
    animations: "disabled",
  });
  expect(
    await patient.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await patient.getByLabel("My decision", { exact: true }).selectOption("ACCEPT");
  await patient.getByRole("checkbox", { name: /I am the adult patient, have read/ }).check();
  await patient.getByRole("button", { name: "Record my decision", exact: true }).click();
  await expect(
    patient.getByRole("heading", { name: "Synthetic patient consent · Version 1", exact: true }),
  ).toBeVisible();
  await page.goto(`/patients/${f.patientId}/clinical-portal#consents`);
  await page
    .getByLabel("Private review note", { exact: true })
    .fill("Private staff consent review note");
  await page.getByRole("checkbox", { name: /I reviewed the exact form version/ }).check();
  await page.getByRole("button", { name: "Record staff review", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved");
  await patient.reload();
  await expect(patient.getByText("Practice review: Reviewed", { exact: true })).toBeVisible();
  await expect(patient.locator("body")).not.toContainText("Private staff consent review note");
  await patient.getByRole("checkbox", { name: /wish to withdraw my latest acceptance/ }).check();
  await patient.getByRole("button", { name: "Withdraw acceptance", exact: true }).click();
  await expect(patient.getByText("withdraw", { exact: true }).first()).toBeVisible();
  await page.goto("/clinical-consents");
  await expect(page.getByRole("link", { name: "Synthetic Problems", exact: true })).toBeVisible();
  await expect(page.getByText("withdraw", { exact: true })).toBeVisible();
  await pc.close();
});
test("registration roles cannot read clinical release pages or the review queue", async ({
  page,
}) => {
  const f = fixture();
  await staffLogin(page, f.desk);
  for (const path of [
    `/patients/${f.patientId}/clinical-portal`,
    "/clinical-consents",
    "/settings/consent-forms",
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Access is limited", exact: true }),
    ).toBeVisible();
  }
  await page.goto(`/patients/${f.patientId}`);
  await expect(
    page.getByRole("link", { name: "Portal documents & consent", exact: true }),
  ).toHaveCount(0);
});
