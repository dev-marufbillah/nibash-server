import { closeMongo, getDb } from "../config/mongodb.js";
import { sampleProperties } from "../data/sample-properties.js";

/**
 * Upserts the Phase 5 seed catalogue into the `properties` collection
 * by slug. Existing documents are left untouched (apart from updatedAt)
 * so dashboard edits are never overwritten. Run with:
 *
 *   npm run seed:properties
 *
 * Requires MONGODB_URI / MONGODB_DB_NAME in the environment.
 */
const db = await getDb();
const collection = db.collection("properties");
await collection.createIndex({ slug: 1 }, { unique: true });
await collection.createIndex({ categorySlug: 1 });

const now = new Date();
let inserted = 0;
let existing = 0;
for (const property of sampleProperties) {
  const result = await collection.updateOne(
    { slug: property.slug },
    {
      $setOnInsert: { ...property, createdAt: now },
      $set: { updatedAt: now },
    },
    { upsert: true },
  );
  if (result.upsertedCount > 0) inserted += 1;
  else existing += 1;
}

console.log(`Properties seeded: ${inserted} inserted, ${existing} already present, ${sampleProperties.length} total.`);
await closeMongo();
