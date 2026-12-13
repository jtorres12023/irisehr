import "dotenv/config";
import { db, inPractice, assertSyntheticMode } from "../src/lib/db";
import { processClaimSubmission } from "../src/lib/claims/service";
assertSyntheticMode();
let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});
console.log("Local claim simulation worker running. No claims are sent externally.");
try {
  do {
    const practices = await db.practice.findMany({
      select: { id: true, name: true, address: true, timezone: true },
    });
    for (const p of practices) {
      const rows = await inPractice(p.id, (tx) =>
        tx.claimSubmission.findMany({
          where: {
            practiceId: p.id,
            OR: [
              { status: "QUEUED" },
              { status: "RUNNING", startedAt: { lt: new Date(Date.now() - 5 * 60000) } },
            ],
          },
          select: { id: true, status: true },
          orderBy: { createdAt: "asc" },
          take: 25,
        }),
      );
      for (const row of rows) {
        if (stopping) break;
        try {
          await processClaimSubmission(
            {
              practiceId: p.id,
              practiceName: p.name,
              address: p.address,
              timezone: p.timezone,
              userId: "claims-worker",
              name: "Claim simulator worker",
              email: "claims-worker@example.test",
              roles: ["ADMIN"],
            },
            { submissionId: row.id, reconcile: row.status === "RUNNING" },
          );
        } catch {
          console.error("A simulation job could not complete; source details were not logged.");
        }
      }
    }
    if (process.argv.includes("--once")) break;
    if (!stopping) await new Promise((r) => setTimeout(r, 1000));
  } while (!stopping);
} finally {
  await db.$disconnect();
}
