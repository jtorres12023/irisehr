import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
let f: {
  practice: string;
  river: string;
  emma: string;
  mia: string;
  nora: string;
  accounts: Record<string, string>;
  operations: {
    optical: { patient: string; id: string; state: string }[];
    reports: { title: string; id: string; owner: string }[];
    timeExport: string;
    bookedOpening: { localStartsAt: string };
  };
};
test.beforeAll(() => {
  test.setTimeout(240000);
  f = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/demo-foundation-fixture.ts", "--operations"],
      { env: process.env, encoding: "utf8", timeout: 230000 },
    ),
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
test("reception sees connected optical stages and cannot open another creator's report", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, "taylor-reed");
  for (const name of ["james-carter", "robert-ellis"]) {
    const o = f.operations.optical.find((o) => o.patient === name)!;
    await page.goto("/optical/" + o.id);
    await expect(
      page.locator(".badge").filter({ hasText: o.state.toLowerCase() }).first(),
    ).toBeVisible();
  }
  await page.goto(
    "/reports?run=" + f.operations.reports.find((r) => r.owner === f.accounts["alex-morgan"])!.id,
  );
  await expect(page.getByRole("heading", { name: "Saved report unavailable" })).toBeVisible();
  expect(errors).toEqual([]);
});
test("manager can open owned stock reports and the approved hours-only payroll artifact", async ({
  page,
}) => {
  await login(page, "melissa-grant");
  const report = f.operations.reports.find((r) => r.owner === f.accounts["melissa-grant"])!;
  await page.goto("/reports?run=" + report.id);
  await expect(page.getByText(report.title, { exact: true }).first()).toBeVisible();
  await page.goto("/timekeeping/reports?export=" + f.operations.timeExport);
  await expect(
    page.getByRole("heading", { name: "Time reports & exports", exact: true }),
  ).toBeVisible();
  await page.getByText("Frozen report & reconciliation", { exact: true }).click();
  await expect(
    page.getByText("All selected employees reconcile", { exact: true }).first(),
  ).toBeVisible();
  const file = await page.request.get("/api/timekeeping/exports/" + f.operations.timeExport);
  expect(file.ok()).toBe(true);
  expect((await file.body()).length).toBeGreaterThan(1000);
});
test("clinician sees pending intake and authored portal content while another tenant stays isolated", async ({
  page,
}) => {
  await login(page, "alex-morgan");
  await page.goto("/patients/" + f.nora + "/intake");
  await expect(page.getByRole("heading", { name: "Nora Bennett", exact: true })).toBeVisible();
  await page.getByRole("link", { name: /Health questionnaire/ }).click();
  await expect(
    page.getByText("New patient; will bring outside records.", { exact: true }).first(),
  ).toBeVisible();
  await page.goto("/patients/" + f.emma + "/clinical-portal");
  await page.getByText("Approved copy and release history", { exact: true }).click();
  await expect(page.getByText("Distance vision review", { exact: true }).first()).toBeVisible();
  await page.goto("/patients/" + f.mia + "/messages");
  await expect(
    page.getByText("Bringing my eye-drop packaging", { exact: true }).first(),
  ).toBeVisible();
  await page.getByLabel("Practice", { exact: true }).selectOption(f.river);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Riverbend Eye Care");
  const result = await page.request.get("/optical/" + f.operations.optical[0].id);
  expect(result.status()).toBe(404);
});
