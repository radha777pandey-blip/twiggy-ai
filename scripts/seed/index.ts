/**
 * Idempotent dataset seed pipeline for TWIGGY AI (PostgreSQL / Supabase).
 *
 * Usage:
 *   npm run db:seed
 *   npm run db:seed -- --dry-run
 *
 * - Preserves official dataset IDs (R001..R120, D0001..D3000)
 * - Validates every record with Zod via @twiggy/database loadAndValidateDataset
 * - Uses DIRECT_URL when available to avoid PgBouncer transaction-pooler limits
 * - Performs parameterized bulk INSERT ... ON CONFLICT DO UPDATE (idempotent & fast)
 * - Replaces dish_allergens per batch inside transactions so stale tags never linger
 */
import "dotenv/config";
import { createPrismaClient, loadAndValidateDataset, Prisma } from "@twiggy/database";

const isDryRun = process.argv.includes("--dry-run");
const RESTAURANT_BATCH_SIZE = 60;
const DISH_BATCH_SIZE = 250;

async function main(): Promise<void> {
  const dataset = await loadAndValidateDataset();

  console.log(
    `Loaded dataset: ${dataset.restaurants.length} restaurants, ${dataset.dishes.length} dishes, ${dataset.intents.length} intents.`
  );
  if (dataset.warnings.length > 0) {
    console.warn(`Validation warnings (${dataset.warnings.length}):`);
    for (const warning of dataset.warnings.slice(0, 20)) {
      console.warn(`  - ${warning}`);
    }
  }

  if (isDryRun) {
    console.log("Dry run complete — no database writes performed.");
    return;
  }

  const dbUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error(
      "DATABASE_URL is not set. Configure .env (see .env.example) or run with --dry-run to validate the dataset offline."
    );
  }

  const prisma = createPrismaClient(dbUrl);

  try {
    console.log("Upserting restaurants (idempotent bulk upsert)...");
    for (let i = 0; i < dataset.restaurants.length; i += RESTAURANT_BATCH_SIZE) {
      const batch = dataset.restaurants.slice(i, i + RESTAURANT_BATCH_SIZE);
      const values = batch.map(
        (r) =>
          Prisma.sql`(${r.id}, ${r.name}, ${r.city}, ${r.cuisine}, ${r.description}, ${r.lat}, ${r.lng}, ${r.rating}, ${r.openHours}, ${r.isOpen}, ${r.priceBand}, NOW(), NOW())`
      );
      await prisma.$executeRaw`
        INSERT INTO "restaurants" (
          "id", "name", "city", "cuisine", "description",
          "lat", "lng", "rating", "open_hours", "is_open", "price_band",
          "created_at", "updated_at"
        )
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("id") DO UPDATE SET
          "name" = EXCLUDED."name",
          "city" = EXCLUDED."city",
          "cuisine" = EXCLUDED."cuisine",
          "description" = EXCLUDED."description",
          "lat" = EXCLUDED."lat",
          "lng" = EXCLUDED."lng",
          "rating" = EXCLUDED."rating",
          "open_hours" = EXCLUDED."open_hours",
          "is_open" = EXCLUDED."is_open",
          "price_band" = EXCLUDED."price_band",
          "updated_at" = NOW()
      `;
    }

    console.log("Upserting dishes and normalized allergens...");
    for (let i = 0; i < dataset.dishes.length; i += DISH_BATCH_SIZE) {
      const batch = dataset.dishes.slice(i, i + DISH_BATCH_SIZE);
      const dishIds = batch.map((d) => d.id);
      const dishValues = batch.map(
        (d) =>
          Prisma.sql`(${d.id}, ${d.restaurantId}, ${d.name}, ${d.vegType}::"VegType", ${d.jainFriendly}, ${d.spiceLevel}, ${d.allergensKnown}, ${d.price}, ${d.prepMinutes}, ${d.rating}, NOW(), NOW())`
      );
      const allergenRows = batch.flatMap((d) =>
        d.allergens.map((allergen) => ({ dishId: d.id, allergen }))
      );

      await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`
            INSERT INTO "dishes" (
              "id", "restaurant_id", "name", "veg_type", "jain_friendly",
              "spice_level", "allergens_known", "price", "prep_minutes", "rating",
              "created_at", "updated_at"
            )
            VALUES ${Prisma.join(dishValues)}
            ON CONFLICT ("id") DO UPDATE SET
              "restaurant_id" = EXCLUDED."restaurant_id",
              "name" = EXCLUDED."name",
              "veg_type" = EXCLUDED."veg_type",
              "jain_friendly" = EXCLUDED."jain_friendly",
              "spice_level" = EXCLUDED."spice_level",
              "allergens_known" = EXCLUDED."allergens_known",
              "price" = EXCLUDED."price",
              "prep_minutes" = EXCLUDED."prep_minutes",
              "rating" = EXCLUDED."rating",
              "updated_at" = NOW()
          `;

          await tx.dishAllergen.deleteMany({
            where: { dishId: { in: dishIds } },
          });

          if (allergenRows.length > 0) {
            await tx.dishAllergen.createMany({
              data: allergenRows,
              skipDuplicates: true,
            });
          }
        },
        { timeout: 60000, maxWait: 10000 }
      );

      console.log(
        `  Seeded dishes ${i + 1}..${Math.min(i + DISH_BATCH_SIZE, dataset.dishes.length)} of ${dataset.dishes.length}`
      );
    }

    const [restaurantCount, dishCount, allergenCount] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
      prisma.dishAllergen.count(),
    ]);
    console.log(
      `Seed complete: ${restaurantCount} restaurants, ${dishCount} dishes, ${allergenCount} dish_allergens rows.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exitCode = 1;
});
