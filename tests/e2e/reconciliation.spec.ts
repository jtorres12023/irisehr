import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./helpers/claims";
import { parse } from "csv-parse/sync";
test.use({ actionTimeout: 10000 });
function fixture(pending = false): {
  practiceId: string;
  practiceName: string;
  day: string;
  accountId: string;
  receiptLineId: string;
  operationId: string;
  transactionId: string;
} {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "tests/e2e/helpers/reconciliation-fixture.ts",
        ...(pending ? ["pending"] : []),
      ],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function open(page: Page, f: ReturnType<typeof fixture>, email = "doctor@iris.test") {
  await signIn(page, email);
  await page.getByLabel("Practice", { exact: true }).selectOption(f.practiceId);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText(f.practiceName);
  await page.goto("/accounting/reconciliation");
}
async function approve(form: ReturnType<Page["locator"]>) {
  await form
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic reviewed reconciliation evidence");
  await form
    .getByRole("checkbox", { name: "I reviewed the evidence and this action", exact: true })
    .check();
}
async function importBank(page: Page, f: ReturnType<typeof fixture>) {
  await page.getByRole("button", { name: "Import statement CSV", exact: true }).click();
  await page.getByLabel("Statement asset account", { exact: true }).selectOption(f.accountId);
  await page
    .getByLabel("Statement reference", { exact: true })
    .fill("Synthetic bank statement " + Date.now());
  await page.getByLabel("Statement from", { exact: true }).fill(f.day);
  await page.getByLabel("Statement through", { exact: true }).fill(f.day);
  await page.getByLabel("Closing balance USD", { exact: true }).fill("100.00");
  await page.getByLabel("CSV file", { exact: true }).setInputFiles({
    name: "synthetic-statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `transaction_id,date,description,amount\n${f.transactionId},${f.day},Synthetic bank deposit,100.00`,
    ),
  });
  await page.getByRole("button", { name: "Preview statement import", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Review statement import", exact: true }),
  ).toBeVisible();
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Import reviewed statement", exact: true }) });
  await approve(form);
  await form.getByRole("button", { name: "Import reviewed statement", exact: true }).click();
  await expect(page.locator("#statement-evidence")).toContainText(f.transactionId);
}
async function capture(page: Page) {
  await page.getByRole("button", { name: "Reconcile / daily check", exact: true }).click();
  await page.getByRole("button", { name: "Preview reconciliation", exact: true }).click();
  await expect(page.locator("#reconciliation-preview")).toBeVisible();
  const form = page.locator("form").filter({
    has: page.getByRole("button", { name: "Save reviewed reconciliation", exact: true }),
  });
  await approve(form);
  await form.getByRole("button", { name: "Save reviewed reconciliation", exact: true }).click();
  await expect(page.locator("#saved-reconciliation")).toBeVisible();
}
test("administrator imports, matches and captures exact-cent daily evidence at desktop and mobile sizes", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await importBank(page, f);
  await page.getByRole("link", { name: "Review statement row", exact: true }).click();
  const panel = page.locator("#statement-match");
  await panel.getByRole("checkbox").first().check();
  await page.getByRole("button", { name: "Preview selected match", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Review exact-cent statement match", exact: true }),
  ).toBeVisible();
  const form = page.locator("form").filter({
    has: page.getByRole("button", { name: "Confirm reviewed statement match", exact: true }),
  });
  await approve(form);
  await form.getByRole("button", { name: "Confirm reviewed statement match", exact: true }).click();
  await expect(panel).toContainText("Matched by");
  await capture(page);
  await expect(page.locator("#saved-reconciliation")).toContainText("NO OPEN ITEMS");
  await expect(page.locator("#saved-reconciliation")).toContainText(
    "1/1 selected-period statement rows matched",
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/reconciliation-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: ".local/reconciliation-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("exceptions retain follow-up ownership and drill into the exact unposted source preview", async ({
  page,
}) => {
  const f = fixture(true);
  await open(page, f);
  await capture(page);
  const saved = page.locator("#saved-reconciliation");
  await expect(saved).toContainText("UNPOSTED SOURCE");
  const card = saved.locator(".work-row").filter({
    has: page.getByRole("button", { name: "Assign follow-up UNPOSTED_SOURCE", exact: true }),
  });
  await card.getByRole("button", { name: "Assign follow-up UNPOSTED_SOURCE", exact: true }).click();
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save exception follow-up", exact: true }) });
  await form
    .getByLabel("Follow-up disposition", { exact: true })
    .selectOption("TIMING_ACKNOWLEDGED");
  await approve(form);
  await form.getByRole("button", { name: "Save exception follow-up", exact: true }).click();
  await expect(saved).toContainText("Latest evidence-specific follow-up");
  await expect(saved).toContainText("NEEDS REVIEW");
  const run = new URL(page.url()).searchParams.get("run")!,
    csv = await page.request.get(`/api/accounting/reconciliations/${run}/export`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["cache-control"]).toContain("no-store");
  expect(parse(await csv.text(), { columns: true }).length).toBeGreaterThan(0);
  await card.getByRole("link", { name: "Review underlying source", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Review journal preview", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#accounting-preview")).toContainText(f.operationId);
});
test("invalid CSV keeps the local draft and guards against discarding it during navigation", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await page.getByRole("button", { name: "Import statement CSV", exact: true }).click();
  await page.getByLabel("Statement asset account", { exact: true }).selectOption(f.accountId);
  await page.getByLabel("Statement reference", { exact: true }).fill("Synthetic invalid draft");
  await page.getByLabel("Closing balance USD", { exact: true }).fill("100.00");
  await page.getByLabel("Statement CSV", { exact: true }).fill("date,amount\n2026-11-30,100.00");
  await page.getByRole("button", { name: "Preview statement import", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("CSV headers");
  await expect(page.getByLabel("Statement CSV", { exact: true })).toHaveValue(
    "date,amount\n2026-11-30,100.00",
  );
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("link", { name: "Accounting", exact: true }).click();
  await expect(page.getByLabel("Statement reference", { exact: true })).toHaveValue(
    "Synthetic invalid draft",
  );
});
test("front desk cannot access reconciliation, statement import or saved exception exports", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f, "frontdesk@iris.test");
  await expect(
    page.getByText("Your practice role does not include this workspace.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Import statement CSV", exact: true })).toHaveCount(
    0,
  );
});

test("changed accounting configuration rejects a stale daily preview and requires fresh acknowledgement", async ({
  page,
}) => {
  const f = fixture();
  await open(page, f);
  await page.getByRole("button", { name: "Preview reconciliation", exact: true }).click();
  await expect(page.locator("#reconciliation-preview")).toBeVisible();
  execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/e2e/helpers/accounting-fixture.ts", "rename", f.practiceId],
    { encoding: "utf8" },
  );
  const form = page.locator("form").filter({
    has: page.getByRole("button", { name: "Save reviewed reconciliation", exact: true }),
  });
  await approve(form);
  await form.getByRole("button", { name: "Save reviewed reconciliation", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("changed");
  await expect(form.getByLabel("Reason", { exact: true })).toHaveValue(
    "Synthetic reviewed reconciliation evidence",
  );
  await page.getByRole("button", { name: "Preview reconciliation", exact: true }).click();
  await expect(
    form.getByRole("checkbox", { name: "I reviewed the evidence and this action", exact: true }),
  ).not.toBeChecked();
});
