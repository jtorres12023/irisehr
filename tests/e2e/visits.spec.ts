import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers/claims";
import { unzipSync, strFromU8 } from "fflate";
test.use({ actionTimeout: 10000 });
function monday() {
  const d = new Date(
    Date.UTC(2200 + Math.floor(Math.random() * 500), Math.floor(Math.random() * 12), 1),
  );
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
async function book(page: Page) {
  await signIn(page, "frontdesk@iris.test");
  await page.goto("/patients/new");
  const name = `Closure-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(name);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-01");
  await page.getByRole("button", { name: "Create patient record", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${name}`, exact: true })).toBeVisible();
  const patientPath = new URL(page.url()).pathname,
    day = monday();
  await page.goto(`/schedule?patient=${patientPath.split("/").pop()}&date=${day}&view=day`);
  await expect(page.getByRole("region", { name: "day calendar", exact: true })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.locator(".schedule-slot").first().click();
  await page.getByLabel("Patient confirmed this appointment by phone", { exact: true }).check();
  await page.getByRole("button", { name: "Schedule appointment", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Appointment scheduled" })).toBeVisible();
  const calendarPath = new URL(page.url()).pathname + new URL(page.url()).search,
    card = page.locator(".schedule-appointment").filter({ hasText: name });
  await expect(card).toHaveCount(1);
  const href = await card
    .getByRole("link", { name: "Appointment details & history", exact: true })
    .getAttribute("href");
  return { name, patientPath, calendarPath, appointmentPath: href! };
}
test("staff reschedule from real availability with preserved history and cleared confirmation", async ({
  page,
}) => {
  const f = await book(page);
  await page.goto(f.appointmentPath);
  await page.getByRole("link", { name: "Find a new appointment time", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Reschedule appointment", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Find next available", exact: true }).click();
  await expect(page.locator(".schedule-slot").first()).toBeVisible();
  await page.locator(".schedule-slot").nth(1).click();
  await page
    .getByLabel("Rescheduling reason", { exact: true })
    .fill("Caller requested a different synthetic appointment time");
  await page
    .getByLabel("I reviewed the patient, provider, location and new appointment time", {
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "Reschedule appointment", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(f.appointmentPath + "\\?saved=yes"));
  await expect(page.getByText("Confirmation needed", { exact: false })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Appointment revisions · 2", exact: true }),
  ).toBeVisible();
  await page.locator(".work-history").first().locator(":scope > summary").click();
  await expect(
    page.getByText("Caller requested a different synthetic appointment time", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Attendance reason", { exact: true })
    .fill("Future visit must not become a no-show");
  await page
    .getByLabel("I verified attendance and reviewed the appointment", { exact: true })
    .check();
  await page.getByRole("button", { name: "Mark no-show", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "after its start" })).toBeVisible();
  await expect(page.getByLabel("Attendance reason", { exact: true })).toHaveValue(
    "Future visit must not become a no-show",
  );
  page.once("dialog", (d) => d.accept());
  await signIn(page, "tech@iris.test");
  await page.goto(f.appointmentPath);
  await expect(page.getByRole("button", { name: "Mark no-show", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Find a new appointment time", exact: true }),
  ).toHaveCount(0);
});
test("front desk closes checkout with unfinished work while charts and tasks remain independently open", async ({
  page,
  browser,
}) => {
  const f = await book(page),
    card = page.locator(".schedule-appointment").filter({ hasText: f.name });
  await card.getByRole("button", { name: "Check in", exact: true }).click();
  await expect(card.locator(".badge")).toHaveText("checked in");
  await signIn(page);
  await page.goto(f.calendarPath);
  await page
    .locator(".schedule-appointment")
    .filter({ hasText: f.name })
    .getByRole("button", { name: "Start exam", exact: true })
    .click();
  await expect(page).toHaveURL(/\/encounters\//);
  const examPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Follow-up tasks", exact: true }).click();
  const form = page.locator("#new-task");
  await form.getByLabel("Task title", { exact: true }).fill("Private clinical action after visit");
  await form
    .getByLabel("Task notes", { exact: true })
    .fill("Private clinical contents for the provider");
  await form.getByLabel("Assigned to", { exact: true }).selectOption({ label: "Dr. Alex Morgan" });
  await form
    .getByLabel("Task source / reason", { exact: true })
    .fill("Synthetic ongoing clinical plan");
  await form.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Task saved");
  await signIn(page, "frontdesk@iris.test");
  await page.goto(f.appointmentPath);
  await page.getByRole("link", { name: "Visit checkout", exact: true }).click();
  await expect(
    page.getByText("Private clinical contents for the provider", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByLabel("Checkout reason", { exact: true })
    .fill("Patient departed; provider documentation and follow-up remain");
  await page
    .getByLabel("I reviewed checkout and the outstanding work summary", { exact: true })
    .check();
  await expect(
    page.getByRole("button", { name: "Complete visit checkout", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel(
      "I acknowledge unfinished checklist items, documentation, tasks and prescription handoffs remain",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Complete visit checkout", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Visit checkout saved");
  await expect(
    page.getByRole("heading", { name: "Checkout history · 1", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.screenshot({
    path: ".local/checkout-visit-desktop.png",
    fullPage: false,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: ".local/checkout-visit-mobile.png",
    fullPage: false,
    animations: "disabled",
  });
  await page.getByRole("link", { name: "Patient work queue", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Review visit checkout", exact: true }),
  ).toBeVisible();
  await page.goto(f.appointmentPath);
  await expect(page.locator(".badge").first()).toHaveText("completed");
  const doctorContext = await browser.newContext({ baseURL: process.env.APP_ORIGIN }),
    doctor = await doctorContext.newPage();
  await signIn(doctor);
  await doctor.goto(examPath);
  await expect(doctor.locator(".badge").first()).toHaveText("draft");
  const zip = await doctor.request.get(`${f.patientPath}/export`);
  expect(zip.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await zip.body())["record.json"]));
  expect(record.visitClosures[0].state).toBe("CLOSED");
  expect(record.workTasks[0].status).toBe("OPEN");
  expect(
    record.appointments[0].revisions.some((r: { kind: string }) => r.kind === "CHECKOUT_COMPLETED"),
  ).toBe(true);
  await doctorContext.close();
});
