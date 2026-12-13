import { assertE2EConnection } from "./demo/environment";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
export function makeClient(connectionString: string | undefined) {
  assertE2EConnection(connectionString, process.env);
  if (!connectionString) throw new Error("Database connection is not configured.");
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      options: "-c timezone=UTC",
      max: 10,
      connectionTimeoutMillis: 5000,
    }),
    log: [],
  });
}
