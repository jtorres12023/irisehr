import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(args: string[] = []) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/measurements-fixture.ts", ...args],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function login(page: Page, email: string, id: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
  await page.goto(`/patients/${id}`);
}
const panel = (p: Page) => p.getByRole("tabpanel", { name: "Measurements", exact: true });
async function open(p: Page) {
  await p.getByRole("tab", { name: "Measurements", exact: true }).click();
  await expect(
    panel(p).getByRole("heading", { name: "Longitudinal measurements", exact: true }),
  ).toBeVisible();
  await expect(panel(p).getByLabel("Measurement", { exact: true })).toBeVisible();
  await panel(p).getByText("More comparison filters", { exact: true }).click();
}
test("clinical staff filter source-linked trends, compare compatible observations and export complete measurement evidence", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = fixture();
  await login(page, f.doctor, f.patientId);
  await open(page);
  await panel(page).getByRole("combobox", { name: "Eye", exact: true }).selectOption("OD");
  await panel(page)
    .getByRole("combobox", { name: "Recorded method/source", exact: true })
    .selectOption({ label: "Goldmann" });
  await expect(panel(page)).toContainText("2 source observations");
  const choices = panel(page).locator("tbody input[type=checkbox]");
  await choices.nth(0).check();
  await choices.nth(1).check();
  await expect(panel(page).getByRole("status")).toContainText("Numeric difference: -2 mmHg");
  await expect(panel(page).locator("svg a")).toHaveCount(2);
  const source = await panel(page)
    .getByRole("link", { name: "Open source encounter", exact: true })
    .first()
    .getAttribute("href");
  expect(source).toMatch(/^\/encounters\//);
  const href = await panel(page)
      .getByRole("link", { name: "Export filtered measurement CSV", exact: true })
      .getAttribute("href"),
    csv = await page.request.get(href!);
  expect(csv.ok()).toBe(true);
  expect((await csv.text()).split("\r\n")).toHaveLength(4);
  await panel(page).getByLabel("From clinic date", { exact: true }).fill("2026-02-01");
  await panel(page).getByLabel("Through clinic date", { exact: true }).fill("2026-01-01");
  await expect(panel(page).getByRole("alert")).toContainText("through date");
  await panel(page).getByLabel("From clinic date", { exact: true }).fill("");
  await panel(page).getByLabel("Through clinic date", { exact: true }).fill("");
  await panel(page)
    .getByRole("combobox", { name: "Measurement", exact: true })
    .selectOption("vaDistance");
  await expect(panel(page)).toContainText("No comparable numeric observations");
  await expect(panel(page)).toContainText("20/25 Snellen");
  const archive = await page.request.get(`/patients/${f.patientId}/export`);
  expect(archive.ok()).toBe(true);
  const files = unzipSync(await archive.body()),
    evidence = JSON.parse(strFromU8(files["measurement-observations.json"]));
  expect(evidence.schemaVersion).toBe(1);
  expect(evidence.observations.some((r: any) => r.rawValue === "14" && r.state === "SIGNED")).toBe(
    true,
  );
  await panel(page).getByRole("combobox", { name: "Measurement", exact: true }).selectOption("iop");
  await panel(page)
    .getByRole("combobox", { name: "Recorded method/source", exact: true })
    .selectOption({ label: "Goldmann" });
  await panel(page).getByText("More comparison filters", { exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await panel(page)
      .locator(".measurement-workspace")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await panel(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/measurement-trends-mobile.png", fullPage: false });
  expect(errors).toEqual([]);
});
test("draft inclusion is explicit, changed source exports require refresh, and non-clinical access is denied", async ({
  browser,
}) => {
  const f = fixture(),
    tc = await browser.newContext(),
    dc = await browser.newContext(),
    tech = await tc.newPage(),
    desk = await dc.newPage();
  try {
    await login(tech, f.technician, f.patientId);
    await open(tech);
    await panel(tech).getByRole("combobox", { name: "Eye", exact: true }).selectOption("OD");
    await panel(tech)
      .getByRole("combobox", { name: "Recorded method/source", exact: true })
      .selectOption({ label: "Goldmann" });
    await expect(panel(tech)).toContainText("2 source observations");
    const oldHref = await panel(tech)
      .getByRole("link", { name: "Export filtered measurement CSV", exact: true })
      .getAttribute("href");
    fixture(["change", f.draftId]);
    expect((await tech.request.get(oldHref!)).status()).toBe(409);
    await panel(tech)
      .getByRole("button", { name: "Refresh measurement sources", exact: true })
      .click();
    await expect(panel(tech).getByLabel("Measurement", { exact: true })).toBeVisible();
    await panel(tech)
      .getByRole("checkbox", { name: "Include provisional draft measurements", exact: true })
      .check();
    await panel(tech)
      .getByRole("combobox", { name: "Recorded method/source", exact: true })
      .selectOption({ label: "Goldmann" });
    await expect(panel(tech)).toContainText("3 source observations");
    await expect(panel(tech)).toContainText("provisional draft");
    await login(desk, f.desk, f.patientId);
    await expect(desk.getByRole("tab", { name: "Measurements", exact: true })).toHaveCount(0);
    expect((await desk.request.get(`/api/patients/${f.patientId}/measurements`)).status()).toBe(
      403,
    );
  } finally {
    await tc.close();
    await dc.close();
  }
});
