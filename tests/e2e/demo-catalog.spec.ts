import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
let f: {
  accounts: Record<string, string>;
  practice: string;
  river: string;
  catalog: { firstItem: string; trialItem: string; pending: string; items: number };
};
test.beforeAll(() => {
  test.setTimeout(120000);
  f = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/demo-foundation-fixture.ts", "--catalog"],
      { env: process.env, encoding: "utf8", timeout: 110000 },
    ),
  );
});
async function login(page: Page, who = "melissa-grant") {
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
test("catalog search and detail show actual family parameters and whole retail/trial packs", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.goto("/inventory?q=MV-CL-0001");
  await expect(page.getByRole("link", { name: /ACUVUE OASYS 1-Day/ }).first()).toBeVisible();
  await page.goto("/inventory/" + f.catalog.firstItem);
  await expect(page.getByRole("heading", { name: /ACUVUE OASYS 1-Day/ })).toBeVisible();
  await expect(page.getByText("box (90 lenses)", { exact: true }).first()).toBeVisible();
  await page.goto("/inventory/" + f.catalog.trialItem);
  await expect(page.getByRole("heading", { name: /trial 5-pack/ })).toBeVisible();
  await expect(page.getByText("trial pack (5 lenses)", { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
test("verified frames, pending purchasing and retail fee catalog are populated", async ({
  page,
}) => {
  await login(page);
  await page.goto("/inventory?q=Airdrop");
  await expect(page.getByRole("link", { name: /Oakley Airdrop/ }).first()).toBeVisible();
  await page.goto("/inventory/purchasing?order=" + f.catalog.pending);
  await expect(
    page.getByRole("heading", { name: "Purchasing & receiving", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("MV-PO-PENDING", { exact: false }).first()).toBeVisible();
  await page.goto("/billing/catalog");
  await expect(page.getByText("Demo optical retail · USD", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("MV-CL-0001", { exact: false }).first()).toBeVisible();
});
test("reception sees stock without catalog-management authority and the second tenant stays empty", async ({
  page,
}) => {
  await login(page, "taylor-reed");
  await page.goto("/inventory?q=MV-CL-0001");
  await expect(page.getByRole("link", { name: /ACUVUE OASYS 1-Day/ }).first()).toBeVisible();
  await expect(page.locator("#new-inventory-item")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add item", exact: true })).toHaveCount(0);
  await login(page, "alex-morgan");
  await page.getByLabel("Practice", { exact: true }).selectOption(f.river);
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Riverbend Eye Care");
  await page.goto("/inventory?q=MV-CL-0001");
  await expect(page.getByRole("link", { name: /ACUVUE OASYS 1-Day/ })).toHaveCount(0);
});
