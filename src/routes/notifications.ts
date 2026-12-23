import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../config/mongodb.js";
import { requireAuth } from "../middleware/auth.js";

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

function toIso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function idToString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "toString" in value) return value.toString();
  return "";
}

function toPublicNotification(doc: Record<string, unknown>, userId: string) {
  const readBy = Array.isArray(doc.readBy) ? doc.readBy.map((v) => String(v)) : [];
  return {
    id: idToString(doc._id),
    type: typeof doc.type === "string" ? doc.type : "",
    title: typeof doc.title === "string" ? doc.title : "",
    message: typeof doc.message === "string" ? doc.message : "",
    bookingId: typeof doc.bookingId === "string" ? doc.bookingId : "",
    read: doc.read === true || readBy.includes(userId),
    createdAt: toIso(doc.createdAt),
  };
}

/** GET /api/notifications — notifications addressed to the current user. */
notificationsRouter.get("/", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const user = req.currentUser;
    const db = await getDb();
    const docs = await db
      .collection("notifications")
      .find({
        $or: [{ userId: user.id }, { audience: user.role, userId: "" }],
      })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    const notifications = docs.map((doc) =>
      toPublicNotification(doc as Record<string, unknown>, user.id),
    );
    return res.json({
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  } catch (error) {
    return next(error);
  }
});

/** PATCH /api/notifications/:id/read — mark one notification read for me. */
notificationsRouter.patch("/:id/read", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const user = req.currentUser;
    const db = await getDb();
    const clauses: Record<string, unknown>[] = [{ _id: req.params.id }];
    if (ObjectId.isValid(req.params.id)) clauses.push({ _id: new ObjectId(req.params.id) });
    const doc = await db.collection("notifications").findOne({
      $and: [{ $or: clauses }, { $or: [{ userId: user.id }, { audience: user.role, userId: "" }] }],
    });
    if (!doc) return res.status(404).json({ error: "Notification not found" });
    await db.collection("notifications").updateOne(
      { _id: doc._id },
      {
        $set: { read: true },
        $addToSet: { readBy: user.id },
      },
    );
    return res.json({ read: true });
  } catch (error) {
    return next(error);
  }
});

/** POST /api/notifications/read-all — mark all of my notifications read. */
notificationsRouter.post("/read-all", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const user = req.currentUser;
    const db = await getDb();
    await db.collection("notifications").updateMany(
      { $or: [{ userId: user.id }, { audience: user.role, userId: "" }] },
      {
        $set: { read: true },
        $addToSet: { readBy: user.id },
      },
    );
    return res.json({ read: true });
  } catch (error) {
    return next(error);
  }
});
