import { PrismaClient } from "../generated/client/index.js";

const globalForPrisma = globalThis as unknown as {
  __twiggyPrisma?: PrismaClient;
};

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  return new PrismaClient(
    databaseUrl
      ? {
          datasources: {
            db: { url: databaseUrl },
          },
        }
      : undefined
  );
}

export const prisma: PrismaClient =
  globalForPrisma.__twiggyPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__twiggyPrisma = prisma;
}

export * from "../generated/client/index.js";
