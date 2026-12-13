import { test, expect } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
test.use({ actionTimeout: 10000 });
import { signIn, setup, reviewQueue } from "./helpers/claims";
test("staff correct and resubmit rejected claims with immutable acknowledgments and role-protected financial exports", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await setup(page);
  await reviewQueue(page, "PAYER_REJECTED");
  await expect(page.getByRole("status")).toContainText("Simulation status: rejected");
  await expect(page.locator(".claim-response")).toContainText("payer · rejected");
  await page
    .getByLabel("Correction reason", { exact: true })
    .fill("Synthetic subscriber details verified and corrected");
  await page.getByRole("button", { name: "Save claim draft", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Claim draft saved");
  await reviewQueue(page, "ACCEPTED");
  await expect(page.getByRole("status")).toContainText("Simulation status: accepted");
  await expect(page.locator(".claim-submission")).toHaveCount(2);
  await expect(page.locator(".claim-submission").first()).toContainText("Follows submission 1");
  const source = await page
      .getByRole("link", { name: "Download preserved simulation source (JSON)", exact: true })
      .first()
      .getAttribute("href"),
    response = await page.request.get(source!);
  expect(response.ok()).toBe(true);
  const original = await response.json();
  expect(original.environment).toBe("SANDBOX");
  expect(original.snapshot.totalMinor).toBe(2500);
  expect(original.snapshot.services).toHaveLength(1);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/claim-desktop.png", fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.screenshot({ path: ".local/claim-mobile.png", fullPage: false });
  await page.goto(`${f.patientPath}/billing`);
  await expect(page.locator(".billing-metrics")).toContainText("$25.00");
  await expect(page.locator(".billing-metrics")).toContainText("$0.00");
  expect((await page.request.get(`${f.patientPath}/export`)).status()).toBe(403);
  await signIn(page);
  const zip = unzipSync(await (await page.request.get(`${f.patientPath}/export`)).body()),
    record = JSON.parse(strFromU8(zip["record.json"]));
  expect(record.billing.claims[0].submissions).toHaveLength(2);
  expect(
    record.billing.claims[0].submissions.some((s: { responses: { outcome: string }[] }) =>
      s.responses.some((r) => r.outcome === "REJECTED"),
    ),
  ).toBe(true);
  await page.goto(f.claimPath);
  await page.getByText("Close local simulation", { exact: true }).click();
  await page
    .getByLabel("Reason for closing", { exact: true })
    .fill("Synthetic simulation completed");
  await page.getByLabel("I confirm this closes a local simulation only", { exact: true }).check();
  await page.getByRole("button", { name: "Close claim simulation", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Local simulation closed");
  expect((await (await page.request.get(source!)).json()).snapshot).toEqual(original.snapshot);
  await signIn(page, "tech@iris.test");
  await page.goto(f.claimPath);
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  expect((await page.request.get(source!)).status()).toBe(403);
  const limited = JSON.parse(
    strFromU8(
      unzipSync(await (await page.request.get(`${f.patientPath}/export`)).body())["record.json"],
    ),
  );
  expect(limited.billing).toBeUndefined();
  expect(
    limited.activityLinks.some((l: { event: { action: string } }) =>
      l.event.action.startsWith("BILLING_CLAIM_"),
    ),
  ).toBe(false);
  expect(errors).toEqual([]);
});
test("uncertain submissions stay locked until status reconciliation resolves the original transmission", async ({
  page,
}) => {
  const f = await setup(page);
  await reviewQueue(page, "TIMEOUT");
  await expect(page.getByRole("status")).toContainText("Simulation status: unknown");
  await expect(
    page.getByRole("button", { name: "Save claim draft", exact: true }),
  ).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Queue simulated claim", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Check transmission status", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Simulation status: accepted");
  await expect(page.locator(".claim-submission")).toHaveCount(1);
  await expect(page.locator(".claim-response")).toHaveCount(2);
  await expect(page.locator(".claim-response").last()).toContainText("Status reconciliation");
  await page.goto("/claims?status=ACCEPTED");
  await expect(
    page.getByRole("link", { name: new RegExp(`INV-.*Synthetic Claims-`) }).first(),
  ).toBeVisible();
  await page.goto(f.claimPath);
  await expect(page.locator(".claim-submission")).toHaveCount(1);
});
