import { test, expect } from "@playwright/test";
const password = process.env.SEED_PASSWORD!;
async function signIn(page: import("@playwright/test").Page, email = "doctor@iris.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
test("clinician charts, signs, amends, prescribes, releases, and exports", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Patients", exact: true }).click();
  await page.getByRole("link", { name: "Add patient", exact: true }).click();
  const lastName = `Browser-${Date.now()}`;
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill(lastName);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page.getByRole("heading", { name: `Synthetic ${lastName}` })).toBeVisible();
  const patientPath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start encounter", exact: true }).click();
  await page.getByLabel("Chief complaint", { exact: true }).fill("Synthetic distance blur.");
  await page.getByLabel("Manifest sphere OD", { exact: true }).fill("-1.25");
  await page.getByLabel("Manifest sphere OS", { exact: true }).fill("-1.50");
  await page.getByLabel("Assessment", { exact: true }).fill("Synthetic bilateral myopia.");
  await page
    .getByLabel("Plan & follow-up", { exact: true })
    .fill("Synthetic spectacle update and follow-up.");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.reload();
  await expect(page.getByLabel("Manifest sphere OD", { exact: true })).toHaveValue("-1.25");
  await page.getByRole("button", { name: "Review & sign", exact: true }).click();
  await page
    .getByLabel("I reviewed the patient, laterality, findings, assessment, and plan.")
    .check();
  await page.getByRole("button", { name: "Sign encounter", exact: true }).click();
  await expect(page.getByText("Signed by Dr. Alex Morgan", { exact: false })).toBeVisible();
  await page
    .getByLabel("Addendum", { exact: true })
    .fill("Synthetic correction: follow-up in one year.");
  await page
    .getByLabel(
      "I reviewed this correction and understand it becomes a permanent part of the record.",
    )
    .check();
  await page.getByRole("button", { name: "Sign addendum", exact: true }).click();
  await expect(
    page.getByText("Synthetic correction: follow-up in one year.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "New prescription", exact: true }).click();
  await page.getByLabel("OD sphere", { exact: true }).fill("-1.25");
  await page.getByLabel("OS sphere", { exact: true }).fill("-1.50");
  await page
    .getByLabel(
      "I reviewed this final prescription and completed the relevant examination or fitting.",
    )
    .check();
  await page.getByRole("button", { name: "Issue final prescription" }).click();
  await expect(
    page.getByRole("heading", { name: "Spectacle prescription", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel(/Acknowledgment reference or refusal details/)
    .fill("Synthetic signed paper receipt reference TEST-001.");
  await page
    .getByLabel(
      "I delivered this prescription and retained the acknowledgment or documented refusal.",
    )
    .check();
  await page.getByRole("button", { name: "Record paper release" }).click();
  await expect(page.getByText("released", { exact: true })).toBeVisible();
  const response = await page.request.get(`${patientPath}/export`);
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("application/zip");
  expect((await response.body()).subarray(0, 2).toString()).toBe("PK");
});
test("front desk cannot read or sign clinical charts", async ({ page }) => {
  await signIn(page, "frontdesk@iris.test");
  await page.goto("/encounters/encounter-emma-prior");
  await expect(page.getByRole("heading", { name: "Access is limited" })).toBeVisible();
  expect((await page.request.get("/api/encounters/encounter-emma-prior/pdf")).status()).toBe(403);
});
test("practice switch isolates patient search", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("Practice", { exact: true }).selectOption("practice-river");
  await page.getByRole("button", { name: "Switch practice", exact: true }).click();
  await expect(page.locator(".breadcrumb")).toContainText("Riverbend Eye Care");
  await page.goto("/patients?q=Wilson");
  await expect(page.getByRole("heading", { name: "No patients found" })).toBeVisible();
  await page.goto("/patients/patient-emma");
  await expect(page.getByRole("heading", { name: "Record not found." })).toBeVisible();
});
test("document uploads remain quarantined and invalid file signatures are rejected", async ({
  page,
}) => {
  await signIn(page);
  const uploaded = await page.request.post("/api/documents", {
    headers: { origin: process.env.APP_ORIGIN! },
    multipart: {
      patientId: "patient-emma",
      file: {
        name: "synthetic-report.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.7\nSynthetic quarantine test only\n%%EOF"),
      },
    },
  });
  expect(uploaded.status()).toBe(201);
  const document = await uploaded.json();
  expect(document.status).toBe("QUARANTINED");
  expect((await page.request.get(`/api/documents/${document.id}`)).status()).toBe(404);
  const rejected = await page.request.post("/api/documents", {
    headers: { origin: process.env.APP_ORIGIN! },
    multipart: {
      patientId: "patient-emma",
      file: {
        name: "disguised.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("<script>not a PDF</script>"),
      },
    },
  });
  expect(rejected.status()).toBe(400);
  const crossOrigin = await page.request.post("/api/documents", {
    headers: { origin: "https://untrusted.example" },
    multipart: {
      patientId: "patient-emma",
      file: { name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") },
    },
  });
  expect(crossOrigin.status()).toBe(403);
});
test("schedule uses practice timezone and rejects provider overlaps", async ({ page }) => {
  const d = new Date(
    Date.UTC(2080 + Math.floor(Math.random() * 1000), Math.floor(Math.random() * 12), 1),
  );
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  const day = d.toISOString().slice(0, 10);
  await signIn(page);
  await page.goto(`/schedule?date=${day}&view=day&patient=patient-emma`);
  await expect(page.getByRole("region", { name: "day calendar" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const time = `${day}T09:00`;
  await page.getByLabel("Date & time (America/Boise)", { exact: true }).fill(time);
  await page.getByLabel("Visit reason", { exact: true }).fill("Synthetic scheduling test");
  await page.getByRole("button", { name: "Schedule appointment", exact: true }).click();
  await expect(page.locator(".schedule-booking").getByRole("status")).toContainText(
    "Appointment scheduled for Emma",
  );
  await page.getByLabel("Date & time (America/Boise)", { exact: true }).fill(time);
  await page.getByRole("button", { name: "Schedule appointment", exact: true }).click();
  await expect(
    page.getByText("This time overlaps another appointment for the patient or provider.", {
      exact: true,
    }),
  ).toBeVisible();
});
