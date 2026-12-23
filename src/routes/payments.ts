import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { getDb } from "../config/mongodb.js";
import { logAudit } from "../lib/audit.js";
import {
  bdtToUsdCents,
  finalizeTransactionFailed,
  finalizeTransactionPaid,
  findBookingPublic,
  findTransactionByRef,
  getStripe,
  getStripeForWebhook,
  toPublicTransaction,
  setBookingPaymentStatus,
  TRANSACTION_STATUSES,
  type PublicTransaction,
} from "../lib/payments.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export const paymentsRouter = Router();

const checkoutSchema = z.strictObject({
  bookingId: z.string().trim().min(1).max(120),
});

function canViewTransaction(
  user: { id: string; role: string },
  tx: PublicTransaction,
): boolean {
  if (user.role === "admin") return true;
  if (user.role === "manager") return tx.managerId === user.id;
  return tx.customerId === user.id;
}

/**
 * POST /api/payments/checkout — start a Stripe Checkout payment for a
 * completed booking. The amount always comes from the booking document
 * (which copied it from the property on the server); the client never
 * sends an amount. Each call is a new attempt with its own transaction id.
 */
export async function createCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid checkout request" });
      return;
    }
    if (!req.currentUser) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const db = await getDb();
    const booking = await findBookingPublic(db, parsed.data.bookingId);
    if (!booking) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (booking.customerId !== req.currentUser.id) {
      res.status(403).json({ error: "Only the customer who booked can pay for this booking" });
      return;
    }
    if (booking.status !== "completed") {
      res.status(409).json({ error: "Payment opens after the site visit is completed" });
      return;
    }
    if (booking.paymentStatus === "paid") {
      res.status(409).json({ error: "This booking is already paid" });
      return;
    }
    if (booking.paymentStatus === "pending") {
      res.status(409).json({
        error: "A payment attempt is already in progress. Complete it or wait for it to expire, then try again.",
      });
      return;
    }
    if (booking.reservationAmountBDT <= 0) {
      res.status(409).json({ error: "This property has no reservation amount set" });
      return;
    }

    const stripe = getStripe();
    if (!stripe) {
      res.status(503).json({ error: "Online payment is not configured yet. Please contact us." });
      return;
    }

    const amountBDT = booking.reservationAmountBDT;
    const amountUSDCents = bdtToUsdCents(amountBDT);
    const previousAttempts = await db.collection("transactions").countDocuments({
      bookingId: booking.id,
    });
    const transactionRef = `txn_${randomUUID()}`;
    const now = new Date();

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      success_url: `${env.CLIENT_URL}/dashboard/customer/bookings/${booking.id}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.CLIENT_URL}/dashboard/customer/bookings/${booking.id}/payment/cancelled`,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: amountUSDCents,
            product_data: {
              name: `Reservation — ${booking.propertyName}`,
              description: `Site visit on ${booking.visitDate} at ${booking.timeSlot}. Amount ${amountBDT} BDT.`,
            },
          },
        },
      ],
      metadata: {
        bookingId: booking.id,
        transactionRef,
        customerId: booking.customerId,
      },
      payment_intent_data: {
        metadata: {
          bookingId: booking.id,
          transactionRef,
        },
      },
    });

    const result = await db.collection("transactions").insertOne({
      transactionRef,
      bookingId: booking.id,
      customerId: booking.customerId,
      managerId: booking.managerId,
      amountBDT,
      amountUSDCents,
      currency: "usd",
      status: "pending",
      stripeSessionId: session.id,
      stripePaymentIntentId: "",
      stripeRefundId: "",
      attempt: previousAttempts + 1,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    } as never);

    await setBookingPaymentStatus(booking.id, "pending");

    const created = await db.collection("transactions").findOne({ _id: result.insertedId });
    void logAudit(req.currentUser, "payment.checkout_created", "transaction", transactionRef, {
      bookingId: booking.id,
      amountBDT,
    });
    res.status(201).json({
      transaction: created ? toPublicTransaction(created as Record<string, unknown>) : null,
      url: session.url,
    });
  } catch (error) {
    return next(error);
  }
}

/** GET /api/payments — role-scoped transaction history. */
export async function listPayments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.currentUser) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const user = req.currentUser;
    const filter: Record<string, unknown> = {};
    if (user.role === "customer") filter.customerId = user.id;
    if (user.role === "manager") filter.managerId = user.id;

    const status = String(req.query.status ?? "").trim();
    if (status && (TRANSACTION_STATUSES as readonly string[]).includes(status)) {
      filter.status = status;
    }
    const bookingId = String(req.query.bookingId ?? "").trim();
    if (bookingId) filter.bookingId = bookingId;

    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? "24"), 10) || 24, 1), 100);
    const page = Math.max(Number.parseInt(String(req.query.page ?? "1"), 10) || 1, 1);

    const db = await getDb();
    const total = await db.collection("transactions").countDocuments(filter);
    const docs = await db
      .collection("transactions")
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();
    res.json({
      transactions: docs.map((doc) => toPublicTransaction(doc as Record<string, unknown>)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    return next(error);
  }
}

/** GET /api/payments/:id */
export async function getPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.currentUser) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const db = await getDb();
    const doc = await findTransactionByRef(db, String(req.params.id));
    if (!doc) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }
    const transaction = toPublicTransaction(doc);
    if (!canViewTransaction(req.currentUser, transaction)) {
      res.status(403).json({ error: "You do not have access to this transaction" });
      return;
    }
    res.json({ transaction });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payments/:id/verify — idempotent payment verification.
 * Retrives the Stripe Checkout Session server-side; if Stripe says paid,
 * the transaction + booking are marked paid exactly once.
 */
export async function verifyPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.currentUser) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const db = await getDb();
    const doc = await findTransactionByRef(db, String(req.params.id));
    if (!doc) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }
    const transaction = toPublicTransaction(doc);
    const isOwner = transaction.customerId === req.currentUser.id;
    if (!isOwner && req.currentUser.role !== "admin") {
      res.status(403).json({ error: "Only the paying customer can verify this payment" });
      return;
    }

    if (transaction.status === "paid") {
      const booking = await findBookingPublic(db, transaction.bookingId);
      res.json({ transaction, booking, alreadyPaid: true });
      return;
    }

    const stripe = getStripe();
    if (!stripe) {
      res.status(503).json({ error: "Online payment verification is not configured yet" });
      return;
    }
    if (!transaction.stripeSessionId) {
      res.status(409).json({ error: "This transaction has no checkout session to verify" });
      return;
    }
    const session = await stripe.checkout.sessions.retrieve(transaction.stripeSessionId);
    if (session.payment_status === "paid") {
      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : (session.payment_intent?.id ?? "");
      const finalized = await finalizeTransactionPaid({
        transactionId: transaction.id,
        paymentIntentId,
        actor: req.currentUser,
        source: "verify",
      });
      const booking = finalized ? await findBookingPublic(db, finalized.bookingId) : null;
      res.json({ transaction: finalized, booking, alreadyPaid: false });
      return;
    }
    res.json({
      transaction,
      booking: await findBookingPublic(db, transaction.bookingId),
      alreadyPaid: false,
      stripePaymentStatus: session.payment_status,
    });
  } catch (error) {
    return next(error);
  }
}

/** POST /api/payments/:id/refund — admin-only refund of a paid transaction. */
export async function refundPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.currentUser || req.currentUser.role !== "admin") {
      res.status(403).json({ error: "Only admins can refund payments" });
      return;
    }
    const db = await getDb();
    const doc = await findTransactionByRef(db, String(req.params.id));
    if (!doc) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }
    const transaction = toPublicTransaction(doc);
    if (transaction.status !== "paid") {
      res.status(409).json({ error: "Only a paid transaction can be refunded" });
      return;
    }
    const stripe = getStripe();
    if (!stripe) {
      res.status(503).json({ error: "Refunds are not configured yet (Stripe is not set up)" });
      return;
    }
    if (!transaction.stripePaymentIntentId) {
      res.status(409).json({ error: "No Stripe payment intent recorded for this transaction" });
      return;
    }
    const refund = await stripe.refunds.create({
      payment_intent: transaction.stripePaymentIntentId,
      reason: "requested_by_customer",
      metadata: { bookingId: transaction.bookingId, transactionId: transaction.id },
    });
    const now = new Date();
    await db.collection("transactions").updateOne(
      { _id: doc._id } as never,
      { $set: { status: "refunded", stripeRefundId: refund.id, updatedAt: now } } as never,
    );
    await setBookingPaymentStatus(transaction.bookingId, "refunded");
    void logAudit(req.currentUser, "payment.refund", "transaction", transaction.id, {
      refundId: refund.id,
      bookingId: transaction.bookingId,
    });
    const updated = await findTransactionByRef(db, transaction.id);
    res.json({
      transaction: updated ? toPublicTransaction(updated) : null,
      booking: await findBookingPublic(db, transaction.bookingId),
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Stripe webhook handler. Mounted in app.ts BEFORE express.json() with a
 * raw body parser so signature verification uses the exact bytes.
 * Idempotent: Stripe may deliver the same event more than once.
 */
export async function paymentsWebhookHandler(req: Request, res: Response): Promise<void> {
  const stripe = getStripeForWebhook();
  const secret = env.stripeWebhookSecret;
  if (!stripe || !secret) {
    res.status(503).json({ error: "Payment webhook is not configured" });
    return;
  }
  const signature = req.get("stripe-signature") ?? "";
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, signature, secret);
  } catch {
    res.status(400).json({ error: "Invalid webhook signature" });
    return;
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as { id?: string; payment_intent?: unknown; metadata?: Record<string, string> | null };
      const paymentIntentId =
        typeof session.payment_intent === "string" ? session.payment_intent : "";
      const ref = session.metadata?.transactionRef ?? session.id ?? "";
      if (ref) {
        await finalizeTransactionPaid({
          transactionId: ref,
          paymentIntentId,
          source: "webhook",
        });
      }
    } else if (event.type === "payment_intent.payment_failed") {
      const intent = event.data.object as { id?: string };
      if (intent.id) await finalizeTransactionFailed({ paymentIntentId: intent.id });
    }
    res.json({ received: true });
  } catch {
    res.status(500).json({ error: "Webhook processing failed" });
  }
}

paymentsRouter.use(requireAuth);
paymentsRouter.post("/checkout", createCheckout);
paymentsRouter.get("/", listPayments);
paymentsRouter.get("/:id", getPayment);
paymentsRouter.post("/:id/verify", verifyPayment);
paymentsRouter.post("/:id/refund", requireRole("admin"), refundPayment);
