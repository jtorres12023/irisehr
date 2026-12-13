import { test, expect, type Page } from "@playwright/test";
async function signIn(page: Page, email = "frontdesk@iris.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
function futureMonday() {
  const d = new Date(
    Date.UTC(2200 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1),
  );
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
test("staff switch calendar views, create and find a patient, then book a fitting slot with notification drafts", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const day = futureMonday();
  await page.goto(`/schedule?date=${day}&view=week`);
  await expect(page.getByRole("region", { name: "week calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 20000 },
  );
  const views = page.getByRole("group", { name: "Calendar view" });
  await views.getByRole("button", { name: "Quarter", exact: true }).click();
  await expect(page.locator(".schedule-mini-month")).toHaveCount(3);
  await views.getByRole("button", { name: "Year", exact: true }).click();
  await expect(page.getByRole("region", { name: "year calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 20000 },
  );
  await expect(page.locator(".schedule-mini-month")).toHaveCount(12);
  await views.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.getByRole("region", { name: "month calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 20000 },
  );
  await views.getByRole("button", { name: "Day", exact: true }).click();
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 20000 },
  );
  await page.getByRole("button", { name: "New patient", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New patient for scheduling" });
  const surname = `Phone-${Date.now()}`;
  await dialog.getByLabel("First name", { exact: true }).fill("Synthetic");
  await dialog.getByLabel("Last name", { exact: true }).fill(surname);
  await dialog.getByLabel("Date of birth", { exact: true }).fill("1991-04-12");
  await dialog.getByLabel("Phone", { exact: true }).fill("+1 (208) 555-0123");
  await dialog.getByLabel("Email", { exact: true }).fill("synthetic@example.test");
  await dialog
    .getByLabel("I searched for an existing record and verified the caller’s identity details.")
    .check();
  await dialog.getByRole("button", { name: "Create patient and continue" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(".selected-scheduling-patient")).toContainText(surname);
  await page.getByRole("button", { name: "Change patient", exact: true }).click();
  await page.getByRole("combobox", { name: "Find patient", exact: true }).fill(surname);
  await expect(page.getByRole("option", { name: new RegExp(surname) })).toBeVisible();
  await page.getByRole("combobox", { name: "Find patient", exact: true }).press("ArrowDown");
  await page.getByRole("combobox", { name: "Find patient", exact: true }).press("Enter");
  await expect(page.locator(".selected-scheduling-patient")).toContainText(surname);
  await page.getByLabel("Visit type", { exact: true }).selectOption("1");
  await expect(page.getByLabel("Duration", { exact: true })).toHaveValue("45");
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const availability = page.getByRole("region", { name: "Available appointments" });
  await availability.locator(".schedule-slot").first().click();
  const selected = await page
    .getByLabel("Date & time (America/Boise)", { exact: true })
    .inputValue();
  expect(selected).toContain(day);
  await page.getByLabel("Patient confirmed this appointment by phone").check();
  await page.getByText("Email / text confirmation", { exact: true }).click();
  await page.getByLabel(/^Text \(/).check();
  await page.getByLabel(/^Email \(/).check();
  await page
    .getByLabel(
      "The caller verified these contact details and gave permission for this appointment notification.",
    )
    .check();
  await page.getByRole("button", { name: "Schedule appointment", exact: true }).click();
  await expect(page.locator(".schedule-booking").getByRole("status")).toContainText(
    "Appointment scheduled for Synthetic",
  );
  await expect(page.locator(".schedule-booking").getByRole("status")).toContainText(
    "nothing has been sent",
  );
  const appointment = page.locator(".schedule-appointment").filter({ hasText: surname });
  await expect(appointment).toContainText("Confirmed");
  await expect(appointment).toContainText("not sent — provider not connected");
  expect(errors).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`/schedule?date=${day}&view=week`);
  await expect(page.getByRole("region", { name: "week calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.screenshot({ path: ".local/schedule-week.png", fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await views.getByRole("button", { name: "Year", exact: true }).click();
  await expect(page.getByRole("region", { name: "year calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 20000 },
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
  await page.screenshot({ path: ".local/schedule-mobile.png", fullPage: false });
});
test("next availability and provider time-off blocks are explicit and removable", async ({
  page,
}) => {
  await signIn(page, "doctor@iris.test");
  const day = futureMonday();
  await page.goto(`/schedule?date=${day}&view=day`);
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.getByRole("button", { name: "Hours & time off" }).click();
  const dialog = page.getByRole("dialog", { name: "Working hours and time off" });
  await dialog.getByLabel("Block starts", { exact: true }).fill(day + "T09:00");
  await dialog.getByLabel("Block ends", { exact: true }).fill(day + "T10:00");
  await dialog.getByLabel("Block label", { exact: true }).fill("Synthetic training");
  await dialog.getByRole("button", { name: "Block time", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const availability = page.getByRole("region", { name: "Available appointments" });
  await expect(availability.getByRole("button", { name: "9:00 AM", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Find next available", exact: true }).click();
  await expect(page.getByText(/Next available:.*10:00 AM/)).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Hours & time off" }).click();
  await dialog.getByRole("button", { name: "Remove block", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(availability.getByRole("button", { name: "9:00 AM", exact: true })).toBeVisible();
});

test("technicians can view the calendar without acquiring appointment booking controls", async ({
  page,
}) => {
  await signIn(page, "tech@iris.test");
  await page.goto("/schedule?view=week");
  await expect(page.getByRole("region", { name: "week calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.getByRole("button", { name: "New appointment", exact: true })).toBeDisabled();
  await expect(page.getByRole("complementary", { name: "Book an appointment" })).toHaveCount(0);
});
