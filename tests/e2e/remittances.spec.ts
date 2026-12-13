import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { setup, reviewQueue, signIn } from "./helpers/claims";
test.use({ actionTimeout: 10000 });
async function receive(page: Page, scenario: string, reference: string) {
  await page.getByRole("link", { name: "Simulate remittance", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Simulate remittance", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Remittance scenario", { exact: true }).selectOption(scenario);
  await page.getByLabel("Source reference (optional)", { exact: true }).fill(reference);
  await page.getByRole("button", { name: "Receive simulated remittance", exact: true }).click();
  await expect(page.getByRole("heading", { name: reference, exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}
async function reviewPost(page: Page, patient: boolean) {
  await page
    .getByLabel("Review note", { exact: true })
    .fill("Synthetic source checked against claim and payer responsibility");
  if (patient)
    await page
      .getByLabel(
        "I confirm the documented patient responsibility and its reason before transferring it",
        { exact: true },
      )
      .check();
  await page
    .getByLabel(
      "I reviewed the claim match, payer source, service amounts, reasons, and balance changes",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Mark remittance reviewed", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Review recorded");
  await page
    .getByLabel("Post this reviewed remittance to the synthetic ledger", { exact: true })
    .check();
  await page.getByRole("button", { name: "Post remittance", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Remittance posted");
}
test("staff review and post adjudication, retain sources, reverse with admin authority, and protect financial exports", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await setup(page);
  await reviewQueue(page, "ACCEPTED");
  await expect(page.getByRole("status")).toContainText("Simulation status: accepted");
  const reference = `REM-${Date.now()}`,
    path = await receive(page, "SETTLED", reference);
  await expect(page.locator(".billing-metrics")).toContainText("$15.00");
  await expect(page.locator(".billing-metrics")).toContainText("$5.00");
  const sourceHref = await page
      .getByRole("link", { name: "Preserved source JSON", exact: true })
      .getAttribute("href"),
    source = await (await page.request.get(sourceHref!)).json();
  expect(source.status).toBe("RECEIVED");
  expect(source.postings).toHaveLength(0);
  await page.getByLabel("Review note", { exact: true }).fill("Synthetic source verified");
  await page
    .getByLabel(
      "I reviewed the claim match, payer source, service amounts, reasons, and balance changes",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Mark remittance reviewed", exact: true }).click();
  await expect(page.locator(".remittance-workspace").getByRole("alert")).toContainText(
    "Explicitly confirm",
  );
  await page
    .getByLabel(
      "I confirm the documented patient responsibility and its reason before transferring it",
      { exact: true },
    )
    .check();
  await page.getByRole("button", { name: "Mark remittance reviewed", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Review recorded");
  await page
    .getByLabel("Post this reviewed remittance to the synthetic ledger", { exact: true })
    .check();
  await page.getByRole("button", { name: "Post remittance", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Remittance posted");
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".local/remittance-desktop.png", fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.screenshot({ path: ".local/remittance-mobile.png", fullPage: false });
  await page.getByRole("link", { name: "Patient account", exact: true }).click();
  await expect(page.locator(".billing-metrics")).toContainText("$30.00");
  await expect(page.locator(".billing-metrics")).toContainText("$0.00");
  await expect(
    page.getByRole("heading", { name: "Remittance history", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Remittance source · SANDBOX", exact: true }),
  ).toHaveCount(4);
  expect((await page.request.get(`${f.patientPath}/export`)).status()).toBe(403);
  await signIn(page);
  const record = JSON.parse(
    strFromU8(
      unzipSync(await (await page.request.get(`${f.patientPath}/export`)).body())["record.json"],
    ),
  );
  expect(record.billing.remittances).toHaveLength(1);
  expect(record.billing.remittances[0].postings).toHaveLength(1);
  expect(
    record.billing.entries.filter((e: { kind: string }) => e.kind === "INSURANCE_PAYMENT"),
  ).toHaveLength(1);
  await page.goto(path);
  await page.getByText("Reverse posted remittance", { exact: true }).click();
  await page
    .getByLabel("Reversal reason", { exact: true })
    .fill("Synthetic report correction; original preserved");
  await page
    .getByLabel("I reviewed the reversal and understand no funds are moved", { exact: true })
    .check();
  await page.getByRole("button", { name: "Reverse remittance posting", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Posting reversed");
  expect((await (await page.request.get(sourceHref!)).json()).rawPayload).toBe(source.rawPayload);
  await page.getByRole("link", { name: "Patient account", exact: true }).click();
  await expect(page.locator(".billing-metrics")).toContainText("$25.00");
  await signIn(page, "tech@iris.test");
  expect((await page.request.get(sourceHref!)).status()).toBe(403);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Access is limited", exact: true })).toBeVisible();
  const limited = JSON.parse(
    strFromU8(
      unzipSync(await (await page.request.get(`${f.patientPath}/export`)).body())["record.json"],
    ),
  );
  expect(limited.billing).toBeUndefined();
  expect(
    limited.activityLinks.some((l: { event: { action: string } }) =>
      l.event.action.startsWith("BILLING_REMITTANCE_"),
    ),
  ).toBe(false);
  expect(errors).toEqual([]);
});
test("denials stay insurance pending and mismatched or conflicting reports remain unpostable exceptions", async ({
  page,
}) => {
  const f = await setup(page);
  await reviewQueue(page, "ACCEPTED");
  await expect(page.getByRole("status")).toContainText("Simulation status: accepted");
  const reference = `DENY-${Date.now()}`,
    path = await receive(page, "DENIED", reference);
  await expect(page.locator(".billing-metrics")).toContainText("Unknown");
  await expect(page.getByText(/No patient charge will be inferred/)).toBeVisible();
  await reviewPost(page, false);
  await page.goto(path);
  await page.getByRole("link", { name: "Patient account", exact: true }).click();
  await expect(page.locator(".billing-metrics")).toContainText("$25.00");
  await page.goto(f.claimPath);
  const mismatch = await receive(page, "UNMATCHED", `UNMATCH-${Date.now()}`);
  await expect(
    page.getByRole("heading", { name: "Source exception · posting blocked", exact: true }),
  ).toBeVisible();
  expect(await page.getByRole("button", { name: "Post remittance", exact: true }).count()).toBe(0);
  await page.getByText("Dismiss without posting", { exact: true }).click();
  await page
    .getByLabel("Dismissal reason", { exact: true })
    .fill("Synthetic unmatched report retained for correction");
  await page.getByRole("button", { name: "Dismiss remittance", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Remittance dismissed");
  await page.goto(f.claimPath);
  await receive(page, "PARTIAL", reference);
  await expect(
    page.getByRole("heading", { name: "Source exception · posting blocked", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Compare original report", exact: true }),
  ).toHaveAttribute("href", path);
  await page.goto("/remittances?filter=exceptions");
  await expect(page.getByRole("link", { name: reference, exact: true })).toBeVisible();
  await page.goto(mismatch);
  await expect(page.getByText(/Dismissed: Synthetic unmatched report/)).toBeVisible();
});
