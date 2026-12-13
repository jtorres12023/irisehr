import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(seed = false) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/contact-lens-fixture.ts", ...(seed ? ["seed"] : [])],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function login(page: Page, email: string, patientId: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
  await page.goto(`/patients/${patientId}/contact-lenses`);
}
const editor = (page: Page) => page.getByRole("region", { name: "Fitting editor", exact: true });
async function review(page: Page) {
  await page
    .getByLabel("Clinical record reason", { exact: true })
    .fill("Synthetic clinician reviewed fitting record");
  await page
    .getByRole("checkbox", {
      name: "I reviewed the linked visit, eye, trial version and recorded details.",
      exact: true,
    })
    .check();
}
async function save(page: Page) {
  await review(page);
  await page.getByRole("button", { name: "Save fitting record", exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
}
async function trial(page: Page, eye: string) {
  await page.getByRole("button", { name: "Add eye-specific trial", exact: true }).click();
  await page.getByLabel("Trial eye", { exact: true }).selectOption(eye);
  await page.getByLabel("Manufacturer / brand", { exact: true }).fill("Synthetic daily");
  await page.getByLabel("Sphere / power", { exact: true }).fill("-1.00");
  await page.getByLabel("Base curve (mm)", { exact: true }).fill("8.6");
  await page.getByLabel("Diameter (mm)", { exact: true }).fill("14.2");
  await save(page);
}
test("clinician records bilateral fitting, trial handoff and follow-up, revises without losing history, and exports trial-only evidence", async ({
  page,
}) => {
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.doctor, f.patientId);
  await page.goto(`/encounters/${f.encounterId}`);
  await page.getByRole("link", { name: "Contact lens fittings", exact: true }).click();
  await page.getByRole("button", { name: "Start fitting episode", exact: true }).click();
  await page.getByLabel("Fitting title", { exact: true }).fill("Synthetic daily fitting");
  await save(page);
  await trial(page, "OD");
  await trial(page, "OS");
  await page.getByRole("button", { name: "Record OD trial handoff", exact: true }).click();
  await page.getByLabel("Number of lenses", { exact: true }).fill("2");
  await page
    .getByLabel("Handoff instructions", { exact: true })
    .fill("Synthetic instructions reviewed with patient");
  await save(page);
  await page.getByRole("button", { name: "Record OD follow-up", exact: true }).click();
  await page.getByLabel("Comfort", { exact: true }).selectOption("GOOD");
  await page.getByLabel("Vision / acuity as recorded", { exact: true }).fill("20/20");
  await page.getByLabel("Fit observations", { exact: true }).fill("Synthetic fit observations");
  await page.getByLabel("Follow-up assessment", { exact: true }).fill("Synthetic clinician review");
  await page.getByLabel("Recommended next follow-up", { exact: true }).fill("2027-01-02");
  await save(page);
  await expect(
    page.getByText("Recommended next follow-up: 2027-01-02 (not booked).", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Revise OD trial", exact: true }).click();
  await page.getByLabel("Sphere / power", { exact: true }).fill("-1.50");
  await save(page);
  await expect(
    page.getByRole("region", { name: "OD Synthetic daily trial", exact: true }),
  ).toContainText("-1.50");
  await expect(
    page.getByText("OD · Synthetic daily -1.00 · trial version 1", { exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({ path: "/tmp/fitting-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: "/tmp/fitting-mobile.png", fullPage: true });
  await page.emulateMedia({ media: "print" });
  await expect(
    page.getByText("TRIAL FITTING RECORD — NOT A FINAL PRESCRIPTION.", { exact: true }),
  ).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  const response = await page.request.get(`/patients/${f.patientId}/export`);
  expect(response.status()).toBe(200);
  const files = unzipSync(new Uint8Array(await response.body())),
    record = JSON.parse(strFromU8(files["record.json"]));
  expect(record.contactLensFittings.classification).toContain("NOT A FINAL PRESCRIPTION");
  expect(
    record.contactLensFittings.episodes[0].trials.find(
      (t: { fields: { eye: string } }) => t.fields.eye === "OD",
    ).version,
  ).toBe(2);
  expect(
    record.contactLensFittings.episodes[0].events.filter(
      (e: { kind: string }) => e.kind === "TRIAL",
    ),
  ).toHaveLength(3);
  expect(record.prescriptions).toEqual([]);
  await page.goto(`/patients/${f.patientId}`);
  await page.getByRole("tab", { name: "Prescriptions", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Contact lens trial fittings", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
test("technician can record trial handoff while clinician controls and final prescription release remain separate", async ({
  page,
}) => {
  const f = fixture(true);
  await login(page, f.technician, f.patientId);
  await expect(
    page.getByRole("button", { name: "Add eye-specific trial", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record OD follow-up", exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Record OD trial handoff", exact: true }).click();
  await page
    .getByLabel("Handoff instructions", { exact: true })
    .fill("Synthetic technician trial handoff");
  await save(page);
  await expect(page.getByText("Trial lenses handed over", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record paper release", exact: true })).toHaveCount(
    0,
  );
});
test("stale fitting edits retain entered values and unsaved navigation requires explicit discard", async ({
  page,
}) => {
  const f = fixture(true);
  await login(page, f.doctor, f.patientId);
  await page.getByRole("button", { name: "Revise OD trial", exact: true }).click();
  await page.getByLabel("Sphere / power", { exact: true }).fill("-2.00");
  await review(page);
  const other = await page.context().newPage();
  await other.goto(`/patients/${f.patientId}/contact-lenses`);
  await other.getByRole("button", { name: "Revise OD trial", exact: true }).click();
  await other.getByLabel("Sphere / power", { exact: true }).fill("-1.75");
  await save(other);
  await other.close();
  await page.getByRole("button", { name: "Save fitting record", exact: true }).click();
  await expect(editor(page).locator("[role=alert]")).toContainText("Fitting changed");
  await expect(page.getByLabel("Sphere / power", { exact: true })).toHaveValue("-2.00");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("link", { name: "Patient chart", exact: true }).click();
  await expect(page).toHaveURL(/contact-lenses/);
  await expect(page.getByLabel("Sphere / power", { exact: true })).toHaveValue("-2.00");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
});
