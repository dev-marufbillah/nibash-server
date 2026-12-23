import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { env } from "../config/env.js";
import { getDb } from "../config/mongodb.js";
import { logAudit } from "./audit.js";
import { formatBDT, notifyBookingEvent, toPublicBooking, type PublicBooking } from "./bookings.js";

let stripeClient: Stripe | null | undefined;

/** Shared Stripe client, or null when no secret key is configured. */
export function getStripe(): Stripe | null {
  if (stripeClient !== undefined) return stripeClient;
  stripeClient = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : null;
  return stripeClient;
}

/**
 * Stripe instance usable for webhook signature verification. constructEvent
 * only needs the webhook secret, so a placeholder key is fine when no real
 * secret key is configured (API calls still require getStripe()).
 */
export function getStripeForWebhook(): Stripe | null {
  if (!env.stripeWebhookSecret) return null;
  return getStripe() ?? new Stripe(env.STRIPE_SECRET_KEY ?? "sk_test_placeholder_for_webhook_only");
}

/**
 * BDT → USD cents for the Stripe charge.
 * Rule (documented in README): the customer always sees and books the BDT
 * reservation amount; Stripe is charged in USD at STRIPE_BDT_PER_USD
 * (default 120 BDT = 1 USD), with a USD 1.00 minimum charge because
 * Stripe rejects smaller amounts.
 */
export function bdtToUsdCents(amountBDT: number): number {
  const cents = Math.round((amountBDT / env.bdtPerUsd) * 100);
  return Math.max(100, cents);
}

export const TRANSACTION_STATUSES = ["pending", "paid", "failed", "refunded"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export interface PublicTransaction {
  id: string;
  bookingId: string;
  customerId: string;
  managerId: string;
  amountBDT: number;
  amountUSDCents: number;
  currency: string;
  status: TransactionStatus;
  stripeSessionId: string;
  stripePaymentIntentId: string;
  stripeRefundId: string;
  attempt: number;
  createdAt: string | null;
  updatedAt: string | null;
  paidAt: string | null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toIso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function idToString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "toString" in value) return value.toString();
  return "";
}

export function toPublicTransaction(doc: Record<string, unknown>): PublicTransaction {
  const status = (TRANSACTION_STATUSES as readonly string[]).includes(String(doc.status))
    ? (doc.status as TransactionStatus)
    : "pending";
  return {
    id: idToString(doc._id),
    bookingId: asString(doc.bookingId),
    customerId: asString(doc.customerId),
    managerId: asString(doc.managerId),
    amountBDT: asNumber(doc.amountBDT),
    amountUSDCents: asNumber(doc.amountUSDCents),
    currency: asString(doc.currency) || "usd",
    status,
    stripeSessionId: asString(doc.stripeSessionId),
    stripePaymentIntentId: asString(doc.stripePaymentIntentId),
    stripeRefundId: asString(doc.stripeRefundId),
    attempt: asNumber(doc.attempt) || 1,
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt),
    paidAt: toIso(doc.paidAt),
  };
}

export async function findTransactionByRef(
  db: Awaited<ReturnType<typeof getDb>>,
  identifier: string,
): Promise<Record<string, unknown> | null> {
  const clauses: Record<string, unknown>[] = [
    { _id: identifier },
    { stripeSessionId: identifier },
    { transactionRef: identifier },
  ];
  if (ObjectId.isValid(identifier)) clauses.push({ _id: new ObjectId(identifier) });
  const doc = await db.collection("transactions").findOne({ $or: clauses });
  return (doc as Record<string, unknown> | null) ?? null;
}

export async function findBookingPublic(
  db: Awaited<ReturnType<typeof getDb>>,
  bookingId: string,
): Promise<PublicBooking | null> {
  const clauses: Record<string, unknown>[] = [{ _id: bookingId }];
  if (ObjectId.isValid(bookingId)) clauses.push({ _id: new ObjectId(bookingId) });
  const doc = await db.collection("bookings").findOne({ $or: clauses });
  return doc ? toPublicBooking(doc as Record<string, unknown>) : null;
}

/** Update a booking's paymentStatus, resolving string/ObjectId _id forms. */
export async function setBookingPaymentStatus(
  bookingId: string,
  paymentStatus: "pending" | "paid" | "failed" | "refunded",
): Promise<void> {
  const db = await getDb();
  await db.collection("bookings").updateOne(
    { _id: await rawBookingId(db, bookingId) } as never,
    { $set: { paymentStatus, updatedAt: new Date() } } as never,
  );
}

/**
 * Idempotently mark a transaction paid: updates the transaction and the
 * booking (paymentStatus=paid), notifies customer + manager, and audits.
 * Safe to call repeatedly (verify endpoint + webhook both call it).
 */
export async function finalizeTransactionPaid(input: {
  transactionId: string;
  paymentIntentId?: string;
  actor?: { id: string; email: string };
  source: "verify" | "webhook";
}): Promise<PublicTransaction | null> {
  const db = await getDb();
  const txDoc = await findTransactionByRef(db, input.transactionId);
  if (!txDoc) return null;
  const txId = txDoc._id as ObjectId | string;
  const alreadyPaid = txDoc.status === "paid";
  if (!alreadyPaid) {
    const now = new Date();
    await db.collection("transactions").updateOne(
      { _id: txId, status: { $ne: "paid" } } as never,
      {
        $set: {
          status: "paid",
          paidAt: now,
          updatedAt: now,
          ...(input.paymentIntentId ? { stripePaymentIntentId: input.paymentIntentId } : {}),
        },
      } as never,
    );
    await setBookingPaymentStatus(asString(txDoc.bookingId), "paid");
    void logAudit(input.actor, "payment.paid", "transaction", idToString(txId), {
      source: input.source,
      bookingId: asString(txDoc.bookingId),
    });
  }

  const updated = await db.collection("transactions").findOne({ _id: txId } as never);
  const transaction = updated
    ? toPublicTransaction(updated as Record<string, unknown>)
    : toPublicTransaction(txDoc);

  if (!alreadyPaid && transaction.bookingId) {
    const booking = await findBookingPublic(db, transaction.bookingId);
    if (booking) {
      void notifyBookingEvent({
        booking,
        type: "payment.success",
        title: "Payment successful",
        message: `Payment of ${formatBDT(transaction.amountBDT)} for ${booking.propertyName} is confirmed. Thank you!`,
        notifyManager: true,
        notifyAdmins: false,
      });
    }
  }
  return transaction;
}

async function rawBookingId(
  db: Awaited<ReturnType<typeof getDb>>,
  bookingId: string,
): Promise<ObjectId | string> {
  const clauses: Record<string, unknown>[] = [{ _id: bookingId }];
  if (ObjectId.isValid(bookingId)) clauses.push({ _id: new ObjectId(bookingId) });
  const doc = await db.collection("bookings").findOne({ $or: clauses }, { projection: { _id: 1 } });
  return (doc?._id as ObjectId | string | undefined) ?? bookingId;
}

/**
 * Idempotently mark a pending transaction failed (used by the Stripe
 * payment_failed webhook). Booking returns to paymentStatus=failed so the
 * customer can retry with a fresh attempt.
 */
export async function finalizeTransactionFailed(input: {
  paymentIntentId: string;
}): Promise<boolean> {
  const db = await getDb();
  const txDoc = await db.collection("transactions").findOne({
    stripePaymentIntentId: input.paymentIntentId,
  });
  if (!txDoc || txDoc.status === "paid" || txDoc.status === "refunded") return false;
  const now = new Date();
  await db.collection("transactions").updateOne(
    { _id: txDoc._id },
    { $set: { status: "failed", updatedAt: now } } as never,
  );
  const bookingId = asString(txDoc.bookingId);
  if (bookingId) {
    await db.collection("bookings").updateOne(
      { _id: await rawBookingId(db, bookingId) } as never,
      { $set: { paymentStatus: "failed", updatedAt: now } } as never,
    );
    const booking = await findBookingPublic(db, bookingId);
    if (booking) {
      void notifyBookingEvent({
        booking,
        type: "payment.failed",
        title: "Payment failed",
        message: `Your payment for ${booking.propertyName} did not go through. You can try again from your bookings.`,
        notifyManager: false,
        notifyAdmins: false,
      });
    }
  }
  return true;
}
