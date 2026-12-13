import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { PDFDocument } from "pdf-lib";
import { unzipSync, strFromU8 } from "fflate";
function fixture(mode = "") {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/e2e/helpers/optical-fixture.ts", ...(mode ? [mode] : [])],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1)!,
  );
}
async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
}
async function action(page: Page, kind: string) {
  await page.getByLabel("Order action", { exact: true }).selectOption(kind);
  await page
    .getByLabel("Lab / receiving / delivery reference", { exact: true })
    .fill("SYNTHETIC-REF");
  await page
    .getByLabel("Order action reason", { exact: true })
    .fill("Synthetic reviewed order stage");
  await page.getByRole("checkbox", { name: /I reviewed the current prescription/ }).check();
  await page.getByRole("button", { name: "Record reviewed order action", exact: true }).click();
  await expect(
    page.locator(".badge").filter({
      hasText: new RegExp(
        `^${({ ISSUE: "ordered", CANCEL: "cancelled", RETURN: "returned", IN_LAB: "in lab" } as Record<string, string>)[kind] ?? kind.toLowerCase()}$`,
      ),
    }),
  ).toBeVisible();
}
test("staff creates a priced quote, reserves stock, downloads a manual lab packet and completes delivery", async ({
  page,
  browser,
}) => {
  const f = fixture(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, f.desk);
  await page.goto(`/prescriptions/${f.prescriptionId}/release`);
  await page.getByRole("link", { name: "New optical quote", exact: true }).click();
  await page.getByLabel("Fee schedule", { exact: true }).selectOption(f.scheduleId);
  await page.getByLabel("Lens design", { exact: true }).fill("Single vision");
  await page.getByLabel("Lens material", { exact: true }).fill("Polycarbonate");
  await page.getByLabel("OD monocular PD (mm)", { exact: true }).fill("31.5");
  await page.getByLabel("OS monocular PD (mm)", { exact: true }).fill("31.5");
  await page.getByLabel("Manual lab name", { exact: true }).fill("Synthetic manual lab");
  await page.getByRole("button", { name: "Add product or service", exact: true }).click();
  const frame = page.getByRole("region", { name: "Optical line 1", exact: true });
  await frame.getByLabel("Product category", { exact: true }).selectOption("FRAME");
  await frame.getByLabel("Product description", { exact: true }).fill("Black frame 52-18-140");
  await frame.getByLabel("Eye", { exact: true }).selectOption("NA");
  await frame.getByLabel("Billing service", { exact: true }).selectOption(f.services[0]);
  await frame.getByLabel("Stock / lot", { exact: true }).selectOption(`${f.stockId}|`);
  await page.getByRole("button", { name: "Add product or service", exact: true }).click();
  const lens = page.getByRole("region", { name: "Optical line 2", exact: true });
  await lens.getByLabel("Product description", { exact: true }).fill("Single vision lab lenses");
  await lens.getByLabel("Billing service", { exact: true }).selectOption(f.services[1]);
  await lens.getByLabel("Quantity (stock / billing units)", { exact: true }).fill("2");
  await page
    .getByLabel("Responsibility basis", { exact: true })
    .fill("Patient requested reviewed quoted optical products");
  await page.getByLabel("Quote review reason", { exact: true }).fill("Synthetic quote reviewed");
  await page.getByRole("checkbox", { name: /I reviewed the patient, prescription/ }).check();
  await page.getByRole("button", { name: "Save quote without posting", exact: true }).click();
  await expect(page).toHaveURL(/\/optical\/(?!new(?:\?|$))[^/?]+$/);
  const id = page.url().split("/").at(-1)!;
  await expect(page.getByText("$200.00 USD", { exact: true })).toBeVisible();
  await page.screenshot({ path: "/tmp/optical-quote-desktop.png", fullPage: true });
  await action(page, "ISSUE");
  await expect(page.getByText(/5 on hand · 1 reserved total/)).toBeVisible();
  const packet = await page.request.get(`/api/optical/${id}/packet`);
  expect(packet.status()).toBe(200);
  expect((await PDFDocument.load(await packet.body())).getPageCount()).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/optical-order-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await action(page, "IN_LAB");
  await action(page, "READY");
  await action(page, "DELIVERED");
  await expect(page.getByText(/4 on hand · 0 reserved total/)).toBeVisible();
  await expect(page.getByText(/Prescription release is still pending/)).toBeVisible();
  await expect(page.getByText(/administrator handles full-order returns/)).toBeVisible();
  const context = await browser.newContext(),
    doctor = await context.newPage();
  await login(doctor, f.doctor);
  const response = await doctor.request.get(`/patients/${f.patientId}/export`);
  expect(response.status()).toBe(200);
  const data = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await response.body()))["record.json"]),
  );
  expect(data.optical.orders[0].status).toBe("DELIVERED");
  expect(data.optical.events.some((e: { kind: string }) => e.kind === "DELIVERED")).toBe(true);
  expect(data.prescriptions[0].release).toBeNull();
  await context.close();
  expect(errors).toEqual([]);
});
test("administrator returns with explicit restocking and creates a separate reviewed warranty remake quote", async ({
  page,
}) => {
  const f = fixture("delivered");
  await login(page, f.doctor);
  await page.goto(`/optical/${f.id}`);
  await page.getByRole("checkbox", { name: /Return to original stock/ }).check();
  await action(page, "RETURN");
  await expect(page.getByText(/5 on hand · 0 reserved total/)).toBeVisible();
  await expect(page.getByText(/void ·/)).toBeVisible();
  await page.getByRole("link", { name: "Create linked remake quote", exact: true }).click();
  await expect(page.getByRole("region", { name: /Optical line/ })).toHaveCount(2);
  for (const region of await page.getByRole("region", { name: /Optical line/ }).all())
    await region.getByLabel("Billing service", { exact: true }).selectOption(f.services[2]);
  await page
    .getByLabel("Quote review reason", { exact: true })
    .fill("Reviewed zero-price warranty remake");
  await page.getByRole("checkbox", { name: /I reviewed the patient, prescription/ }).check();
  await page.getByRole("button", { name: "Save quote without posting", exact: true }).click();
  await expect(page).toHaveURL(/\/optical\/(?!new(?:\?|$))[^/?]+$/);
  await expect(page).not.toHaveURL(new RegExp(`/optical/${f.id}$`));
  await expect(page.getByText("$0.00 USD", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "original order", exact: true })).toBeVisible();
  await action(page, "ISSUE");
});
test("stale stock/account review retains drafts and technicians cannot access optical financial records", async ({
  page,
  browser,
}) => {
  const f = fixture("competing");
  await login(page, f.desk);
  await page.goto(`/optical/${f.id}`);
  await page
    .getByLabel("Order action reason", { exact: true })
    .fill("Retain this draft action reason");
  await page.getByRole("checkbox", { name: /I reviewed the current prescription/ }).check();
  const other = await page.context().newPage();
  await other.goto(`/optical/${f.otherId}`);
  await action(other, "ISSUE");
  await other.close();
  await page.getByRole("button", { name: "Record reviewed order action", exact: true }).click();
  await expect(page.locator("p[role=alert]")).toContainText("changed");
  await expect(page.getByLabel("Order action reason", { exact: true })).toHaveValue(
    "Retain this draft action reason",
  );
  const ctx = await browser.newContext(),
    tech = await ctx.newPage();
  await login(tech, f.technician);
  await tech.goto(`/optical/${f.id}`);
  await expect(
    tech.getByText("Your practice role does not include this workspace.", { exact: true }),
  ).toBeVisible();
  const response = await tech.request.get(`/patients/${f.patientId}/export`);
  expect(response.status()).toBe(200);
  const data = JSON.parse(
    strFromU8(unzipSync(new Uint8Array(await response.body()))["record.json"]),
  );
  expect(data).not.toHaveProperty("optical");
  expect(
    data.activityLinks.some((l: { event: { action: string } }) =>
      l.event.action.startsWith("OPTICAL_"),
    ),
  ).toBe(false);
  await ctx.close();
});
