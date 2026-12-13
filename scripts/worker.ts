import "dotenv/config";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { db, inPractice, assertSyntheticMode } from "../src/lib/db";
import { documentPath, verifiedDocument } from "../src/lib/documents";
const execute = promisify(execFile);
assertSyntheticMode();
let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});
const scanner = process.env.CLAMSCAN_BIN || "clamscan";
try {
  await execute(scanner, ["--version"], { timeout: 10000 });
} catch {
  console.error(
    "No ClamAV scanner is available. Documents remain quarantined. Install ClamAV and update signatures before running this worker.",
  );
  await db.$disconnect();
  process.exit(1);
}
console.log("Synthetic document-scanning worker running. No clinical content is logged.");
while (!stopping) {
  const practices = await db.practice.findMany({ select: { id: true } });
  for (const practice of practices) {
    const job = await inPractice(practice.id, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${practice.id + ":jobs"}))`;
      const selected = await tx.job.findFirst({
        where: {
          practiceId: practice.id,
          kind: "SCAN_DOCUMENT",
          OR: [
            { status: "PENDING" },
            { status: "FAILED", attempts: { lt: 3 } },
            { status: "RUNNING", updatedAt: { lt: new Date(Date.now() - 5 * 60000) } },
          ],
        },
        orderBy: { createdAt: "asc" },
      });
      if (!selected) return null;
      return tx.job.update({
        where: { id: selected.id },
        data: { status: "RUNNING", attempts: { increment: 1 } },
      });
    });
    if (!job) continue;
    let status = "FAILED",
      documentStatus = "QUARANTINED";
    const documentId = (job.payload as { documentId: string }).documentId;
    try {
      const document = await inPractice(practice.id, (tx) =>
        tx.document.findFirst({ where: { id: documentId, practiceId: practice.id } }),
      );
      if (!document) throw new Error("Document unavailable");
      await verifiedDocument(document);
      try {
        await execute(scanner, ["--no-summary", "--", documentPath(document.storageKey)], {
          timeout: 120000,
          maxBuffer: 1024 * 1024,
        });
        documentStatus = "CLEAN";
        status = "DONE";
      } catch (error) {
        if ((error as { code?: number }).code === 1) {
          documentStatus = "REJECTED";
          status = "DONE";
        }
      }
    } catch {
      /* Fail closed: no file becomes available without a successful scan. */
    }
    await inPractice(practice.id, async (tx) => {
      await tx.job.update({ where: { id: job.id }, data: { status } });
      await tx.document.updateMany({
        where: { id: documentId, practiceId: practice.id },
        data: { status: documentStatus },
      });
      await tx.auditEvent.create({
        data: {
          practiceId: practice.id,
          actorId: "scanner-worker",
          actorName: "Document scanner",
          action: "DOCUMENT_SCAN_" + documentStatus,
          entityType: "Document",
          entityId: documentId,
        },
      });
    });
  }
  if (process.argv.includes("--once")) break;
  await new Promise((resolve) => setTimeout(resolve, 3000));
}
await db.$disconnect();
