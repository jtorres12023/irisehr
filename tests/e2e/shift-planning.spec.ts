import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./helpers/claims";
function details(page: Page, title: string) {
  return page.locator("details").filter({ has: page.getByText(title, { exact: true }) });
}
function week() {
  const d = new Date(
    Date.UTC(2400 + Math.floor(Math.random() * 500), Math.floor(Math.random() * 12), 1),
  );
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
async function saveDraft(page: Page, reason = "Synthetic draft review") {
  await page.getByLabel("Draft change reason", { exact: true }).fill(reason);
  await page.getByRole("button", { name: "Save draft roster", exact: true }).click();
  await expect(page.locator("#draft-roster").getByRole("status").first()).toContainText(
    "Planning saved",
  );
}
async function publish(page: Page) {
  await page
    .getByRole("checkbox", {
      name: "I reviewed the saved roster and current conflicts",
      exact: true,
    })
    .check();
  await page
    .getByLabel("Publication reason", { exact: true })
    .fill("Synthetic published roster review");
  await page.getByRole("button", { name: "Publish roster revision", exact: true }).click();
}
async function addShift(page: Page, day: string) {
  const add = details(page, "Add shifts");
  await add.locator("summary").click();
  await add.getByLabel("Shift staff", { exact: true }).selectOption({ label: "Jamie Lee" });
  await add.getByLabel("Shift duty", { exact: true }).selectOption({ label: "Pretesting" });
  await add.getByLabel("Shift location", { exact: true }).selectOption({ label: "Main office" });
  await add.getByRole("button", { name: "Add to draft", exact: true }).click();
  await saveDraft(page);
}
test("manager applies an editable template, publishes revisions and preserves the active roster while editing drafts", async ({
  page,
}) => {
  await signIn(page);
  const day = week(),
    name = "Synthetic single-day " + Date.now();
  await page.goto(`/staff/planning?week=${day}`);
  const t = details(page, "Add shift template");
  await t.locator("summary").click();
  await t.getByLabel("Template name", { exact: true }).fill(name);
  await t.getByLabel("Template duty", { exact: true }).selectOption({ label: "Pretesting" });
  await t.getByLabel("Template location", { exact: true }).selectOption({ label: "Main office" });
  for (const d of ["Tue", "Wed", "Thu", "Fri"])
    await t.getByRole("checkbox", { name: d, exact: true }).uncheck();
  await t
    .getByLabel("Save shift template reason", { exact: true })
    .fill("Synthetic reusable shift");
  await t.getByRole("button", { name: "Save shift template", exact: true }).click();
  await expect(t.getByRole("status")).toContainText("Planning saved");
  const add = details(page, "Add shifts");
  await add.locator("summary").click();
  await add.getByLabel("Shift staff", { exact: true }).selectOption({ label: "Jamie Lee" });
  await add.getByLabel("Apply template", { exact: true }).selectOption({ label: name });
  await add.getByRole("button", { name: "Add to draft", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Publish roster revision", exact: true }),
  ).toBeDisabled();
  await saveDraft(page);
  await expect(
    page.getByText("No roster has been published for this week.", { exact: true }),
  ).toBeVisible();
  await publish(page);
  await expect(page.getByText("Published revision 1", { exact: true })).toBeVisible();
  await page.locator(".planner-shift summary").first().click();
  await page.getByRole("button", { name: "Remove draft shift", exact: true }).click();
  await saveDraft(page, "Synthetic revision removing shift");
  await expect(page.locator("#published-roster")).toContainText("Jamie Lee");
  await publish(page);
  await expect(page.getByText("Published revision 2", { exact: true })).toBeVisible();
  await expect(
    page.getByText("No shifts in this published revision.", { exact: true }),
  ).toBeVisible();
  await details(page, "Published revision history").locator("summary").click();
  await page.getByRole("link", { name: "Revision 1", exact: true }).click();
  await expect(page.locator("#published-roster")).toContainText("Historical revision");
  await expect(page.locator("#published-roster")).toContainText("Jamie Lee");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: ".local/shift-planning-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: ".local/shift-planning-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("staff submit private leave and managers explicitly acknowledge existing coverage before approval", async ({
  page,
}) => {
  const day = week();
  await signIn(page);
  await page.goto(`/staff/planning?week=${day}`);
  await addShift(page, day);
  await publish(page);
  await expect(page.getByText("Published revision 1", { exact: true })).toBeVisible();
  await signIn(page, "tech@iris.test");
  await page.goto(`/staff/planning?week=${day}`);
  await expect(page.getByRole("heading", { name: "Draft roster", exact: true })).toHaveCount(0);
  await expect(page.getByText("Published revision 1", { exact: true })).toBeVisible();
  const note = "Private synthetic leave " + Date.now(),
    req = details(page, "Request leave");
  await req.locator("summary").click();
  await req.getByLabel("Scheduling note", { exact: true }).fill(note);
  await req
    .getByLabel("Submit leave request reason", { exact: true })
    .fill("Synthetic request for schedule review");
  await req.getByRole("button", { name: "Submit leave request", exact: true }).click();
  await expect(req.getByRole("status")).toContainText("Planning saved");
  await expect(page.getByText("Request: " + note, { exact: true })).toBeVisible();
  await signIn(page, "frontdesk@iris.test");
  await page.goto(`/staff/planning?week=${day}`);
  await expect(page.getByText("Request: " + note, { exact: true })).toHaveCount(0);
  await signIn(page);
  await page.goto(`/staff/planning?week=${day}`);
  const row = page
    .locator("article")
    .filter({ has: page.getByText("Request: " + note, { exact: true }) });
  await row.getByText("Review leave request", { exact: true }).click();
  await row
    .getByRole("checkbox", { name: "I reviewed this request and affected coverage", exact: true })
    .check();
  await row
    .getByLabel("Record leave decision reason", { exact: true })
    .fill("Synthetic reviewed absence");
  await row.getByRole("button", { name: "Record leave decision", exact: true }).click();
  await expect(row.getByRole("status")).toContainText("Acknowledge affected coverage");
  await expect(row.getByLabel("Record leave decision reason", { exact: true })).toHaveValue(
    "Synthetic reviewed absence",
  );
  await row
    .getByRole("checkbox", {
      name: "I acknowledge coverage requires review after approval",
      exact: true,
    })
    .check();
  await row.getByRole("button", { name: "Record leave decision", exact: true }).click();
  await expect(row).toContainText("APPROVED");
  await expect(page.getByText(/Current coverage needs review/)).toBeVisible();
  await page.goto(`/staff?date=${day}`);
  await expect(
    page.locator("article.work-row").filter({ hasText: "Jamie Lee" }).first(),
  ).toContainText("Needs review");
  await expect(
    page.getByText("Published roster · edit in weekly planner", { exact: true }),
  ).toBeVisible();
});
test("availability changes invalidate reviewed publication and stale draft saves retain local edits", async ({
  page,
}) => {
  const day = week();
  await signIn(page);
  await page.goto(`/staff/planning?week=${day}`);
  await addShift(page, day);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByLabel("Draft change reason", { exact: true }).fill("Concurrent manager draft");
  await other.getByRole("button", { name: "Save draft roster", exact: true }).click();
  await expect(other.locator("#draft-roster").getByRole("status").first()).toContainText(
    "Planning saved",
  );
  await other.close();
  await page.getByLabel("Draft change reason", { exact: true }).fill("Keep stale local reason");
  await page.getByRole("button", { name: "Save draft roster", exact: true }).click();
  await expect(page.locator("#draft-roster").getByRole("status").first()).toContainText(
    "Roster changed",
  );
  await expect(page.getByLabel("Draft change reason", { exact: true })).toHaveValue(
    "Keep stale local reason",
  );
  page.once("dialog", (d) => d.accept());
  await page.reload();
  const availability = details(page, "Add availability");
  await availability.locator("summary").click();
  await availability
    .getByLabel("Availability staff", { exact: true })
    .selectOption({ label: "Jamie Lee" });
  await availability
    .getByLabel("Save availability reason", { exact: true })
    .fill("Synthetic unavailable interval");
  await availability.getByRole("button", { name: "Save availability", exact: true }).click();
  await expect(availability.getByRole("status")).toContainText("Planning saved");
  await expect(page.getByText(/recorded unavailability overlaps/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publish roster revision", exact: true }),
  ).toBeDisabled();
});
