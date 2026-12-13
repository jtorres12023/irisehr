import { Prisma, PrismaClient } from "@prisma/client";
import { makeClient } from "./client";

const globalDb = globalThis as unknown as { prisma?: PrismaClient };
export const db = globalDb.prisma ?? makeClient(process.env.DATABASE_URL);
if (process.env.NODE_ENV !== "production") globalDb.prisma = db;
export type Tx = Prisma.TransactionClient;

export function assertSyntheticMode() {
  if (process.env.APP_MODE !== "synthetic") {
    throw new Error("This build supports synthetic data only. Set APP_MODE=synthetic.");
  }
}

export async function inPractice<T>(
  practiceId: string,
  run: (tx: Tx) => Promise<T>,
  options: { isolationLevel?: Prisma.TransactionIsolationLevel } = {},
) {
  assertSyntheticMode();
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${practiceId}, true)`;
      return run(tx);
    },
    { maxWait: 5000, timeout: 15000, ...options },
  );
}
