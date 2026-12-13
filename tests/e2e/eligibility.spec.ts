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
async function setup(page: Page) {
  await signIn(page);
  await page.goto("/patients/new");
  const name = `Eligibility-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(name);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${name}` })).toBeVisible();
  const patientPath = new URL(page.url()).pathname,
    patientId = patientPath.split("/").pop()!;
  let day = `${2300 + Math.floor(Math.random() * 500)}-06-01`;
  while (new Date(day + "T12:00Z").getUTCDay() !== 1) day = shiftDay(day, 1);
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
  await page
    .locator(".schedule-appointment")
    .filter({ hasText: name })
    .getByRole("link", { name: "Insurance details missing", exact: true })
    .click();
  await page.getByRole("button", { name: "Add coverage", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Coverage details" });
  await dialog.getByLabel("Payer name", { exact: true }).fill("Synthetic Vision Payer");
  await dialog.getByLabel("Plan name", { exact: true }).fill("Synthetic Plan");
  await dialog.getByLabel("Member / subscriber ID", { exact: true }).fill("000012345");
  await dialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "Set appointment needs" }).click();
  dialog = page.getByRole("dialog", { name: "Appointment insurance needs" });
  await dialog.getByLabel("Coverage to review", { exact: true }).selectOption("VISION");
  await dialog.getByRole("button", { name: "Save insurance record" }).click();
  await expect(dialog).not.toBeVisible();
  return { patientPath, day };
}
async function request(page: Page, scenario = "ACTIVE") {
  await page.getByRole("button", { name: "Check eligibility · simulator", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Request simulated eligibility" });
  await dialog.getByLabel("Simulation scenario", { exact: true }).selectOption(scenario);
  await dialog.getByRole("button", { name: "Run eligibility simulation", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Review eligibility response" })).toBeVisible();
  return page.getByRole("dialog", { name: "Review eligibility response" });
}
test("eligibility responses require explicit review and never complete actual insurance preparation", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { patientPath, day } = await setup(page),
    dialog = await request(page);
  await expect(dialog).toContainText("SANDBOX · Local simulator");
  await expect(dialog).toContainText(day);
  await expect(dialog).toContainText("0.00");
  await expect(dialog).toContainText("Synthetic Plan");
  await dialog
    .getByLabel("Eligibility review note", { exact: true })
    .fill("Synthetic response reviewed against the selected appointment.");
  await dialog.getByRole("button", { name: "Record simulation review", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Review the response identity");
  await dialog
    .getByLabel(
      "I reviewed the patient, plan, member ID, service date, benefit, provider and location. This is a simulation.",
    )
    .check();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await dialog
    .getByRole("heading", { name: "Review eligibility response", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".local/eligibility-review.png", fullPage: false });
  await dialog.getByRole("button", { name: "Record simulation review", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(".eligibility-panel").getByRole("status")).toContainText(
    "Actual benefit verification is still needed",
  );
  await expect(page.getByRole("region", { name: "Appointment insurance readiness" })).toContainText(
    "Verification needed",
  );
  await page.reload();
  await expect(page.locator(".eligibility-history")).toContainText("Simulation reviewed");
  await expect(page.locator(".insurance-evidence")).toContainText("Simulated eligibility");
  await page.getByRole("button", { name: "View result", exact: true }).click();
  await expect(dialog).toContainText("Simulation review recorded");
  await dialog.getByText("Original source response", { exact: true }).click();
  await expect(dialog.locator("pre")).toContainText('"memberId":"000012345"');
  await dialog.getByRole("button", { name: "Close response" }).click();
  expect(errors).toEqual([]);
  await signIn(page, "doctor@iris.test");
  const response = await page.request.get(`${patientPath}/export`);
  expect(response.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await response.body())["record.json"]));
  expect(record.eligibilityRequests).toHaveLength(1);
  expect(record.eligibilityRequests[0].environment).toBe("SANDBOX");
  expect(record.eligibilityRequests[0].result.review.decision).toBe("ACCEPT");
  expect(record.insuranceEvidence[0].payload.environment).toBe("SANDBOX");
});
test("partial responses retain unknowns, failures cannot become benefits, and an explicit retry is retained", async ({
  page,
}) => {
  await setup(page);
  let dialog = await request(page, "PARTIAL");
  await expect(dialog.getByText("Unknown — not returned", { exact: true }).first()).toBeVisible();
  await dialog
    .getByLabel("Eligibility review note", { exact: true })
    .fill("Reviewed partial synthetic response.");
  await dialog
    .getByLabel(
      "I reviewed the patient, plan, member ID, service date, benefit, provider and location. This is a simulation.",
    )
    .check();
  await dialog.getByRole("button", { name: "Record simulation review", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Acknowledge");
  await dialog
    .getByLabel("I reviewed the warnings and understand that missing information remains unknown.")
    .check();
  await dialog.getByRole("button", { name: "Record simulation review", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  dialog = await request(page, "TIMEOUT");
  await expect(dialog).toContainText("timed out");
  await expect(
    dialog.getByRole("button", { name: "Record simulation review", exact: true }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close response" }).click();
  const failed = page.locator(".eligibility-history-entry").filter({ hasText: "TIMEOUT" });
  await failed.getByRole("button", { name: "Run another check" }).click();
  const requestDialog = page.getByRole("dialog", { name: "Request simulated eligibility" });
  await requestDialog.getByLabel("Simulation scenario", { exact: true }).selectOption("ACTIVE");
  await requestDialog
    .getByRole("button", { name: "Run eligibility simulation", exact: true })
    .click();
  await expect(dialog).toContainText("Requested service:");
  await expect(dialog).toContainText("covered");
  await dialog.getByRole("button", { name: "Close response" }).click();
  await expect(page.locator(".eligibility-history-entry")).toHaveCount(3);
  await expect(page.locator(".eligibility-history")).toContainText("retry of an earlier request");
  dialog = await request(page, "REJECTED");
  await expect(dialog).toContainText("not a finding of inactive coverage");
  await dialog
    .getByLabel("Eligibility review note", { exact: true })
    .fill("Request rejected; no benefit determination received.");
  await dialog.getByRole("button", { name: "Dismiss response", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(".eligibility-history")).toContainText("Dismissed");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Check eligibility · simulator", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Request simulated eligibility" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
  await page
    .getByRole("dialog", { name: "Request simulated eligibility" })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
});
