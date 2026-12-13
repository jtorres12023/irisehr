import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument } from "pdf-lib";
type Row = {
  id: string;
  patientId: string;
  status?: string;
  kind?: string;
  mrn?: string;
  firstName?: string;
  lastName?: string;
};
let f: {
  accounts: Record<string, string>;
  practice: string;
  river: string;
  boise: string;
  alex: string;
  emma: string;
  mia: string;
  nora: string;
  anchor: string;
  catalog: { firstItem: string; trialItem: string; pending: string };
  clinical: { signed: string; draft: string };
  operations: {
    optical: { patient: string; id: string; state: string }[];
    reports: { id: string; title: string; owner: string }[];
    timeExport: string;
    time: { employee: string; sheetId: string }[];
  };
  review: {
    patients: Row[];
    encounters: Row[];
    prescriptions: Row[];
    invoices: Row[];
    statements: Row[];
    claims: Row[];
    remittances: Row[];
    orders: Row[];
    referrals: Row[];
    valuations: Row[];
    periods: Row[];
    periodEvents: Row[];
    signedHashes: { id: string; sha256: string }[];
    portal: { patientId: string; loginId: string }[];
  };
};
const observed: { role: string; path: string; viewport: string; status: number }[] = [];
test.beforeAll(() => {
  test.setTimeout(300000);
  f = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/demo-foundation-fixture.ts", "--acceptance"],
      { env: process.env, encoding: "utf8", timeout: 290000 },
    ),
  );
});
test.afterAll(async () => {
  await mkdir(".local/e2e/review", { recursive: true, mode: 0o700 });
  await writeFile(
    ".local/e2e/review/acceptance-surfaces.json",
    JSON.stringify({ observed, surfaces: observed.length }, null, 2),
    { mode: 0o600 },
  );
});
async function login(page: Page, who: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(f.accounts[who]);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  if (
    who === "alex-morgan" &&
    (await page.getByLabel("Practice", { exact: true }).inputValue()) !== f.practice
  ) {
    await page.getByLabel("Practice", { exact: true }).selectOption(f.practice);
    await page.getByRole("button", { name: "Switch practice", exact: true }).click();
    await expect(page.locator(".breadcrumb")).toContainText("Meadow Vision");
  }
}
async function scan(page: Page, role: string, paths: string[], mobile = false) {
  const errors: string[] = [];
  const listener = (e: Error) => errors.push(e.message);
  page.on("pageerror", listener);
  try {
    for (const path of paths) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBeLessThan(400);
      await expect(page.locator("main").first(), path).toBeVisible();
      const text = await page.locator("main").first().innerText();
      expect(text, path).not.toMatch(
        /\b(?:Synthetic Patient \d+|Test Patient \d+|Example Item \d+|TODO PLACEHOLDER|Fixture Practice)\b/i,
      );
      expect(text, path).not.toMatch(
        /Application error: a (?:server|client)-side exception|Internal Server Error/,
      );
      expect(text, path).not.toContain("Your practice role does not include this workspace.");
      if (mobile)
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          path + " horizontal overflow",
        ).toBe(false);
      observed.push({
        role,
        path,
        viewport: mobile ? "390px" : "desktop",
        status: response!.status(),
      });
    }
    expect(errors).toEqual([]);
  } finally {
    page.off("pageerror", listener);
  }
}
test("reception workday, all calendar views, matching, insurance, collections and dispensing", async ({
  page,
}) => {
  test.setTimeout(180000);
  await login(page, "taylor-reed");
  await scan(page, "reception", [
    "/",
    "/demo",
    "/patients",
    "/patients?q=Emma",
    "/patients/new",
    ...["day", "week", "month", "quarter", "year"].map(
      (view) => `/schedule?date=${f.anchor}&view=${view}`,
    ),
    "/work?scope=TEAM",
    "/staff",
    "/recalls",
    "/insurance",
    "/billing",
    "/claims",
    "/remittances",
    "/collections",
    "/prescriptions/releases",
    "/optical",
    `/optical/${f.operations.optical.find((o) => o.state === "READY")!.id}`,
    `/patients/${f.mia}/billing`,
    ...f.review.claims.map((r) => "/claims/" + r.id),
    ...f.review.remittances.map((r) => "/remittances/" + r.id),
    "/statements/" + f.review.statements[0].id,
  ]);
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Clinical work", exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Toric fitting and eye-specific parameters", { exact: true }),
  ).toHaveCount(0);
  expect((await page.request.get(`/patients/${f.emma}/export`)).status()).toBe(403);
});
test("clinician chart journeys, exams, fitting, measurements, results, referral and portal surfaces", async ({
  page,
}) => {
  test.setTimeout(180000);
  await login(page, "alex-morgan");
  await scan(page, "clinician", [
    "/demo",
    ...f.review.patients.map((p) => "/patients/" + p.id),
    "/encounters/" + f.clinical.draft,
    "/encounters/" + f.clinical.signed,
    "/encounters/" + f.clinical.signed + "/print",
    "/encounters/" + f.clinical.draft + "/refractions",
    "/encounters/" + f.clinical.draft + "/readiness",
    "/encounters/" + f.clinical.draft + "/closure",
    "/orders",
    "/referrals",
    "/imports",
    ...f.review.prescriptions.map((r) => "/prescriptions/" + r.id),
    ...f.review.referrals.map((r) => `/patients/${r.patientId}/referrals?referral=${r.id}`),
    ...f.review.orders.map((r) => `/patients/${r.patientId}/orders?order=${r.id}`),
    "/patients/" + f.mia + "/messages",
    "/patients/" + f.nora + "/intake",
    "/patients/" + f.emma + "/clinical-portal",
    "/clinical-messages",
    "/clinical-consents",
  ]);
  for (const mrn of ["MV-1002", "MV-1003", "MV-1005"]) {
    const p = f.review.patients.find((p) => p.mrn === mrn)!;
    await scan(page, "clinician", ["/patients/" + p.id + "/contact-lenses"]);
  }
});
test("manager settings, stock, staffing, accounting, snapshots and owned reports", async ({
  page,
}) => {
  test.setTimeout(180000);
  await login(page, "melissa-grant");
  const report = f.operations.reports.find((r) => r.owner === f.accounts["melissa-grant"])!;
  await scan(page, "manager", [
    "/demo",
    "/settings",
    "/settings/integrations",
    "/settings/consent-forms",
    "/settings/clinical-messaging",
    "/audit",
    "/billing/catalog",
    "/staff?date=2026-11-30",
    "/staff/coverage?date=2026-11-30",
    "/timekeeping",
    "/timekeeping/pay-time",
    "/timekeeping/reports?export=" + f.operations.timeExport,
    "/inventory",
    "/inventory/" + f.catalog.firstItem,
    "/inventory/" + f.catalog.trialItem,
    "/inventory/purchasing?order=" + f.catalog.pending,
    "/inventory/reporting",

    "/inventory/valuation",
    "/accounting",
    "/accounting/reconciliation",
    "/accounting/periods?period=" + f.review.periods[0].id,
    "/reports?run=" + report.id,
  ]);
  await page.goto("/demo");
  await expect(
    page.getByRole("link", { name: "Approved time exports", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Clinical work", exact: true })).toHaveCount(0);
});
test("technician workflows retain clinical access without management or financial exports", async ({
  page,
}) => {
  test.setTimeout(120000);
  await login(page, "jamie-lee");
  await scan(page, "technician", [
    "/demo",
    "/work",
    "/time-clock",
    "/timesheets",
    "/patients/" + f.emma,
    "/imports",
    "/inventory",
  ]);
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Clinical work", exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Dispensing and accounts", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Timekeeping review", exact: true })).toHaveCount(0);
  expect(
    (await page.request.get("/api/timekeeping/exports/" + f.operations.timeExport)).status(),
  ).toBe(403);
});
test("preserved PDFs, complete patient ZIP and clinical history chronology", async ({ page }) => {
  test.setTimeout(120000);
  await login(page, "alex-morgan");
  const original = await page.request.get("/api/encounters/" + f.clinical.signed + "/pdf");
  expect(original.ok()).toBe(true);
  const pdf = await original.body();
  expect(createHash("sha256").update(pdf).digest("hex")).toBe(
    f.review.signedHashes.find((r) => r.id === f.clinical.signed)!.sha256,
  );
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(0);
  const result = await page.request.get("/patients/" + f.emma + "/export");
  expect(result.ok()).toBe(true);
  const archive = unzipSync(await result.body());
  expect(archive["record.json"]).toBeDefined();
  const record = JSON.parse(strFromU8(archive["record.json"]));
  expect(JSON.stringify(record)).toContain("2026-11-11");
  expect(Object.keys(archive).some((k) => k.endsWith(".pdf"))).toBe(true);
});
test("financial, optical, valuation, period and payroll exports are actual downloadable artifacts", async ({
  page,
}) => {
  test.setTimeout(120000);
  await login(page, "alex-morgan");
  const invoice = f.review.invoices.find((r) => r.status === "ISSUED")!;
  for (const path of [
    "/api/billing/invoice/" + invoice.id + "/pdf",
    "/api/statements/" + f.review.statements[0].id + "/pdf",
    "/api/optical/" + f.operations.optical.find((o) => o.state === "READY")!.id + "/packet",
  ]) {
    const r = await page.request.get(path);
    expect(r.ok(), path).toBe(true);
    expect((await PDFDocument.load(await r.body())).getPageCount()).toBeGreaterThan(0);
  }
  await page.goto("/login");
  await page.getByLabel("Email address").fill(f.accounts["melissa-grant"]);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  for (const path of [
    "/api/inventory/valuations/" + f.review.valuations[0].id + "/export",
    "/api/accounting/periods/" + f.review.periodEvents[0].id + "/export",
    "/api/timekeeping/exports/" + f.operations.timeExport,
    "/api/reports/" +
      f.operations.reports.find((r) => r.owner === f.accounts["melissa-grant"])!.id +
      "/export",
  ]) {
    const r = await page.request.get(path);
    expect(r.ok(), path).toBe(true);
    expect((await r.body()).length, path).toBeGreaterThan(50);
  }
});
test("mobile reception, chart and manager walkthroughs keep content within the viewport", async ({
  page,
}) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "taylor-reed");
  await scan(
    page,
    "reception",
    ["/demo", "/patients", "/optical/" + f.operations.optical.find((o) => o.state === "READY")!.id],
    true,
  );
  await page.getByRole("button", { name: "Open navigation", exact: true }).click();
  await expect(page.getByRole("button", { name: "Close navigation", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close navigation", exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, "alex-morgan");
  await page.setViewportSize({ width: 390, height: 844 });
  await scan(
    page,
    "clinician",
    ["/demo", "/patients/" + f.emma, "/encounters/" + f.clinical.draft],
    true,
  );
});
test("walkthrough and downloads cannot expose another practice's stories", async ({ page }) => {
  await login(page, "alex-morgan");
  await page.getByLabel("Practice", { exact: true }).selectOption(f.river);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Riverbend Eye Care");
  await page.goto("/demo");
  await expect(page.getByRole("link", { name: "Emma Wilson", exact: true })).toHaveCount(0);
  await expect(
    page.getByText("No featured walkthrough patients belong to the selected practice.", {
      exact: false,
    }),
  ).toBeVisible();
  expect((await page.request.get("/patients/" + f.emma + "/export")).status()).toBe(404);
  expect((await page.request.get("/inventory/not-a-stock-item")).status()).toBe(404);
});

test("adult patient portal shows only released copies and its own account", async ({ page }) => {
  test.setTimeout(120000);
  const account = f.review.portal.find((p) => p.patientId === f.emma)!;
  await page.goto("/portal/login");
  await page.getByLabel("Portal access ID", { exact: true }).fill(account.loginId);
  await page.getByLabel("Portal password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in to patient portal", exact: true }).click();
  await page.waitForURL(/\/portal$/);
  await scan(page, "patient", [
    "/portal",
    "/portal/clinical",
    "/portal/intake",
    "/portal/messages",
  ]);
  const denied = await page.request.get("/patients/" + f.emma + "/export", {
    maxRedirects: 0,
  });
  expect(denied.status()).toBe(307);
  expect(denied.headers().location).toContain("/login");
  expect(denied.headers()["content-type"] || "").not.toContain("application/zip");
});
