import { PrismaClient } from "@prisma/client";
import { getEnv } from "../config/env";
import { MatrixError } from "../shared/errors";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export function getDb(): PrismaClient {
  getEnv(); // ensures resolvedDatabaseUrl is injected into process.env.DATABASE_URL
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    });
  }
  return globalForPrisma.prisma;
}

export const db = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getDb();
    const val = client[prop as keyof PrismaClient];
    return typeof val === "function" ? val.bind(client) : val;
  },
});

export interface AuthContext {
  userId: string;
  tenantId: string;
  email: string;
  name: string;
  role: string;
  language: string;
  memoryEnabled: boolean;
}

/**
 * Enforces strict tenant and user ownership on retrieved records.
 * Throws FORBIDDEN or NOT_FOUND cleanly without leaking cross-tenant metadata.
 */
export function assertTenantOwnership<
  T extends { userId: string; tenantId: string },
>(record: T | null, ctx: Pick<AuthContext, "userId" | "tenantId">, resourceName = "Resource"): T {
  if (!record) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: `${resourceName} not found.`,
    });
  }
  if (record.tenantId !== ctx.tenantId || record.userId !== ctx.userId) {
    throw new MatrixError({
      code: "FORBIDDEN",
      message: `Access denied to ${resourceName.toLowerCase()}.`,
    });
  }
  return record;
}
