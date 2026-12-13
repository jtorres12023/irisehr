import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
test.use({ actionTimeout: 10000 });
function fixture() {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/clinical-portal-fixture.ts"],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function staffLogin(p: Page, email: string) {
  await p.goto("/login");
  await p.getByLabel("Email address").fill(email);
  await p.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(p).not.toHaveURL(/login/);
}
async function patientLogin(p: Page, id: string) {
  await p.goto("/portal/login");
  await p.getByLabel("Portal access ID", { exact: true }).fill(id);
  await p.getByLabel("Portal password", { exact: true }).fill("Synthetic-Intake-2026!");
  await p.getByRole("button", { name: "Sign in to patient portal", exact: true }).click();
  await expect(p).toHaveURL(/\/portal$/);
}
async function enable(p: Page) {
  await p.goto("/settings/clinical-messaging");
  await p
    .getByRole("checkbox", { name: "Enable adult patient clinical messaging", exact: true })
    .check();
  await p
    .getByLabel("Expected response time", { exact: true })
    .fill("Synthetic practice aims to respond within two clinic business days.");
  await p
    .getByLabel("Private policy change reason", { exact: true })
    .fill("Private policy adoption reason");
  await p.getByRole("checkbox", { name: /I reviewed availability/ }).check();
  await p.getByRole("button", { name: "Save messaging policy", exact: true }).click();
  await expect(p.getByText(/Version 1 · Enabled/)).toBeVisible();
}
async function newMessage(p: Page) {
  await p.getByRole("link", { name: "Clinical messages", exact: true }).click();
  await p.getByLabel("Subject", { exact: true }).fill("Synthetic non-urgent follow-up question");
  await p
    .getByLabel("Your message", { exact: true })
    .fill("Original patient question for clinical review");
  await p
    .getByRole("checkbox", { name: /I am the adult patient, have read the current response/ })
    .check();
  await p.getByRole("button", { name: "Send clinical message", exact: true }).click();
  await expect(p).toHaveURL(/messages\?conversation=/);
  await expect(p.locator(".message-entry")).toContainText("Original patient question");
  return new URL(p.url()).searchParams.get("conversation")!;
}
test("adult clinical conversation routes privately, receives an explicit reply, resolves and reopens with preserved export evidence", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await staffLogin(page, f.doctor);
  await enable(page);
  const pc = await browser.newContext(),
    patient = await pc.newPage();
  patient.on("pageerror", (e) => errors.push(e.message));
  await patientLogin(patient, f.loginId);
  const id = await newMessage(patient),
    path = `/patients/${f.patientId}/messages?conversation=${id}`,
    tc = await browser.newContext(),
    tech = await tc.newPage();
  await staffLogin(tech, f.technician);
  await tech.goto(path);
  await expect(
    tech.getByRole("button", { name: "Preview patient reply", exact: true }),
  ).toHaveCount(0);
  await tech.getByText("Add a private staff note", { exact: true }).click();
  await tech
    .getByLabel("Private staff note", { exact: true })
    .fill("Private technician note must never reach the patient");
  await tech.getByRole("checkbox", { name: /I reviewed the current conversation/ }).check();
  await tech.getByRole("button", { name: "Save private note", exact: true }).click();
  await expect(
    tech.locator(".message-entry").filter({ hasText: "Private technician note" }),
  ).toBeVisible();
  await tech.getByText("Assign / route / set follow-up date", { exact: true }).click();
  const route = tech
    .locator("form")
    .filter({ has: tech.getByLabel("Clinical team", { exact: true }) });
  await route.getByLabel("Clinical team", { exact: true }).selectOption("TECHNICIANS");
  await route
    .getByLabel("Responsible staff member", { exact: true })
    .selectOption({ label: "Synthetic technician · TECHNICIAN" });
  await route.getByLabel("Follow-up due date (clinic date)", { exact: true }).fill("2020-01-01");
  await route
    .getByLabel("Ownership / follow-up change reason", { exact: true })
    .fill("Private handoff to technician");
  await route.getByRole("checkbox", { name: /I reviewed the current conversation/ }).check();
  await route.getByRole("button", { name: "Save ownership and follow-up", exact: true }).click();
  await expect(
    tech.locator(".message-entry").filter({ hasText: "Private handoff to technician" }),
  ).toBeVisible();
  await patient.reload();
  await expect(patient.locator("body")).not.toContainText("Private technician note");
  await expect(patient.locator("body")).not.toContainText("Private handoff");
  await page.goto("/clinical-messages?owner=OVERDUE");
  await expect(page.getByText("1 matching conversations", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: /Synthetic Problems/ }).click();
  await page
    .getByLabel("Patient-visible reply", { exact: true })
    .fill("Approved patient-facing clinical reply");
  await page.getByRole("button", { name: "Preview patient reply", exact: true }).click();
  await expect(page.getByRole("region", { name: "Patient-visible reply preview" })).toContainText(
    "Approved patient-facing clinical reply",
  );
  await page
    .getByRole("checkbox", { name: /I reviewed the conversation and approve this exact reply/ })
    .check();
  await page.getByRole("button", { name: "Publish clinical reply", exact: true }).click();
  await expect(
    page.locator(".message-entry").filter({ hasText: "Approved patient-facing clinical reply" }),
  ).toBeVisible();
  await patient.reload();
  await expect(
    patient.locator(".message-entry").filter({ hasText: "Approved patient-facing clinical reply" }),
  ).toBeVisible();
  await page.getByText("Resolve after replying", { exact: true }).click();
  await page
    .getByLabel("Private resolution reason", { exact: true })
    .fill("Private resolution after approved reply");
  const resolve = page
    .locator("form")
    .filter({ has: page.getByLabel("Private resolution reason", { exact: true }) });
  await resolve.getByRole("checkbox", { name: /I reviewed the current conversation/ }).check();
  await resolve.getByRole("button", { name: "Resolve conversation", exact: true }).click();
  await expect(page.getByText("Reopen for clinical review", { exact: true })).toBeVisible();
  await patient.reload();
  await expect(
    patient.getByRole("button", { name: "Send and reopen conversation", exact: true }),
  ).toBeVisible();
  await patient
    .getByLabel("Your message", { exact: true })
    .fill("Another non-urgent follow-up question");
  await patient
    .getByRole("checkbox", { name: /I am the adult patient, have read the current response/ })
    .check();
  await patient.getByRole("button", { name: "Send and reopen conversation", exact: true }).click();
  await expect(
    patient.locator(".message-entry").filter({ hasText: "Another non-urgent follow-up question" }),
  ).toBeVisible();
  await patient.setViewportSize({ width: 390, height: 844 });
  await patient.getByLabel("Your message", { exact: true }).scrollIntoViewIfNeeded();
  await patient.screenshot({
    path: "/tmp/iris-15c-patient-mobile.png",
    fullPage: false,
    animations: "disabled",
  });
  expect(
    await patient.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  const exported = await page.request.get(`/patients/${f.patientId}/export`);
  expect(exported.status()).toBe(200);
  const record = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await exported.body()))["record.json"]),
  );
  expect(record.clinicalConversations.threads[0].id).toBe(id);
  expect(record.clinicalConversations.events.map((e: { kind: string }) => e.kind)).toEqual([
    "OPEN",
    "NOTE",
    "ROUTE",
    "REPLY",
    "RESOLVE",
    "MESSAGE",
  ]);
  expect(record.clinicalConversations.events[0].policySnapshot.responseExpectation).toContain(
    "two clinic business days",
  );
  expect(record.clinicalConversations.events[1].body).toContain("Private technician note");
  expect(errors).toEqual([]);
  await pc.close();
  await tc.close();
});
test("stale clinical reply keeps the staff draft and does not publish over a new patient message", async ({
  page,
  browser,
}) => {
  const f = fixture();
  await staffLogin(page, f.doctor);
  await enable(page);
  const pc = await browser.newContext(),
    patient = await pc.newPage();
  await patientLogin(patient, f.loginId);
  const id = await newMessage(patient);
  await page.goto(`/patients/${f.patientId}/messages?conversation=${id}`);
  await page
    .getByLabel("Patient-visible reply", { exact: true })
    .fill("Retained draft written before another patient message");
  await page.getByRole("button", { name: "Preview patient reply", exact: true }).click();
  await page.getByText("Add a private staff note", { exact: true }).click();
  const noteForm = page
    .locator("form")
    .filter({ has: page.getByLabel("Private staff note", { exact: true }) });
  await noteForm
    .getByLabel("Private staff note", { exact: true })
    .fill("Private coordination while the clinician retains an unsent reply");
  await noteForm.getByRole("checkbox", { name: /I reviewed the current conversation/ }).check();
  await noteForm.getByRole("button", { name: "Save private note", exact: true }).click();
  await expect(
    page.locator(".message-entry").filter({ hasText: "Private coordination while" }),
  ).toBeVisible();
  await expect(page.getByLabel("Patient-visible reply", { exact: true })).toHaveValue(
    "Retained draft written before another patient message",
  );
  await page.getByRole("button", { name: "Preview patient reply", exact: true }).click();
  await patient
    .getByLabel("Your message", { exact: true })
    .fill("Additional patient context after staff opened the conversation");
  await patient
    .getByRole("checkbox", { name: /I am the adult patient, have read the current response/ })
    .check();
  await patient.getByRole("button", { name: "Send clinical message", exact: true }).click();
  await expect(
    patient.locator(".message-entry").filter({ hasText: "Additional patient context" }),
  ).toBeVisible();
  await page
    .getByRole("checkbox", { name: /I reviewed the conversation and approve this exact reply/ })
    .check();
  await page.getByRole("button", { name: "Publish clinical reply", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Conversation changed" })).toContainText(
    "Conversation changed",
  );
  await expect(page.getByLabel("Patient-visible reply", { exact: true })).toHaveValue(
    "Retained draft written before another patient message",
  );
  await patient.reload();
  await expect(patient.locator(".message-entry")).toHaveCount(2);
  await expect(patient.locator("body")).not.toContainText("Retained draft written");
  await page
    .locator("form")
    .filter({ has: page.getByLabel("Patient-visible reply", { exact: true }) })
    .getByRole("button", { name: "Refresh conversation (keep draft)", exact: true })
    .click();
  await expect(
    page.locator(".message-entry").filter({ hasText: "Additional patient context" }),
  ).toBeVisible();
  await expect(page.getByLabel("Patient-visible reply", { exact: true })).toHaveValue(
    "Retained draft written before another patient message",
  );
  await page.getByRole("button", { name: "Preview patient reply", exact: true }).click();
  await page
    .getByRole("checkbox", { name: /I reviewed the conversation and approve this exact reply/ })
    .check();
  await page.getByRole("button", { name: "Publish clinical reply", exact: true }).click();
  await expect(
    page.locator(".message-entry").filter({ hasText: "Retained draft written" }),
  ).toBeVisible();
  await pc.close();
});
test("registration cannot read clinical messages, inbox or messaging administration", async ({
  page,
}) => {
  const f = fixture();
  await staffLogin(page, f.desk);
  for (const path of [
    "/clinical-messages",
    `/patients/${f.patientId}/messages`,
    "/settings/clinical-messaging",
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Access is limited", exact: true }),
    ).toBeVisible();
  }
  await page.goto(`/patients/${f.patientId}`);
  await expect(page.getByRole("link", { name: "Clinical messages", exact: true })).toHaveCount(0);
});
