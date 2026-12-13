import { test, expect, type Page } from "@playwright/test";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("doctor@iris.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}

test("chart tabs support keyboard browsing and preserve history edits", async ({ page }) => {
  await signIn(page);
  await page.goto("/patients/patient-emma");
  await expect(page.getByRole("region", { name: "Open exams", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Signed encounter history" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Medications", exact: true })).not.toBeVisible();
  const visits = page.getByRole("tab", { name: "Visits", exact: true });
  await visits.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Problems", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Medications & care", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Orders & results", exact: true })).toBeFocused();
  await expect(page.getByRole("link", { name: "Open test orders", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Measurements", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Prescriptions", exact: true })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Prescriptions", exact: true })).toBeVisible();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Activity", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "History & details" })).toBeFocused();
  await page.getByRole("button", { name: "Edit Medications", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Medications", exact: true })
    .fill("Synthetic unsaved history text.");
  await page.getByRole("tab", { name: "Documents", exact: true }).click();
  await expect(page.getByRole("button", { name: "Upload to quarantine" })).toBeVisible();
  await page.getByRole("tab", { name: "History & details" }).click();
  await expect(page.getByRole("textbox", { name: "Medications", exact: true })).toHaveValue(
    "Synthetic unsaved history text.",
  );
});

test("exam section navigation preserves unsaved values and optional prior comparison", async ({
  page,
}) => {
  await signIn(page);
  await page.route("**/encounters/encounter-emma-draft", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.goto("/encounters/encounter-emma-draft");
  await expect(page.getByLabel("Compare prior exam")).not.toBeChecked();
  let confirms = 0;
  page.on("dialog", async (dialog) => {
    confirms++;
    await dialog.dismiss();
  });
  await page
    .getByLabel("Chief complaint", { exact: true })
    .fill("Synthetic layout navigation check.");
  const sections = page.getByRole("navigation", { name: "Exam sections" });
  await sections.getByRole("button", { name: "Assessment & plan", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Assessment & plan", exact: true })).toBeFocused();
  await expect(
    page.getByRole("heading", { name: "Assessment & plan", exact: true }),
  ).toBeInViewport();
  await expect(page.locator(".editor-save-context")).toContainText("Emma Wilson · MV-1001");
  await expect(page.locator(".editor-save-context")).toBeInViewport();
  await page.getByLabel("Compare prior exam").check();
  await sections.getByRole("button", { name: "Refraction & keratometry" }).click();
  await expect(page.getByText("Prior: -1.25", { exact: true })).toBeVisible();
  await sections.getByRole("button", { name: "History & symptoms" }).click();
  await expect(page.getByLabel("Chief complaint", { exact: true })).toHaveValue(
    "Synthetic layout navigation check.",
  );
  expect(confirms).toBe(0);
});

test("mobile exam keeps bilateral fields and section targets usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto("/encounters/encounter-james-draft");
  await expect(
    page.getByRole("heading", { name: "Contact lens fitting", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Exam sections" })
    .getByRole("button", { name: "Refraction & keratometry" })
    .click();
  const heading = page.getByRole("heading", { name: "Refraction & keratometry" });
  await expect(heading).toBeFocused();
  const right = await page.getByLabel("Manifest sphere OD", { exact: true }).boundingBox();
  const left = await page.getByLabel("Manifest sphere OS", { exact: true }).boundingBox();
  expect(right!.width).toBeGreaterThan(40);
  expect(left!.y).toBeGreaterThan(right!.y);
  expect(left!.x + left!.width).toBeLessThanOrEqual(390);
  const headingBounds = await heading.boundingBox();
  const toolbarBounds = await page.locator(".editor-toolbar").boundingBox();
  expect(headingBounds!.y).toBeGreaterThan(toolbarBounds!.y + toolbarBounds!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto("/patients/patient-emma");
  await page.getByRole("tab", { name: "History & details" }).click();
  await page.getByRole("button", { name: "Edit Medical history", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Medical history", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto("/encounters/encounter-emma-prior");
  await expect(page.getByRole("heading", { name: "History & reason for visit" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const table = page.locator(".signed-findings");
  const record = page.locator(".signed-chart");
  const tableBounds = await table.boundingBox();
  const recordBounds = await record.boundingBox();
  expect(tableBounds!.x + tableBounds!.width).toBeLessThanOrEqual(
    recordBounds!.x + recordBounds!.width,
  );
});
