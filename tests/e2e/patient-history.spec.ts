import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("doctor@iris.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
async function newPatient(page: Page) {
  await signIn(page);
  await page.goto("/patients/new");
  await page.getByLabel("First name", { exact: true }).fill("Synthetic History");
  await page.getByLabel("Last name", { exact: true }).fill(`Browser-${Date.now()}`);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page.getByRole("tab", { name: "History & details" })).toBeVisible();
  await page.getByRole("tab", { name: "History & details" }).click();
  return new URL(page.url()).pathname;
}
async function save(page: Page, section: string) {
  await page.getByRole("button", { name: "Save & mark reviewed", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText(`${section} saved and reviewed.`);
}

test("structured histories persist, show reviewer evidence, and export their revisions", async ({
  page,
}) => {
  const path = await newPatient(page);
  await page.getByRole("button", { name: "Edit Allergies", exact: true }).click();
  await page.getByRole("button", { name: "Add allergy", exact: true }).click();
  await page.getByLabel("Allergy 1 substance", { exact: true }).fill("Synthetic penicillin");
  await page.getByLabel("Allergy 1 reaction", { exact: true }).fill("Rash");
  await page.getByLabel("Allergy 1 severity", { exact: true }).selectOption("MILD");
  await page.getByLabel("Existing / additional allergy notes").fill("");
  await save(page, "Allergies");
  await expect(page.locator(".clinical-allergies")).toContainText("Synthetic penicillin");
  await page.getByRole("button", { name: "Edit Family history", exact: true }).click();
  await page.getByRole("button", { name: "Add family history", exact: true }).click();
  await page.getByLabel("Family history 1 condition", { exact: true }).fill("Glaucoma");
  await page.getByLabel("Family history 1 relative", { exact: true }).fill("Mother");
  await save(page, "Family history");
  await page
    .getByRole("button", { name: "Review Family history with no changes", exact: true })
    .click();
  await expect(page.getByRole("status")).toHaveText("Family history reviewed with no changes.");
  await page.getByRole("button", { name: "Edit Eye surgeries & injuries", exact: true }).click();
  await page.getByRole("button", { name: "Add eye surgery or injury", exact: true }).click();
  await page
    .getByLabel("Eye event 1 description", { exact: true })
    .fill("Synthetic cataract procedure");
  await page.getByLabel("Eye event 1 eye", { exact: true }).selectOption("OD");
  await page.getByLabel("Eye event 1 date", { exact: true }).fill("2020-02-03");
  await page.getByLabel("Eye event 1 treating provider", { exact: true }).fill("Synthetic surgeon");
  await save(page, "Eye surgeries & injuries");
  await page.reload();
  await page.getByRole("tab", { name: "History & details" }).click();
  await expect(page.getByRole("region", { name: "Family history", exact: true })).toContainText(
    "Glaucoma · Mother",
  );
  await expect(
    page.getByRole("region", { name: "Eye surgeries & injuries", exact: true }),
  ).toContainText("Right eye · 2020-02-03");
  await expect(page.getByRole("region", { name: "Allergies", exact: true })).toContainText(
    "Dr. Alex Morgan",
  );
  await page.getByText("History changes & reviews", { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Family history · Reviewed, no changes", exact: true }),
  ).toBeVisible();
  const response = await page.request.get(`${path}/export`);
  expect(response.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await response.body())["record.json"]));
  expect(record.history.sections.familyHistory.entries[0].relative).toBe("Mother");
  expect(record.historyRevisions).toHaveLength(4);
  expect(record.historyRevisions[2].kind).toBe("REVIEW");
  expect(record.historyRevisions[0].before.notes).toBeDefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Edit Eye surgeries & injuries", exact: true }).click();
  await expect(page.getByLabel("Eye event 1 description", { exact: true })).toHaveValue(
    "Synthetic cataract procedure",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("unsaved history survives tab changes and can cancel leaving or signing out", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/patients/patient-emma");
  await page.getByRole("tab", { name: "History & details" }).click();
  await page.getByRole("button", { name: "Edit Medications", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Medications", exact: true })
    .fill("Synthetic unsaved history check.");
  await page.getByRole("tab", { name: "Visits", exact: true }).click();
  let confirmations = 0;
  page.on("dialog", async (dialog) => {
    confirmations++;
    await dialog.dismiss();
  });
  await page.getByRole("link", { name: "Schedule visit", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/patients\/patient-emma$/);
  await page.getByRole("tab", { name: "History & details" }).click();
  await expect(page.getByRole("textbox", { name: "Medications", exact: true })).toHaveValue(
    "Synthetic unsaved history check.",
  );
  expect(confirmations).toBe(2);
});

test("stale history save keeps local edits and reports the conflict", async ({ page }) => {
  const path = await newPatient(page);
  const other = await page.context().newPage();
  await other.goto(path);
  await other.getByRole("tab", { name: "History & details" }).click();
  await page.getByRole("button", { name: "Edit Medications", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Medications", exact: true })
    .fill("Synthetic stale edit");
  await other.getByRole("button", { name: "Edit Medications", exact: true }).click();
  await other
    .getByRole("textbox", { name: "Medications", exact: true })
    .fill("Synthetic newer history");
  await save(other, "Medications");
  await page.getByRole("button", { name: "Save & mark reviewed", exact: true }).click();
  await expect(page.locator(".patient-history").getByRole("alert")).toContainText(
    "History changed in another session",
  );
  await expect(page.locator(".patient-history").getByRole("alert")).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Medications", exact: true })).toHaveValue(
    "Synthetic stale edit",
  );
});
