import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
test.use({ actionTimeout: 10000 });
function fixture(mode = "") {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/recall-fixture.ts", ...(mode ? [mode] : [])],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function login(p: Page, email: string) {
  await p.goto("/login");
  await p.getByLabel("Email address").fill(email);
  await p.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(p).not.toHaveURL(/login/);
}
const detail = (p: Page, label: string) =>
  p.locator("details").filter({ has: p.locator("summary").getByText(label, { exact: true }) });
async function confirm(form: Locator) {
  await form.getByRole("checkbox", { name: /I reviewed|I confirmed/ }).check();
}
test("clinician releases a private-source recall, reception contacts and books it with complete export evidence", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.doctor);
  await page.goto(`/patients/${f.patientId}/recalls`);
  const release = detail(page, "Release a care-plan recall to scheduling");
  await release.locator("summary").click();
  await release.getByLabel("Clinical follow-up source", { exact: true }).selectOption(f.planId);
  await release.getByLabel("Scheduling label", { exact: true }).fill("Approved follow-up visit");
  await release
    .getByLabel("Review / change reason", { exact: true })
    .fill("Clinician reviewed the scheduling handoff");
  await confirm(release);
  await release.getByRole("button", { name: "Release recall to scheduling", exact: true }).click();
  await expect(page).toHaveURL(/recalls\?entry=/);
  const entry = new URL(page.url()).searchParams.get("entry")!,
    path = `/patients/${f.patientId}/recalls?entry=${entry}`,
    dc = await browser.newContext(),
    desk = await dc.newPage();
  desk.on("pageerror", (e) => errors.push(e.message));
  await login(desk, f.desk);
  await desk.goto(path);
  await expect(desk.locator("body")).not.toContainText("Private clinical source title");
  await expect(desk.locator("body")).not.toContainText("Private clinical details");
  const contact = detail(desk, "Record a manual contact attempt");
  await contact.locator("summary").click();
  await contact.getByLabel("Contact outcome", { exact: true }).selectOption("LEFT_MESSAGE");
  await contact
    .getByLabel("Contact note", { exact: true })
    .fill("Manual phone attempt recorded without booking");
  await contact.getByLabel("Next contact date", { exact: true }).fill(f.day);
  await confirm(contact);
  await contact.getByRole("button", { name: "Record contact attempt", exact: true }).click();
  await expect(desk.getByText("Contact history (1)", { exact: true })).toBeVisible();
  await desk.getByRole("link", { name: "Match an opening", exact: true }).click();
  await desk.getByLabel("Opening starts", { exact: true }).fill(f.day + "T09:00");
  await desk.getByRole("button", { name: "Find matching requests", exact: true }).click();
  await expect(
    desk.getByRole("heading", { name: "1 matching requests", exact: true }),
  ).toBeVisible();
  await desk.getByText("Review and confirm booking", { exact: true }).click();
  await desk
    .getByLabel("Booking confirmation note", { exact: true })
    .fill("Patient accepts the reviewed appointment time by phone");
  await desk.getByRole("checkbox", { name: /I confirmed the patient accepts/ }).check();
  await desk.getByRole("button", { name: "Confirm and book appointment", exact: true }).click();
  await expect(desk).toHaveURL(new RegExp(`recalls\\?entry=${entry}`));
  await expect(desk.locator(".badge").filter({ hasText: "booked" }).first()).toBeVisible();
  const exported = await page.request.get(`/patients/${f.patientId}/export`);
  expect(exported.status()).toBe(200);
  const r = JSON.parse(strFromU8(unzipSync(new Uint8Array(await exported.body()))["record.json"]));
  expect(r.recalls.revisions.map((r: { action: string }) => r.action)).toEqual(["CREATE", "BOOK"]);
  expect(r.recalls.contacts[0].outcome).toBe("LEFT_MESSAGE");
  expect(r.recalls.clinicalSources[0].snapshot.payload.description).toContain(
    "Private clinical details",
  );
  expect(r.appointments).toHaveLength(1);
  await desk.setViewportSize({ width: 390, height: 844 });
  await desk.screenshot({
    path: "/tmp/iris-16a-patient-mobile.png",
    fullPage: false,
    animations: "disabled",
  });
  expect(await desk.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(errors).toEqual([]);
  await dc.close();
});
test("reception waitlists an existing appointment and fills a cancellation by moving it earlier", async ({
  page,
}) => {
  const f = fixture("move");
  await login(page, f.desk);
  await page.goto(`/patients/${f.patientId}/recalls`);
  const add = detail(page, "Add a patient waitlist request");
  await add.locator("summary").click();
  await add.getByLabel("Existing appointment to move", { exact: true }).selectOption(f.originalId);
  await add
    .getByLabel("Review / change reason", { exact: true })
    .fill("Patient requests an earlier available appointment");
  await confirm(add);
  await add.getByRole("button", { name: "Add to waitlist", exact: true }).click();
  await expect(page).toHaveURL(/recalls\?entry=/);
  await page.getByRole("link", { name: "Match an opening", exact: true }).click();
  await page
    .getByLabel("Cancelled appointment (next 90 days)", { exact: true })
    .selectOption(f.cancellationId);
  await page.getByRole("button", { name: "Use cancellation", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "1 matching requests", exact: true }),
  ).toBeVisible();
  await page.getByText("Review and confirm booking", { exact: true }).click();
  await page
    .getByLabel("Booking confirmation note", { exact: true })
    .fill("Patient agreed to move the original appointment earlier");
  await page.getByRole("checkbox", { name: /I confirmed the patient accepts/ }).check();
  await page.getByRole("button", { name: "Confirm and move appointment", exact: true }).click();
  await expect(page).toHaveURL(/patients\/.*\/recalls\?entry=/);
  await expect(page.locator(".badge").filter({ hasText: "booked" }).first()).toBeVisible();
  const href = await page
    .getByRole("link", { name: "Review linked appointment", exact: true })
    .getAttribute("href");
  expect(href).toContain(f.originalId);
});
test("technicians read scheduling work without booking or contact mutation controls", async ({
  page,
}) => {
  const f = fixture();
  await login(page, f.technician);
  await page.goto(`/patients/${f.patientId}/recalls`);
  await expect(page.getByRole("heading", { name: "Scheduling work", exact: true })).toBeVisible();
  await expect(page.getByText("Add a patient waitlist request", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Release a care-plan recall to scheduling", { exact: true }),
  ).toHaveCount(0);
  await page.goto("/recalls/openings");
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
});
