import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
const details = (p: Page, title: string) =>
  p.locator("details").filter({ has: p.getByText(title, { exact: true }) });
function day() {
  const d = new Date(
    Date.UTC(4000 + Math.floor(Math.random() * 2000), Math.floor(Math.random() * 12), 1),
  );
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
async function setup(page: Page) {
  await signIn(page);
  const date = day(),
    tag = Date.now(),
    relief = "Synthetic relief " + tag,
    source = "Synthetic capacity source " + tag,
    duty = "Synthetic capacity duty " + tag;
  await page.goto(`/staff?date=${date}`);
  const fn = details(page, "Add job function");
  await fn.locator("summary").click();
  await fn.getByLabel("Function name", { exact: true }).fill(duty);
  await fn.getByLabel("function change reason", { exact: true }).fill("Synthetic isolated duty");
  await fn.getByRole("button", { name: "Save job function", exact: true }).click();
  await expect(fn.getByRole("status")).toContainText("Staffing saved");
  const profile = details(page, "Add staff profile");
  await profile.locator("summary").click();
  for (const name of [source, relief]) {
    await profile.getByLabel("Work display name", { exact: true }).fill(name);
    await profile.getByRole("checkbox", { name: duty, exact: true }).check();
    await profile.getByRole("checkbox", { name: "Main office", exact: true }).check();
    await profile
      .getByLabel("profile change reason", { exact: true })
      .fill("Synthetic relief setup");
    await profile.getByRole("button", { name: "Save staff profile", exact: true }).click();
    await expect(profile.getByRole("status")).toContainText("Staffing saved");
  }
  const add = details(page, "Add coverage assignment");
  await add.locator("summary").click();
  for (const name of [source, relief]) {
    await add.getByLabel("Staff member", { exact: true }).selectOption({ label: name });
    await add.getByLabel("Duty", { exact: true }).selectOption({ label: duty });
    await add
      .getByLabel("Coverage location", { exact: true })
      .selectOption({ label: "Main office" });
    await add
      .getByLabel("coverage change reason", { exact: true })
      .fill("Synthetic capacity shift " + name);
    await add.getByRole("button", { name: "Save coverage", exact: true }).click();
    await expect(add.getByRole("status")).toContainText("Staffing saved");
  }
  await page.goto(`/staff/coverage?date=${date}`);
  return { date, source, relief, duty };
}
async function option(page: Page, label: string, name: string) {
  const select = page.getByLabel(label, { exact: true });
  const value = await select.locator("option").evaluateAll((options, needle) => {
    const o = options.find((o) => o.textContent?.startsWith(needle + " ·"));
    return (o as HTMLOptionElement | undefined)?.value;
  }, name);
  expect(value).toBeTruthy();
  await select.selectOption(value!);
}
test("manager sets provider team, configures interval targets and assigns break relief without double counting", async ({
  page,
}) => {
  const f = await setup(page);
  const target = details(page, "Add coverage target");
  await target.locator("summary").click();
  await target.getByLabel("Target duty", { exact: true }).selectOption({ label: f.duty });
  await target
    .getByLabel("Target location", { exact: true })
    .selectOption({ label: "Main office" });
  await target.getByLabel("Minimum people", { exact: true }).fill("2");
  await target
    .getByLabel("Save coverage target reason", { exact: true })
    .fill("Synthetic minimum pretesting coverage");
  await target.getByRole("button", { name: "Save coverage target", exact: true }).click();
  await expect(target.getByRole("status")).toContainText("Coverage saved");
  const row = page
    .locator("article.work-row")
    .filter({ has: page.getByText(f.source, { exact: true }) });
  await row.getByText("Set provider team", { exact: true }).click();
  await row
    .getByLabel("Supporting provider", { exact: true })
    .selectOption({ label: "Dr. Alex Morgan" });
  await row
    .getByRole("checkbox", { name: "I reviewed this shift and provider assignment", exact: true })
    .check();
  await row
    .getByLabel("Save provider team reason", { exact: true })
    .fill("Synthetic provider support assignment");
  await row.getByRole("button", { name: "Save provider team", exact: true }).click();
  await expect(row.getByRole("status")).toContainText("Coverage saved");
  await expect(row).toContainText("Team: Dr. Alex Morgan");
  const br = details(page, "Add break coverage");
  await br.locator("summary").click();
  await option(page, "Person taking break", f.source);
  await option(page, "Relief shift", f.relief);
  await br
    .getByRole("checkbox", { name: "I reviewed the source shift and break coverage", exact: true })
    .check();
  await br
    .getByLabel("Save break coverage reason", { exact: true })
    .fill("Synthetic covered lunch break");
  await br.getByRole("button", { name: "Save break coverage", exact: true }).click();
  await expect(br.getByRole("status")).toContainText("Coverage saved");
  await expect(page.getByText(/1 available \/ 2 required/).first()).toBeVisible();
  await expect(
    page
      .locator("article.work-row")
      .filter({ hasText: "Relief: " + f.relief })
      .first(),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/coverage-capacity-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/coverage-capacity-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
async function createTask(
  page: Page,
  patientId: string,
  title: string,
  visibility: string,
  assigned: string,
) {
  await page.goto(`/work?scope=TEAM&patient=${patientId}`);
  const form = page.locator("#new-task");
  await form.getByLabel("Task visibility", { exact: true }).selectOption(visibility);
  await form.getByLabel("Task title", { exact: true }).fill(title);
  await form
    .getByLabel("Task notes", { exact: true })
    .fill(
      visibility === "CLINICAL" ? "Private clinical handoff instruction" : "Call about scheduling",
    );
  await form.getByLabel("Assigned to", { exact: true }).selectOption({ label: assigned });
  await form.getByLabel("Due date", { exact: true }).fill("1900-01-01");
  await form
    .getByLabel("Task source / reason", { exact: true })
    .fill("Synthetic reviewed follow-through");
  await form.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Task saved");
  return new URL(page.url()).pathname;
}
test("front desk reassigns reviewed open work with history while clinical work stays restricted", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/patients/new");
  const name = "Handoff-" + Date.now();
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(name);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-01");
  await page.getByRole("button", { name: "Create patient record", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Synthetic " + name, exact: true })).toBeVisible();
  const patientId = new URL(page.url()).pathname.split("/").pop()!,
    op = "Synthetic phone handoff " + Date.now(),
    clinical = "Private clinical handoff " + Date.now();
  const taskPath = await createTask(page, patientId, op, "OPERATIONS", "Taylor Reed");
  await createTask(page, patientId, clinical, "CLINICAL", "Jamie Lee");
  await signIn(page, "frontdesk@iris.test");
  await page.goto("/staff/coverage");
  await expect(page.getByText("Add coverage target", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Task type", { exact: true }).locator("option")).toHaveCount(1);
  await page.getByLabel("Work assigned to", { exact: true }).selectOption({ label: "Taylor Reed" });
  await page.getByRole("button", { name: "Show coverage & work", exact: true }).click();
  await expect(page.getByText(clinical, { exact: true })).toHaveCount(0);
  const handoff = page.locator("#open-work");
  await handoff.getByRole("checkbox", { name: new RegExp(op) }).check();
  await handoff.getByLabel("Reassign to", { exact: true }).selectOption({ label: "Jamie Lee" });
  await handoff
    .getByLabel("Handoff reason", { exact: true })
    .fill("Reviewed receptionist to technician follow-through");
  await handoff
    .getByRole("checkbox", { name: "I reviewed the selected work and recipient", exact: true })
    .check();
  await handoff.getByRole("button", { name: "Reassign selected work", exact: true }).click();
  await expect(handoff.getByRole("status")).toContainText("Coverage saved");
  await expect(handoff.getByText(op, { exact: true })).toHaveCount(0);
  await page.goto(taskPath);
  await expect(page.getByLabel("Assigned to", { exact: true })).toHaveValue("user-tech");
  await expect(page.getByLabel("Status", { exact: true })).toHaveValue("OPEN");
  await page
    .locator("details.work-history")
    .filter({ hasText: "Reviewed receptionist to technician follow-through" })
    .locator("summary")
    .click();
  await expect(
    page.getByText("Reviewed receptionist to technician follow-through", { exact: true }),
  ).toBeVisible();
});
test("stale break review retains local edits after another manager changes coverage", async ({
  page,
}) => {
  const f = await setup(page),
    br = details(page, "Add break coverage");
  await br.locator("summary").click();
  await option(page, "Person taking break", f.source);
  await option(page, "Relief shift", f.relief);
  await br
    .getByRole("checkbox", { name: "I reviewed the source shift and break coverage", exact: true })
    .check();
  await br
    .getByLabel("Save break coverage reason", { exact: true })
    .fill("Keep my stale break draft");
  const other = await page.context().newPage();
  await other.goto(page.url());
  const row = other
    .locator("article.work-row")
    .filter({ has: other.getByText(f.source, { exact: true }) });
  await row.getByText("Set provider team", { exact: true }).click();
  await row
    .getByRole("checkbox", { name: "I reviewed this shift and provider assignment", exact: true })
    .check();
  await row
    .getByLabel("Save provider team reason", { exact: true })
    .fill("Concurrent staffing change");
  await row.getByRole("button", { name: "Save provider team", exact: true }).click();
  await expect(row.getByRole("status")).toContainText("Coverage saved");
  await other.close();
  await br.getByRole("button", { name: "Save break coverage", exact: true }).click();
  await expect(br.getByRole("status")).toContainText("Coverage, breaks or availability changed");
  await expect(br.getByLabel("Save break coverage reason", { exact: true })).toHaveValue(
    "Keep my stale break draft",
  );
});
