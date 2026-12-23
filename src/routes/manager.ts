import { Router } from "express";
import { getDb } from "../config/mongodb.js";
import { logAudit } from "../lib/audit.js";
import { toPublicProperty } from "../lib/properties.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  findPropertyDoc,
  propertyCreateSchema,
  propertyUpdateSchema,
} from "./admin.js";

export const managerRouter = Router();
managerRouter.use(requireAuth, requireRole("manager"));

function parsePageParams(req: { query: Record<string, unknown> }) {
  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? "24"), 10) || 24, 1), 100);
  const page = Math.max(Number.parseInt(String(req.query.page ?? "1"), 10) || 1, 1);
  return { limit, page };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** GET /api/manager/properties — properties managed by the current manager. */
managerRouter.get("/properties", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const filter: Record<string, unknown> = { managerId: req.currentUser.id };
    const search = String(req.query.search ?? "").trim();
    if (search) {
      const pattern = new RegExp(escapeRegExp(search), "i");
      filter.$or = [{ name: pattern }, { area: pattern }, { city: pattern }, { slug: pattern }];
    }
    if (typeof req.query.category === "string" && req.query.category) {
      filter.categorySlug = req.query.category;
    }
    if (typeof req.query.status === "string" && req.query.status) filter.status = req.query.status;
    if (req.query.published === "true") filter.published = true;
    if (req.query.published === "false") filter.published = false;

    const { limit, page } = parsePageParams(req);
    const db = await getDb();
    const collection = db.collection("properties");
    const total = await collection.countDocuments(filter);
    const docs = await collection
      .find(filter)
      .sort({ updatedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();
    return res.json({
      properties: docs.map((doc) => toPublicProperty(doc as Record<string, unknown>)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/manager/properties/:id — own property only. */
managerRouter.get("/properties/:id", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const db = await getDb();
    const collection = db.collection("properties");
    const doc = await findPropertyDoc(collection, req.params.id);
    if (!doc || doc.managerId !== req.currentUser.id) {
      return res.status(404).json({ error: "Property not found" });
    }
    return res.json({ property: toPublicProperty(doc as Record<string, unknown>) });
  } catch (error) {
    return next(error);
  }
});

/**
 * POST /api/manager/properties — create a property assigned to the current
 * manager. The managerId is forced server-side; clients cannot assign
 * properties to someone else.
 */
managerRouter.post("/properties", async (req, res, next) => {
  try {
    const parsed = propertyCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid property",
        issues: parsed.error.issues.map((i) => i.message),
      });
    }
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const data = parsed.data;
    const db = await getDb();
    const collection = db.collection("properties");
    const existing = await collection.findOne({ slug: data.slug });
    if (existing) {
      return res.status(409).json({ error: "A property with this slug already exists" });
    }
    const now = new Date();
    const doc = {
      ...data,
      address: data.address ?? "",
      description: data.description ?? "",
      amenities: data.amenities ?? [],
      features: data.features ?? [],
      images: data.images ?? [],
      image: (data.images ?? [])[0] ?? "",
      beds: data.beds ?? null,
      baths: data.baths ?? null,
      sizeSqft: data.sizeSqft ?? null,
      priceText: data.priceText ?? "",
      lat: data.lat ?? null,
      lng: data.lng ?? null,
      reservationAmountBDT: data.reservationAmountBDT ?? 0,
      managerId: req.currentUser.id,
      featured: data.featured ?? false,
      published: data.published ?? true,
      createdAt: now,
      updatedAt: now,
    };
    const result = await collection.insertOne(doc as never);
    const created = await collection.findOne({ _id: result.insertedId });
    void logAudit(req.currentUser, "property.create", "property", data.slug, {
      via: "manager",
    });
    return res.status(201).json({
      property: created ? toPublicProperty(created as Record<string, unknown>) : null,
    });
  } catch (error) {
    return next(error);
  }
});

/** PATCH /api/manager/properties/:id — update an own property. */
managerRouter.patch("/properties/:id", async (req, res, next) => {
  try {
    const parsed = propertyUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid property update",
        issues: parsed.error.issues.map((i) => i.message),
      });
    }
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const db = await getDb();
    const collection = db.collection("properties");
    const existing = await findPropertyDoc(collection, req.params.id);
    if (!existing || existing.managerId !== req.currentUser.id) {
      return res.status(404).json({ error: "Property not found" });
    }
    if (parsed.data.slug && parsed.data.slug !== existing.slug) {
      const clash = await collection.findOne({ slug: parsed.data.slug });
      if (clash) {
        return res.status(409).json({ error: "A property with this slug already exists" });
      }
    }
    const updates = Object.fromEntries(
      Object.entries(parsed.data).filter(([, v]) => v !== undefined),
    ) as Record<string, unknown>;
    // Managers can never reassign a property to another manager here.
    delete updates.managerId;
    if (updates.images && Array.isArray(updates.images)) {
      updates.image = (updates.images[0] as string) ?? "";
    }
    await collection.updateOne(
      { _id: existing._id },
      { $set: { ...updates, updatedAt: new Date() } } as never,
    );
    const updated = await findPropertyDoc(collection, String(existing.slug ?? req.params.id));
    void logAudit(req.currentUser, "property.update", "property", String(existing.slug ?? ""), {
      via: "manager",
    });
    return res.json({
      property: updated ? toPublicProperty(updated as Record<string, unknown>) : null,
    });
  } catch (error) {
    return next(error);
  }
});

/** DELETE /api/manager/properties/:id — delete an own property. */
managerRouter.delete("/properties/:id", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const db = await getDb();
    const collection = db.collection("properties");
    const existing = await findPropertyDoc(collection, req.params.id);
    if (!existing || existing.managerId !== req.currentUser.id) {
      return res.status(404).json({ error: "Property not found" });
    }
    const slug = String(existing.slug ?? "");
    const bookingCount = await db.collection("bookings").countDocuments({
      $or: [{ propertyId: String(existing._id) }, { propertySlug: slug }],
    });
    if (bookingCount > 0) {
      const now = new Date();
      await collection.updateOne(
        { _id: existing._id },
        { $set: { published: false, archivedAt: now, updatedAt: now } },
      );
      void logAudit(req.currentUser, "property.archive", "property", slug, {
        via: "manager",
        bookings: bookingCount,
      });
      return res.json({ archived: true, bookings: bookingCount, id: slug || String(req.params.id) });
    }
    await collection.deleteOne({ _id: existing._id });
    void logAudit(req.currentUser, "property.delete", "property", slug, { via: "manager" });
    return res.json({ deleted: true, id: slug || String(req.params.id) });
  } catch (error) {
    return next(error);
  }
});
