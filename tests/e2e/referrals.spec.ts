import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument } from "pdf-lib";
function fixture(mode = "") {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/referral-fixture.ts", ...(mode ? [mode] : [])],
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
function detail(p: Page, name: string) {
  return p.locator("details").filter({ has: p.locator(":scope > summary", { hasText: name }) });
}
async function open(p: Page, name: string) {
  const d = detail(p, name);
  if ((await d.getAttribute("open")) === null) await d.locator(":scope > summary").click();
  return d;
}
async function confirm(d: Locator) {
  await d
    .getByLabel("Reason for this record", { exact: true })
    .fill("Synthetic reviewed referral evidence");
  await d.getByRole("checkbox", { name: /I reviewed the patient/ }).check();
}
async function prepare(p: Page, f: ReturnType<typeof fixture>) {
  const d = await open(p, "Prepare a manual outgoing packet");
  await d.locator(`input[name=documentIds][value="${f.documentId}"]`).check();
  await d.locator(`input[name=encounterIds][value="${f.encounterId}"]`).check();
  await confirm(d);
  await d.getByRole("button", { name: "Prepare packet without sending", exact: true }).click();
  await expect(
    p.getByRole("link", { name: "Download prepared packet", exact: true }),
  ).toBeVisible();
}
test("clinician creates an exam-linked referral, prepares selected originals, tracks manual dispatch and closes reviewed outside response", async ({
  page,
}) => {
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.doctor);
  await page.goto(`/encounters/${f.encounterId}`);
  await page.getByRole("link", { name: "New referral", exact: true }).click();
  const form = page.locator("#new-referral");
  await expect(form.getByLabel("Referral exam context", { exact: true })).toHaveValue(
    f.encounterId,
  );
  await form.getByLabel("Referral catalog definition", { exact: true }).selectOption(f.catalogId);
  await form.getByLabel("Referral eye", { exact: true }).selectOption("OU");
  await form.getByLabel("Expected outside response date", { exact: true }).fill("2030-01-01");
  await form
    .getByLabel("Destination clinician / organization", { exact: true })
    .fill("Synthetic specialist clinic");
  await form.getByLabel("Destination specialty", { exact: true }).fill("Synthetic specialty");
  await form.getByLabel("Destination fax", { exact: true }).fill("555-0199");
  await form
    .getByLabel("Clinical referral purpose", { exact: true })
    .fill("Synthetic outside consultation request");
  await form
    .getByLabel("Requested outside records", { exact: true })
    .fill("Return findings and recommendations");
  await confirm(form);
  await form.getByRole("button", { name: "Create reviewed referral", exact: true }).click();
  await expect(page).toHaveURL(/\/referrals\?referral=[a-z0-9]+$/);
  const referralUrl = page.url(),
    id = new URL(referralUrl).searchParams.get("referral")!;
  await prepare(page, f);
  const packetUrl = await page
      .getByRole("link", { name: "Download prepared packet", exact: true })
      .getAttribute("href"),
    packet = await page.request.get(packetUrl!);
  expect(packet.status()).toBe(200);
  expect(packet.headers()["cache-control"]).toContain("no-store");
  const files = unzipSync(new Uint8Array(await packet.body())),
    manifest = JSON.parse(strFromU8(files["manifest.json"]));
  expect(manifest.documents.map((d: { id: string }) => d.id)).toEqual([f.documentId]);
  expect(manifest.encounters[0].id).toBe(f.encounterId);
  expect((await PDFDocument.load(files["cover.pdf"])).getPageCount()).toBeGreaterThan(0);
  await expect(page.locator(".badge").filter({ hasText: /dispatch unconfirmed/ })).toBeVisible();
  const send = await open(page, "Record actual manual dispatch");
  await send
    .getByLabel("Actual recipient / destination contact", { exact: true })
    .fill("Synthetic specialist referral desk");
  await send
    .getByLabel("Dispatch reference / evidence", { exact: true })
    .fill("Synthetic confirmed fax log reference");
  await send.getByRole("checkbox", { name: /I confirmed the selected packet/ }).check();
  await confirm(send);
  await send.getByRole("button", { name: "Record confirmed manual dispatch", exact: true }).click();
  await expect(
    page.locator(".badge").filter({ hasText: /^Awaiting outside response$/ }),
  ).toBeVisible();
  await page.screenshot({ path: "/tmp/referral-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const mobileHistory = await open(page, "Packet, dispatch and closure history");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/referral-mobile.png", fullPage: true });
  await mobileHistory.locator(":scope > summary").click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "Record outside response and review", exact: true }).click();
  const received = await open(page, "Record a manual result");
  await received
    .getByLabel("Result title", { exact: true })
    .fill("Synthetic outside specialist response");
  await received.getByLabel("Result source", { exact: true }).fill("Synthetic specialist office");
  await received
    .getByLabel("Original result text", { exact: true })
    .fill("Original outside findings retained");
  await received
    .getByLabel("Clean clinical document (optional)", { exact: true })
    .selectOption(f.responseDocumentId);
  await confirm(received);
  await received.getByRole("button", { name: "Record result receipt", exact: true }).click();
  await expect(
    page.getByRole("article", {
      name: "Result Synthetic outside specialist response",
      exact: true,
    }),
  ).toBeVisible();
  const review = await open(page, "Acknowledge current results");
  await review
    .getByLabel("Clinician interpretation and follow-through plan", { exact: true })
    .fill("Clinician reviewed outside findings and completed follow-through plan");
  await review.getByRole("checkbox", { name: /All expected results/ }).check();
  await review
    .getByLabel("Patient communication decision", { exact: true })
    .selectOption("NOT_REQUIRED");
  await review
    .getByLabel("Why communication is not required", { exact: true })
    .fill("Synthetic explained clinician decision");
  await confirm(review);
  await review
    .getByRole("button", { name: "Record clinician acknowledgment", exact: true })
    .click();
  await expect(page.getByText(/Current acknowledgment ·/)).toBeVisible();
  await page.goto(referralUrl);
  await expect(
    page.locator(".badge").filter({ hasText: /^Ready for clinician closure$/ }),
  ).toBeVisible();
  const close = await open(page, "Clinician closure");
  await close
    .getByLabel("Referral closure explanation", { exact: true })
    .fill("Current outside response and follow-through complete");
  await confirm(close);
  await close
    .getByRole("button", { name: "Close referral with retained evidence", exact: true })
    .click();
  await expect(page.locator(".badge").filter({ hasText: /^Closed$/ })).toBeVisible();
  const exported = await page.request.get(`/patients/${f.patientId}/export`);
  expect(exported.status()).toBe(200);
  const record = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await exported.body()))["record.json"]),
  );
  expect(record.referrals.referrals[0].id).toBe(id);
  expect(record.referrals.events.map((e: { kind: string }) => e.kind)).toEqual([
    "CREATED",
    "PACKET_PREPARED",
    "DISPATCH_RECORDED",
    "CLOSED",
  ]);
  expect(record.referrals.packets[0]).not.toHaveProperty("bytes");
  expect(record.clinicalOrders.results[0].documentId).toBe(f.responseDocumentId);
  expect(errors).toEqual([]);
});
test("technicians prepare packets while closure and dispatch corrections remain clinician-only and front desk stays restricted", async ({
  page,
  browser,
}) => {
  const f = fixture("existing"),
    url = `/patients/${f.patientId}/referrals?referral=${f.referralId}`;
  await login(page, f.technician);
  await page.goto(url);
  await expect(page.getByText("Clinician closure", { exact: true })).toHaveCount(0);
  await prepare(page, f);
  const send = await open(page, "Record actual manual dispatch");
  await send
    .getByLabel("Actual recipient / destination contact", { exact: true })
    .fill("Synthetic specialist desk");
  await send
    .getByLabel("Dispatch reference / evidence", { exact: true })
    .fill("Synthetic manual handoff record");
  await send.getByRole("checkbox", { name: /I confirmed the selected packet/ }).check();
  await confirm(send);
  await send.getByRole("button", { name: "Record confirmed manual dispatch", exact: true }).click();
  await expect(
    page.locator(".badge").filter({ hasText: /^Awaiting outside response$/ }),
  ).toBeVisible();
  const c = await browser.newContext(),
    doctor = await c.newPage();
  await login(doctor, f.doctor);
  await doctor.goto(url);
  await open(doctor, "Packet, dispatch and closure history");
  const correction = await open(doctor, "Mark this dispatch entered in error");
  await correction
    .getByLabel("Dispatch correction explanation", { exact: true })
    .fill("Synthetic wrong fax reference recorded");
  await confirm(correction);
  await correction
    .getByRole("button", { name: "Retain dispatch and mark entered in error", exact: true })
    .click();
  await expect(doctor.locator(".badge").filter({ hasText: /dispatch unconfirmed/ })).toBeVisible();
  await open(doctor, "Packet, dispatch and closure history");
  await expect(
    doctor.getByText("Dispatch entered in error — original retained", { exact: true }),
  ).toBeVisible();
  await c.close();
  const dc = await browser.newContext(),
    desk = await dc.newPage();
  await login(desk, f.desk);
  await desk.goto("/referrals");
  await expect(desk.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  await dc.close();
});
test("competing packet preparation retains stale dispatch drafts and missing outside responses remain searchable", async ({
  page,
  browser,
}) => {
  const f = fixture("existing"),
    url = `/patients/${f.patientId}/referrals?referral=${f.referralId}`;
  await login(page, f.technician);
  await page.goto(url);
  await prepare(page, f);
  const draft = await open(page, "Record actual manual dispatch");
  await draft
    .getByLabel("Actual recipient / destination contact", { exact: true })
    .fill("Retain this actual recipient");
  await draft
    .getByLabel("Dispatch reference / evidence", { exact: true })
    .fill("Retain this dispatch review draft");
  await draft.getByRole("checkbox", { name: /I confirmed the selected packet/ }).check();
  await confirm(draft);
  const c = await browser.newContext(),
    doctor = await c.newPage();
  await login(doctor, f.doctor);
  await doctor.goto(url);
  await prepare(doctor, f);
  await draft
    .getByRole("button", { name: "Record confirmed manual dispatch", exact: true })
    .click();
  await expect(draft.getByRole("alert")).toContainText("changed");
  await expect(draft.getByLabel("Dispatch reference / evidence", { exact: true })).toHaveValue(
    "Retain this dispatch review draft",
  );
  await doctor.goto(`/referrals?q=${f.mrn}`);
  await expect(
    doctor.getByRole("heading", { name: "1 matching referrals", exact: true }),
  ).toBeVisible();
  await expect(
    doctor.getByRole("cell", { name: "Packet prepared — dispatch unconfirmed", exact: true }),
  ).toBeVisible();
  await c.close();
});
