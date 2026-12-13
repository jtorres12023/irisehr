import { describe, it, expect } from "vitest";
import { findingsSchema, patientSchema, prescriptionSchema } from "../src/lib/clinical";
import { hashPassword, checkPassword } from "../src/lib/password";
import { can } from "../src/lib/auth";
import { fileType, documentPath } from "../src/lib/documents";
import { PDFDocument } from "pdf-lib";
import { textPdf } from "../src/lib/pdf";

const findings = { measuredAt: "2026-11-29T10:00:00Z" };
const eye = {
  sphere: "-1.25",
  cylinder: "-0.50",
  axis: "180",
  add: "",
  brand: "Example lens",
  baseCurve: "8.6",
  diameter: "14.2",
};
describe("clinical validation", () => {
  it("retains blank findings and never supplies normal defaults", () => {
    expect(findingsSchema.parse(findings).pupilsOD).toBeUndefined();
  });
  it("requires method when pressure is entered", () => {
    expect(findingsSchema.safeParse({ ...findings, iopOD: "16" }).success).toBe(false);
    expect(findingsSchema.safeParse({ ...findings, iopOD: "16", iopMethod: "iCare" }).success).toBe(
      true,
    );
  });
  it("rejects nonnumeric powers and invalid axes", () => {
    expect(findingsSchema.safeParse({ ...findings, sphereOD: "abc" }).success).toBe(false);
    expect(findingsSchema.safeParse({ ...findings, axisOS: "181" }).success).toBe(false);
  });
  it("rejects hidden or unexpected finding fields", () => {
    expect(findingsSchema.safeParse({ ...findings, signedBy: "someone" }).success).toBe(false);
  });
  it("accepts explicit unknown and unassessed values", () => {
    expect(
      findingsSchema.safeParse({ ...findings, sphereOD: "Unknown", axisOS: "Not assessed" })
        .success,
    ).toBe(true);
  });
  it("requires contact lens parameters and a reason for shortened validity", () => {
    const expires = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const rx = {
      kind: "CONTACT_LENS",
      patientId: "test",
      expiresAt: expires,
      medicalReason: "",
      parameters: { OD: eye, OS: eye, notes: "" },
    };
    expect(prescriptionSchema.safeParse(rx).success).toBe(false);
    expect(
      prescriptionSchema.safeParse({ ...rx, medicalReason: "Clinical follow-up required" }).success,
    ).toBe(true);
    expect(
      prescriptionSchema.safeParse({
        ...rx,
        medicalReason: "Clinical follow-up required",
        parameters: { ...rx.parameters, OD: { ...eye, brand: "" } },
      }).success,
    ).toBe(false);
  });
  it("requires an axis for nonzero cylinder", () => {
    expect(
      prescriptionSchema.safeParse({
        kind: "SPECTACLE",
        patientId: "test",
        expiresAt: "2099-01-01",
        medicalReason: "",
        parameters: { OD: { ...eye, axis: "" }, OS: eye, notes: "" },
      }).success,
    ).toBe(false);
  });
});
describe("development security utilities", () => {
  it("salts password hashes and rejects wrong passwords", () => {
    const hash = hashPassword("long-password");
    expect(hash).not.toEqual(hashPassword("long-password"));
    expect(checkPassword("long-password", hash)).toBe(true);
    expect(checkPassword("wrong", hash)).toBe(false);
  });
  it("does not grant clinical authority through admin or front-desk roles", () => {
    expect(can({ roles: ["ADMIN"] }, "sign")).toBe(false);
    expect(can({ roles: ["FRONT_DESK"] }, "readChart")).toBe(false);
    expect(can({ roles: ["TECHNICIAN"] }, "sign")).toBe(false);
  });
  it("rejects upload types by signature, not extension", () => {
    expect(fileType(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(() => fileType(Buffer.from("<script>"))).toThrow();
    expect(() => documentPath("../../secrets")).toThrow();
  });
  it("paginates a long signed document into readable PDF pages", async () => {
    const bytes = await textPdf("Synthetic practice", "Synthetic record", [
      ["Long finding", "Clinical finding with full review. ".repeat(1500)],
    ]);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(2);
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
