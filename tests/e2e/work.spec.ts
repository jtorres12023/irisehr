import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
async function fixture(page: Page) {
  await signIn(page);
  await page.goto("/patients/new");
  const name = `Work-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(name);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-01");
  await page.getByRole("button", { name: "Create patient record", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${name}`, exact: true })).toBeVisible();
  return { path: new URL(page.url()).pathname, name };
}
async function createTask(
  page: Page,
  visibility = "CLINICAL",
  title = "Synthetic clinical follow-up",
) {
  const form = page.locator("#new-task");
  if (
    visibility === "OPERATIONS" &&
    (await form.getByLabel("Task visibility", { exact: true }).isEnabled())
  )
    await form.getByLabel("Task visibility", { exact: true }).selectOption(visibility);
  await form.getByLabel("Task title", { exact: true }).fill(title);
  await form
    .getByLabel("Task notes", { exact: true })
    .fill(
      visibility === "CLINICAL" ? "Private clinical review instruction" : "Call about scheduling",
    );
  await form.getByLabel("Assigned to", { exact: true }).selectOption({ label: "Dr. Alex Morgan" });
  await form.getByLabel("Due date", { exact: true }).fill("2026-01-01");
  await form.getByLabel("Priority", { exact: true }).selectOption("URGENT");
  await form
    .getByLabel("Task source / reason", { exact: true })
    .fill("Synthetic reviewed follow-up plan");
  await form.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Task saved");
}
test("clinical tasks support ownership, stale edits, reopening, safe export and a complete unsigned-chart link", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page);
  await page.getByRole("button", { name: "Start encounter", exact: true }).click();
  await expect(page).toHaveURL(/\/encounters\//);
  const encounterPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Follow-up tasks", exact: true }).click();
  await createTask(page);
  const taskPath = new URL(page.url()).pathname;
  await expect(page.getByRole("link", { name: "Linked encounter", exact: true })).toHaveAttribute(
    "href",
    encounterPath,
  );
  const other = await context.newPage();
  await other.goto(taskPath);
  await page.getByLabel("Task title", { exact: true }).fill("Synthetic reviewed task");
  await page
    .getByLabel("Reason for change", { exact: true })
    .fill("Updated after synthetic review");
  await page.getByRole("button", { name: "Save task changes", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Synthetic reviewed task", exact: true }),
  ).toBeVisible();
  await other.getByLabel("Task title", { exact: true }).fill("Retain my stale draft");
  await other.getByLabel("Reason for change", { exact: true }).fill("Competing synthetic update");
  await other.getByRole("button", { name: "Save task changes", exact: true }).click();
  await expect(other.locator(".work-workspace").getByRole("alert")).toContainText("Task changed");
  await expect(other.getByLabel("Task title", { exact: true })).toHaveValue(
    "Retain my stale draft",
  );
  other.once("dialog", (d) => d.accept());
  await other.close();
  await page.getByLabel("Status", { exact: true }).selectOption("COMPLETED");
  await page
    .getByLabel("Reason for change", { exact: true })
    .fill("Reviewed and completed synthetic action");
  await page.getByRole("button", { name: "Save task changes", exact: true }).click();
  await expect(page.locator(".badge").first()).toHaveText("completed");
  await page.getByLabel("Status", { exact: true }).selectOption("OPEN");
  await page.getByLabel("Assigned to", { exact: true }).selectOption("");
  await page
    .getByLabel("Reason for change", { exact: true })
    .fill("Reopened for synthetic team follow-up");
  await page.getByRole("button", { name: "Save task changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Task history · 4", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Patient work queue", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Unsigned charts · 1", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Unassigned", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Synthetic reviewed task", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "My work", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tasks · 0", exact: true })).toBeVisible();
  await page.goto(`/work?scope=TEAM&patient=${f.path.split("/").pop()}`);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: ".local/work-desktop.png", fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: ".local/work-mobile.png", fullPage: false });
  const zip = await page.request.get(`${f.path}/export`);
  expect(zip.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await zip.body())["record.json"]));
  expect(record.workTasks).toHaveLength(1);
  expect(record.workTasks[0].events).toHaveLength(4);
  expect(errors).toEqual([]);
});
test("front desk sees operational tasks while clinical task details and charts stay restricted", async ({
  page,
}) => {
  const f = await fixture(page);
  await page.getByRole("link", { name: "Patient work queue", exact: true }).click();
  await createTask(page);
  const clinicalPath = new URL(page.url()).pathname;
  await signIn(page, "frontdesk@iris.test");
  await page.goto(clinicalPath);
  await expect(page.getByRole("heading", { name: /not found/i })).toBeVisible();
  await expect(page.getByText("Private clinical review instruction", { exact: true })).toHaveCount(
    0,
  );
  await page.goto(`/work?scope=TEAM&patient=${f.path.split("/").pop()}`);
  await expect(page.getByRole("heading", { name: /Unsigned charts/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Tasks · 0", exact: true })).toBeVisible();
  await createTask(page, "OPERATIONS", "Synthetic front-desk callback");
  await expect(page.getByLabel("Task visibility", { exact: true })).toHaveValue("OPERATIONS");
  await expect(page.getByRole("link", { name: "Linked encounter", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Patient work queue", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Synthetic front-desk callback", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Synthetic clinical follow-up", exact: true }),
  ).toHaveCount(0);
});
