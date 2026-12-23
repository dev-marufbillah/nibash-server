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
    const minAmountRaw = String(req.query.minAmount ?? "").trim();
    if (minAmountRaw && Number.isFinite(Number(minAmountRaw))) {
      filter.reservationAmountBDT = { $gte: Number(minAmountRaw) };
    }
    const maxAmountRaw = String(req.query.maxAmount ?? "").trim();
    if (maxAmountRaw && Number.isFinite(Number(maxAmountRaw))) {
      filter.reservationAmountBDT = {
        ...(filter.reservationAmountBDT as Record<string, number> | undefined),
        $lte: Number(maxAmountRaw),
      };
    }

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
    const sortParam = String(req.query.sort ?? "").trim();
    const sortSpec: { [key: string]: 1 | -1 } =
      sortParam === "price-asc"
        ? { reservationAmountBDT: 1, createdAt: -1 }
        : sortParam === "price-desc"
          ? { reservationAmountBDT: -1, createdAt: -1 }
          : sortParam === "newest"
            ? { createdAt: -1 }
            : sortParam === "name"
              ? { name: 1 }
              : { featured: -1, createdAt: -1, name: 1 };

    const db = await getDb();
    const collection = db.collection(COLLECTION);
    const [docs, total] = await Promise.all([
      collection
        .find(filter)
        .sort(sortSpec)
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);
    const managerNames = await managerNamesFor(
      docs.map((doc) => String((doc as Record<string, unknown>).managerId ?? "")),
    );

    res.json({
      properties: docs.map((doc) => {
        const pub = toPublicProperty(doc as Record<string, unknown>);
        pub.managerName = managerNames.get(pub.managerId) ?? "";
        return pub;
      }),
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    next(error);
  }
});

async function managerNamesFor(ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return map;
  try {
    const db = await getDb();
    const clauses: Record<string, unknown>[] = [{ _id: { $in: unique } }, { id: { $in: unique } }];
    const objectIds = unique.filter((v) => ObjectId.isValid(v)).map((v) => new ObjectId(v));
    if (objectIds.length > 0) clauses.push({ _id: { $in: objectIds } });
    const users = await db
      .collection("user")
      .find({ $or: clauses }, { projection: { name: 1 } })
      .toArray();
    for (const u of users) {
      const name = typeof u.name === "string" ? u.name : "";
      if (!name) continue;
      const rawId = u.id;
      if (typeof rawId === "string" && rawId) map.set(rawId, name);
      const oid = u._id;
      if (typeof oid === "string" && oid) map.set(oid, name);
      else if (oid && typeof oid === "object") map.set(String(oid), name);
    }
  } catch {
    // Manager display name is decorative; never fail the catalogue.
  }
  return map;
}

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
    const property = toPublicProperty(doc as Record<string, unknown>);
    const detailNames = await managerNamesFor([property.managerId]);
    property.managerName = detailNames.get(property.managerId) ?? "";
    return res.json({ property });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/properties/:id — lookup by slug or ObjectId. */
propertiesRouter.get("/:id", async (req, res, next) => {
  try {
    const doc = await findProperty(req.params.id);
    if (!doc) return res.status(404).json({ error: "Property not found" });
    const property = toPublicProperty(doc as Record<string, unknown>);
    const detailNames = await managerNamesFor([property.managerId]);
    property.managerName = detailNames.get(property.managerId) ?? "";
    return res.json({ property });
  } catch (error) {
    return next(error);
  }
});
