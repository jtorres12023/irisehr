import { createHash } from "node:crypto";
import {
  daySchema,
  localInstant,
  period,
  shiftDay,
  windowsSchema,
  withinHours,
} from "../scheduling/calendar";
export const importer = "Demo dataset importer";
export type SeedRecord = {
  table: string;
  key: string;
  scenario: string;
  data: Record<string, unknown>;
};
export type Ref = (table: string, key: string) => string;
export const staffCast = [
  ["alex-morgan", "Dr. Alex Morgan", "doctor@iris.test", ["ADMIN", "OPTOMETRIST"], "optometrist"],
  ["priya-shah", "Dr. Priya Shah", "priya@iris.test", ["OPTOMETRIST"], "optometrist"],
  ["jamie-lee", "Jamie Lee", "tech@iris.test", ["TECHNICIAN"], "pretesting"],
  ["elena-vasquez", "Elena Vasquez", "elena@iris.test", ["TECHNICIAN"], "pretesting"],
  ["taylor-reed", "Taylor Reed", "frontdesk@iris.test", ["FRONT_DESK"], "reception"],
  ["marcus-chen", "Marcus Chen", "marcus@iris.test", ["FRONT_DESK"], "reception"],
  ["rachel-bennett", "Rachel Bennett", "optical@iris.test", ["FRONT_DESK"], "optical"],
  ["melissa-grant", "Melissa Grant", "manager@iris.test", ["ADMIN"], "administration"],
  ["owen-price", "Owen Price", "billing@iris.test", ["FRONT_DESK"], "billing"],
  ["samira-patel", "Samira Patel", "samira@iris.test", ["FRONT_DESK"], "optical"],
] as const;
const featured = [
  ["Emma", "Wilson", "1988-04-12"],
  ["James", "Carter", "1972-09-23"],
  ["Sophia", "Chen", "1995-02-17"],
  ["Oliver", "Brooks", "1965-11-05"],
  ["Ava", "Patel", "2001-06-30"],
  ["Lucas", "Rivera", "1980-08-14"],
  ["Mia", "Anderson", "1990-12-03"],
  ["Grace", "Thompson", "1954-02-08"],
  ["Liam", "Parker", "2014-09-08"],
  ["Robert", "Ellis", "1958-02-10"],
  ["Benjamin", "Ortiz", "1986-07-21"],
  ["Nora", "Bennett", "1993-11-16"],
];
const supporting = [
  "Amelia Hayes",
  "Ethan Foster",
  "Isabella Reed",
  "Mason Sullivan",
  "Charlotte Kim",
  "Henry Wallace",
  "Harper Nguyen",
  "Daniel Ross",
  "Evelyn Scott",
  "Sebastian Cruz",
  "Abigail Hughes",
  "Jack Coleman",
  "Ella Torres",
  "Samuel Diaz",
  "Scarlett Morris",
  "David Flores",
  "Victoria Powell",
  "Joseph Ward",
  "Madison Bell",
  "Leo Richardson",
  "Luna Cooper",
  "Gabriel Wood",
  "Penelope Barnes",
  "Isaac Henderson",
  "Aria Sanders",
  "Anthony Mitchell",
  "Chloe Ramirez",
  "Dylan Peterson",
  "Layla Howard",
  "Nathan Gray",
  "Riley Watson",
  "Thomas Bryant",
  "Zoey Russell",
  "Julian Griffin",
  "Lillian Kelly",
  "Andrew Price",
  "Hannah Simmons",
  "Joshua Jenkins",
  "Addison Perry",
  "Christopher Long",
  "Natalie Washington",
  "Caleb Butler",
  "Audrey Brooks",
  "Ryan Alexander",
  "Savannah Fisher",
  "Adrian Gonzales",
  "Brooklyn Bryant",
  "Christian Shaw",
  "Claire Reynolds",
  "Jonathan Spencer",
  "Stella Hart",
  "Aaron West",
  "Violet Cole",
  "Charles Mason",
  "Hazel Brooks",
  "Cameron Gibson",
  "Lucy Palmer",
  "Connor Wells",
  "Caroline Dunn",
  "Eli Bishop",
  "Alice Porter",
  "Nicholas Grant",
  "Sarah Lane",
  "Austin Murphy",
  "Naomi Harper",
  "Ian Douglas",
  "Eliza Stone",
  "Wesley Simmons",
];
const slug = (s: string) => s.toLowerCase().replaceAll(" ", "-");
export function patientRoster() {
  return [
    ...featured,
    ...supporting.map((name, i) => [
      ...name.split(" "),
      `${1950 + ((i * 7) % 58)}-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")}`,
    ]),
  ].map(([firstName, lastName, dob], i) => ({
    key: slug(firstName + " " + lastName),
    firstName,
    lastName,
    dob,
    mrn: `MV-${String(1001 + i)}`,
    phone: `(208) 555-${String(100 + i).padStart(4, "0")}`,
    email: `${slug(firstName + " " + lastName)}@patients.iris.test`,
    guardian: i === 8 ? "Morgan Parker — parent; (208) 555-0190" : "",
  }));
}
export function foundationRecords(anchor: string, ref: Ref): SeedRecord[] {
  daySchema.parse(anchor);
  const records: SeedRecord[] = [];
  const add = (table: string, key: string, scenario: string, data: Record<string, unknown>) => {
    records.push({ table, key, scenario, data: { id: ref(table, key), ...data } });
    return ref(table, key);
  };
  const practice = add("Practice", "meadow-vision", "practice-foundation", {
    name: "Meadow Vision",
    timezone: "America/Boise",
    address: "1240 Alder Way, Suite 200, Boise, ID 83702",
  });
  const river = add("Practice", "riverbend", "practice-foundation", {
    name: "Riverbend Eye Care",
    timezone: "America/Boise",
    address: "680 Willow Court, Eagle, ID 83616",
  });
  const locs: Record<string, string> = {};
  for (const [key, name, address, p] of [
    ["boise", "Boise Downtown", "1240 Alder Way, Suite 200, Boise, ID 83702", practice],
    ["meridian", "Meridian Village", "865 Juniper Loop, Suite 110, Meridian, ID 83642", practice],
    ["riverbend-office", "Eagle Office", "680 Willow Court, Eagle, ID 83616", river],
  ])
    locs[key] = add("Location", key, "practice-foundation", { practiceId: p, name, address });
  const stamp = { actorName: importer, updatedAt: "$LOAD_TIME" };
  const duties = [
    ["optometrist", "Optometrist"],
    ["pretesting", "Pretesting"],
    ["reception", "Reception"],
    ["optical", "Optical"],
    ["administration", "Office management"],
    ["billing", "Billing"],
  ];
  for (const [key, name] of duties)
    add("StaffFunction", key, "staff-roster", { practiceId: practice, name, ...stamp });
  for (const [key, name, email, roles, duty] of staffCast) {
    add("User", key, "staff-roster", { name, email, passwordHash: "$PASSWORD_HASH" });
    add("Membership", key, "staff-roster", {
      practiceId: practice,
      userId: ref("User", key),
      roles: [...roles],
      timekeepingManager: key === "melissa-grant" || key === "alex-morgan",
    });
    add("StaffProfile", key, "staff-roster", {
      practiceId: practice,
      userId: ref("User", key),
      displayName: name,
      functionIds: [
        ref("StaffFunction", duty),
        ...(key === "samira-patel" ? [ref("StaffFunction", "reception")] : []),
      ],
      locationIds: [
        "alex-morgan",
        "jamie-lee",
        "taylor-reed",
        "rachel-bennett",
        "owen-price",
      ].includes(key)
        ? [locs.boise]
        : ["elena-vasquez"].includes(key)
          ? [locs.meridian]
          : [locs.boise, locs.meridian],
      ...stamp,
    });
  }
  add("Membership", "river-alex", "staff-roster", {
    practiceId: river,
    userId: ref("User", "alex-morgan"),
    roles: ["ADMIN", "OPTOMETRIST"],
  });
  const patients = patientRoster();
  for (const p of patients)
    add("Patient", p.key, "patient-roster", {
      practiceId: practice,
      mrn: p.mrn,
      firstName: p.firstName,
      lastName: p.lastName,
      dateOfBirth: p.dob,
      phone: p.phone,
      email: p.email,
      guardian: p.guardian,
    });
  for (const [key, firstName, lastName, dob] of [
    ["noah-bennett", "Noah", "Bennett", "1984-05-20"],
    ["leah-mitchell", "Leah", "Mitchell", "1976-08-11"],
    ["owen-larson", "Owen", "Larson", "2004-03-19"],
    ["lucia-santos", "Lucia", "Santos", "1962-12-06"],
  ])
    add("Patient", key, "patient-roster", {
      practiceId: river,
      mrn: `RB-${1001 + records.filter((r) => r.table === "Patient" && r.data.practiceId === river).length}`,
      firstName,
      lastName,
      dateOfBirth: dob,
      email: `${key}@patients.iris.test`,
    });
  const hours = (days: number[]) =>
    days.flatMap((day) => [
      { day, start: "09:00", end: "12:00" },
      { day, start: "13:00", end: "17:00" },
    ]);
  for (const [provider, location, days] of [
    ["alex-morgan", "boise", [1, 2, 3, 4, 5]],
    ["alex-morgan", "meridian", []],
    ["priya-shah", "meridian", [1, 2, 3, 4]],
    ["priya-shah", "boise", [5]],
  ] as const)
    add("ScheduleHours", `${provider}-${location}`, "calendar-foundation", {
      practiceId: practice,
      providerId: ref("User", provider),
      locationId: locs[location],
      windows: hours([...days]),
      updatedAt: "$LOAD_TIME",
    });
  add("ScheduleHours", "river-alex", "calendar-foundation", {
    practiceId: river,
    providerId: ref("User", "alex-morgan"),
    locationId: locs["riverbend-office"],
    windows: [],
    updatedAt: "$LOAD_TIME",
  });
  // No fallback availability at a location where a provider does not hold clinic.
  add("ScheduleBlock", "provider-meeting", "calendar-foundation", {
    practiceId: practice,
    providerId: ref("User", "alex-morgan"),
    startsAt: localInstant(anchor + "T16:00", "America/Boise").toISOString(),
    endsAt: localInstant(anchor + "T16:30", "America/Boise").toISOString(),
    label: "Clinical team meeting",
  });
  const reasons = [
    "Comprehensive eye exam",
    "Contact lens follow-up",
    "New patient examination",
    "Contact lens fitting",
    "Vision concern follow-up",
    "Annual eye examination",
    "Diabetic eye examination",
    "Dry eye follow-up",
    "Pediatric eye examination",
    "Prescription recheck",
  ];
  const slots = [
    ["09:00", 30],
    ["09:30", 45],
    ["10:15", 30],
    ["11:00", 30],
    ["11:30", 30],
    ["13:00", 30],
    ["13:30", 45],
    ["14:15", 30],
    ["15:00", 30],
    ["15:30", 30],
  ] as const;
  let cursor = 0;
  for (let offset = 0; offset < 90; offset++) {
    const date = shiftDay(anchor, offset),
      day = new Date(date + "T12:00:00Z").getUTCDay();
    if (day === 0 || day === 6) continue;
    for (const provider of ["alex-morgan", "priya-shah"]) {
      const location = provider === "alex-morgan" || day === 5 ? "boise" : "meridian";
      const count = offset === 0 ? 10 : offset < 7 ? 4 : offset < 21 ? 2 : 1;
      for (let j = 0; j < count; j++) {
        const index = offset === 0 ? j : (j * 3 + offset) % slots.length,
          [time, duration] = slots[index];
        const startsAt = localInstant(date + "T" + time, "America/Boise"),
          endsAt = new Date(+startsAt + duration * 60000);
        const p = patients[cursor++ % patients.length];
        const cancelled = offset === 2 && j === 0 && provider === "alex-morgan";
        add("Appointment", `visit-${date}-${provider}-${j}`, "calendar-foundation", {
          practiceId: practice,
          patientId: ref("Patient", p.key),
          providerId: ref("User", provider),
          locationId: locs[location],
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          reason:
            p.key === "liam-parker"
              ? "Pediatric eye examination"
              : p.key === "oliver-brooks"
                ? "Diabetic eye examination"
                : p.key === "mia-anderson"
                  ? "Dry eye follow-up"
                  : p.key === "ava-patel"
                    ? "Contact lens fitting"
                    : reasons[index] === "Pediatric eye examination"
                      ? "Comprehensive eye exam"
                      : reasons[index],
          status: cancelled ? "CANCELLED" : offset === 0 && j === 0 ? "CHECKED_IN" : "SCHEDULED",
        });
      }
    }
  }
  // Published staffing plans are fictional imported planning evidence, never attendance.
  const monday = period(anchor, "week").start;
  for (let w = 0; w < 2; w++) {
    const week = shiftDay(monday, w * 7),
      rosterKey = `week-${week}`,
      shifts: Record<string, unknown>[] = [];
    const rosterId = ref("StaffRoster", rosterKey);
    add("StaffRoster", rosterKey, "staff-planning", {
      practiceId: practice,
      weekOn: week,
      draft: shifts,
      publishedRevision: 1,
      ...stamp,
    });
    for (let d = 0; d < 5; d++) {
      const date = shiftDay(week, d),
        coverage: Record<string, string> = {};
      for (const [key, name, , , duty] of staffCast) {
        if (key === "elena-vasquez" && w === 1 && d === 4) continue;
        const location =
          key === "priya-shah"
            ? d === 4
              ? "boise"
              : "meridian"
            : ["elena-vasquez", "marcus-chen", "samira-patel"].includes(key)
              ? "meridian"
              : "boise";
        const coverageKey = `shift-${date}-${key}`,
          shiftKey = stableUuid(coverageKey + rosterId);
        if (key === "samira-patel") {
          for (const [suffix, from, to, task] of [
            ["am", "08:45", "12:00", "optical"],
            ["relief", "12:00", "12:30", "reception"],
            ["pm", "12:30", "15:00", "optical"],
          ]) {
            const segmentKey = coverageKey + "-" + suffix,
              segmentShift = stableUuid(segmentKey + rosterId),
              start = date + "T" + from,
              end = date + "T" + to;
            shifts.push({
              key: segmentShift,
              staffId: ref("StaffProfile", key),
              functionId: ref("StaffFunction", task),
              locationId: locs[location],
              start,
              end,
            });
            const id = add("CoverageAssignment", segmentKey, "staff-planning", {
              practiceId: practice,
              rosterId,
              shiftKey: segmentShift,
              staffId: ref("StaffProfile", key),
              functionId: ref("StaffFunction", task),
              locationId: locs[location],
              startsAt: localInstant(start, "America/Boise").toISOString(),
              endsAt: localInstant(end, "America/Boise").toISOString(),
              ...stamp,
            });
            if (suffix === "relief") coverage[key] = id;
          }
          continue;
        }
        const start = date + "T08:45",
          end = date + "T17:15";
        shifts.push({
          key: shiftKey,
          staffId: ref("StaffProfile", key),
          functionId: ref("StaffFunction", duty),
          locationId: locs[location],
          start,
          end,
        });
        coverage[key] = add("CoverageAssignment", coverageKey, "staff-planning", {
          practiceId: practice,
          rosterId,
          shiftKey,
          staffId: ref("StaffProfile", key),
          functionId: ref("StaffFunction", duty),
          locationId: locs[location],
          startsAt: localInstant(start, "America/Boise").toISOString(),
          endsAt: localInstant(end, "America/Boise").toISOString(),
          ...stamp,
        });
        if (duty === "pretesting")
          add("CoverageTeam", coverageKey, "staff-planning", {
            practiceId: practice,
            coverageId: coverage[key],
            providerId: ref("User", location === "boise" ? "alex-morgan" : "priya-shah"),
            ...stamp,
          });
      }
      // Samira's second duty allows her to cover Marcus at reception during lunch.
      add("CoverageBreak", "break-" + date + "-marcus-lunch", "staff-planning", {
        practiceId: practice,
        coverageId: coverage["marcus-chen"],
        reliefId: coverage["samira-patel"],
        sourceStaffId: ref("StaffProfile", "marcus-chen"),
        reliefStaffId: ref("StaffProfile", "samira-patel"),
        startsAt: localInstant(date + "T12:00", "America/Boise").toISOString(),
        endsAt: localInstant(date + "T12:30", "America/Boise").toISOString(),
        ...stamp,
      });
    }
    const snapshot = {
      timezone: "America/Boise",
      imported: true,
      shifts: shifts.map((s) => ({
        ...s,
        staffName: staffCast.find((p) => ref("StaffProfile", p[0]) === s.staffId)![1],
        functionName: duties.find((p) => ref("StaffFunction", p[0]) === s.functionId)![1],
        locationName: s.locationId === locs.boise ? "Boise Downtown" : "Meridian Village",
      })),
    };
    add("RosterPublication", rosterKey, "staff-planning", {
      practiceId: practice,
      rosterId,
      revision: 1,
      snapshot,
      sourceFingerprint: hash(snapshot),
      actorName: importer,
    });
  }
  const leaveDate = shiftDay(monday, 11);
  add("StaffLeave", "elena-leave", "staff-planning", {
    practiceId: practice,
    staffId: ref("StaffProfile", "elena-vasquez"),
    startsAt: localInstant(leaveDate + "T00:00", "America/Boise").toISOString(),
    endsAt: localInstant(shiftDay(leaveDate, 1) + "T00:00", "America/Boise").toISOString(),
    status: "APPROVED",
    requestNote: "Family commitment — fictional planning example",
    decisionReason: "Imported fictional approved leave; no attendance or pay-time entry created.",
    ...stamp,
  });
  add("StaffAvailability", "samira-part-time", "staff-planning", {
    practiceId: practice,
    staffId: ref("StaffProfile", "samira-patel"),
    startsAt: localInstant(anchor + "T15:00", "America/Boise").toISOString(),
    endsAt: localInstant(anchor + "T18:00", "America/Boise").toISOString(),
    kind: "UNAVAILABLE",
    ...stamp,
  });
  for (const [key, name] of duties) {
    add("ShiftTemplate", key, "staff-planning", {
      practiceId: practice,
      name: `${name} · Boise`,
      functionId: ref("StaffFunction", key),
      locationId: locs.boise,
      weekdays: [0, 1, 2, 3, 4],
      startTime: "08:45",
      endTime: "17:15",
      ...stamp,
    });
  }
  for (const location of ["boise", "meridian"])
    for (let day = 1; day <= 5; day++)
      for (const duty of ["reception", "pretesting"])
        add("CoverageTarget", `${location}-${day}-${duty}`, "staff-planning", {
          practiceId: practice,
          functionId: ref("StaffFunction", duty),
          locationId: locs[location],
          weekday: day - 1,
          startTime: "09:00",
          endTime: "17:00",
          minimum: 1,
          ...stamp,
        });
  for (const p of [practice, river])
    add("AuditEvent", p === practice ? "meadow-load" : "river-load", "foundation-provenance", {
      practiceId: p,
      actorId: "demo-pack-importer",
      actorName: importer,
      action: "DEMO_FOUNDATION_IMPORTED",
      entityType: "DemoDataset",
      entityId: "$DATASET_ID",
      detail: {
        phase: "16.1B",
        fictional: true,
        anchorOn: anchor,
        attendanceCreated: false,
        clinicalHistoryCreated: false,
      },
    });
  for (const r of [...records].filter((r) =>
    [
      "StaffProfile",
      "StaffFunction",
      "StaffRoster",
      "CoverageAssignment",
      "CoverageTeam",
      "CoverageBreak",
      "StaffLeave",
      "StaffAvailability",
      "ShiftTemplate",
      "CoverageTarget",
    ].includes(r.table),
  ))
    add("StaffingEvent", r.table.toLowerCase() + "-" + r.key, "foundation-provenance", {
      practiceId: practice,
      entityId: r.data.id,
      kind: "DEMO_IMPORT",
      operationKey: "demo-import:" + r.table + ":" + r.data.id,
      fingerprint: hash(r.data),
      snapshot: { before: null, after: r.data, imported: true, phase: "16.1B" },
      reason:
        "Fictional initial planning imported from the versioned demo pack; no attendance recorded.",
      actorId: "demo-pack-importer",
      actorName: importer,
    });
  validateFoundation(records);
  return records;
}
export const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export function stableUuid(value: string) {
  const s = hash(value).slice(0, 32);
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-a${s.slice(17, 20)}-${s.slice(20)}`;
}
export function validateFoundation(records: SeedRecord[]) {
  const ids = new Set<string>();
  for (const r of records) {
    const k = r.table + ":" + r.key;
    if (ids.has(k)) throw new Error("Duplicate foundation record.");
    ids.add(k);
  }
  const overlap = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    String(a.startsAt) < String(b.endsAt) && String(a.endsAt) > String(b.startsAt);
  const coverage = records.filter((r) => r.table === "CoverageAssignment");
  for (const c of coverage) {
    const p = records.find((r) => r.table === "StaffProfile" && r.data.id === c.data.staffId);
    if (
      !p ||
      !(p.data.functionIds as string[]).includes(c.data.functionId as string) ||
      !(p.data.locationIds as string[]).includes(c.data.locationId as string)
    )
      throw new Error("Ineligible foundation coverage.");
    if (
      coverage.some((b) => b !== c && b.data.staffId === c.data.staffId && overlap(c.data, b.data))
    )
      throw new Error("Foundation staff shifts overlap.");
    if (
      records.some(
        (b) =>
          ((b.table === "StaffLeave" && b.data.status === "APPROVED") ||
            (b.table === "StaffAvailability" && b.data.kind === "UNAVAILABLE")) &&
          b.data.staffId === c.data.staffId &&
          overlap(c.data, b.data),
      )
    )
      throw new Error("Foundation coverage conflicts with absence.");
  }
  for (const b of records.filter((r) => r.table === "CoverageBreak")) {
    const source = coverage.find((c) => c.data.id === b.data.coverageId),
      relief = coverage.find((c) => c.data.id === b.data.reliefId);
    if (
      !source ||
      !relief ||
      source.data.functionId !== relief.data.functionId ||
      source.data.locationId !== relief.data.locationId ||
      source.data.staffId === relief.data.staffId ||
      String(relief.data.startsAt) > String(b.data.startsAt) ||
      String(relief.data.endsAt) < String(b.data.endsAt)
    )
      throw new Error("Invalid foundation break relief.");
  }

  const appointments = records.filter((r) => r.table === "Appointment");
  const blocks = records.filter((r) => r.table === "ScheduleBlock");
  for (const a of appointments) {
    const d = a.data,
      start = new Date(d.startsAt as string),
      end = new Date(d.endsAt as string);
    const hours = records.find(
      (r) =>
        r.table === "ScheduleHours" &&
        r.data.providerId === d.providerId &&
        r.data.locationId === d.locationId,
    );
    if (
      !hours ||
      !withinHours(start, end, "America/Boise", windowsSchema.parse(hours.data.windows))
    )
      throw new Error("Foundation appointment outside configured hours.");
    if (d.status === "CANCELLED") continue;
    if (
      blocks.some(
        (b) =>
          b.data.providerId === d.providerId &&
          String(b.data.startsAt) < String(d.endsAt) &&
          String(b.data.endsAt) > String(d.startsAt),
      )
    )
      throw new Error("Foundation appointment overlaps a provider block.");
    if (
      appointments.some(
        (b) =>
          b !== a &&
          b.data.status !== "CANCELLED" &&
          (b.data.providerId === d.providerId || b.data.patientId === d.patientId) &&
          String(b.data.startsAt) < String(d.endsAt) &&
          String(b.data.endsAt) > String(d.startsAt),
      )
    )
      throw new Error("Foundation appointments overlap.");
  }
}
