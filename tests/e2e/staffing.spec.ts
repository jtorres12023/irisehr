import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers/claims";
function details(page: Page, title: string) {
  return page.locator("details").filter({ has: page.getByText(title, { exact: true }) });
}
function day() {
  return `${2400 + Math.floor(Math.random() * 500)}-05-10`;
}
test("manager builds a duty, staff profile and coverage with stale protection and attributed history", async ({
  page,
}) => {
  await signIn(page);
  const date = day(),
    name = "Synthetic Reception " + Date.now(),
    duty = "Synthetic Phone desk " + Date.now();
  await page.goto(`/staff?date=${date}`);
  const job = details(page, "Add job function");
  await job.locator("summary").click();
  await job.getByLabel("Function name", { exact: true }).fill(duty);
  await job.getByLabel("function change reason", { exact: true }).fill("Synthetic duty configured");
  await job.getByRole("button", { name: "Save job function", exact: true }).click();
  await expect(job.getByRole("status")).toContainText("Staffing saved");
  const staff = details(page, "Add staff profile");
  await staff.locator("summary").click();
  await staff.getByLabel("Work display name", { exact: true }).fill(name);
  await staff.getByRole("checkbox", { name: duty, exact: true }).check();
  await staff.getByRole("checkbox", { name: "Main office", exact: true }).check();
  await staff
    .getByLabel("profile change reason", { exact: true })
    .fill("Synthetic new receptionist");
  await staff.getByRole("button", { name: "Save staff profile", exact: true }).click();
  await expect(staff.getByRole("status")).toContainText("Staffing saved");
  const add = details(page, "Add coverage assignment");
  await add.locator("summary").click();
  await add.getByLabel("Staff member", { exact: true }).selectOption({ label: name });
  await add.getByLabel("Duty", { exact: true }).selectOption({ label: duty });
  await add.getByLabel("Coverage location", { exact: true }).selectOption({ label: "Main office" });
  await add.getByLabel("coverage change reason", { exact: true }).fill("Synthetic phone coverage");
  await add.getByRole("button", { name: "Save coverage", exact: true }).click();
  await expect(add.getByRole("status")).toContainText("Staffing saved");
  const row = page
    .locator("article.work-row")
    .filter({ has: page.locator("strong").filter({ hasText: name }) })
    .filter({ has: page.getByText("Edit coverage", { exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(duty);
  // A second overlapping assignment fails without losing the draft reason.
  await add.getByLabel("Staff member", { exact: true }).selectOption({ label: name });
  await add.getByLabel("Duty", { exact: true }).selectOption({ label: duty });
  await add.getByLabel("Coverage location", { exact: true }).selectOption({ label: "Main office" });
  await add.getByLabel("coverage change reason", { exact: true }).fill("Keep this overlap draft");
  await add.getByRole("button", { name: "Save coverage", exact: true }).click();
  await expect(add.getByRole("status")).toContainText("overlapping");
  await expect(add.getByLabel("coverage change reason", { exact: true })).toHaveValue(
    "Keep this overlap draft",
  );
  page.once("dialog", (d) => d.accept());
  const selectedStaff = await add.getByLabel("Staff member", { exact: true }).inputValue();
  await page.goto(`/staff?date=${date}&staff=${selectedStaff}`);
  await expect(page.getByRole("heading", { name: name, exact: true })).toBeVisible();
  const profileSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: name, exact: true }) }),
    other = await page.context().newPage();
  await other.goto(page.url());
  await profileSection.getByLabel("Work display name", { exact: true }).fill(name + " local draft");
  await profileSection
    .getByLabel("profile change reason", { exact: true })
    .fill("Preserve my local reason");
  const otherSection = other
    .locator("section")
    .filter({ has: other.getByRole("heading", { name: name, exact: true }) });
  await otherSection
    .getByLabel("profile change reason", { exact: true })
    .fill("Concurrent manager update");
  await otherSection.getByRole("button", { name: "Save staff profile", exact: true }).click();
  await expect(otherSection.getByRole("status")).toContainText("Staffing saved");
  await other.close();
  await profileSection.getByRole("button", { name: "Save staff profile", exact: true }).click();
  await expect(profileSection.getByRole("status")).toContainText("Staffing changed");
  await expect(profileSection.getByLabel("Work display name", { exact: true })).toHaveValue(
    name + " local draft",
  );
  page.once("dialog", (d) => d.accept());
  await page.goto(`/staff?date=${date}`);
  await row.getByText("Edit coverage", { exact: true }).click();
  await row.getByRole("checkbox", { name: "Cancelled assignment", exact: true }).check();
  await row
    .getByLabel("coverage change reason", { exact: true })
    .fill("Synthetic coverage cancellation");
  await row.getByRole("button", { name: "Save coverage", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByLabel("Include cancelled", { exact: true }).check();
  await page.getByRole("button", { name: "Show coverage", exact: true }).click();
  await expect(row).toContainText("Cancelled");
  await row.getByText("Edit coverage", { exact: true }).click();
  await row.getByRole("link", { name: "Coverage change history", exact: true }).click();
  await expect(page.getByText("Synthetic coverage cancellation", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: ".local/staff-coverage-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: ".local/staff-coverage-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("staff see their own coverage without manager controls or clinical access changes", async ({
  page,
}) => {
  await signIn(page);
  const date = day();
  await page.goto(`/staff?date=${date}`);
  const add = details(page, "Add coverage assignment");
  await add.locator("summary").click();
  await add.getByLabel("Staff member", { exact: true }).selectOption({ label: "Jamie Lee" });
  await add.getByLabel("Duty", { exact: true }).selectOption({ label: "Pretesting" });
  await add.getByLabel("Coverage location", { exact: true }).selectOption({ label: "Main office" });
  await add
    .getByLabel("coverage change reason", { exact: true })
    .fill("Synthetic technician coverage");
  await add.getByRole("button", { name: "Save coverage", exact: true }).click();
  await expect(add.getByRole("status")).toContainText("Staffing saved");
  await signIn(page, "tech@iris.test");
  await page.goto(`/staff?date=${date}&scope=MINE`);
  await expect(page.getByRole("heading", { name: "Staff & coverage", exact: true })).toBeVisible();
  await expect(page.getByText("Add coverage assignment", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Add staff profile", { exact: true })).toHaveCount(0);
  const rows = page.locator("article.work-row").filter({ hasText: "Pretesting" });
  await expect(rows.first()).toContainText("Jamie Lee");
  await page.getByRole("link", { name: "Jamie Lee", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your staff profile", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save staff profile", exact: true })).toHaveCount(
    0,
  );
  await signIn(page, "frontdesk@iris.test");
  await page.goto(`/staff?date=${date}`);
  await expect(page.getByText("Add coverage assignment", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Prescriptions", exact: true })).toHaveCount(0);
});
