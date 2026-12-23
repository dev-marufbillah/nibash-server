import { getDb } from "../config/mongodb.js";
import { defaultSiteContent } from "./site-content.js";

export const BOOKING_STATUSES = [
  "pending",
  "confirmed",
  "preparation",
  "in_progress",
  "completed",
  "rejected",
  "cancelled",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_STATUSES = ["unpaid", "pending", "paid", "failed", "refunded"] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Visit statuses that block the same property + date + time slot. */
export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [
  "pending",
  "confirmed",
  "preparation",
  "in_progress",
];

/**
 * Server-enforced lifecycle. Keys are the current status; values are the
 * statuses a manager/admin may move to. Customer cancellation is handled
 * separately (pending -> cancelled only).
 */
export const MANAGER_TRANSITIONS: Partial<Record<BookingStatus, BookingStatus[]>> = {
  pending: ["confirmed", "rejected"],
  confirmed: ["preparation"],
  preparation: ["in_progress"],
  in_progress: ["completed"],
};

export const TIME_SLOTS = [
  "9:00 AM",
  "10:00 AM",
  "11:00 AM",
  "12:00 PM",
  "2:00 PM",
  "3:00 PM",
  "4:00 PM",
  "5:00 PM",
] as const;

export type TimeSlot = (typeof TIME_SLOTS)[number];

export interface BookingHistoryEntry {
  status: BookingStatus;
  at: string | null;
  by: string;
  note?: string;
}

export interface PublicBooking {
  id: string;
  propertySlug: string;
  propertyName: string;
  categorySlug: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  phone: string;
  managerId: string;
  visitDate: string;
  timeSlot: string;
  visitors: number;
  note: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  reservationAmountBDT: number;
  statusNote: string;
  statusHistory: BookingHistoryEntry[];
  createdAt: string | null;
  updatedAt: string | null;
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

export function toPublicBooking(doc: Record<string, unknown>): PublicBooking {
  const status = BOOKING_STATUSES.includes(doc.status as BookingStatus)
    ? (doc.status as BookingStatus)
    : "pending";
  const paymentStatus = PAYMENT_STATUSES.includes(doc.paymentStatus as PaymentStatus)
    ? (doc.paymentStatus as PaymentStatus)
    : "unpaid";
  const history = Array.isArray(doc.statusHistory)
    ? (doc.statusHistory as Record<string, unknown>[])
        .filter((entry) => entry && typeof entry === "object")
        .map((entry) => ({
          status: BOOKING_STATUSES.includes(entry.status as BookingStatus)
            ? (entry.status as BookingStatus)
            : "pending",
          at: toIso(entry.at),
          by: asString(entry.by),
          ...(typeof entry.note === "string" && entry.note ? { note: entry.note } : {}),
        }))
    : [];
  return {
    id: idToString(doc._id),
    propertySlug: asString(doc.propertySlug),
    propertyName: asString(doc.propertyName),
    categorySlug: asString(doc.categorySlug),
    customerId: asString(doc.customerId),
    customerName: asString(doc.customerName),
    customerEmail: asString(doc.customerEmail),
    phone: asString(doc.phone),
    managerId: asString(doc.managerId),
    visitDate: asString(doc.visitDate),
    timeSlot: asString(doc.timeSlot),
    visitors: asNumber(doc.visitors),
    note: asString(doc.note),
    status,
    paymentStatus,
    reservationAmountBDT: asNumber(doc.reservationAmountBDT),
    statusNote: asString(doc.statusNote),
    statusHistory: history,
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt),
  };
}

export function formatBDT(amount: number): string {
  return `BDT ${amount.toLocaleString("en-US")}`;
}

interface BookingNotificationInput {
  booking: PublicBooking;
  type: string;
  title: string;
  message: string;
  /** Extra personal recipients besides the customer: manager user id and/or admin audience. */
  notifyManager?: boolean;
  notifyAdmins?: boolean;
}

/**
 * Best-effort in-app notification + email queue row for a booking event.
 * Email rows stay `provider: "not-configured"` until a mail credential is
 * set (see env); they are never silently dropped.
 */
export async function notifyBookingEvent(input: BookingNotificationInput): Promise<void> {
  try {
    const db = await getDb();
    const now = new Date();
    const rows: Record<string, unknown>[] = [
      {
        type: input.type,
        title: input.title,
        message: input.message,
        userId: input.booking.customerId,
        audience: "customer",
        bookingId: input.booking.id,
        read: false,
        readBy: [],
        createdAt: now,
      },
    ];
    if (input.notifyManager && input.booking.managerId) {
      rows.push({
        type: input.type,
        title: input.title,
        message: input.message,
        userId: input.booking.managerId,
        audience: "manager",
        bookingId: input.booking.id,
        read: false,
        readBy: [],
        createdAt: now,
      });
    }
    if (input.notifyAdmins) {
      rows.push({
        type: input.type,
        title: input.title,
        message: input.message,
        userId: "",
        audience: "admin",
        bookingId: input.booking.id,
        read: false,
        readBy: [],
        createdAt: now,
      });
    }
    await db.collection("notifications").insertMany(rows as never);

    await db.collection("email_queue").insertOne({
      to: input.booking.customerEmail,
      subject: input.title,
      body: input.message,
      status: "queued",
      provider: "not-configured",
      bookingId: input.booking.id,
      createdAt: now,
    } as never);
  } catch {
    // Notifications must never break the booking flow itself.
  }
}

export { defaultSiteContent };
