import { Router } from "express";
import { z } from "zod";
import { getDb } from "../config/mongodb.js";
import { logAudit } from "../lib/audit.js";
import { requireAuth } from "../middleware/auth.js";

export const reviewsRouter = Router();

const reviewCreateSchema = z.strictObject({
  rating: z.number().int().min(1).max(5),
  text: z.string().trim().min(1).max(1000),
});

function toIso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function idToString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "toString" in value) return value.toString();
  return "";
}

function toPublicReview(doc: Record<string, unknown>) {
  return {
    id: idToString(doc._id),
    propertySlug: typeof doc.propertySlug === "string" ? doc.propertySlug : "",
    customerId: typeof doc.customerId === "string" ? doc.customerId : "",
    customerName: typeof doc.customerName === "string" ? doc.customerName : "Customer",
    rating: typeof doc.rating === "number" ? doc.rating : 0,
    text: typeof doc.text === "string" ? doc.text : "",
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt),
  };
}

/** GET /api/properties/:slug/reviews — public list + rating summary. */
reviewsRouter.get("/:slug/reviews", async (req, res, next) => {
  try {
    const db = await getDb();
    const docs = await db
      .collection("reviews")
      .find({ propertySlug: req.params.slug })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    const reviews = docs.map((doc) => toPublicReview(doc as Record<string, unknown>));
    const average =
      reviews.length > 0
        ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length) * 10) / 10
        : 0;
    return res.json({ reviews, summary: { count: reviews.length, average } });
  } catch (error) {
    return next(error);
  }
});

/**
 * POST /api/properties/:slug/reviews — only customers who completed and
 * paid for a visit to this property may review it. One review per
 * customer per property; posting again updates the existing review.
 */
reviewsRouter.post("/:slug/reviews", requireAuth, async (req, res, next) => {
  try {
    const parsed = reviewCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid review",
        issues: parsed.error.issues.map((issue) => issue.message),
      });
    }
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    if (req.currentUser.role !== "customer") {
      return res.status(403).json({ error: "Only customers can write reviews" });
    }
    const db = await getDb();
    const paidBooking = await db.collection("bookings").findOne({
      propertySlug: req.params.slug,
      customerId: req.currentUser.id,
      status: "completed",
      paymentStatus: "paid",
    });
    if (!paidBooking) {
      return res.status(403).json({
        error: "You can review this property after completing your visit and payment",
      });
    }
    const now = new Date();
    const existing = await db.collection("reviews").findOne({
      propertySlug: req.params.slug,
      customerId: req.currentUser.id,
    });
    if (existing) {
      await db.collection("reviews").updateOne(
        { _id: existing._id },
        {
          $set: {
            rating: parsed.data.rating,
            text: parsed.data.text,
            updatedAt: now,
          },
        },
      );
      const updated = await db.collection("reviews").findOne({ _id: existing._id });
      void logAudit(req.currentUser, "review.update", "review", String(req.params.slug));
      return res.json({
        review: updated ? toPublicReview(updated as Record<string, unknown>) : null,
      });
    }
    const result = await db.collection("reviews").insertOne({
      propertySlug: req.params.slug,
      customerId: req.currentUser.id,
      customerName: req.currentUser.name,
      rating: parsed.data.rating,
      text: parsed.data.text,
      createdAt: now,
      updatedAt: now,
    } as never);
    const created = await db.collection("reviews").findOne({ _id: result.insertedId });
    void logAudit(req.currentUser, "review.create", "review", String(req.params.slug));
    return res.status(201).json({
      review: created ? toPublicReview(created as Record<string, unknown>) : null,
    });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/reviews — latest public reviews across all properties (homepage testimonials). */
export const latestReviewsRouter = Router();
latestReviewsRouter.get("/", async (_req, res, next) => {
  try {
    const db = await getDb();
    const reviews = await db.collection("reviews").find({}).sort({ createdAt: -1 }).limit(6).toArray();
    const properties = db.collection("properties");
    const enriched = await Promise.all(
      reviews.map(async (doc) => {
        const slug = typeof doc.propertySlug === "string" ? doc.propertySlug : "";
        const prop = slug
          ? await properties.findOne({ slug }, { projection: { name: 1, categorySlug: 1 } })
          : null;
        return {
          _id: String(doc._id),
          propertySlug: slug,
          propertyName: typeof prop?.name === "string" ? prop.name : "Nibash Estates",
          categorySlug: typeof prop?.categorySlug === "string" ? prop.categorySlug : "",
          customerName: typeof doc.customerName === "string" ? doc.customerName : "Customer",
          rating: typeof doc.rating === "number" ? doc.rating : 0,
          text: typeof doc.text === "string" ? doc.text : "",
          createdAt:
            doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt ?? ""),
        };
      }),
    );
    return res.json({ reviews: enriched });
  } catch (error) {
    return next(error);
  }
});
