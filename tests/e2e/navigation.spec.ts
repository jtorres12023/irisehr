import { test, expect, type Page } from "@playwright/test";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("doctor@iris.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}

test("practice selection is deliberate and current page is identified", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("link", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("combobox", { name: "Practice", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Switch practice", exact: true })).toHaveCount(0);
  await page.getByLabel("Practice", { exact: true }).selectOption("practice-river");
  await expect(page.locator(".rail-practice-initials")).toHaveText("RE");
  await expect(page.locator(".rail-practice-confirm")).toContainText(
    "Current practice: Meadow Vision",
  );
  await expect(page.locator(".breadcrumb")).toContainText("Meadow Vision");
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Riverbend Eye Care");
  await page.getByRole("link", { name: "Patients", exact: true }).click();
  await expect(page.getByRole("link", { name: "Patients", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("short desktop keeps account controls reachable", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await signIn(page);
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  const bounds = await signOut.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.height).toBeGreaterThanOrEqual(44);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(500);
  await page.getByRole("link", { name: "Practice settings", exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("link", { name: "Practice settings", exact: true })).toBeInViewport();
  await signOut.click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("mobile drawer contains navigation and restores keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const menu = page.getByRole("button", { name: "Open navigation" });
  const drawer = page.getByRole("dialog", { name: "Navigation", exact: true });
  await menu.click();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("navigation", { name: "Administration" })).toBeVisible();
  await expect(drawer.getByLabel("Practice", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).not.toBeVisible();
  await expect(menu).toBeFocused();
  await menu.click();
  await drawer.getByRole("link", { name: "Patients", exact: true }).click();
  await expect(page).toHaveURL(/\/patients$/);
  await expect(drawer).not.toBeVisible();
  await menu.click();
  await expect(drawer.getByRole("link", { name: "Patients", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await drawer.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("unsaved charts can cancel practice switching and sign out", async ({ page }) => {
  await signIn(page);
  await page.route("**/encounters/encounter-emma-draft", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.goto("/encounters/encounter-emma-draft");
  await expect(page.getByRole("link", { name: "Patients", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page
    .getByLabel("Chief complaint", { exact: true })
    .fill("Synthetic unsaved navigation check.");
  await expect(page.getByText("Changes not saved", { exact: true })).toBeVisible();
  let confirmations = 0;
  page.on("dialog", async (dialog) => {
    if (dialog.type() === "confirm") confirmations++;
    await dialog.dismiss();
  });
  await page.getByLabel("Practice", { exact: true }).selectOption("practice-river");
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Meadow Vision");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/encounters\/encounter-emma-draft$/);
  await expect(page.getByLabel("Chief complaint", { exact: true })).toHaveValue(
    "Synthetic unsaved navigation check.",
  );
  expect(confirmations).toBe(2);
});
