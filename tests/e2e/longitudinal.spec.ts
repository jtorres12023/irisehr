import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture(seed = false) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/longitudinal-fixture.ts", ...(seed ? ["seed"] : [])],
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
  await page.getByRole("tab", { name: "Medications & care", exact: true }).click();
}
const panel = (page: Page) =>
  page.getByRole("tabpanel", { name: "Medications & care", exact: true });
async function review(page: Page) {
  await panel(page)
    .getByLabel("Clinical review reason", { exact: true })
    .fill("Synthetic clinician reviewed medication and follow-up evidence");
  await panel(page)
    .getByRole("checkbox", {
      name: "I reviewed the clinical evidence and any explicit linked-work changes",
      exact: true,
    })
    .check();
}
test("clinician records/reconciles medication, explicitly creates follow-up work and synchronizes its completed plan", async ({
  page,
}) => {
  const clientErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") clientErrors.push(m.text());
  });
  page.on("pageerror", (e) => clientErrors.push(e.message));
  const f = fixture();
  await login(page, f.doctor, f.patientId);
  await expect(panel(page).getByRole("status")).toContainText("not yet reconciled");
  await panel(page).getByRole("button", { name: "Add medication history", exact: true }).click();
  await panel(page).getByLabel("Medication name", { exact: true }).fill("Synthetic medication");
  await review(page);
  await panel(page).getByRole("button", { name: "Save clinical entry", exact: true }).click();
  await expect(
    panel(page).getByRole("heading", { name: "Synthetic medication", exact: true }),
  ).toBeVisible();
  await panel(page).getByRole("button", { name: "Reconcile medications", exact: true }).click();
  await panel(page)
    .getByRole("checkbox", {
      name: "I reviewed the original narrative alongside the structured list",
      exact: true,
    })
    .check();
  await review(page);
  await panel(page)
    .getByRole("button", { name: "Record medication reconciliation", exact: true })
    .click();
  await expect(panel(page).getByRole("status")).toContainText("reconciled");
  await panel(page).getByRole("button", { name: "Add care plan", exact: true }).click();
  await panel(page)
    .getByRole("combobox", { name: "Clinical source", exact: true })
    .selectOption(f.encounterId + ":PLAN");
  await panel(page).getByLabel("Care-plan title", { exact: true }).fill("Synthetic follow-up plan");
  await panel(page)
    .getByLabel("Care-plan details", { exact: true })
    .fill("Clinician selected follow-up and reviewed ownership");
  await panel(page)
    .getByLabel("Follow-up clinic date (optional without work)", { exact: true })
    .fill("2026-12-15");
  await panel(page)
    .getByRole("combobox", { name: "Linked-work action", exact: true })
    .selectOption("CREATE");
  await panel(page)
    .getByRole("combobox", { name: "Follow-up owner", exact: true })
    .selectOption(f.technicianId);
  await review(page);
  await panel(page).getByRole("button", { name: "Save clinical entry", exact: true }).click();
  await expect(
    panel(page).getByRole("heading", { name: "Synthetic follow-up plan", exact: true }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole("link", { name: "Linked clinical task", exact: true }),
  ).toBeVisible();
  await panel(page).getByRole("button", { name: "Revise care plan", exact: true }).click();
  await panel(page)
    .getByRole("combobox", { name: "Clinical entry status", exact: true })
    .selectOption("COMPLETED");
  await panel(page)
    .getByRole("combobox", { name: "Linked-work action", exact: true })
    .selectOption("SYNC");
  await panel(page)
    .getByRole("combobox", { name: "Work status", exact: true })
    .selectOption("COMPLETED");
  await review(page);
  await panel(page).getByRole("button", { name: "Save clinical revision", exact: true }).click();
  await expect(
    panel(page).getByRole("heading", { name: "Care plans · 0 active", exact: true }),
  ).toBeVisible();
  const r = await page.request.get(`/patients/${f.patientId}/export`);
  expect(r.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await r.body())["record.json"]));
  expect(record.schemaVersion).toBe(7);
  expect(record.medicationsCare.reconciliations).toHaveLength(1);
  expect(record.medicationsCare.plans[0].payload.status).toBe("COMPLETED");
  expect(record.medicationsCare.tasks[0].status).toBe("COMPLETED");
  expect(record.medicationsCare.revisions).toHaveLength(3);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await panel(page)
      .locator(".problem-workspace")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await panel(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/medications-care-mobile.png", fullPage: false });
  expect(clientErrors).toEqual([]);
});
test("conflicting clinical edits retain drafts and technicians have read-only medication/care-plan access", async ({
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
      await panel(p).getByRole("button", { name: "Revise medication", exact: true }).click();
    await panel(a).getByLabel("Medication notes", { exact: true }).fill("First accepted revision");
    await review(a);
    await panel(a).getByRole("button", { name: "Save clinical revision", exact: true }).click();
    await panel(b)
      .getByLabel("Medication notes", { exact: true })
      .fill("Keep this conflicting draft");
    await review(b);
    await panel(b).getByRole("button", { name: "Save clinical revision", exact: true }).click();
    await expect(panel(b).getByRole("alert")).toContainText("changed");
    await expect(panel(b).getByLabel("Medication notes", { exact: true })).toHaveValue(
      "Keep this conflicting draft",
    );
    b.once("dialog", (d) => d.dismiss());
    await panel(b).getByRole("button", { name: "Add care plan", exact: true }).click();
    await expect(panel(b).getByLabel("Medication notes", { exact: true })).toHaveValue(
      "Keep this conflicting draft",
    );
    await login(tech, f.technician, f.patientId);
    await expect(
      panel(tech).getByRole("heading", { name: "Synthetic medication", exact: true }),
    ).toBeVisible();
    await expect(
      panel(tech).getByRole("button", {
        name: /Add medication|Reconcile medications|Add care plan|Revise medication/,
      }),
    ).toHaveCount(0);
  } finally {
    await ac.close();
    await bc.close();
    await tc.close();
  }
});
