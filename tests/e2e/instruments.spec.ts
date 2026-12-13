import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("doctor@iris.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
test("reviewed manual and simulated refractions survive signing and export", async ({ page }) => {
  await signIn(page);
  await page.goto("/patients/new");
  const surname = `Instrument-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(surname);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${surname}` })).toBeVisible();
  const patientPath = new URL(page.url()).pathname,
    patientId = patientPath.split("/").pop()!;
  await page.getByRole("button", { name: "Start encounter", exact: true }).click();
  await page
    .getByLabel("Chief complaint", { exact: true })
    .fill("Synthetic refraction workflow test.");
  await page.getByLabel("Assessment", { exact: true }).fill("Synthetic measurement review.");
  await page.getByLabel("Plan & follow-up", { exact: true }).fill("Synthetic follow-up plan.");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  const encounterPath = new URL(page.url()).pathname,
    encounterId = encounterPath.split("/").pop()!;
  await page.getByRole("link", { name: "Refractions", exact: true }).click();
  await page.getByLabel("Refraction stage", { exact: true }).selectOption("LENSOMETRY");
  await page.getByLabel("Cylinder convention", { exact: true }).selectOption("PLUS");
  await page.getByLabel("Record OS · Left eye", { exact: true }).uncheck();
  await page.getByLabel("OD sphere (D)", { exact: true }).fill("+1.00");
  await page.getByLabel("OD cylinder (D)", { exact: true }).fill("+0.50");
  await page.getByLabel("OD axis (degrees)", { exact: true }).fill("90");
  await page
    .getByLabel("Measurement time is unknown. Do not substitute the record creation time.")
    .check();
  await page
    .getByLabel(
      "I reviewed these readings. They will be retained as a separate, permanent measurement record.",
    )
    .check();
  await page.getByRole("button", { name: "Record reviewed refraction", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Existing glasses / lensometry", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open import inbox", exact: true }).click();
  await page.getByLabel("Source patient identifier", { exact: true }).fill(`SOURCE-${surname}`);
  await page.getByRole("button", { name: "Send simulated result", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Subjective refraction", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Confirm EHR patient", { exact: true }).selectOption(patientId);
  await page.getByLabel("Your draft encounter", { exact: true }).selectOption({ index: 1 });
  await expect(page.getByLabel("Your draft encounter", { exact: true })).toHaveValue(
    new RegExp(`^${encounterId}\\|`),
  );
  await page
    .getByLabel(
      "I verified the source patient, encounter, laterality, units, and cylinder convention.",
    )
    .check();
  await page.getByRole("button", { name: "Accept into encounter", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${encounterId}/refractions$`));
  await expect(page.locator(".measurement-summary").filter({ hasText: "-1.125" })).toBeVisible();
  await page.getByRole("link", { name: "Return to encounter", exact: true }).click();
  await page.getByRole("button", { name: "Review & sign", exact: true }).click();
  await page
    .getByLabel("I reviewed the patient, laterality, findings, assessment, and plan.")
    .check();
  await page.getByRole("button", { name: "Sign encounter", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Reviewed refractions at signing", exact: true }),
  ).toBeVisible();
  const exported = await page.request.get(`${patientPath}/export`);
  expect(exported.ok()).toBe(true);
  const zip = unzipSync(await exported.body()),
    record = JSON.parse(strFromU8(zip["record.json"]));
  expect(record.schemaVersion).toBe(7);
  expect(record.encounters[0].refractions).toHaveLength(2);
  expect(record.encounters[0].signedSnapshot.refractions).toHaveLength(2);
  expect(
    record.encounters[0].refractions.find((r: { importId: string | null }) => r.importId)
      .importedFrom.rawPayload,
  ).toContain(`SOURCE-${surname}`);
  expect(zip[`encounters/${encounterId}/signed-original.pdf`].length).toBeGreaterThan(1000);
  expect((await page.request.get(`/api/encounters/${encounterId}/pdf`)).ok()).toBe(true);
});
test("connector API accepts retries, exposes no read endpoint, and honors revocation", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/settings/integrations");
  const name = `Synthetic connector ${Date.now()}`;
  await page.getByLabel("Connection name", { exact: true }).fill(name);
  await page.getByLabel("Manufacturer", { exact: true }).fill("Synthetic");
  await page.getByLabel("Model", { exact: true }).fill("Protocol v1");
  await page.getByRole("button", { name: "Register source", exact: true }).click();
  const card = page
    .locator("section.card")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Create ingest token", exact: true }).click();
  await expect(card.locator(".token-value")).toBeVisible();
  const token = await card.locator(".token-value").innerText();
  const connectionId = (await card.locator("small.mono").innerText())
    .replace("Connection ID: ", "")
    .trim();
  const message = {
    schemaVersion: 1,
    messageId: `api-${Date.now()}`,
    patient: { sourceId: "UNMATCHED-SYNTHETIC" },
    refraction: {
      stage: "OBJECTIVE",
      cylinderConvention: "MINUS",
      measuredAt: null,
      eyes: { OD: { sphere: "-1.125" } },
    },
  };
  const headers = { Authorization: `Bearer ${token}`, "X-Iris-Connection-Id": connectionId };
  const first = await page.request.post("/api/v1/instrument-results", { headers, data: message });
  expect(first.status()).toBe(202);
  const receipt = await first.json();
  expect(
    (await page.request.post("/api/v1/instrument-results", { headers, data: message })).status(),
  ).toBe(200);
  expect((await page.request.get("/api/v1/instrument-results", { headers })).status()).toBe(405);
  await page.goto(`/imports/${receipt.importId}`);
  await expect(page.getByText("Unknown — not inferred", { exact: true })).toBeVisible();
  await expect(
    page.getByLabel(
      "I acknowledge that the measurement time is unknown; the receipt time will remain separate.",
    ),
  ).toBeVisible();
  await page.goto("/settings/integrations");
  await card.getByRole("button", { name: "Revoke token", exact: true }).click();
  await expect(card.getByText("revoked", { exact: true })).toBeVisible();
  expect(
    (
      await page.request.post("/api/v1/instrument-results", {
        headers,
        data: { ...message, messageId: "after-revocation" },
      })
    ).status(),
  ).toBe(401);
});

test("CSV upload validates the documented format and retains malformed imports for review", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/imports");
  await page
    .getByLabel("Source connection", { exact: true })
    .selectOption("practice-meadow-simulator");
  await page.getByLabel("File format", { exact: true }).selectOption("CSV");
  await page
    .getByLabel("Measurement file", { exact: true })
    .setInputFiles("public/examples/refraction.csv");
  await page.getByRole("button", { name: "Upload for review", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Objective / autorefraction", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".measurement-summary")).toContainText("sphere -1.125 D");
  await page.getByRole("link", { name: "Back to inbox", exact: true }).click();
  await page
    .getByLabel("Source connection", { exact: true })
    .selectOption("practice-meadow-simulator");
  await page.getByLabel("File format", { exact: true }).selectOption("CSV");
  await page.getByLabel("Measurement file", { exact: true }).setInputFiles({
    name: "malformed.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("unsupported,columns\nnot,a-reading"),
  });
  await page.getByRole("button", { name: "Upload for review", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Result needs format correction", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Accept into encounter", exact: true }),
  ).toHaveCount(0);
});
