import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
async function newPatient(page: Page, email = "doctor@iris.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await page.goto("/patients/new");
  await page.getByLabel("First name", { exact: true }).fill("Synthetic Activity");
  await page.getByLabel("Last name", { exact: true }).fill(`Browser-${Date.now()}`);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Synthetic Activity");
  if (email === "doctor@iris.test")
    await page.getByRole("tab", { name: "History & details" }).click();
  return new URL(page.url()).pathname;
}

test("details revisions and distinct update/review stamps appear in patient activity and export", async ({
  page,
}) => {
  const path = await newPatient(page);
  const details = page.getByRole("region", { name: "Patient details", exact: true });
  await details.getByRole("button", { name: "Edit patient details" }).click();
  await details.getByLabel("Phone", { exact: true }).fill("208-555-0199");
  await details.getByRole("button", { name: "Save patient details", exact: true }).click();
  await expect(details.getByRole("status")).toHaveText("Patient details updated.");
  await expect(details).toContainText("Dr. Alex Morgan");
  const changeStamp = await page.locator(".record-update-meta").innerText();
  const medications = page.getByRole("region", { name: "Medications", exact: true });
  await medications.getByRole("button", { name: "Edit Medications", exact: true }).click();
  await medications.getByRole("button", { name: "Save & mark reviewed", exact: true }).click();
  await expect(page.locator(".patient-history").getByRole("status")).toHaveText(
    "Medications saved and reviewed.",
  );
  await expect(medications).toContainText("Last updated: not recorded");
  await expect(medications).toContainText("Last reviewed:");
  await expect(page.locator(".record-update-meta")).toHaveText(changeStamp);
  await page.getByRole("tab", { name: "Activity", exact: true }).click();
  const activity = page.getByRole("region", { name: "Patient activity", exact: true });
  await expect(activity.getByRole("button", { name: "Changes", exact: true })).toBeEnabled();
  await activity.getByRole("button", { name: "Changes", exact: true }).click();
  const entry = activity.locator("li").filter({ hasText: "patient details updated" });
  await expect(entry).toBeVisible();
  await entry.getByText("View changes", { exact: true }).click();
  await expect(entry).toContainText("208-555-0199");
  await expect(activity.getByRole("button", { name: "Reviews", exact: true })).toBeEnabled();
  await activity.getByRole("button", { name: "Reviews", exact: true }).click();
  await expect(activity.getByText("history reviewed", { exact: true })).toBeVisible();
  await expect(activity.getByText("patient details updated", { exact: true })).not.toBeVisible();
  await activity.getByRole("button", { name: "Access", exact: true }).click();
  await expect(
    activity.getByText("patient activity viewed", { exact: true }).first(),
  ).toBeVisible();
  const exportResponse = await page.request.get(`${path}/export`);
  expect(exportResponse.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await exportResponse.body())["record.json"]));
  expect(record.demographicsRevisions[0].after.phone).toBe("208-555-0199");
  expect(
    record.activityLinks.some(
      (link: { event: { action: string } }) => link.event.action === "PATIENT_DETAILS_UPDATED",
    ),
  ).toBe(true);
});

test("front desk can correct demographics but cannot retrieve clinical activity", async ({
  page,
}) => {
  const path = await newPatient(page, "frontdesk@iris.test");
  await page.getByRole("button", { name: "Edit patient details" }).click();
  await page.getByLabel("Legacy insurance note", { exact: true }).fill("Synthetic updated plan");
  await page.getByRole("button", { name: "Save patient details", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Patient details updated.");
  await expect(page.getByRole("region", { name: "Patient details", exact: true })).toContainText(
    "Synthetic updated plan",
  );
  expect((await page.request.get(`/api${path}/activity`)).status()).toBe(403);
  await expect(page.getByRole("tab", { name: "History & details" })).toHaveCount(0);
});

test("multiple unsaved sections produce one warning and retain edits across activity browsing", async ({
  page,
}) => {
  await newPatient(page);
  await page.getByRole("button", { name: "Edit Medications", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Medications", exact: true })
    .fill("Synthetic unsaved history");
  await page.getByRole("button", { name: "Edit patient details" }).click();
  await page.getByLabel("Phone", { exact: true }).fill("208-555-0188");
  let confirms = 0;
  page.on("dialog", async (dialog) => {
    confirms++;
    await dialog.dismiss();
  });
  await page.getByRole("link", { name: "Schedule visit", exact: true }).click();
  expect(confirms).toBe(1);
  await page.getByRole("tab", { name: "Activity", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Patient activity", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "History & details" }).click();
  await expect(page.getByRole("textbox", { name: "Medications", exact: true })).toHaveValue(
    "Synthetic unsaved history",
  );
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("208-555-0188");
});

test("stale demographic corrections preserve the local draft and show the conflict", async ({
  page,
}) => {
  const path = await newPatient(page);
  const other = await page.context().newPage();
  await other.goto(path);
  await other.getByRole("tab", { name: "History & details" }).click();
  for (const tab of [page, other])
    await tab.getByRole("button", { name: "Edit patient details" }).click();
  await page.getByLabel("Phone", { exact: true }).fill("208-555-0111");
  await other.getByLabel("Phone", { exact: true }).fill("208-555-0222");
  await other.getByRole("button", { name: "Save patient details", exact: true }).click();
  await expect(other.locator(".patient-details-editor").getByRole("status")).toHaveText(
    "Patient details updated.",
  );
  await page.getByRole("button", { name: "Save patient details", exact: true }).click();
  await expect(page.locator(".patient-details-editor").getByRole("alert")).toContainText(
    "another session",
  );
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("208-555-0111");
  expect((await page.request.get(`/api${path}/activity?category=invalid`)).status()).toBe(400);
  expect((await page.request.get(`/api${path}/activity?cursor=invalid`)).status()).toBe(400);
  await page.getByRole("tab", { name: "Activity", exact: true }).click();
  await expect(page.getByRole("button", { name: "Changes", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByText("patient details updated", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "History & details" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
