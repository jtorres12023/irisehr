import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
type Fixture = {
  doctor: string;
  desk: string;
  practice: string;
  emptyPractice: string;
  emptyClinic: string;
  provider: string;
  clinic: string;
  otherClinic: string;
};
let f: Fixture;
test.beforeAll(() => {
  f = JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/overview-fixture.ts"], {
      env: process.env,
      encoding: "utf8",
    }),
  );
});
async function login(page: Page, email = f.doctor) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const practice = page.getByLabel("Practice", { exact: true });
  if ((await practice.count()) && (await practice.inputValue()) !== f.practice)
    await switchPractice(page, f.practice, "Synthetic problem practice");
}
async function switchPractice(page: Page, id: string, name: string) {
  await page.getByLabel("Practice", { exact: true }).selectOption(id);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText(name);
}
const provider = (page: Page) => page.getByLabel("Provider", { exact: true });
const location = (page: Page) => page.getByLabel("Location", { exact: true });
const form = (page: Page) => page.getByRole("form", { name: "Filter patient queue" });
const summary = (page: Page) => page.locator(".page-heading p");
const queue = (page: Page) => page.getByRole("region", { name: "Patient queue", exact: true });
async function apply(page: Page) {
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(form(page).getByRole("status")).toContainText("Showing ");
}
async function state(page: Page, p: string, l: string, count: number) {
  await expect(provider(page)).toHaveValue(p);
  await expect(location(page)).toHaveValue(l);
  await expect(summary(page)).toContainText(`${count} appointments today`);
  await expect(queue(page).getByRole("article")).toHaveCount(count);
  await expect(form(page).getByRole("status")).toContainText("Showing ");
  const url = new URL(page.url());
  expect(url.searchParams.get("provider") || "").toBe(p);
  expect(url.searchParams.get("location") || "").toBe(l);
  const calendar = new URL(
    (await page.getByRole("link", { name: "View calendar", exact: true }).getAttribute("href"))!,
    "http://localhost",
  );
  expect(calendar.searchParams.get("provider") || "").toBe(p);
  expect(calendar.searchParams.get("location") || "").toBe(l);
}
test("provider-only, location-only and combined filters clear both controls and scope without reload", async ({
  page,
}) => {
  await login(page);
  await state(page, "", "", 3);
  await provider(page).selectOption(f.provider);
  await expect(form(page).getByRole("status")).toHaveText(
    "Changes not applied. Apply to update the queue.",
  );
  await expect(summary(page)).toContainText("3 appointments today · All providers · All locations");
  await expect(queue(page).getByRole("article")).toHaveCount(3);
  // Clear pending choices while the URL is already unfiltered.
  await page.getByRole("link", { name: "Clear filters", exact: true }).click();
  await state(page, "", "", 3);
  for (const [p, l] of [
    [f.provider, ""],
    ["", f.clinic],
    [f.provider, f.clinic],
  ]) {
    await provider(page).selectOption(p);
    await location(page).selectOption(l);
    await apply(page);
    await state(page, p, l, 2);
    await expect(
      page.getByText("Your unfinished exams, across all dates and locations.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Clear filters", exact: true }).click();
    await state(page, "", "", 3);
    await apply(page);
    await state(page, "", "", 3);
  }
});
test("Back and Forward restore applied controls and discard pending selections", async ({
  page,
}) => {
  await login(page);
  await provider(page).selectOption(f.provider);
  await apply(page);
  await state(page, f.provider, "", 2);
  await location(page).selectOption(f.clinic);
  await apply(page);
  await state(page, f.provider, f.clinic, 2);
  await page.getByRole("link", { name: "Clear filters", exact: true }).click();
  await state(page, "", "", 3);
  await page.goBack();
  await state(page, f.provider, f.clinic, 2);
  await page.goBack();
  await state(page, f.provider, "", 2);
  await page.goForward();
  await state(page, f.provider, f.clinic, 2);
  await page.goForward();
  await state(page, "", "", 3);
  await provider(page).selectOption(f.provider);
  await apply(page);
  await location(page).selectOption(f.otherClinic);
  await expect(form(page).getByRole("status")).toContainText("Changes not applied");
  await page.goBack();
  await state(page, "", "", 3);
  await page.goForward();
  await state(page, f.provider, "", 2);
});
test("practice changes reset drafts; empty-day counts distinguish all-practice and applied scope", async ({
  page,
}) => {
  await login(page);
  await provider(page).selectOption(f.provider);
  await apply(page);
  await location(page).selectOption(f.clinic);
  await switchPractice(page, f.emptyPractice, "Empty overview practice");
  await state(page, "", "", 0);
  await expect(summary(page)).toHaveText("0 appointments today · All providers · All locations");
  await expect(location(page)).not.toContainText("North clinic");
  await expect(page.getByRole("link", { name: "Clear filters", exact: true })).toHaveCount(0);
  await provider(page).selectOption(f.provider);
  await location(page).selectOption(f.emptyClinic);
  await expect(summary(page)).toContainText("All providers · All locations");
  await expect(form(page).getByRole("status")).toContainText("Changes not applied");
  await apply(page);
  await state(page, f.provider, f.emptyClinic, 0);
  await expect(summary(page)).toHaveText("0 appointments today · Synthetic doctor · Empty clinic");
  await expect(
    page.getByRole("heading", { name: "No visits match these filters", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Clear filters", exact: true }).click();
  await state(page, "", "", 0);
  await switchPractice(page, f.practice, "Synthetic problem practice");
  await state(page, "", "", 3);
});
test("keyboard apply/clear and pending feedback remain usable on mobile reception", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, f.desk);
  await provider(page).selectOption(f.provider);
  await location(page).selectOption(f.clinic);
  await expect(form(page).getByRole("status")).toContainText("Changes not applied");
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.getByRole("button", { name: "Apply", exact: true }).focus();
  await page.keyboard.press("Space");
  await state(page, f.provider, f.clinic, 2);
  await expect(page.getByRole("heading", { name: /Your open charts/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Clear filters", exact: true }).focus();
  await page.keyboard.press("Enter");
  await state(page, "", "", 3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
