import { Router } from "express";
import { z } from "zod";
import { getDb } from "../config/mongodb.js";
import { defaultSiteContent } from "../lib/site-content.js";

export const requestsRouter = Router();

const createRequestSchema = z.strictObject({
  type: z.enum(["contact", "visit", "booking"]).default("contact"),
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  phone: z.string().trim().max(30).optional().default(""),
  message: z.string().trim().min(1).max(2000),
  propertyId: z.string().trim().max(120).optional(),
  propertyName: z.string().trim().max(160).optional(),
  preferredDate: z.string().trim().max(20).optional(),
});

function toIso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

/**
 * POST /api/requests — public contact / visit / booking request intake.
 *
 * Side effects: an in-app admin notification is created, and an email is
 * queued for delivery. Actual email sending needs a provider credential
 * (see Phase 7 notes) — until one is configured the queue row honestly
 * stays `not-configured` instead of pretending to send.
 */
requestsRouter.post("/", async (req, res, next) => {
  try {
    const parsed = createRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid request",
        issues: parsed.error.issues.map((issue) => issue.message),
      });
    }
    const data = parsed.data;
    const db = await getDb();
    const now = new Date();
    const doc = {
      type: data.type,
      name: data.name,
      email: data.email,
      phone: data.phone ?? "",
      message: data.message,
      propertyId: data.propertyId ?? "",
      propertyName: data.propertyName ?? "",
      preferredDate: data.preferredDate ?? "",
      status: "new",
      createdAt: now,
      updatedAt: now,
    };
    const result = await db.collection("requests").insertOne(doc as never);
    const requestId = result.insertedId.toString();

    await db.collection("notifications").insertOne({
      type: "request.created",
      title: `New ${data.type} request`,
      message: `${data.name} (${data.email})${data.propertyName ? ` about ${data.propertyName}` : ""}: ${data.message.slice(0, 160)}`,
      requestId,
      read: false,
      createdAt: now,
    } as never);

    await db.collection("email_queue").insertOne({
      to: defaultSiteContent.contactEmail,
      subject: `New ${data.type} request from ${data.name}`,
      body: data.message,
      status: "queued",
      provider: "not-configured",
      requestId,
      createdAt: now,
    } as never);

    return res.status(201).json({
      request: {
        id: requestId,
        type: doc.type,
        name: doc.name,
        email: doc.email,
        phone: doc.phone,
        message: doc.message,
        propertyId: doc.propertyId,
        propertyName: doc.propertyName,
        preferredDate: doc.preferredDate,
        status: doc.status,
        createdAt: toIso(doc.createdAt),
        updatedAt: toIso(doc.updatedAt),
      },
    });
  } catch (error) {
    return next(error);
  }
});
