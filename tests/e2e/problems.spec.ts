import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(seed = false) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/problem-fixture.ts", ...(seed ? ["seed"] : [])],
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
  await page.getByRole("tab", { name: /^Problems/ }).click();
}
const panel = (page: Page) => page.getByRole("tabpanel", { name: /^Problems/ });
const form = (page: Page, button: string) =>
  panel(page)
    .locator("form")
    .filter({ has: page.getByRole("button", { name: button, exact: true }) });
async function review(f: ReturnType<Page["locator"]>) {
  await f
    .getByLabel("Change reason", { exact: true })
    .fill("Synthetic clinician reviewed persistent problem");
  await f
    .getByRole("checkbox", {
      name: "I reviewed this problem, laterality, status and source",
      exact: true,
    })
    .check();
}
test("clinician promotes a signed assessment, resolves it and preserves problem history in the record export", async ({
  page,
}) => {
  const f = fixture();
  await login(page, f.doctor, f.patientId);
  await expect(panel(page)).toContainText("Problem list not yet reviewed");
  await panel(page).getByText("Add a persistent problem", { exact: true }).click();
  const add = form(page, "Add problem");
  await add
    .getByRole("combobox", { name: "Problem source", exact: true })
    .selectOption(f.encounterId + ":ASSESSMENT");
  await expect(add).toContainText("Synthetic bilateral dry eye assessment");
  await add.getByLabel("Problem description", { exact: true }).fill("Synthetic dry eye");
  await add.getByRole("combobox", { name: "Laterality", exact: true }).selectOption("OU");
  await add
    .getByRole("combobox", { name: "Clinical verification", exact: true })
    .selectOption("CONFIRMED");
  await review(add);
  await add.getByRole("button", { name: "Add problem", exact: true }).click();
  await expect(
    panel(page).getByRole("heading", { name: "Synthetic dry eye", exact: true }),
  ).toBeVisible();
  await panel(page).getByRole("button", { name: "Revise Synthetic dry eye", exact: true }).click();
  const edit = form(page, "Save problem revision");
  await edit
    .getByRole("combobox", { name: "Problem status", exact: true })
    .selectOption("RESOLVED");
  await edit.getByLabel("Resolution date (optional)", { exact: true }).fill("2020-01-02");
  await review(edit);
  await edit.getByRole("button", { name: "Save problem revision", exact: true }).click();
  await expect(
    panel(page).getByRole("heading", { name: "Active problems · 0", exact: true }),
  ).toBeVisible();
  await panel(page).getByText("Record problem-list review", { exact: true }).click();
  const list = form(page, "Record list review");
  await list
    .getByRole("combobox", { name: "List review outcome", exact: true })
    .selectOption("NO_ACTIVE_PROBLEMS");
  await list
    .getByLabel("Review reason", { exact: true })
    .fill("Synthetic reconciliation confirms no active entries");
  await list
    .getByRole("checkbox", { name: "I reconciled the current problem list", exact: true })
    .check();
  await list.getByRole("button", { name: "Record list review", exact: true }).click();
  await expect(panel(page).getByRole("status")).toContainText("Reviewed · no active problems");
  const exported = await page.request.get(`/patients/${f.patientId}/export`);
  expect(exported.ok()).toBe(true);
  const files = unzipSync(await exported.body()),
    record = JSON.parse(strFromU8(files["record.json"]));
  expect(record.schemaVersion).toBe(7);
  expect(record.persistentProblems.revisions).toHaveLength(2);
  expect(record.persistentProblems.current[0].sourceSnapshot.text).toContain("bilateral dry eye");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await panel(page)
      .locator(".problem-workspace")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await panel(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/patient-problems-mobile.png", fullPage: false });
});
test("stale revisions retain drafts and technicians receive read-only problem access", async ({
  browser,
}) => {
  const f = fixture(true),
    ac = await browser.newContext(),
    bc = await browser.newContext(),
    tc = await browser.newContext(),
    a = await ac.newPage(),
    b = await bc.newPage(),
    tech = await tc.newPage();
  try {
    await login(a, f.doctor, f.patientId);
    await login(b, f.doctor, f.patientId);
    for (const p of [a, b])
      await panel(p).getByRole("button", { name: "Revise Synthetic dry eye", exact: true }).click();
    const af = form(a, "Save problem revision"),
      bf = form(b, "Save problem revision");
    await af.getByLabel("Problem notes", { exact: true }).fill("First accepted review");
    await review(af);
    await af.getByRole("button", { name: "Save problem revision", exact: true }).click();
    await bf.getByLabel("Problem notes", { exact: true }).fill("Keep my stale draft");
    await review(bf);
    await bf.getByRole("button", { name: "Save problem revision", exact: true }).click();
    await expect(panel(b).getByRole("alert")).toContainText("changed");
    await expect(bf.getByLabel("Problem notes", { exact: true })).toHaveValue(
      "Keep my stale draft",
    );
    b.once("dialog", (d) => d.dismiss());
    await b.getByRole("link", { name: "Patient work queue", exact: true }).click();
    await expect(b).toHaveURL(new RegExp(`/patients/${f.patientId}`));
    await login(tech, f.technician, f.patientId);
    await expect(
      panel(tech).getByRole("heading", { name: "Synthetic dry eye", exact: true }),
    ).toBeVisible();
    await expect(
      panel(tech).getByRole("button", { name: /Revise|Add problem|Record list review/ }),
    ).toHaveCount(0);
  } finally {
    await ac.close();
    await bc.close();
    await tc.close();
  }
});
