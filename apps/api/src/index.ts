import "dotenv/config";
import { createPrismaClient } from "@twiggy/database";
import { loadConfig } from "./config.js";
import { createApp } from "./server.js";

export * from "./server.js";
export * from "./config.js";
export * from "./errors.js";
export * from "./services/auth.service.js";
export * from "./services/restaurant.service.js";
export * from "./services/cart.service.js";
export * from "./services/order.service.js";
export * from "./simulator/order-simulator.js";

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  if (!config.databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Copy .env.example to .env and configure Supabase PostgreSQL."
    );
  }

  const prisma = createPrismaClient(config.databaseUrl);
  const { fastify } = await createApp({ config, prisma });

  const shutdown = async () => {
    fastify.log.info("Shutting down TWIGGY AI API...");
    await fastify.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await fastify.listen({ port: config.port, host: config.host });
  fastify.log.info(`TWIGGY AI API listening on http://${config.host}:${config.port}`);
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop()!);

if (isEntrypoint) {
  main().catch((err) => {
    console.error("Failed to start TWIGGY AI API:", err);
    process.exit(1);
  });
}
