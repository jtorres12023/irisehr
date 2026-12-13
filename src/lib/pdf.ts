import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { bilateralFields, noteFields, contactFields, type Findings } from "./clinical";
import { summarizeRefraction, stageLabels, type RefractionView } from "./instruments/contract";

// Saved PDF bytes are generated once at signing. Later template changes cannot change them.
export async function clinicalPdf(input: {
  practice: string;
  address: string;
  patient: string;
  dob: string;
  mrn: string;
  template: string;
  findings: Findings;
  diagnosis: string;
  procedures: string;
  signedBy: string;
  signedAt: string;
  allergies: string;
  medications: string;
  history: string;
  refractions?: RefractionView[];
  startingPoints?: import("./refraction-workflow").StartingPointHistory[];
  additionalHistory?: [string, string][];
}) {
  const sections: [string, string][] = [
    ["Patient", `${input.patient} | DOB ${input.dob} | ${input.mrn}`],
    ["Encounter", input.template],
    ["Allergies at signing", input.allergies || "Unknown"],
    ["Medications at signing", input.medications || "Not reviewed"],
    ["History at signing", input.history.trim() || "Not documented"],
    ...(input.additionalHistory || []),
    ...noteFields
      .slice(0, 2)
      .map((f): [string, string] => [f.label, input.findings[f.key] || "Not documented"]),
    ...bilateralFields.map((f): [string, string] => [
      f.label,
      `OD: ${input.findings[`${f.key}OD`] || "Not documented"} | OS: ${input.findings[`${f.key}OS`] || "Not documented"} (${f.unit})`,
    ]),
    [
      "IOP method / measurement time",
      `${input.findings.iopMethod || "Not documented"} | ${input.findings.measuredAt || "Not documented"}`,
    ],
    ...[...noteFields.slice(2), ...(input.template.includes("Contact") ? contactFields : [])].map(
      (f): [string, string] => [f.label, input.findings[f.key] || "Not documented"],
    ),
    ...(input.refractions || []).map((r): [string, string] => [
      `Reviewed refraction: ${stageLabels[r.measurements.stage]}`,
      `${summarizeRefraction(r.measurements)}\nSource: ${r.source.name}; ${r.source.kind}; ${r.source.adapter || "manual"}; message ${r.source.messageId || "not applicable"}\nReviewed by ${r.reviewerName} at ${r.recordedAt}${r.reviewNote ? `\nReview note: ${r.reviewNote}` : ""}`,
    ]),
    ["Manifest cylinder convention", input.findings.cylinderConvention || "Not documented"],
    ...(input.startingPoints || []).map((s): [string, string] => [
      `Objective starting point ${s.kind === "UNDO" ? "undone" : "copied"}`,
      `${s.sourceName}; ${s.actorName}; ${s.at}; operation ${s.operationId}\n${Object.entries(
        s.after,
      )
        .map(([key, value]) => `${key}: ${s.before[key] || "blank"} -> ${value || "blank"}`)
        .join("; ")}`,
    ]),
    ["Diagnosis codes", input.diagnosis || "Not specified"],
    ["Procedure codes", input.procedures || "Not specified"],
    ["Signed", `${input.signedBy} | ${input.signedAt}`],
  ];
  return textPdf(input.practice, input.address, sections);
}

export async function textPdf(title: string, subtitle: string, sections: [string, string][]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica),
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Standard PDF fonts cannot encode arbitrary Unicode. Preserve full Unicode in JSON/HTML;
  // render unsupported characters visibly rather than silently dropping clinical information.
  const safe = (s: string) =>
    s
      .replace(/−/g, "-")
      .replace(/°/g, "degrees")
      .replace(/[–—]/g, "-")
      .replace(/’/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[^\x20-\x7E\n]/g, (c) => `[U+${c.codePointAt(0)!.toString(16).toUpperCase()}]`);
  let page = pdf.addPage([612, 792]),
    y = 744;
  function newPage() {
    page = pdf.addPage([612, 792]);
    y = 744;
  }
  function line(text: string, heading = false, size = 10) {
    const words = safe(text).split(/\s+/);
    let row = "";
    const face = heading ? bold : font;
    for (const word of words) {
      // Break long tokens as well as normal prose to keep every line inside the page.
      for (const piece of word.match(/.{1,65}/g) || [""]) {
        const candidate = row ? `${row} ${piece}` : piece;
        if (face.widthOfTextAtSize(candidate, size) > 510 && row) {
          if (y < 55) newPage();
          page.drawText(row, { x: 50, y, font: face, size, color: rgb(0.12, 0.17, 0.2) });
          y -= 15;
          row = piece;
        } else row = candidate;
      }
    }
    if (y < 55) newPage();
    page.drawText(row, { x: 50, y, font: face, size, color: rgb(0.12, 0.17, 0.2) });
    y -= 15;
  }
  line(title, true, 18);
  y -= 6;
  line(subtitle);
  line("SYNTHETIC DEVELOPMENT RECORD - NOT FOR PATIENT CARE", true, 9);
  y -= 15;
  for (const [label, content] of sections) {
    if (y < 90) newPage();
    line(label, true);
    for (const paragraph of content.split("\n")) line(paragraph);
    y -= 9;
  }
  const pages = pdf.getPages();
  pages.forEach((p, index) =>
    p.drawText(`Iris | Synthetic record | Page ${index + 1} of ${pages.length}`, {
      x: 50,
      y: 28,
      font,
      size: 8,
    }),
  );
  return Buffer.from(await pdf.save());
}
