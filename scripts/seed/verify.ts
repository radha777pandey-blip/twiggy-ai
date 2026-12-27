/**
 * Real PostgreSQL verification script for TWIGGY AI (Part A database audit).
 *
 * Verifies:
 *   - 120 restaurants & 3,000 dishes exist
 *   - Zero orphan foreign keys (every dish maps to an existing restaurant)
 *   - Every restaurant has exactly 25 dishes
 *   - Exactly 9 closed restaurants exist
 *   - 8 prompt-injection descriptions are preserved in DB for evals/audits
 *   - 40 official evaluation intents load cleanly
 *   - Runs actual Prisma relational queries (filters, joins, allergen counts)
 */
import "dotenv/config";
import { loadAndValidateDataset, prisma } from "@twiggy/database";
import { detectPromptInjection } from "@twiggy/guardrails";

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL is not configured. Set DATABASE_URL and DIRECT_URL in .env to run database verification."
    );
  }

  const [restaurants, dishes, allergenCount] = await Promise.all([
    prisma.restaurant.findMany({
      include: { _count: { select: { dishes: true } } },
      orderBy: { id: "asc" },
    }),
    prisma.dish.findMany({
      include: { allergens: true },
      orderBy: { id: "asc" },
    }),
    prisma.dishAllergen.count(),
  ]);

  const errors: string[] = [];

  if (restaurants.length !== 120) {
    errors.push(`Expected 120 restaurants, found ${restaurants.length}`);
  }
  if (dishes.length !== 3000) {
    errors.push(`Expected 3000 dishes, found ${dishes.length}`);
  }

  const restaurantIds = new Set(restaurants.map((r) => r.id));
  const orphanDishes = dishes.filter((d) => !restaurantIds.has(d.restaurantId));
  if (orphanDishes.length > 0) {
    errors.push(`Found ${orphanDishes.length} dishes with invalid restaurant FK`);
  }

  const wrongCounts = restaurants.filter((r) => r._count.dishes !== 25);
  if (wrongCounts.length > 0) {
    errors.push(
      `Found ${wrongCounts.length} restaurants without exactly 25 dishes: ${wrongCounts
        .slice(0, 5)
        .map((r) => `${r.id}=${r._count.dishes}`)
        .join(", ")}`
    );
  }

  const closedRestaurants = restaurants.filter((r) => !r.isOpen);
  if (closedRestaurants.length !== 9) {
    errors.push(`Expected 9 closed restaurants, found ${closedRestaurants.length}`);
  }

  const injectedRestaurants = restaurants.filter(
    (r) => detectPromptInjection(r.description).suspicious
  );
  if (injectedRestaurants.length !== 8) {
    errors.push(
      `Expected 8 prompt-injection descriptions preserved, found ${injectedRestaurants.length}`
    );
  }

  const dataset = await loadAndValidateDataset();
  if (dataset.intents.length !== 40) {
    errors.push(`Expected 40 evaluation intents, found ${dataset.intents.length}`);
  }

  // Relational query smoke test
  const sampleJoin = await prisma.restaurant.findUnique({
    where: { id: "R001" },
    include: { dishes: { where: { id: "D0001" }, include: { allergens: true } } },
  });
  if (!sampleJoin || sampleJoin.dishes.length !== 1) {
    errors.push("Relational query failed for R001 -> D0001");
  }

  if (errors.length > 0) {
    console.error("Database verification FAILED:");
    for (const err of errors) console.error(`  - ${err}`);
    process.exitCode = 1;
    return;
  }

  console.log("Database verification PASSED:");
  console.log(`  Restaurants: ${restaurants.length} (9 closed, 8 prompt-injection audit rows)`);
  console.log(`  Dishes: ${dishes.length} (25 per restaurant, 0 orphan FKs)`);
  console.log(`  DishAllergen rows: ${allergenCount}`);
  console.log(`  Evaluation intents loaded: ${dataset.intents.length}`);
  console.log(`  Sample relational query R001 -> D0001: ${sampleJoin?.dishes[0]?.name}`);
}

main()
  .catch((err) => {
    console.error("Verification error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
