import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "../config/mongodb.js";
import { logAudit } from "../lib/audit.js";
import {
  ACTIVE_BOOKING_STATUSES,
  BOOKING_STATUSES,
  MANAGER_TRANSITIONS,
  TIME_SLOTS,
  formatBDT,
  notifyBookingEvent,
  toPublicBooking,
  type BookingStatus,
  type PublicBooking,
} from "../lib/bookings.js";
import { requireAuth } from "../middleware/auth.js";

export const bookingsRouter = Router();
bookingsRouter.use(requireAuth);

const createBookingSchema = z.strictObject({
  propertySlug: z.string().trim().min(2).max(120).optional(),
  propertyId: z.string().trim().min(1).max(120).optional(),
  visitDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "visitDate must be YYYY-MM-DD"),
  timeSlot: z.enum(TIME_SLOTS),
  visitors: z.number().int().min(1).max(20).default(1),
  phone: z.string().trim().max(30).optional().default(""),
  note: z.string().trim().max(500).optional().default(""),
});

const statusUpdateSchema = z.strictObject({
  status: z.enum(BOOKING_STATUSES),
  note: z.string().trim().max(300).optional().default(""),
});

const cancelSchema = z.strictObject({
  note: z.string().trim().max(300).optional().default(""),
});

async function findBookingDoc(db: Awaited<ReturnType<typeof getDb>>, identifier: string) {
  const clauses: Record<string, unknown>[] = [{ _id: identifier }];
  if (ObjectId.isValid(identifier)) clauses.push({ _id: new ObjectId(identifier) });
  return db.collection("bookings").findOne({ $or: clauses });
}

async function findPropertyDoc(db: Awaited<ReturnType<typeof getDb>>, slug: string, id?: string) {
  const clauses: Record<string, unknown>[] = [{ slug }];
  if (id) clauses.push({ _id: id });
  if (ObjectId.isValid(slug)) clauses.push({ _id: new ObjectId(slug) });
  const doc = await db.collection("properties").findOne({ $or: clauses });
  if (!doc || doc.published === false) return null;
  return doc as Record<string, unknown>;
}

function canView(user: { id: string; role: string }, booking: PublicBooking): boolean {
  if (user.role === "admin") return true;
  if (user.role === "manager") return booking.managerId === user.id || booking.managerId === "";
  return booking.customerId === user.id;
}

function canManage(user: { id: string; role: string }, booking: PublicBooking): boolean {
  if (user.role === "admin") return true;
  if (user.role === "manager") return booking.managerId === user.id || booking.managerId === "";
  return false;
}

/**
 * POST /api/bookings — customer books a site visit.
 * The reservation amount is read from the property document on the server;
 * clients never send an amount.
 */
bookingsRouter.post("/", async (req, res, next) => {
  try {
    const parsed = createBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid booking",
        issues: parsed.error.issues.map((issue) => issue.message),
      });
    }
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const data = parsed.data;
    const slug = data.propertySlug ?? "";
    if (!slug && !data.propertyId) {
      return res.status(400).json({ error: "propertySlug or propertyId is required" });
    }

    const today = new Date().toISOString().slice(0, 10);
    if (data.visitDate < today) {
      return res.status(400).json({ error: "Visit date cannot be in the past" });
    }

    const db = await getDb();
    const property = await findPropertyDoc(db, slug || (data.propertyId as string), data.propertyId);
    if (!property) return res.status(404).json({ error: "Property not found" });

    const propertySlug = typeof property.slug === "string" ? property.slug : slug;
    const propertyName = typeof property.name === "string" ? property.name : "Property";
    const categorySlug = typeof property.categorySlug === "string" ? property.categorySlug : "";
    const reservationAmountBDT =
      typeof property.reservationAmountBDT === "number" ? property.reservationAmountBDT : 0;
    const managerId = typeof property.managerId === "string" ? property.managerId : "";

    const clash = await db.collection("bookings").findOne({
      propertySlug,
      visitDate: data.visitDate,
      timeSlot: data.timeSlot,
      status: { $in: ACTIVE_BOOKING_STATUSES },
    });
    if (clash) {
      return res.status(409).json({
        error: "This time slot is already booked for this property. Please choose another slot.",
      });
    }

    const now = new Date();
    const doc = {
      propertySlug,
      propertyName,
      categorySlug,
      customerId: req.currentUser.id,
      customerName: req.currentUser.name,
      customerEmail: req.currentUser.email,
      phone: data.phone,
      managerId,
      visitDate: data.visitDate,
      timeSlot: data.timeSlot,
      visitors: data.visitors,
      note: data.note,
      status: "pending" as BookingStatus,
      paymentStatus: "unpaid",
      reservationAmountBDT,
      statusNote: "",
      statusHistory: [{ status: "pending", at: now, by: req.currentUser.id }],
      createdAt: now,
      updatedAt: now,
    };
    const result = await db.collection("bookings").insertOne(doc as never);
    const created = await db.collection("bookings").findOne({ _id: result.insertedId });
    const booking = created ? toPublicBooking(created as Record<string, unknown>) : null;
    if (booking) {
      void notifyBookingEvent({
        booking,
        type: "booking.created",
        title: "Quotation ready",
        message: `Your site visit for ${propertyName} on ${data.visitDate} at ${data.timeSlot} has been received. Reservation amount: ${formatBDT(reservationAmountBDT)}. We will confirm shortly.`,
        notifyManager: true,
        notifyAdmins: true,
      });
    }
    void logAudit(req.currentUser, "booking.create", "booking", booking?.id ?? propertySlug);
    return res.status(201).json({ booking });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/bookings — role-scoped list with status/payment/search filters. */
bookingsRouter.get("/", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const user = req.currentUser;
    const filter: Record<string, unknown> = {};
    if (user.role === "customer") {
      filter.customerId = user.id;
    } else if (user.role === "manager") {
      filter.$or = [{ managerId: user.id }, { managerId: "" }];
    }

    const status = String(req.query.status ?? "").trim();
    if (status && (BOOKING_STATUSES as readonly string[]).includes(status)) filter.status = status;
    const paymentStatus = String(req.query.paymentStatus ?? "").trim();
    if (paymentStatus && ["unpaid", "pending", "paid", "failed", "refunded"].includes(paymentStatus)) {
      filter.paymentStatus = paymentStatus;
    }
    const propertySlug = String(req.query.propertySlug ?? "").trim();
    if (propertySlug) filter.propertySlug = propertySlug;
    const managerFilter = String(req.query.managerId ?? "").trim();
    if (managerFilter && user.role === "admin") filter.managerId = managerFilter;
    const fromDate = String(req.query.from ?? "").trim();
    const toDate = String(req.query.to ?? "").trim();
    if (fromDate || toDate) {
      const range: Record<string, string> = {};
      if (fromDate) range.$gte = fromDate;
      if (toDate) range.$lte = toDate;
      filter.visitDate = range;
    }
    const search = String(req.query.search ?? "").trim();
    if (search) {
      const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const searchClause = [
        { customerName: pattern },
        { customerEmail: pattern },
        { propertyName: pattern },
        { propertySlug: pattern },
      ];
      // Combine with role scope without losing it.
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchClause }];
        delete filter.$or;
      } else {
        filter.$or = searchClause;
      }
    }

    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? "24"), 10) || 24, 1), 100);
    const page = Math.max(Number.parseInt(String(req.query.page ?? "1"), 10) || 1, 1);

    const db = await getDb();
    const collection = db.collection("bookings");
    const total = await collection.countDocuments(filter);
    const docs = await collection
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();
    return res.json({
      bookings: docs.map((doc) => toPublicBooking(doc as Record<string, unknown>)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    return next(error);
  }
});

/** GET /api/bookings/:id */
bookingsRouter.get("/:id", async (req, res, next) => {
  try {
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const db = await getDb();
    const doc = await findBookingDoc(db, req.params.id);
    if (!doc) return res.status(404).json({ error: "Booking not found" });
    const booking = toPublicBooking(doc as Record<string, unknown>);
    if (!canView(req.currentUser, booking)) {
      return res.status(403).json({ error: "You do not have access to this booking" });
    }
    return res.json({ booking });
  } catch (error) {
    return next(error);
  }
});

/**
 * PATCH /api/bookings/:id/status — manager/admin lifecycle transitions,
 * enforced on the server. Invalid transitions return 409.
 */
bookingsRouter.patch("/:id/status", async (req, res, next) => {
  try {
    const parsed = statusUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid status update",
        issues: parsed.error.issues.map((issue) => issue.message),
      });
    }
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const db = await getDb();
    const doc = await findBookingDoc(db, req.params.id);
    if (!doc) return res.status(404).json({ error: "Booking not found" });
    const booking = toPublicBooking(doc as Record<string, unknown>);
    if (!canManage(req.currentUser, booking)) {
      return res.status(403).json({ error: "Only the assigned manager or an admin can update this booking" });
    }
    const allowed = MANAGER_TRANSITIONS[booking.status] ?? [];
    if (!allowed.includes(parsed.data.status)) {
      return res.status(409).json({
        error: `Cannot move a booking from ${booking.status} to ${parsed.data.status}`,
      });
    }

    const now = new Date();
    await db.collection("bookings").updateOne(
      { _id: doc._id },
      {
        $set: {
          status: parsed.data.status,
          statusNote: parsed.data.note,
          updatedAt: now,
        },
        $push: {
          statusHistory: { status: parsed.data.status, at: now, by: req.currentUser.id, note: parsed.data.note },
        },
      } as never,
    );
    const updated = await findBookingDoc(db, booking.id);
    const nextBooking = updated ? toPublicBooking(updated as Record<string, unknown>) : booking;
    void logAudit(req.currentUser, "booking.status", "booking", booking.id, {
      from: booking.status,
      to: parsed.data.status,
    });

    const titles: Record<string, string> = {
      confirmed: "Visit confirmed",
      rejected: "Visit request declined",
      preparation: "Visit in preparation",
      in_progress: "Visit in progress",
      completed: "Visit completed — payment ready",
    };
    const messages: Record<string, string> = {
      confirmed: `Your site visit for ${booking.propertyName} on ${booking.visitDate} at ${booking.timeSlot} is confirmed.`,
      rejected: `Your site visit request for ${booking.propertyName} was declined.${parsed.data.note ? ` Reason: ${parsed.data.note}` : ""}`,
      preparation: `We are preparing for your visit to ${booking.propertyName}.`,
      in_progress: `Your visit to ${booking.propertyName} is now in progress.`,
      completed: `Your visit to ${booking.propertyName} is complete. Please pay the reservation amount of ${formatBDT(booking.reservationAmountBDT)} to finish.`,
    };
    void notifyBookingEvent({
      booking: nextBooking,
      type: `booking.${parsed.data.status}`,
      title: titles[parsed.data.status] ?? "Booking updated",
      message: messages[parsed.data.status] ?? `Booking status updated to ${parsed.data.status}.`,
      notifyManager: true,
      notifyAdmins: false,
    });
    return res.json({ booking: nextBooking });
  } catch (error) {
    return next(error);
  }
});

/**
 * PATCH /api/bookings/:id/cancel — customers may cancel while pending;
 * managers/admins may cancel any booking that has not completed.
 */
bookingsRouter.patch("/:id/cancel", async (req, res, next) => {
  try {
    const parsed = cancelSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid cancellation" });
    }
    if (!req.currentUser) return res.status(401).json({ error: "Authentication required" });
    const db = await getDb();
    const doc = await findBookingDoc(db, req.params.id);
    if (!doc) return res.status(404).json({ error: "Booking not found" });
    const booking = toPublicBooking(doc as Record<string, unknown>);
    const user = req.currentUser;

    const isCustomerOwner = user.role === "customer" && booking.customerId === user.id;
    const isManagerOrAdmin = canManage(user, booking);
    if (!isCustomerOwner && !isManagerOrAdmin) {
      return res.status(403).json({ error: "You do not have permission to cancel this booking" });
    }
    if (isCustomerOwner && booking.status !== "pending") {
      return res.status(409).json({ error: "You can only cancel a booking that is still pending" });
    }
    if (isManagerOrAdmin && (booking.status === "completed" || booking.status === "rejected" || booking.status === "cancelled")) {
      return res.status(409).json({ error: `A ${booking.status} booking cannot be cancelled` });
    }

    const now = new Date();
    await db.collection("bookings").updateOne(
      { _id: doc._id },
      {
        $set: { status: "cancelled", statusNote: parsed.data.note, updatedAt: now },
        $push: {
          statusHistory: { status: "cancelled", at: now, by: user.id, note: parsed.data.note },
        },
      } as never,
    );
    const updated = await findBookingDoc(db, booking.id);
    const nextBooking = updated ? toPublicBooking(updated as Record<string, unknown>) : booking;
    void logAudit(user, "booking.cancel", "booking", booking.id);
    void notifyBookingEvent({
      booking: nextBooking,
      type: "booking.cancelled",
      title: "Booking cancelled",
      message: `The site visit for ${booking.propertyName} on ${booking.visitDate} has been cancelled.`,
      notifyManager: true,
      notifyAdmins: true,
    });
    return res.json({ booking: nextBooking });
  } catch (error) {
    return next(error);
  }
});
