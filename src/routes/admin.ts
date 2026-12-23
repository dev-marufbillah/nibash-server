import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { findUserById, getDb, updateUserById } from "../config/mongodb.js";
import { env } from "../config/env.js";
import { auth } from "../config/auth.js";
import { logAudit } from "../lib/audit.js";
import { ensureDefaultCategories, toPublicCategory } from "../lib/categories.js";
import { ROLES, USER_STATUSES, toPublicUser } from "../lib/users.js";
import { sampleProperties } from "../data/sample-properties.js";
import { toPublicProperty } from "../lib/properties.js";
import { isSiteContentKey, mergeSiteContent } from "../lib/site-content.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export const adminRouter = Router();

const updateUserSchema = z
  .strictObject({
    role: z.enum(ROLES).optional(),
    status: z.enum(USER_STATUSES).optional(),
  })
  .refine((value) => value.role !== undefined || value.status !== undefined, {
    message: "Nothing to update",
  });

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/users", async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? "100"), 10) || 100, 1), 200);
    const page = Math.max(Number.parseInt(String(req.query.page ?? "1"), 10) || 1, 1);
    const filter: Record<string, unknown> = {};
    const search = String(req.query.search ?? "").trim();
    if (search) {
      const pattern = new RegExp(escapeRegExp(search), "i");
      filter.$or = [{ name: pattern }, { email: pattern }];
    }
    if (typeof req.query.role === "string" && (ROLES as readonly string[]).includes(req.query.role)) {
      filter.role = req.query.role;
    }
    if (
      typeof req.query.status === "string" &&
      (USER_STATUSES as readonly string[]).includes(req.query.status)
    ) {
      filter.status = req.query.status;
    }
    const db = await getDb();
    const collection = db.collection("user");
    const [docs, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);
    res.json({ users: docs.map((doc) => toPublicUser(doc as Record<string, unknown>)), total, page, limit });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/users/:id", async (req, res, next) => {
  try {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success || !req.currentUser) {
      return res.status(400).json({
        error: "Invalid user update",
        issues: parsed.success ? [] : parsed.error.issues.map((issue) => issue.message),
      });
    }
    const targetId = req.params.id;
    if (targetId === req.currentUser.id) {
      return res.status(400).json({ error: "You cannot change your own role or status" });
    }
    const existingDoc = await findUserById(targetId);
    if (!existingDoc) return res.status(404).json({ error: "User not found" });
    const existing = toPublicUser(existingDoc);
    const nextRole = parsed.data.role ?? existing.role;
    const nextStatus = parsed.data.status ?? existing.status;
    const removesLastActiveAdmin =
      existing.role === "admin" &&
      existing.status === "active" &&
      (nextRole !== "admin" || nextStatus !== "active");
    if (removesLastActiveAdmin) {
      const db = await getDb();
      const activeAdmins = await db.collection("user").countDocuments({
        role: "admin",
        status: "active",
      });
      if (activeAdmins <= 1) {
        return res.status(409).json({ error: "At least one active admin must remain" });
      }
    }
    const doc = await updateUserById(existing.id, {
      role: nextRole,
      status: nextStatus,
      updatedAt: new Date(),
    });
    if (!doc) return res.status(404).json({ error: "User not found" });
    void logAudit(req.currentUser, "user.update", "user", existing.id, { role: nextRole, status: nextStatus });
    return res.json({ user: toPublicUser(doc) });
  } catch (error) {
    return next(error);
  }
});

/** POST /api/admin/properties/seed — upsert the Phase 5 seed catalogue by slug (idempotent). */
adminRouter.post("/properties/seed", async (_req, res, next) => {
  try {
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
    res.json({ inserted, existing, total: sampleProperties.length });
  } catch (error) {
    next(error);
  }
});

/* ---------------- Phase 6: property CRUD + dashboard stats ---------------- */

const propertyStatuses = ["Handover-ready", "Ongoing", "Upcoming", "Completed"] as const;

export const propertyShape = {
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase words separated by hyphens").min(2).max(80),
  name: z.string().trim().min(2).max(120),
  categorySlug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "categorySlug must be a category slug").min(2).max(60),
  categoryLabel: z.string().trim().min(1).max(40),
  area: z.string().trim().min(1).max(80),
  city: z.string().trim().min(1).max(80),
  address: z.string().trim().max(200).optional(),
  status: z.enum(propertyStatuses),
  description: z.string().trim().max(4000).optional(),
  amenities: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  features: z.array(z.strictObject({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(300).optional(), category: z.string().trim().max(60).optional(), image: z.string().url().max(2000).optional() })).max(20).optional(),
  images: z.array(z.string().url().max(2000)).max(12).optional(),
  beds: z.number().int().min(0).max(50).nullable().optional(),
  baths: z.number().int().min(0).max(50).nullable().optional(),
  sizeSqft: z.number().finite().min(0).max(10000000).nullable().optional(),
  priceText: z.string().trim().max(120).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  reservationAmountBDT: z.number().int().min(0).max(100000000).optional(),
  managerId: z.string().trim().max(120).optional(),
  featured: z.boolean().optional(),
  published: z.boolean().optional(),
};

export const propertyCreateSchema = z
  .strictObject(propertyShape)
  .required({ slug: true, name: true, categorySlug: true, categoryLabel: true, area: true, city: true, status: true });

export const propertyUpdateSchema = z
  .strictObject(propertyShape)
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update" });

type PropertyCollection = Awaited<ReturnType<typeof getDb>> extends never
  ? never
  : import("mongodb").Collection<Record<string, unknown>>;

export async function findPropertyDoc(collection: PropertyCollection, identifier: string) {
  const clauses: Record<string, unknown>[] = [{ slug: identifier }, { _id: identifier }];
  if (ObjectId.isValid(identifier)) clauses.push({ _id: new ObjectId(identifier) });
  return collection.findOne({ $or: clauses });
}

function parsePageParams(req: { query: Record<string, unknown> }) {
  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? "24"), 10) || 24, 1), 100);
  const page = Math.max(Number.parseInt(String(req.query.page ?? "1"), 10) || 1, 1);
  return { limit, page };
}

/** GET /api/admin/properties — admin list, including unpublished rows. */
adminRouter.get("/properties", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = {};
    const search = String(req.query.search ?? "").trim();
    if (search) {
      const pattern = new RegExp(escapeRegExp(search), "i");
      filter.$or = [{ name: pattern }, { area: pattern }, { city: pattern }, { slug: pattern }];
    }
    if (typeof req.query.category === "string" && req.query.category) filter.categorySlug = req.query.category;
    if (typeof req.query.status === "string" && req.query.status) filter.status = req.query.status;
    if (req.query.published === "true") filter.published = true;
    if (req.query.published === "false") filter.published = false;
    const { limit, page } = parsePageParams(req);
    const db = await getDb();
    const collection = db.collection("properties");
    const [docs, total] = await Promise.all([
      collection.find(filter).sort({ updatedAt: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments(filter),
    ]);
    res.json({ properties: docs.map((doc) => toPublicProperty(doc as Record<string, unknown>)), total, page, limit });
  } catch (error) {
    next(error);
  }
});

/** POST /api/admin/properties — create a property. */
adminRouter.post("/properties", async (req, res, next) => {
  try {
    const parsed = propertyCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid property", issues: parsed.error.issues.map((i) => i.message) });
    }
    const data = parsed.data;
    const db = await getDb();
    const collection = db.collection("properties");
    const existing = await collection.findOne({ slug: data.slug });
    if (existing) return res.status(409).json({ error: "A property with this slug already exists" });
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
      managerId: data.managerId ?? "",
      featured: data.featured ?? false,
      published: data.published ?? true,
      createdAt: now,
      updatedAt: now,
    };
    const result = await collection.insertOne(doc);
    const created = await collection.findOne({ _id: result.insertedId });
    void logAudit(req.currentUser, "property.create", "property", data.slug);
    return res.status(201).json({ property: created ? toPublicProperty(created as Record<string, unknown>) : null });
  } catch (error) {
    return next(error);
  }
});

/** PATCH /api/admin/properties/:id — update a property by slug or ObjectId. */
adminRouter.patch("/properties/:id", async (req, res, next) => {
  try {
    const parsed = propertyUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid property update", issues: parsed.error.issues.map((i) => i.message) });
    }
    const db = await getDb();
    const collection = db.collection("properties");
    const existing = await findPropertyDoc(collection, req.params.id);
    if (!existing) return res.status(404).json({ error: "Property not found" });
    const data = parsed.data;
    if (data.slug && data.slug !== existing.slug) {
      const clash = await collection.findOne({ slug: data.slug });
      if (clash) return res.status(409).json({ error: "A property with this slug already exists" });
    }
    const updates = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
    if (Array.isArray(data.images)) updates.image = (data.images as string[])[0] ?? "";
    await collection.updateOne({ _id: existing._id }, { $set: { ...updates, updatedAt: new Date() } });
    const updated = await collection.findOne({ _id: existing._id });
    void logAudit(req.currentUser, "property.update", "property", String(existing.slug ?? ""));
    return res.json({ property: updated ? toPublicProperty(updated as Record<string, unknown>) : null });
  } catch (error) {
    return next(error);
  }
});

/** DELETE /api/admin/properties/:id */
adminRouter.delete("/properties/:id", async (req, res, next) => {
  try {
    const db = await getDb();
    const collection = db.collection("properties");
    const existing = await findPropertyDoc(collection, req.params.id);
    if (!existing) return res.status(404).json({ error: "Property not found" });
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
      void logAudit(req.currentUser, "property.archive", "property", slug, { bookings: bookingCount });
      return res.json({ archived: true, bookings: bookingCount, id: slug || String(req.params.id) });
    }
    await collection.deleteOne({ _id: existing._id });
    void logAudit(req.currentUser, "property.delete", "property", slug);
    return res.json({ deleted: true, id: slug || String(req.params.id) });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/admin/stats — dashboard aggregates. */
adminRouter.get("/stats", async (_req, res, next) => {
  try {
    const db = await getDb();
    const users = db.collection("user");
    const properties = db.collection("properties");
    const requests = db.collection("requests");
    const [
      totalUsers, totalAdmins, totalCustomers, suspendedUsers,
      totalProperties, publishedProperties, featuredProperties,
      totalRequests, newRequests,
      byCategoryRaw, byStatusRaw, recentUsersRaw, recentPropertiesRaw,
    ] = await Promise.all([
      users.countDocuments({}),
      users.countDocuments({ role: "admin" }),
      users.countDocuments({ role: "customer" }),
      users.countDocuments({ status: "suspended" }),
      properties.countDocuments({}),
      properties.countDocuments({ published: { $ne: false } }),
      properties.countDocuments({ featured: true }),
      requests.countDocuments({}),
      requests.countDocuments({ status: "new" }),
      properties.aggregate([{ $group: { _id: "$categorySlug", count: { $sum: 1 } } }]).toArray(),
      properties.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
      users.find({}).sort({ createdAt: -1 }).limit(5).toArray(),
      properties.find({}).sort({ updatedAt: -1, createdAt: -1 }).limit(5).toArray(),
    ]);
    const toCounts = (rows: Array<Record<string, unknown>>) =>
      Object.fromEntries(rows.map((r) => [String(r._id ?? "unknown"), Number(r.count ?? 0)]));
    res.json({
      users: { total: totalUsers, admins: totalAdmins, customers: totalCustomers, suspended: suspendedUsers },
      properties: {
        total: totalProperties,
        published: publishedProperties,
        featured: featuredProperties,
        byCategory: toCounts(byCategoryRaw as Array<Record<string, unknown>>),
        byStatus: toCounts(byStatusRaw as Array<Record<string, unknown>>),
      },
      requests: { total: totalRequests, new: newRequests },
      integrations: { google: env.googleConfigured, stripe: env.stripeConfigured, gemini: env.geminiConfigured },
      recentUsers: recentUsersRaw.map((u) => toPublicUser(u as Record<string, unknown>)),
      recentProperties: recentPropertiesRaw.map((p) => toPublicProperty(p as Record<string, unknown>)),
    });
  } catch (error) {
    next(error);
  }
});

/* ---------------- Phase 6: site content ---------------- */

const siteContentUpdateSchema = z.strictObject({
  values: z.record(z.string().min(1).max(80), z.string().max(2000)),
});

/** PUT /api/admin/site-content — upsert partial site-content values. */
adminRouter.put("/site-content", async (req, res, next) => {
  try {
    const parsed = siteContentUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid site content", issues: parsed.error.issues.map((i) => i.message) });
    }
    const entries = Object.entries(parsed.data.values);
    const unknown = entries.filter(([key]) => !isSiteContentKey(key)).map(([key]) => key);
    if (unknown.length > 0) {
      return res.status(400).json({ error: `Unknown site content keys: ${unknown.join(", ")}` });
    }
    const db = await getDb();
    const collection = db.collection<{ _id: string; values?: Record<string, string>; createdAt?: Date; updatedAt?: Date }>("site_content");
    const existing = await collection.findOne({ _id: "main" });
    const merged = mergeSiteContent({ ...(existing?.values as object | undefined), ...parsed.data.values });
    const now = new Date();
    await collection.updateOne(
      { _id: "main" },
      { $set: { values: merged, updatedAt: now }, $setOnInsert: { createdAt: now } },
      { upsert: true },
    );
    void logAudit(req.currentUser, "site_content.update", "site_content", "main");
    return res.json({ values: merged });
  } catch (error) {
    return next(error);
  }
});

/* ---------------- Phase 6/7: requests + notifications ---------------- */

const REQUEST_STATUSES = ["new", "contacted", "closed"] as const;

function docId(doc: Record<string, unknown>): string {
  const id = doc._id;
  return id && typeof id === "object" && "toString" in id ? id.toString() : typeof id === "string" ? id : "";
}

function isoDate(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function toPublicRequest(doc: Record<string, unknown>) {
  return {
    id: docId(doc),
    type: typeof doc.type === "string" ? doc.type : "contact",
    name: typeof doc.name === "string" ? doc.name : "",
    email: typeof doc.email === "string" ? doc.email : "",
    phone: typeof doc.phone === "string" ? doc.phone : "",
    message: typeof doc.message === "string" ? doc.message : "",
    propertyId: typeof doc.propertyId === "string" ? doc.propertyId : "",
    propertyName: typeof doc.propertyName === "string" ? doc.propertyName : "",
    preferredDate: typeof doc.preferredDate === "string" ? doc.preferredDate : "",
    status: typeof doc.status === "string" ? doc.status : "new",
    createdAt: isoDate(doc.createdAt),
    updatedAt: isoDate(doc.updatedAt),
  };
}

function toPublicNotification(doc: Record<string, unknown>) {
  return {
    id: docId(doc),
    type: typeof doc.type === "string" ? doc.type : "",
    title: typeof doc.title === "string" ? doc.title : "",
    message: typeof doc.message === "string" ? doc.message : "",
    requestId: typeof doc.requestId === "string" ? doc.requestId : "",
    read: doc.read === true,
    createdAt: isoDate(doc.createdAt),
  };
}

/** GET /api/admin/requests */
adminRouter.get("/requests", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === "string" && (REQUEST_STATUSES as readonly string[]).includes(req.query.status)) {
      filter.status = req.query.status;
    }
    const search = String(req.query.search ?? "").trim();
    if (search) {
      const pattern = new RegExp(escapeRegExp(search), "i");
      filter.$or = [{ name: pattern }, { email: pattern }, { phone: pattern }, { message: pattern }];
    }
    const { limit, page } = parsePageParams(req);
    const db = await getDb();
    const collection = db.collection("requests");
    const [docs, total] = await Promise.all([
      collection.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments(filter),
    ]);
    res.json({ requests: docs.map((d) => toPublicRequest(d as Record<string, unknown>)), total, page, limit });
  } catch (error) {
    next(error);
  }
});

const updateRequestSchema = z.strictObject({ status: z.enum(REQUEST_STATUSES) });

/** PATCH /api/admin/requests/:id */
adminRouter.patch("/requests/:id", async (req, res, next) => {
  try {
    const parsed = updateRequestSchema.safeParse(req.body);
    if (!parsed.success || !ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Invalid request update" });
    }
    const db = await getDb();
    const collection = db.collection("requests");
    const existing = await collection.findOne({ _id: new ObjectId(req.params.id) });
    if (!existing) return res.status(404).json({ error: "Request not found" });
    await collection.updateOne(
      { _id: existing._id },
      { $set: { status: parsed.data.status, updatedAt: new Date() } },
    );
    const updated = await collection.findOne({ _id: existing._id });
    return res.json({ request: updated ? toPublicRequest(updated as Record<string, unknown>) : null });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/admin/notifications */
adminRouter.get("/notifications", async (_req, res, next) => {
  try {
    const db = await getDb();
    const collection = db.collection("notifications");
    const [docs, unread] = await Promise.all([
      collection.find({}).sort({ createdAt: -1 }).limit(50).toArray(),
      collection.countDocuments({ read: { $ne: true } }),
    ]);
    res.json({
      notifications: docs.map((d) => toPublicNotification(d as Record<string, unknown>)),
      unread,
    });
  } catch (error) {
    next(error);
  }
});

/** PATCH /api/admin/notifications/:id/read */
adminRouter.patch("/notifications/:id/read", async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(404).json({ error: "Notification not found" });
    const db = await getDb();
    const collection = db.collection("notifications");
    const existing = await collection.findOne({ _id: new ObjectId(req.params.id) });
    if (!existing) return res.status(404).json({ error: "Notification not found" });
    await collection.updateOne({ _id: existing._id }, { $set: { read: true, readAt: new Date() } });
    const updated = await collection.findOne({ _id: existing._id });
    return res.json({ notification: updated ? toPublicNotification(updated as Record<string, unknown>) : null });
  } catch (error) {
    return next(error);
  }
});

/** POST /api/admin/notifications/read-all */
adminRouter.post("/notifications/read-all", async (_req, res, next) => {
  try {
    const db = await getDb();
    const result = await db.collection("notifications").updateMany(
      { read: { $ne: true } },
      { $set: { read: true, readAt: new Date() } },
    );
    res.json({ updated: result.modifiedCount });
  } catch (error) {
    next(error);
  }
});

/** GET /api/admin/properties/:id — single property including unpublished, for the edit form. */
adminRouter.get("/properties/:id", async (req, res, next) => {
  try {
    const db = await getDb();
    const collection = db.collection("properties");
    const doc = await findPropertyDoc(collection, req.params.id);
    if (!doc) return res.status(404).json({ error: "Property not found" });
    return res.json({ property: toPublicProperty(doc as Record<string, unknown>) });
  } catch (error) {
    return next(error);
  }
});

/* ---------------- Phase 6/8: categories + managers ---------------- */

const categoryCreateSchema = z.strictObject({
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase words separated by hyphens").min(2).max(60),
  label: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).optional(),
  image: z.string().url().max(2000).optional(),
});

const categoryUpdateSchema = z
  .strictObject({
    slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(2).max(60).optional(),
    label: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().max(300).optional(),
    image: z.string().url().max(2000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

async function findCategoryDoc(collection: import("mongodb").Collection<Record<string, unknown>>, identifier: string) {
  const clauses: Record<string, unknown>[] = [{ slug: identifier }, { _id: identifier }];
  if (ObjectId.isValid(identifier)) clauses.push({ _id: new ObjectId(identifier) });
  return collection.findOne({ $or: clauses });
}

async function categoryCounts(db: Awaited<ReturnType<typeof getDb>>) {
  const rows = await db
    .collection("properties")
    .aggregate([{ $group: { _id: "$categorySlug", count: { $sum: 1 } } }])
    .toArray();
  return new Map(rows.map((r) => [String(r._id), Number(r.count ?? 0)]));
}

/** GET /api/admin/categories — all categories with property usage counts. */
adminRouter.get("/categories", async (_req, res, next) => {
  try {
    const db = await getDb();
    await ensureDefaultCategories(db);
    const [docs, counts] = await Promise.all([
      db.collection("categories").find({}).sort({ label: 1 }).toArray(),
      categoryCounts(db),
    ]);
    res.json({
      categories: docs.map((doc) => {
        const c = toPublicCategory(doc as Record<string, unknown>);
        return { ...c, propertyCount: counts.get(c.slug) ?? 0 };
      }),
    });
  } catch (error) {
    next(error);
  }
});

/** POST /api/admin/categories */
adminRouter.post("/categories", async (req, res, next) => {
  try {
    const parsed = categoryCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid category", issues: parsed.error.issues.map((i) => i.message) });
    const db = await getDb();
    await ensureDefaultCategories(db);
    const collection = db.collection("categories");
    const existing = await collection.findOne({ slug: parsed.data.slug });
    if (existing) return res.status(409).json({ error: "A category with this slug already exists" });
    const now = new Date();
    const doc = { slug: parsed.data.slug, label: parsed.data.label, description: parsed.data.description ?? "", image: parsed.data.image ?? "", createdAt: now, updatedAt: now };
    const result = await collection.insertOne(doc as never);
    const created = await collection.findOne({ _id: result.insertedId });
    void logAudit(req.currentUser, "category.create", "category", doc.slug);
    return res.status(201).json({ category: created ? toPublicCategory(created as Record<string, unknown>) : null });
  } catch (error) {
    return next(error);
  }
});

/** PATCH /api/admin/categories/:id — slug change is blocked while properties use the old slug. */
adminRouter.patch("/categories/:id", async (req, res, next) => {
  try {
    const parsed = categoryUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid category update", issues: parsed.error.issues.map((i) => i.message) });
    const db = await getDb();
    const collection = db.collection("categories");
    const existing = await findCategoryDoc(collection, req.params.id);
    if (!existing) return res.status(404).json({ error: "Category not found" });
    const oldSlug = String(existing.slug ?? "");
    if (parsed.data.slug && parsed.data.slug !== oldSlug) {
      const inUse = await db.collection("properties").countDocuments({ categorySlug: oldSlug });
      if (inUse > 0) return res.status(409).json({ error: "Cannot rename a category that properties are using" });
      const clash = await collection.findOne({ slug: parsed.data.slug });
      if (clash) return res.status(409).json({ error: "A category with this slug already exists" });
    }
    const updates = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined));
    await collection.updateOne({ _id: existing._id }, { $set: { ...updates, updatedAt: new Date() } });
    const updated = await collection.findOne({ _id: existing._id });
    void logAudit(req.currentUser, "category.update", "category", oldSlug);
    return res.json({ category: updated ? toPublicCategory(updated as Record<string, unknown>) : null });
  } catch (error) {
    return next(error);
  }
});

/** DELETE /api/admin/categories/:id — blocked while properties use it. */
adminRouter.delete("/categories/:id", async (req, res, next) => {
  try {
    const db = await getDb();
    const collection = db.collection("categories");
    const existing = await findCategoryDoc(collection, req.params.id);
    if (!existing) return res.status(404).json({ error: "Category not found" });
    const slug = String(existing.slug ?? "");
    const inUse = await db.collection("properties").countDocuments({ categorySlug: slug });
    if (inUse > 0) return res.status(409).json({ error: "Category is in use by properties and cannot be deleted" });
    await collection.deleteOne({ _id: existing._id });
    void logAudit(req.currentUser, "category.delete", "category", slug);
    return res.json({ deleted: true, id: slug });
  } catch (error) {
    return next(error);
  }
});

const managerCreateSchema = z.strictObject({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
});

/** POST /api/admin/managers — Admin creates a manager (starts pending; activate via user update). */
adminRouter.post("/managers", async (req, res, next) => {
  try {
    const parsed = managerCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid manager data", issues: parsed.error.issues.map((i) => i.message) });
    if (!auth) return res.status(503).json({ error: "Authentication is not configured" });
    let userId = "";
    try {
      const created = await auth.api.signUpEmail({ body: parsed.data });
      userId = created.user.id;
    } catch {
      return res.status(409).json({ error: "Could not create this manager. The email may already be registered." });
    }
    const updated = await updateUserById(userId, { role: "manager", status: "pending", updatedAt: new Date() });
    if (!updated) return res.status(500).json({ error: "Manager created but could not be activated for assignment" });
    void logAudit(req.currentUser, "manager.create", "user", userId, { email: parsed.data.email });
    return res.status(201).json({ user: toPublicUser(updated) });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/admin/audit-log — recent privileged actions. */
adminRouter.get("/audit-log", async (_req, res, next) => {
  try {
    const db = await getDb();
    const docs = await db.collection("audit_log").find({}).sort({ createdAt: -1 }).limit(100).toArray();
    res.json({
      entries: docs.map((doc) => {
        const record = doc as Record<string, unknown>;
        const rawId = record._id;
        return {
          id: rawId && typeof rawId === "object" && "toString" in rawId ? rawId.toString() : String(rawId ?? ""),
          actorEmail: typeof record.actorEmail === "string" ? record.actorEmail : "",
          action: typeof record.action === "string" ? record.action : "",
          targetType: typeof record.targetType === "string" ? record.targetType : "",
          targetId: typeof record.targetId === "string" ? record.targetId : "",
          createdAt: record.createdAt instanceof Date ? record.createdAt.toISOString() : typeof record.createdAt === "string" ? record.createdAt : null,
        };
      }),
    });
  } catch (error) {
    next(error);
  }
});

