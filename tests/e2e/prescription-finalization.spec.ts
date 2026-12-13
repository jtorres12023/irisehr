import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(issued = false) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "tests/e2e/helpers/finalization-fixture.ts",
        ...(issued ? ["issued"] : []),
      ],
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
async function review(page: Page, f: ReturnType<typeof fixture>) {
  await page.getByLabel("OD source trial", { exact: true }).selectOption(f.od);
  await page.getByLabel("OS source trial", { exact: true }).selectOption(f.os);
  await page.getByLabel("OD reviewed follow-up", { exact: true }).selectOption(f.followupId);
  await page
    .getByLabel("OS reason no follow-up is used", { exact: true })
    .fill("Clinician explicitly reviewed absence of a follow-up");
  await page.getByLabel("Finalization reason", { exact: true }).fill("PRIVATE FINALIZATION REASON");
  await page
    .getByRole("checkbox", {
      name: "I reviewed both selected trial versions, follow-up evidence or its absence, and all final prescription values.",
      exact: true,
    })
    .check();
}
async function receipt(page: Page, text: string) {
  await page.getByLabel("Acknowledgment reference or refusal details", { exact: true }).fill(text);
  await page.getByRole("checkbox", { name: /I delivered this prescription/ }).check();
  await page.getByRole("button", { name: "Record paper release", exact: true }).click();
}
test("clinician issues from fitting evidence; front desk prints and records delivery without clinical fitting access", async ({
  page,
  browser,
}) => {
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.doctor);
  await page.goto(`/patients/${f.patientId}/contact-lenses?episode=${f.episodeId}`);
  await page.getByRole("link", { name: "Review final prescription", exact: true }).click();
  await review(page, f);
  await page.getByLabel("OD final sphere", { exact: true }).fill("-1.50");
  await page
    .getByLabel("Reason for adjusting final lens values", { exact: true })
    .fill("Clinician adjusted final power after review");
  await page.getByRole("checkbox", { name: /I reviewed both selected trial versions/ }).check();
  await page.screenshot({ path: "/tmp/finalization-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/finalization-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page
    .getByRole("button", { name: "Issue reviewed final prescription", exact: true })
    .click();
  await expect(page).toHaveURL(/\/prescriptions\/[^/]+$/);
  const id = page.url().split("/").at(-1)!;
  await expect(page.getByLabel("Prescription status")).toContainText("CURRENT");
  await expect(page.getByLabel("Prescription status")).toContainText("Paper release pending");
  await expect(
    page.getByRole("heading", { name: "Reviewed fitting source", exact: true }),
  ).toBeVisible();
  await page.goto(`/patients/${f.patientId}/contact-lenses?episode=${f.episodeId}`);
  await expect(
    page.getByRole("link", {
      name: "Open current prescription and correction history",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Review final prescription", exact: true }),
  ).toHaveCount(0);
  const context = await browser.newContext(),
    staff = await context.newPage();
  await login(staff, f.desk);
  await staff.goto("/prescriptions/releases");
  await staff.getByLabel("Find patient", { exact: true }).fill(f.mrn);
  await staff.getByRole("button", { name: "Apply filters", exact: true }).click();
  await expect(staff.getByRole("status")).toContainText("1 matching pending prescription");
  await staff.getByRole("link", { name: "Review and release", exact: true }).click();
  await expect(staff).toHaveURL(new RegExp(`/prescriptions/${id}/release`));
  expect(await staff.content()).not.toContain("PRIVATE FITTING");
  expect(await staff.content()).not.toContain("PRIVATE FINALIZATION");
  await expect(
    staff.getByRole("link", { name: "Clinical prescription record", exact: true }),
  ).toHaveCount(0);
  await staff.emulateMedia({ media: "print" });
  await expect(staff.getByLabel("Prescription status")).toBeVisible();
  await staff.emulateMedia({ media: "screen" });
  await staff.setViewportSize({ width: 390, height: 844 });
  expect(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await staff.screenshot({ path: "/tmp/release-mobile.png", fullPage: true });
  await receipt(staff, "Synthetic signed receipt DOC-13C");
  await expect(
    staff.getByRole("heading", { name: "Recorded delivery", exact: true }),
  ).toBeVisible();
  await expect(staff.getByLabel("Prescription status")).toContainText(
    "Paper release recorded: acknowledged",
  );
  await expect(
    staff.getByRole("complementary").getByText("Synthetic desk", { exact: true }),
  ).toBeVisible();
  const response = await page.request.get(`/patients/${f.patientId}/export`);
  expect(response.status()).toBe(200);
  const record = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await response.body()))["record.json"]),
  );
  expect(record.contactLensFittings.finalizations[0].prescriptionId).toBe(id);
  expect(record.prescriptions[0].release.acknowledgment).toBe("Synthetic signed receipt DOC-13C");
  expect(record.prescriptions[0].issuedSnapshot.fittingSource.eyes.OD.trial.fields.sphere).toBe(
    "-1.00",
  );
  expect(record.prescriptions[0].parameters.OD.sphere).toBe("-1.50");
  await staff.goto(`/patients/${f.patientId}/contact-lenses`);
  await expect(
    staff.getByText("Your practice role does not include this workspace.", { exact: false }),
  ).toBeVisible();
  await context.close();
  expect(errors).toEqual([]);
});
test("stale finalization evidence retains draft final values and does not issue a duplicate", async ({
  page,
}) => {
  const f = fixture();
  await login(page, f.doctor);
  await page.goto(`/patients/${f.patientId}/contact-lenses/finalize?episode=${f.episodeId}`);
  await review(page, f);
  await page.getByLabel("OD final sphere", { exact: true }).fill("-2.00");
  await page
    .getByLabel("Reason for adjusting final lens values", { exact: true })
    .fill("Reviewed adjustment");
  await page.getByRole("checkbox", { name: /I reviewed both selected trial versions/ }).check();
  const other = await page.context().newPage();
  await other.goto(`/patients/${f.patientId}/contact-lenses?episode=${f.episodeId}`);
  await other.getByRole("button", { name: "Revise OD trial", exact: true }).click();
  await other.getByLabel("Sphere / power", { exact: true }).fill("-1.75");
  await other.getByLabel("Clinical record reason", { exact: true }).fill("New fitting evidence");
  await other.getByRole("checkbox", { name: /I reviewed the linked visit/ }).check();
  await other.getByRole("button", { name: "Save fitting record", exact: true }).click();
  await expect(other.getByRole("region", { name: "Fitting editor", exact: true })).toHaveCount(0);
  await other.close();
  await page
    .getByRole("button", { name: "Issue reviewed final prescription", exact: true })
    .click();
  await expect(page.locator("p[role=alert]")).toContainText("Fitting evidence changed");
  await expect(page.getByLabel("OD final sphere", { exact: true })).toHaveValue("-2.00");
});
test("competing paper delivery preserves the first evidence and technician cannot finalize", async ({
  page,
}) => {
  const f = fixture(true);
  await login(page, f.desk);
  await page.goto(`/prescriptions/${f.prescriptionId}/release`);
  await page
    .getByLabel("Acknowledgment reference or refusal details", { exact: true })
    .fill("Stale receipt draft");
  await page.getByRole("checkbox", { name: /I delivered this prescription/ }).check();
  const other = await page.context().newPage();
  await other.goto(`/prescriptions/${f.prescriptionId}/release`);
  await other.getByLabel("Outcome", { exact: true }).selectOption("REFUSED");
  await receipt(other, "Patient declined acknowledgment after delivery");
  await expect(
    other.getByRole("heading", { name: "Recorded delivery", exact: true }),
  ).toBeVisible();
  await other.close();
  await page.getByRole("button", { name: "Record paper release", exact: true }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Release evidence changed");
  await expect(
    page.getByLabel("Acknowledgment reference or refusal details", { exact: true }),
  ).toHaveValue("Stale receipt draft");
  const technician = await page.context().browser()!.newContext(),
    tech = await technician.newPage();
  await login(tech, f.technician);
  await tech.goto(`/patients/${f.patientId}/contact-lenses/finalize?episode=${f.episodeId}`);
  await expect(
    tech.getByText("Your practice role does not include this workspace.", { exact: false }),
  ).toBeVisible();
  await technician.close();
});
