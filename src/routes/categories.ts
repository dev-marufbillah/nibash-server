import { Router } from "express";
import { getDb } from "../config/mongodb.js";
import { ensureDefaultCategories, toPublicCategory } from "../lib/categories.js";

export const categoriesRouter = Router();

/** GET /api/categories — public category list with live property counts. */
categoriesRouter.get("/", async (_req, res, next) => {
  try {
    const db = await getDb();
    await ensureDefaultCategories(db);
    const [docs, counts] = await Promise.all([
      db.collection("categories").find({}).sort({ label: 1 }).toArray(),
      db
        .collection("properties")
        .aggregate([
          { $match: { published: { $ne: false } } },
          { $group: { _id: "$categorySlug", count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);
    const countBySlug = new Map(
      counts.map((row) => [String(row._id), Number(row.count ?? 0)]),
    );
    res.json({
      categories: docs.map((doc) => {
        const category = toPublicCategory(doc as Record<string, unknown>);
        return { ...category, propertyCount: countBySlug.get(category.slug) ?? 0 };
      }),
    });
  } catch (error) {
    next(error);
  }
});
