import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
test.use({ timezoneId: "Asia/Tokyo" });
let f: {
  doctor: string;
  desk: string;
  admin: string;
  patient: string;
  first: string;
  second: string;
  firstRevision: string;
  secondRevision: string;
};
test.beforeAll(() => {
  f = JSON.parse(
    execFileSync(process.execPath, ["--import", "tsx", "tests/e2e/helpers/timestamp-fixture.ts"], {
      env: process.env,
      encoding: "utf8",
    }),
  );
});
async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
test("history presents proven and investigated times separately with explicit timezone and preserved original evidence", async ({
  page,
}) => {
  await login(page, f.desk);
  await page.goto("/appointments/" + f.first);
  const history = page.locator(".work-history").first();
  await history.locator("summary").first().click();
  await expect(history).toContainText("UTC storage basis recorded.");
  await expect(history).toContainText("America/Boise");
  await expect(history).toContainText("Original stored value:");
  await page.goto("/appointments/" + f.second);
  await page.locator(".work-history summary").first().click();
  await expect(
    page.getByText("Investigated time interpretation; original history remains unchanged.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".work-history")).toContainText("Automated isolated browser fixture");
  await page.getByText("Timestamp evidence", { exact: true }).click();
  await expect(page.locator(".work-history")).toContainText("Source hash");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
test("patient ZIP retains original revision values and separately exports the evidence model", async ({
  page,
}) => {
  await login(page, f.doctor);
  const r = await page.request.get("/patients/" + f.patient + "/export");
  expect(r.ok()).toBe(true);
  const zip = unzipSync(await r.body()),
    record = JSON.parse(strFromU8(zip["record.json"])),
    proof = JSON.parse(strFromU8(zip["timestamp-evidence.json"]));
  expect(record.schemaVersion).toBe(7);
  expect(record.appointmentRevisionTimeBasis).toBe("EVIDENCE_DEPENDENT");
  expect(record.appointmentSnapshotTimeBasis).toBe("UTC");
  expect(proof.originalHistoryPreserved).toBe(true);
  const original = record.appointments.find((a: { id: string }) => a.id === f.second).revisions[0];
  expect(original.createdAt).toBeTruthy();
  expect(original.eventTime.status).toBe("INVESTIGATED");
  expect(proof.appointmentRevisionEventTimes[f.firstRevision].status).toBe("UTC_CONTRACT");
  expect(proof.appointmentRevisionEventTimes[f.secondRevision].entry.sourceHash).toMatch(
    /^[a-f0-9]{64}$/,
  );
});
test("timestamp policy inventory is administrator-only and mobile readable", async ({ page }) => {
  await login(page, f.desk);
  await page.goto("/settings/event-times");
  await expect(page.getByRole("heading", { name: "Event time evidence", exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login(page, f.admin);
  await page.goto("/settings/event-times");
  await expect(
    page.getByRole("heading", { name: "Event time evidence", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Reviewed UTC instant defaults · 106", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
