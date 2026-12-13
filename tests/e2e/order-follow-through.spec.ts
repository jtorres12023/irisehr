import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
function fixture() {
  return JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/follow-fixture.ts"], {
      encoding: "utf8",
    })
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
function detail(p: Page, name: string) {
  return p.locator("details").filter({ has: p.locator(":scope > summary", { hasText: name }) });
}
async function open(p: Page, name: string) {
  const d = detail(p, name);
  await d.locator(":scope > summary").click();
  return d;
}
async function confirm(d: Locator) {
  await d
    .getByLabel("Reason for this record", { exact: true })
    .fill("Synthetic reviewed follow-through evidence");
  await d.getByRole("checkbox", { name: /I reviewed the patient/ }).check();
}
async function acknowledge(p: Page, f: ReturnType<typeof fixture>, task = false) {
  const d = await open(p, "Acknowledge current results");
  await d
    .getByLabel("Clinician interpretation and follow-through plan", { exact: true })
    .fill("Synthetic interpretation and reviewed patient follow-through plan");
  await d.getByRole("checkbox", { name: /All expected results/ }).check();
  await d.getByLabel("Follow-through owner", { exact: true }).selectOption(f.techId);
  await d.getByLabel("Review follow-through due date", { exact: true }).fill("2030-01-01");
  if (task) {
    await d
      .getByLabel("Patient communication decision", { exact: true })
      .selectOption("NOT_REQUIRED");
    await d
      .getByLabel("Why communication is not required", { exact: true })
      .fill("Clinician explicitly documented no additional communication required");
    await d.getByLabel("Clinical follow-up task", { exact: true }).selectOption("CREATE");
    await d
      .getByLabel("Clinical task title", { exact: true })
      .fill("Synthetic linked clinical follow-up");
    await d.getByLabel("Clinical task due date", { exact: true }).fill("2030-01-01");
  }
  await confirm(d);
  await d.getByRole("button", { name: "Record clinician acknowledgment", exact: true }).click();
  await expect(p.getByText(/Current acknowledgment ·/)).toBeVisible();
}
test("clinician inbox handoff keeps contact attempts separate from actual communication and exports evidence", async ({
  page,
  browser,
}) => {
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.doctor);
  await page.getByRole("link", { name: "Results & follow-through", exact: true }).first().click();
  await page.getByLabel("Patient name, MRN or test", { exact: true }).fill(f.mrn);
  await page.getByRole("button", { name: "Find orders", exact: true }).click();
  await expect(page.getByRole("heading", { name: "1 matching orders", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Synthetic Problems", exact: true }).click();
  await acknowledge(page, f);
  await page.screenshot({ path: "/tmp/order-review-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/order-review-mobile.png", fullPage: true });
  const c = await browser.newContext(),
    tech = await c.newPage();
  await login(tech, f.technician);
  await tech.goto(`/orders?scope=MINE&q=${f.mrn}`);
  await expect(tech.getByRole("heading", { name: "1 matching orders", exact: true })).toBeVisible();
  await tech.getByRole("link", { name: "Synthetic Problems", exact: true }).click();
  let d = await open(tech, "Record patient communication or attempt");
  await d
    .getByLabel("Contact summary", { exact: true })
    .fill("Synthetic no answer; no results communicated");
  await d.getByLabel("Next contact due date", { exact: true }).fill("2030-01-02");
  await confirm(d);
  await d.getByRole("button", { name: "Record actual contact evidence", exact: true }).click();
  await expect(tech.getByText(/Latest current-review contact: no answer/)).toBeVisible();
  await expect(
    tech.locator(".badge").filter({ hasText: /Patient \/ clinical follow-through/ }),
  ).toBeVisible();
  d = await open(tech, "Record patient communication or attempt");
  await d.getByLabel("Actual contact outcome", { exact: true }).selectOption("REACHED");
  await d.getByLabel("Recipient / representative", { exact: true }).fill("Synthetic patient");
  await d
    .getByLabel("Contact summary", { exact: true })
    .fill("Synthetic reviewed results and plan communicated to patient");
  await d.getByRole("checkbox", { name: /I confirmed that the reviewed results/ }).check();
  await confirm(d);
  await d.getByRole("button", { name: "Record actual contact evidence", exact: true }).click();
  await expect(
    tech.locator(".badge").filter({ hasText: /^Follow-through complete$/ }),
  ).toBeVisible();
  await tech.goto(`/orders?scope=MINE&q=${f.mrn}`);
  await expect(tech.getByRole("heading", { name: "0 matching orders", exact: true })).toBeVisible();
  await c.close();
  const response = await page.request.get(`/patients/${f.patientId}/export`);
  expect(response.status()).toBe(200);
  const record = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await response.body()))["record.json"]),
  );
  expect(record.clinicalOrders.followThrough.map((e: { kind: string }) => e.kind)).toEqual([
    "REVIEW",
    "CONTACT",
    "CONTACT",
  ]);
  expect(record.clinicalOrders.followThroughState[0].stage).toBe("COMPLETE");
  expect(record.clinicalOrders.results[0].text).toBe("Original manually entered result evidence");
  expect(errors).toEqual([]);
});
test("explicit clinical tasks remain independent and reviewed follow-through waits for task completion", async ({
  page,
}) => {
  const f = fixture();
  await login(page, f.doctor);
  const orderUrl = `/patients/${f.patientId}/orders?order=${f.orderId}`;
  await page.goto(orderUrl);
  await acknowledge(page, f, true);
  await expect(
    page.locator(".badge").filter({ hasText: /Patient \/ clinical follow-through/ }),
  ).toBeVisible();
  await page
    .getByRole("link", {
      name: "Clinical follow-up task: Synthetic linked clinical follow-up",
      exact: true,
    })
    .click();
  await page.getByLabel("Status", { exact: true }).selectOption("COMPLETED");
  await page
    .getByLabel("Reason for change", { exact: true })
    .fill("Synthetic independent clinical task completed");
  await page.getByRole("button", { name: "Save task changes", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Task saved");
  await page.goto(orderUrl);
  await expect(
    page.locator(".badge").filter({ hasText: /^Follow-through complete$/ }),
  ).toBeVisible();
  await expect(page.getByText(/not required · Clinician explicitly/)).toBeVisible();
  const history = await open(page, "Review and communication history");
  await expect(history.getByText(/review · version 1/)).toBeVisible();
});
test("changed receipts keep stale review drafts and clinical permissions restrict acknowledgment and inbox access", async ({
  page,
  browser,
}) => {
  const f = fixture();
  await login(page, f.doctor);
  const url = `/patients/${f.patientId}/orders?order=${f.orderId}`;
  await page.goto(url);
  const d = await open(page, "Acknowledge current results");
  await d
    .getByLabel("Clinician interpretation and follow-through plan", { exact: true })
    .fill("Retain this stale clinician review draft");
  await d.getByRole("checkbox", { name: /All expected results/ }).check();
  await confirm(d);
  const c = await browser.newContext(),
    tech = await c.newPage();
  await login(tech, f.technician);
  await tech.goto(url);
  await expect(tech.getByText("Acknowledge current results", { exact: true })).toHaveCount(0);
  const r = await open(tech, "Record a manual result");
  await r.getByLabel("Result title", { exact: true }).fill("Synthetic additional receipt");
  await r.getByLabel("Result source", { exact: true }).fill("Synthetic outside source");
  await r.getByLabel("Original result text", { exact: true }).fill("New original result content");
  await confirm(r);
  await r.getByRole("button", { name: "Record result receipt", exact: true }).click();
  await expect(
    tech.getByRole("article", { name: "Result Synthetic additional receipt", exact: true }),
  ).toBeVisible();
  await d.getByRole("button", { name: "Record clinician acknowledgment", exact: true }).click();
  await expect(d.getByRole("alert")).toContainText("changed");
  await expect(
    d.getByLabel("Clinician interpretation and follow-through plan", { exact: true }),
  ).toHaveValue("Retain this stale clinician review draft");
  await c.close();
  const dc = await browser.newContext(),
    desk = await dc.newPage();
  await login(desk, f.desk);
  await desk.goto("/orders");
  await expect(desk.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  await dc.close();
});
