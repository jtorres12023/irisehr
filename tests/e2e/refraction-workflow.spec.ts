import { test, expect } from "@playwright/test";
test("objective reference supports explicit selection, safe undo, refinement and reviewed prescription handoff", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("doctor@iris.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await page.goto("/patients/new");
  const surname = `Objective-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(surname);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${surname}` })).toBeVisible();
  const patientPath = new URL(page.url()).pathname,
    patientId = patientPath.split("/").pop()!;
  await page.getByRole("button", { name: "Start encounter", exact: true }).click();
  await page.getByLabel("Chief complaint", { exact: true }).fill("Synthetic objective workflow");
  await page.getByLabel("Assessment", { exact: true }).fill("Synthetic review");
  await page.getByLabel("Plan & follow-up", { exact: true }).fill("Synthetic plan");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  const examPath = new URL(page.url()).pathname;
  await page.goto("/imports");
  await page.getByLabel("Simulated measurement type").selectOption("OBJECTIVE");
  await page.getByLabel("Source patient identifier", { exact: true }).fill(`SOURCE-${surname}`);
  await page.getByRole("button", { name: "Send simulated result", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Objective / autorefraction", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Confirm EHR patient", { exact: true }).selectOption(patientId);
  await page.getByLabel("Your draft encounter", { exact: true }).selectOption({ index: 1 });
  await page
    .getByLabel(
      "I verified the source patient, encounter, laterality, units, and cylinder convention.",
    )
    .check();
  await page.getByRole("button", { name: "Accept into encounter", exact: true }).click();
  await page.getByRole("link", { name: "Return to encounter", exact: true }).click();
  const grid = page.getByRole("group", { name: "Manifest refraction", exact: true });
  const sphere = grid.getByLabel("Manifest sphere OD", { exact: true });
  // No silent device-to-manifest copy.
  await expect(sphere).toHaveValue("");
  await page.getByRole("button", { name: "Use as starting point", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Copy selected values" })).toBeDisabled();
  for (const field of [
    "OD · Sphere",
    "OD · Cylinder",
    "OD · Axis",
    "OS · Sphere",
    "OS · Cylinder",
    "OS · Axis",
    "OD · K flat",
    "OD · K steep",
  ])
    await dialog.getByLabel(field, { exact: true }).check();
  await dialog
    .getByLabel("I reviewed these selections, replacements, and the cylinder convention.")
    .check();
  await dialog.getByRole("button", { name: "Copy selected values" }).click();
  await expect(sphere).toHaveValue("-1.125");
  await expect(grid.getByLabel("Near add OD", { exact: true })).toHaveValue("");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: "Undo starting point", exact: true }).click();
  await expect(sphere).toHaveValue("");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: "Use as starting point", exact: true }).click();
  for (const field of [
    "OD · Sphere",
    "OD · Cylinder",
    "OD · Axis",
    "OS · Sphere",
    "OS · Cylinder",
    "OS · Axis",
  ])
    await dialog.getByLabel(field, { exact: true }).check();
  await dialog
    .getByLabel("I reviewed these selections, replacements, and the cylinder convention.")
    .check();
  await dialog.getByRole("button", { name: "Copy selected values" }).click();
  await sphere.fill("-1.00");
  await expect(page.getByRole("button", { name: "Undo starting point" })).toBeDisabled();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.reload();
  await expect(sphere).toHaveValue("-1.00");
  await expect(page.getByText(/Manifest edited since copy/)).toBeVisible();
  await page.getByRole("link", { name: "New prescription", exact: true }).click();
  await expect(page.getByLabel("OD sphere", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Review exam values" }).click();
  await dialog.getByLabel("Copy OD", { exact: true }).check();
  await dialog.getByLabel("Copy OS", { exact: true }).check();
  await dialog
    .getByLabel(
      "I reviewed the selected eyes, replacements, source status, and cylinder convention.",
    )
    .check();
  await dialog.getByRole("button", { name: "Copy to prescription draft" }).click();
  await expect(page.getByLabel("OD sphere", { exact: true })).toHaveValue("-1.00");
  await expect(page.getByLabel("OS sphere", { exact: true })).toHaveValue("-1.50");
  await page.getByLabel(/I reviewed the final prescription against exam version/).check();
  await page
    .getByLabel(
      "I reviewed this final prescription and completed the relevant examination or fitting.",
    )
    .check();
  await page.getByRole("button", { name: "Issue final prescription", exact: true }).click();
  await expect(page).toHaveURL(/\/prescriptions\/[^/]+$/);
  const exported = await page.request.get(`${patientPath}/export`);
  expect(exported.ok()).toBe(true);
  // Mobile layout keeps the measurement table within its own scrolling container.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(examPath);
  await page.getByRole("button", { name: "Use as starting point" }).click();
  await expect(dialog).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(examPath);
  await page.locator(".objective-panel").scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".local/objective-refraction-workflow.png", fullPage: false });
});
