import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
let f: {
  desk: string;
  tech: string;
  practice: string;
  otherPractice: string;
  jordan: string;
  foreign: string;
};
test.beforeAll(() => {
  f = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/patient-search-fixture.ts"],
      { env: process.env, encoding: "utf8" },
    ),
  );
});
async function login(page: Page, email = f.desk) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const practice = page.getByLabel("Practice", { exact: true });
  if ((await practice.count()) && (await practice.inputValue()) !== f.practice) {
    await practice.selectOption(f.practice);
    await page.getByRole("button", { name: "Switch practice", exact: true }).click();
    await expect(page.locator(".breadcrumb")).toContainText("Patient search practice");
  }
}
async function directory(page: Page, q: string, id = f.jordan) {
  await page.goto("/patients?q=" + encodeURIComponent(q));
  await expect(page.getByRole("link", { name: /Marlowe, Jordan$/ })).toHaveAttribute(
    "href",
    "/patients/" + id,
  );
  await expect(page.locator(".page-heading p")).toHaveText(
    "1 matching patient records in your practice.",
  );
  await expect(page.getByLabel("Search patients", { exact: true })).toHaveValue(q.trim());
}
test("full-name variants resolve the same identity in directory and booking, without cross-tenant leakage", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  for (const q of [
    "Jordan Marlowe",
    "Marlowe, Jordan",
    "jOrDaN   mArLoWe",
    "C1B-JORDAN",
    "2085550146",
  ])
    await directory(page, q);
  await page.goto("/schedule");
  const search = page.getByRole("combobox", { name: "Find patient", exact: true });
  for (const q of ["Jordan Marlowe", "Marlowe, Jordan", "2085550146"]) {
    await search.fill(q);
    await expect(
      page.getByRole("listbox", { name: "Patient matches", exact: true }).getByRole("option"),
    ).toHaveCount(1);
    await expect(
      page.getByRole("listbox", { name: "Patient matches", exact: true }).getByRole("option"),
    ).toContainText("C1B-JORDAN");
  }
  await page
    .getByRole("listbox", { name: "Patient matches", exact: true })
    .getByRole("option")
    .click();
  await expect(page.locator(".selected-scheduling-patient")).toContainText("C1B-JORDAN");
  await page.goto("/patients?q=Jordan%20Marlowe");
  await page.getByLabel("Practice", { exact: true }).selectOption(f.otherPractice);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Other search practice");
  await directory(page, "Jordan Marlowe", f.foreign);
  await expect(page.locator(`a[href="/patients/${f.jordan}"]`)).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("directory search resets stale pagination, clamps out-of-range pages and restores query with browser history", async ({
  page,
}) => {
  await login(page);
  await page.goto("/patients?q=Pagination");
  await expect(page.locator("tbody tr")).toHaveCount(25);
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator(".pagination")).toContainText("Page 2 · 26 records");
  await page.getByLabel("Search patients", { exact: true }).fill("Jordan Marlowe");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("link", { name: /Marlowe, Jordan$/ })).toBeVisible();
  expect(new URL(page.url()).searchParams.has("page")).toBe(false);
  await expect(page.locator(".pagination")).toContainText("Page 1 · 1 records");
  await page.goBack();
  await expect(page.getByLabel("Search patients", { exact: true })).toHaveValue("Pagination");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.goForward();
  await expect(page.getByLabel("Search patients", { exact: true })).toHaveValue("Jordan Marlowe");
  await page.goto("/patients?q=Jordan%20Marlowe&page=500");
  await expect(page.getByRole("link", { name: /Marlowe, Jordan$/ })).toBeVisible();
  await expect(page.locator(".pagination")).toContainText("Page 1 · 1 records");
  await page.goto("/patients?q=does-not-exist&page=5");
  await expect(page.getByRole("heading", { name: "No patients found", exact: true })).toBeVisible();
});
test("a newly registered patient is immediately searchable without duplicate creation; technicians retain directory-only lookup", async ({
  page,
}) => {
  await login(page);
  await page.goto("/schedule");
  await page.getByRole("combobox", { name: "Find patient", exact: true }).fill("Iris Searchborn");
  await expect(
    page.getByText("No matching patients. Check spelling or create a new record.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New patient", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New patient for scheduling" });
  await dialog.getByLabel("First name", { exact: true }).fill("Iris");
  await dialog.getByLabel("Last name", { exact: true }).fill("Searchborn");
  await dialog.getByLabel("Date of birth", { exact: true }).fill("1993-02-15");
  await dialog
    .getByLabel("I searched for an existing record and verified the caller’s identity details.")
    .check();
  await dialog.getByRole("button", { name: "Create patient and continue", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(".selected-scheduling-patient")).toContainText("Iris Searchborn");
  await page.goto("/patients?q=Iris%20Searchborn");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  const row = page.locator("tbody tr");
  const mrn = await row.locator("td").nth(1).innerText();
  const url = await row.locator("a.patient-cell").getAttribute("href");
  await page.goto("/patients?q=" + encodeURIComponent(mrn.trim()));
  await expect(page.locator("a.patient-cell")).toHaveAttribute("href", url!);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login(page, f.tech);
  await page.setViewportSize({ width: 390, height: 844 });
  await directory(page, "Jordan Marlowe");
  await page.goto("/schedule");
  await expect(page.getByRole("combobox", { name: "Find patient", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New patient", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
