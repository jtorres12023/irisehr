import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("doctor@iris.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}
async function startExam(page: Page) {
  await signIn(page);
  await page.goto("/patients/new");
  await page.getByLabel("First name", { exact: true }).fill("Synthetic Entry");
  await page.getByLabel("Last name", { exact: true }).fill(`Browser-${Date.now()}`);
  await page.getByLabel("Date of birth", { exact: true }).fill("1990-01-02");
  await page.getByRole("button", { name: "Create patient record" }).click();
  await expect(page).toHaveURL(/\/patients\/(?!new$)[^/]+$/);
  const patientPath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start encounter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Review & sign", exact: true })).toBeVisible();
  return patientPath;
}

test("measurement steppers preserve precision, blanks and explicit states; keyboard navigation and save work", async ({
  page,
}) => {
  await startExam(page);
  await page
    .getByRole("navigation", { name: "Exam sections" })
    .getByRole("button", { name: "Refraction & keratometry" })
    .click();
  const sphere = page.getByLabel("Manifest sphere OD", { exact: true });
  await expect(
    page.getByRole("button", { name: "Increase Manifest sphere OD by 0.25 D", exact: true }),
  ).toBeDisabled();
  await expect(sphere).toHaveAttribute("role", "textbox");
  await sphere.fill("-1.125");
  await expect(sphere).toHaveAttribute("role", "spinbutton");
  await sphere.press("ArrowUp");
  await expect(sphere).toHaveValue("-0.875");
  await page.getByLabel("Power step", { exact: true }).selectOption("0.125");
  await expect(sphere).toHaveValue("-0.875");
  await sphere.press("ArrowDown");
  await expect(sphere).toHaveValue("-1.000");
  await sphere.press("Tab");
  await expect(page.getByLabel("Manifest cylinder OD", { exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const axis = page.getByLabel("Manifest axis OD", { exact: true });
  await expect(axis).toBeFocused();
  await axis.fill("179");
  await page.getByLabel("Axis step", { exact: true }).selectOption("5");
  await axis.press("ArrowUp");
  await expect(axis).toHaveValue("180");
  await expect(
    page.getByRole("button", { name: "Increase Manifest axis OD by 5 °", exact: true }),
  ).toBeDisabled();
  const cylinder = page.getByLabel("Manifest cylinder OD", { exact: true });
  await cylinder.fill("Unknown");
  await cylinder.press("ArrowUp");
  await expect(cylinder).toHaveValue("Unknown");
  await expect(page.getByLabel("Manifest sphere OS", { exact: true })).toHaveValue("");
  await sphere.fill("-1.125");
  const saveRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname.startsWith("/encounters/"),
    { timeout: 1000 },
  );
  await page.keyboard.press("Control+s");
  await saveRequest;
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Manifest sphere OD", { exact: true })).toHaveValue("-1.125");
  await expect(page.getByLabel("Manifest cylinder OD", { exact: true })).toHaveValue("Unknown");
});

test("personal phrases append and undo explicitly, survive reload and retain source evidence", async ({
  page,
}) => {
  const patientPath = await startExam(page);
  const label = `Synthetic phrase ${Date.now()}`;
  const text = "Synthetic clinician-authored phrase for a browser test.";
  const plan = page.getByRole("textbox", { name: "Plan & follow-up", exact: true });
  await plan.fill("Existing synthetic plan.");
  const opener = page.getByRole("button", {
    name: "Quick phrases for Plan & follow-up",
    exact: true,
  });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Quick phrases", exact: true });
  await dialog.getByText("Create a personal phrase", { exact: true }).click();
  await dialog.getByLabel("Phrase name", { exact: true }).fill(label);
  await dialog.getByLabel("Phrase text", { exact: true }).fill(text);
  await dialog.getByRole("button", { name: "Save personal phrase", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "Phrase preview" })).toContainText(text);
  await dialog.getByRole("button", { name: "Append phrase", exact: true }).click();
  await expect(plan).toHaveValue(`Existing synthetic plan.\n${text}`);
  await expect(opener).toBeFocused();
  const note = page.locator(".exam-note").filter({ has: plan });
  await note.getByRole("button", { name: "Undo phrase", exact: true }).click();
  await expect(plan).toHaveValue("Existing synthetic plan.");
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  await opener.click();
  await dialog.getByLabel("Search my phrases", { exact: true }).fill(label);
  await dialog.getByRole("button", { name: label, exact: true }).click();
  await dialog.getByRole("button", { name: "Append phrase", exact: true }).click();
  await plan.fill(`Existing synthetic plan.\n${text}\nLater manual edit.`);
  await expect(note.getByRole("button", { name: "Undo phrase", exact: true })).toBeDisabled();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  const exported = await page.request.get(`${patientPath}/export`);
  expect(exported.status()).toBe(200);
  const record = JSON.parse(strFromU8(unzipSync(await exported.body())["record.json"]));
  expect(record.encounters[0].phraseUses).toHaveLength(3);
  expect(
    record.encounters[0].phraseUses.filter((use: { kind: string }) => use.kind === "UNDO"),
  ).toHaveLength(1);
  expect(record.encounters[0].phraseUses[0].snapshot).toMatchObject({
    label,
    text,
    version: 1,
    target: "plan",
  });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Plan & follow-up", exact: true })).toHaveValue(
    `Existing synthetic plan.\n${text}\nLater manual edit.`,
  );
  await page
    .getByRole("button", { name: "Quick phrases for Plan & follow-up", exact: true })
    .click();
  await dialog.getByLabel("Search my phrases", { exact: true }).fill(label);
  await expect(dialog.getByRole("button", { name: label, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
});

test("mobile refraction groups remain usable and shortcut help restores focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto("/encounters/encounter-emma-draft");
  const help = page.getByRole("button", { name: "Keyboard shortcuts", exact: true });
  await help.click();
  await expect(
    page.getByRole("dialog", { name: "Exam keyboard shortcuts", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toBeFocused();
  await page
    .getByRole("navigation", { name: "Exam sections" })
    .getByRole("button", { name: "Refraction & keratometry" })
    .click();
  const right = await page
    .getByRole("group", { name: "Right eye refraction", exact: true })
    .boundingBox();
  const left = await page
    .getByRole("group", { name: "Left eye refraction", exact: true })
    .boundingBox();
  expect(left!.y).toBeGreaterThan(right!.y);
  expect(left!.x + left!.width).toBeLessThanOrEqual(390);
  const button = await page
    .getByRole("button", { name: "Increase Manifest sphere OD by 0.25 D", exact: true })
    .boundingBox();
  expect(button!.width).toBeGreaterThanOrEqual(44);
  expect(button!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
