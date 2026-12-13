import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
let f: {
  doctor: string;
  practice: string;
  desk: string;
  provider: string;
  otherProvider: string;
  clinic: string;
  otherClinic: string;
  scheduled: string;
  checked: string;
  patient: string;
};
test.beforeAll(() => {
  f = JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/overview-fixture.ts"], {
      env: process.env,
      encoding: "utf8",
    }),
  );
});
async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const practice = page.getByLabel("Practice", { exact: true });
  if ((await practice.count()) && (await practice.inputValue()) !== f.practice) {
    await practice.selectOption(f.practice);
    await page.getByRole("button", { name: "Switch practice", exact: true }).click();
    await expect(page.locator(".breadcrumb")).toContainText("Synthetic problem practice");
  }
}
test("queue groups, provider/location filters, preserved calendar scope and honest empty states", async ({
  page,
}) => {
  await login(page, f.doctor);
  const queue = page.getByRole("region", { name: "Patient queue", exact: true });
  await expect(queue.getByRole("article")).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "Checked in 1", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In progress 1", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Scheduled 1", exact: true })).toBeVisible();
  await expect(page.locator(".overview-closed")).not.toHaveAttribute("open");
  await expect(page.locator(".overview-coverage")).not.toHaveAttribute("open");
  await page.getByLabel("Provider", { exact: true }).selectOption(f.provider);
  await page.getByLabel("Location", { exact: true }).selectOption(f.clinic);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(queue.getByRole("article")).toHaveCount(2);
  await expect(queue).not.toContainText("Second overview clinician");
  await expect(page.getByRole("link", { name: "View calendar", exact: true })).toHaveAttribute(
    "href",
    new RegExp("provider=" + f.provider + "&location=" + f.clinic),
  );
  await expect(
    page.getByText("Your unfinished exams, across all dates and locations.", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Location", { exact: true }).selectOption(f.otherClinic);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No visits match these filters", exact: true }),
  ).toBeVisible();
  await page.goto("/?provider=outside-practice");
  await expect(queue.getByRole("article")).toHaveCount(0);
  await expect(page.getByLabel("Provider", { exact: true })).toContainText("Unavailable provider");
  await page.getByRole("link", { name: "Clear filters", exact: true }).click();
  await expect(queue.getByRole("article")).toHaveCount(3);
  await expect(page.getByLabel("Provider", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Location", { exact: true })).toHaveValue("");
});
test("reception retains check-in without clinical details; compact mobile coverage expands", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, f.desk);
  await expect(page.getByRole("heading", { name: "Your open charts", exact: false })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Start exam", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check in", exact: true })).toHaveCount(1);
  const first = await page.getByRole("article").first().boundingBox();
  expect(first!.y).toBeLessThan(650);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.locator(".overview-coverage>summary").click();
  await expect(page.getByRole("link", { name: "Open coverage board", exact: true })).toBeVisible();
  const response = page.waitForResponse((r) => r.request().method() === "POST");
  await page.getByRole("button", { name: "Check in", exact: true }).click();
  await response;
  await expect(page.getByRole("heading", { name: "Checked in 2", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check in", exact: true })).toHaveCount(0);
});
test("mobile unfinished chart jump and starting an exam preserve native workflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, f.doctor);
  await page
    .getByRole("navigation", { name: "Work shortcuts", exact: true })
    .getByRole("link", { name: /unfinished charts/ })
    .click();
  await expect(page).toHaveURL(/#open-charts$/);
  await expect(page.locator("#open-charts")).toBeInViewport();
  await expect(page.locator("#open-charts")).toBeFocused();
  await expect(page.locator(".overview-chart-list")).toContainText("Created ");
  await expect(page.locator(".overview-chart-list")).toContainText("Edited ");
  await page.goto("/");
  await page
    .getByRole("region", { name: "Checked in 2", exact: true })
    .getByRole("button", { name: "Start exam", exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/encounters\//);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
