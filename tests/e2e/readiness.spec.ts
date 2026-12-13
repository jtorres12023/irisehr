import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
const identity = "Patient and encounter identity checked",
  history = "History, allergies and medications reviewed",
  measurements = "Pretest measurements saved and reviewed",
  instruments = "Instrument results reviewed or not needed";
const review = "I reviewed the current patient, saved chart, checklist and outstanding work",
  ack = "I acknowledge the unresolved preparation and open linked tasks shown above";
async function fixture(page: Page) {
  await signIn(page);
  await page.goto("/patients/new");
  const name = `Prep-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(name);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-01");
  await page.getByRole("button", { name: "Create patient record", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${name}`, exact: true })).toBeVisible();
  const patientPath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start encounter", exact: true }).click();
  await expect(page).toHaveURL(/\/encounters\//);
  return { patientPath, examPath: new URL(page.url()).pathname };
}
async function handoff(page: Page, partial = false) {
  await page.getByLabel(identity, { exact: true }).selectOption("DONE");
  if (partial) {
    await page.getByLabel(history, { exact: true }).selectOption("DEFERRED");
    await page
      .getByLabel(`${history} note`, { exact: true })
      .fill("Synthetic history review to finish with provider");
  } else
    for (const label of [history, measurements, instruments])
      await page.getByLabel(label, { exact: true }).selectOption("DONE");
  await page
    .getByLabel("Preparation / handoff reason", { exact: true })
    .fill("Synthetic preparation reviewed for assigned provider");
  await page.getByLabel(review, { exact: true }).check();
  if (partial) await page.getByLabel(ack, { exact: true }).check();
  await page.getByRole("button", { name: "Send to assigned provider", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("handoff saved");
}
test("technician sends an attributed handoff and provider explicitly accepts unresolved work without signing", async ({
  page,
  browser,
}) => {
  const f = await fixture(page),
    techContext = await browser.newContext({ baseURL: process.env.APP_ORIGIN }),
    tech = await techContext.newPage();
  await signIn(tech, "tech@iris.test");
  await tech.goto(`${f.examPath}/readiness`);
  await handoff(tech, true);
  await expect(tech.getByRole("button", { name: "Accept handoff", exact: true })).toHaveCount(0);
  await page.goto(`${f.examPath}/readiness`);
  await expect(page.getByText("Ready for provider", { exact: false })).toBeVisible();
  await expect(
    page.getByText("Synthetic history review to finish with provider", { exact: false }).first(),
  ).toBeVisible();
  await page
    .getByLabel("Preparation / handoff reason", { exact: true })
    .fill("Provider accepts documented unfinished preparation");
  await page.getByLabel(review, { exact: true }).check();
  await expect(page.getByRole("button", { name: "Accept handoff", exact: true })).toBeDisabled();
  await page.getByLabel(ack, { exact: true }).check();
  await page.getByRole("button", { name: "Accept handoff", exact: true }).click();
  await expect(page.getByText("Provider accepted", { exact: true })).toBeVisible();
  await expect(page.getByLabel(identity, { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.screenshot({
    path: ".local/readiness-desktop.png",
    fullPage: false,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.screenshot({
    path: ".local/readiness-mobile.png",
    fullPage: false,
    animations: "disabled",
  });
  const zip = await page.request.get(`${f.patientPath}/export`);
  expect(zip.ok()).toBe(true);
  const record = JSON.parse(strFromU8(unzipSync(await zip.body())["record.json"]));
  expect(record.readiness[0].state).toBe("ACCEPTED");
  expect(record.readiness[0].events).toHaveLength(2);
  await page.getByRole("link", { name: "Back to exam", exact: true }).click();
  await expect(page.locator(".badge").first()).toHaveText("draft");
  await page.getByRole("link", { name: "Visit readiness", exact: true }).click();
  await page
    .getByLabel("Preparation / handoff reason", { exact: true })
    .fill("Provider requests another preparation review");
  await page.getByRole("button", { name: "Return to preparation", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Preparation history · 3", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel(identity, { exact: true })).toBeEnabled();
  await techContext.close();
});
test("chart changes invalidate a waiting handoff and stale checklist saves preserve local edits", async ({
  page,
  context,
}) => {
  const f = await fixture(page);
  await page.goto(`${f.examPath}/readiness`);
  await handoff(page);
  const other = await context.newPage();
  await other.goto(`${f.examPath}/readiness`);
  await other
    .getByLabel(`${history} note`, { exact: true })
    .fill("Keep my unsaved preparation note");
  await page.getByRole("link", { name: "Back to exam", exact: true }).click();
  await page
    .getByLabel("Chief complaint", { exact: true })
    .fill("Synthetic updated complaint after handoff");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Visit readiness", exact: true }).click();
  await expect(page.getByText("Needs recheck", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept handoff", exact: true })).toBeDisabled();
  await other
    .getByLabel("Preparation / handoff reason", { exact: true })
    .fill("Retain stale local checklist edits");
  await other.getByRole("button", { name: "Save preparation", exact: true }).click();
  await expect(other.locator(".readiness-workspace").getByRole("alert")).toContainText("changed");
  await expect(other.getByLabel(`${history} note`, { exact: true })).toHaveValue(
    "Keep my unsaved preparation note",
  );
  other.once("dialog", (d) => d.accept());
  await other.close();
  await page
    .getByLabel("Preparation / handoff reason", { exact: true })
    .fill("Rechecked current saved chart after update");
  await page.getByLabel(review, { exact: true }).check();
  await page.getByRole("button", { name: "Send to assigned provider", exact: true }).click();
  await expect(page.getByText("Ready for provider", { exact: false })).toBeVisible();
  await signIn(page, "frontdesk@iris.test");
  await page.goto(`${f.examPath}/readiness`);
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  await expect(
    page.getByText("Synthetic preparation reviewed for assigned provider", { exact: true }),
  ).toHaveCount(0);
});
