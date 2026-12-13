import { beforeAll, afterAll, expect, it } from "vitest";
import { makeClient } from "../src/lib/client";
import { db } from "../src/lib/db";
import { patientDirectory } from "../src/lib/patients/directory";
import { findSchedulingPatients } from "../src/lib/scheduling/service";
import { patientSearchFixture } from "./helpers/patient-search-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
let f: Awaited<ReturnType<typeof patientSearchFixture>>;
beforeAll(async () => {
  f = await patientSearchFixture(owner);
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function both(query: string, id: string) {
  const directory = await patientDirectory(f.desk, { q: query }),
    booking = await findSchedulingPatients(f.desk, query);
  expect(directory.patients.map((p) => p.id)).toEqual([id]);
  expect(directory.count).toBe(1);
  expect(booking.patients.map((p) => p.id)).toEqual([id]);
}
it("finds first/last, reversed/comma, case and whitespace variants in both workflows", async () => {
  for (const q of [
    "Jordan Marlowe",
    "Marlowe, Jordan",
    "Marlowe Jordan",
    "  jOrDaN   mArLoWe  ",
    "C1B-JORDAN",
  ])
    await both(q, f.jordan);
  expect((await patientDirectory(f.desk, { q: "Marlowe" })).count).toBe(2);
});
it("preserves multi-part, apostrophe and hyphenated names without inventing fuzzy matches", async () => {
  for (const q of ["Mary Jane O'Neil-Smith", "O'Neil-Smith, Mary Jane"]) await both(q, f.complex);
  await both("Ana María de la Cruz", f.multipart);
  await both("Cruz, Ana María", f.multipart);
  expect((await patientDirectory(f.desk, { q: "Jordxn Marlowe" })).count).toBe(0);
});
it("does not combine tokens from different people or broaden punctuation into all patients", async () => {
  for (const q of ["Taylor Marlowe", ",,", "not-a-patient", "%' OR '1'='1"]) {
    expect((await patientDirectory(f.desk, { q })).count).toBe(0);
    expect((await findSchedulingPatients(f.desk, q)).patients).toEqual([]);
  }
  await both("REF_%", f.literal);
  await both("%_", f.literal);
});
it("matches formatted and normalized phones and returns each matching identity once", async () => {
  for (const q of ["+1 (208) 555-0146", "2085550146", "0146"]) await both(q, f.jordan);
  expect((await findSchedulingPatients(f.desk, "C1B-JORDAN")).patients[0].dateOfBirth).toBe(
    "1992-08-19",
  );
});
it("keeps birthday lookup booking-only and retains its minimum-query contract", async () => {
  expect(
    (await findSchedulingPatients(f.desk, "1992-08-19")).patients.some((p) => p.id === f.jordan),
  ).toBe(true);
  expect((await patientDirectory(f.desk, { q: "1992-08-19" })).count).toBe(0);
  await expect(findSchedulingPatients(f.desk, "J")).rejects.toThrow();
});
it("keeps count, pages, stable ordering and booking limits consistent", async () => {
  const first = await patientDirectory(f.desk, { q: "Pagination" }),
    second = await patientDirectory(f.desk, { q: "Pagination", page: "2" });
  expect(first.count).toBe(26);
  expect(first.patients).toHaveLength(25);
  expect(second.count).toBe(26);
  expect(second.patients).toHaveLength(1);
  expect(new Set([...first.patients, ...second.patients].map((p) => p.id)).size).toBe(26);
  expect((await patientDirectory(f.desk, { q: "Pagination", page: "99999" })).page).toBe(2);
  const booking = await findSchedulingPatients(f.desk, "Pagination");
  expect(booking.patients).toHaveLength(20);
  expect(booking.more).toBe(true);
  expect(booking.patients.map((p) => p.id)).toEqual(first.patients.slice(0, 20).map((p) => p.id));
});
it("clamps stale pagination for changed searches and no-results rather than hiding a saved patient", async () => {
  const found = await patientDirectory(f.desk, { q: "Jordan Marlowe", page: "20" });
  expect(found.page).toBe(1);
  expect(found.patients[0].id).toBe(f.jordan);
  const empty = await patientDirectory(f.desk, { q: "not-a-patient", page: "2" });
  expect(empty.page).toBe(1);
  expect(empty.count).toBe(0);
  expect(empty.patients).toEqual([]);
});
it("preserves tenant, role and field boundaries without reusing booking authorization", async () => {
  for (const q of ["Jordan Marlowe", "C1B-JORDAN", "2085550146"]) {
    await both(q, f.jordan);
    const foreign = await patientDirectory({ ...f.desk, practiceId: f.otherPractice }, { q });
    expect(foreign.count).toBe(1);
    expect(foreign.patients[0].id).not.toBe(f.jordan);
  }
  expect((await patientDirectory(f.tech, { q: "Jordan Marlowe" })).patients[0].id).toBe(f.jordan);
  expect(
    Object.hasOwn((await patientDirectory(f.tech, { q: "Jordan Marlowe" })).patients[0], "email"),
  ).toBe(false);
  await expect(findSchedulingPatients(f.tech, "Jordan Marlowe")).rejects.toThrow("role");
  await expect(patientDirectory(f.clock, { q: "Jordan Marlowe" })).rejects.toThrow("role");
});
it("audits counts without recording patient search text or contact details", async () => {
  await patientDirectory(f.desk, { q: "Jordan Marlowe" });
  await findSchedulingPatients(f.desk, "2085550146");
  const events = await owner.auditEvent.findMany({
    where: {
      practiceId: f.practice,
      action: { in: ["PATIENT_DIRECTORY_VIEWED", "SCHEDULING_PATIENT_SEARCHED"] },
    },
  });
  expect(events.length).toBeGreaterThan(0);
  for (const event of events) {
    const detail = event.detail as Record<string, unknown>;
    expect(Object.keys(detail)).toHaveLength(1);
    expect(typeof Object.values(detail)[0]).toBe("number");
  }
});
