import { it, expect } from "vitest";
import { demoDateContext, demoGuideSections } from "../src/lib/demo/presentation";
import { demoMaintenanceEnvironment } from "../scripts/demo/maintenance";
import type { Context } from "../src/lib/auth";
const ctx = (roles: Context["roles"]): Context => ({
  userId: "staff",
  name: "Staff",
  email: "staff@iris.test",
  practiceId: "practice",
  practiceName: "Meadow Vision",
  address: "",
  timezone: "America/Boise",
  roles,
});
it("keeps sample, current, staffing and approved-time dates separate", () => {
  const d = demoDateContext("2026-12-02", "2026-12-03");
  expect(d).toMatchObject({
    daysFromAnchor: 1,
    scheduleThrough: "2027-03-01",
    staffFrom: "2026-11-30",
    staffThrough: "2026-12-13",
    timeFrom: "2026-11-16",
    timeThrough: "2026-11-22",
    rewritesHistory: false,
    dateStatus: "FROZEN_HISTORY",
  });
  expect(demoDateContext("2026-12-02", "2027-05-01").dateStatus).toBe("CALENDAR_WINDOW_ELAPSED");
  expect(demoDateContext("2026-12-02", "2026-12-02").isSampleDay).toBe(true);
  expect(() => demoDateContext("2026-02-31", "2026-12-03")).toThrow();
});
it("does not add clinical or manager links to reception or ordinary technicians", () => {
  const reception = demoGuideSections(ctx(["FRONT_DESK"]));
  expect(reception.some((s) => s.title === "Clinical work")).toBe(false);
  expect(reception.flatMap((s) => s.links).some((l) => l.href === "/timekeeping")).toBe(false);
  const tech = demoGuideSections(ctx(["TECHNICIAN"]));
  expect(tech.some((s) => s.title === "Clinical work")).toBe(true);
  expect(tech.some((s) => s.title === "Dispensing and accounts")).toBe(false);
  const manager = demoGuideSections(ctx(["ADMIN"]), true);
  expect(manager.some((s) => s.title === "Clinical work")).toBe(false);
  expect(manager.flatMap((s) => s.links).some((l) => l.href === "/timekeeping/reports")).toBe(true);
});
it("keeps checkpoint derivation local, isolated, credential-free in its origin and unavailable to tests", () => {
  const env = {
    APP_MODE: "synthetic",
    DATABASE_URL: "postgresql://iris_app:unused@127.0.0.1:55432/iris",
    DIRECT_DATABASE_URL: "postgresql://iris_owner:unused@127.0.0.1:55432/iris",
  };
  const derived = demoMaintenanceEnvironment(env);
  expect(new URL(derived.DATABASE_URL!).pathname).toBe("/iris_demo");
  expect(derived.APP_ORIGIN).toBe("http://localhost:3002");
  expect(new URL(env.DATABASE_URL).pathname).toBe("/iris");
  expect(() => demoMaintenanceEnvironment({ ...env, IRIS_RUN_CONTEXT: "test" })).toThrow();
  expect(() => demoMaintenanceEnvironment({ ...env, IRIS_RUN_CONTEXT: "e2e" })).toThrow();
});
it("verifies checkpoint archives/attachments and rejects corruption or path escape before restore", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises"),
    { tmpdir } = await import("node:os"),
    { join } = await import("node:path"),
    { createHash } = await import("node:crypto"),
    { verifyCheckpointFiles } = await import("../scripts/demo/checkpoint-files");
  const folder = await mkdtemp(join(tmpdir(), "iris-checkpoint-files-"));
  try {
    const hash = (s: string) => createHash("sha256").update(s).digest("hex");
    await writeFile(join(folder, "database.dump"), "archive");
    await writeFile(join(folder, "example.pdf"), "document");
    const files = [
      { path: "database.dump", sha256: hash("archive"), bytes: 7 },
      { path: "example.pdf", sha256: hash("document"), bytes: 8, declaredSha256: hash("document") },
    ];
    expect(await verifyCheckpointFiles(folder, files)).toMatchObject({
      filesMatched: 2,
      attachmentsMatched: 1,
    });
    await writeFile(join(folder, "example.pdf"), "changed");
    await expect(verifyCheckpointFiles(folder, files)).rejects.toThrow(/mismatch/);
    await expect(
      verifyCheckpointFiles(folder, [files[0], { ...files[1], path: "../outside.pdf" }]),
    ).rejects.toThrow(/private folder/);
    await expect(verifyCheckpointFiles(folder, [files[0], files[0]])).rejects.toThrow(
      /exactly one/,
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
