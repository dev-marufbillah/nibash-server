import { Router } from "express";
import { z } from "zod";
import { findUserById, getDb, updateUserById } from "../config/mongodb.js";
import { ROLES, USER_STATUSES, toPublicUser } from "../lib/users.js";
import { sampleProperties } from "../data/sample-properties.js";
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
