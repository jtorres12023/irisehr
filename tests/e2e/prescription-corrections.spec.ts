import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(released = false) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "tests/e2e/helpers/prescription-fixture.ts",
        ...(released ? ["released"] : []),
      ],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function login(page: Page, email: string, id: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
  await page.goto(`/prescriptions/${id}`);
}
async function review(page: Page) {
  await page
    .getByLabel("Correction reason", { exact: true })
    .fill("Synthetic reviewed optical correction");
  await page.getByRole("checkbox", { name: /I reviewed the original prescription/ }).check();
}
test("clinician replaces a released prescription, prints historical status, and exports preserved evidence", async ({
  page,
}) => {
  const f = fixture(true),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.doctor, f.rxId);
  await page.getByText("Correct this prescription", { exact: true }).click();
  await page.getByLabel("OD sphere", { exact: true }).fill("-1.50");
  await review(page);
  await page.screenshot({ path: "/tmp/rx-correction-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "/tmp/rx-correction-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Issue reviewed replacement", exact: true }).click();
  await expect(page).not.toHaveURL(new RegExp(f.rxId));
  const child = page.url().split("/").at(-1)!;
  await expect(page.getByLabel("Prescription status")).toContainText("CURRENT");
  await expect(
    page.getByRole("button", { name: "Record paper release", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".rx-table").first()).toContainText("-1.50");
  await page.goto(`/prescriptions/${f.rxId}`);
  await expect(page.getByLabel("Prescription status")).toContainText("SUPERSEDED");
  await expect(page.getByText("Synthetic signed receipt reference", { exact: true })).toBeVisible();
  await expect(page.locator(".rx-table").first()).toContainText("-1.00");
  await expect(page.getByRole("button", { name: "Record paper release", exact: true })).toHaveCount(
    0,
  );
  await page.emulateMedia({ media: "print" });
  await expect(page.getByLabel("Prescription status")).toBeVisible();
  await expect(page.locator(".paper-ack")).toHaveCount(0);
  await page.emulateMedia({ media: "screen" });
  const response = await page.request.get(`/patients/${f.patientId}/export`);
  expect(response.status()).toBe(200);
  const files = unzipSync(new Uint8Array(await response.body())),
    record = JSON.parse(strFromU8(files["record.json"]));
  expect(record.prescriptionLifecycle.states[f.rxId]).toBe("SUPERSEDED");
  expect(record.prescriptionLifecycle.states[child]).toBe("CURRENT");
  expect(
    record.prescriptions.find((r: { id: string }) => r.id === f.rxId).release.acknowledgment,
  ).toBe("Synthetic signed receipt reference");
  await page.goto(`/prescriptions/${child}`);
  await page.getByText("Correct this prescription", { exact: true }).click();
  await page.getByLabel("Correction", { exact: true }).selectOption("VOID");
  await review(page);
  await page.getByRole("button", { name: "Void reviewed prescription", exact: true }).click();
  await expect(page.getByLabel("Prescription status")).toContainText("VOIDED");
  await expect(page.getByRole("button", { name: "Record paper release", exact: true })).toHaveCount(
    0,
  );
  await page.goto(`/patients/${f.patientId}`);
  await page.getByRole("tab", { name: /Prescriptions/ }).click();
  await expect(page.getByRole("tabpanel")).toContainText("superseded");
  await expect(page.getByRole("tabpanel")).toContainText("voided");
  expect(errors).toEqual([]);
});
test("stale correction preserves entered values and technician sees history without correction controls", async ({
  page,
}) => {
  const f = fixture();
  await login(page, f.doctor, f.rxId);
  await page.getByText("Correct this prescription", { exact: true }).click();
  await page.getByLabel("OD sphere", { exact: true }).fill("-2.00");
  await review(page);
  const releasing = await page.context().newPage();
  await releasing.goto(`/prescriptions/${f.rxId}`);
  await releasing
    .getByLabel("Acknowledgment reference or refusal details", { exact: true })
    .fill("Synthetic release after correction preview");
  await releasing.getByRole("checkbox", { name: /I delivered this prescription/ }).check();
  await releasing.getByRole("button", { name: "Record paper release", exact: true }).click();
  await expect(
    releasing.getByText("Synthetic release after correction preview", { exact: true }),
  ).toBeVisible();
  await releasing.close();
  await page.getByRole("button", { name: "Issue reviewed replacement", exact: true }).click();
  await expect(page.locator("p[role=alert]")).toContainText("evidence changed");
  await expect(page.getByLabel("OD sphere", { exact: true })).toHaveValue("-2.00");
  await page.context().clearCookies();
  await login(page, f.technician, f.rxId);
  await expect(page.getByLabel("Prescription status")).toBeVisible();
  await expect(page.getByText("Correct this prescription", { exact: true })).toHaveCount(0);
});
