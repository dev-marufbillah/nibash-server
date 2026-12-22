import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../config/mongodb.js";
import { escapeRegExp, toPublicProperty } from "../lib/properties.js";

export const propertiesRouter = Router();

const COLLECTION = "properties";

function parsePositiveInt(value: unknown, fallback: number, max: number) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

/** GET /api/properties — public, published properties with search/filter/pagination. */
propertiesRouter.get("/", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { published: { $ne: false } };

    const category = String(req.query.category ?? req.query.categorySlug ?? "").trim();
    if (category) filter.categorySlug = category;

    const city = String(req.query.city ?? "").trim();
    if (city) filter.city = new RegExp(`^${escapeRegExp(city)}$`, "i");

    const status = String(req.query.status ?? "").trim();
    if (status) filter.status = new RegExp(`^${escapeRegExp(status)}$`, "i");

    if (String(req.query.featured ?? "") === "true") filter.featured = true;

    const search = String(req.query.search ?? req.query.q ?? "").trim();
    if (search) {
      const pattern = new RegExp(escapeRegExp(search), "i");
      filter.$or = [
        { name: pattern },
        { area: pattern },
        { city: pattern },
        { categoryLabel: pattern },
        { description: pattern },
      ];
    }

    const page = parsePositiveInt(req.query.page, 1, 100000);
    const limit = parsePositiveInt(req.query.limit, 24, 60);

    const db = await getDb();
    const collection = db.collection(COLLECTION);
    const [docs, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ featured: -1, createdAt: -1, name: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    res.json({
      properties: docs.map((doc) => toPublicProperty(doc as Record<string, unknown>)),
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    next(error);
  }
});

async function findProperty(identifier: string, categorySlug?: string) {
  const clauses: Record<string, unknown>[] = [{ slug: identifier }, { _id: identifier }];
  if (ObjectId.isValid(identifier)) clauses.push({ _id: new ObjectId(identifier) });
  const filter: Record<string, unknown> = {
    published: { $ne: false },
    $or: clauses,
  };
  if (categorySlug) filter.categorySlug = categorySlug;
  const db = await getDb();
  return db.collection(COLLECTION).findOne(filter);
}

/** GET /api/properties/:category/:id — the route behind every property card link. */
propertiesRouter.get("/:category/:id", async (req, res, next) => {
  try {
    const doc = await findProperty(req.params.id, req.params.category);
    if (!doc) return res.status(404).json({ error: "Property not found" });
    return res.json({ property: toPublicProperty(doc as Record<string, unknown>) });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/properties/:id — lookup by slug or ObjectId. */
propertiesRouter.get("/:id", async (req, res, next) => {
  try {
    const doc = await findProperty(req.params.id);
    if (!doc) return res.status(404).json({ error: "Property not found" });
    return res.json({ property: toPublicProperty(doc as Record<string, unknown>) });
  } catch (error) {
    return next(error);
  }
});
