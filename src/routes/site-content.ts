import { Router } from "express";
import { getDb } from "../config/mongodb.js";
import { mergeSiteContent } from "../lib/site-content.js";

export const siteContentRouter = Router();

/** GET /api/site-content — effective site content (stored values over defaults). */
siteContentRouter.get("/", async (_req, res, next) => {
  try {
    const db = await getDb();
    const collection = db.collection<{ _id: string; values?: Record<string, string> }>("site_content");
    const doc = await collection.findOne({ _id: "main" });
    res.json({ values: mergeSiteContent(doc?.values) });
  } catch (error) {
    next(error);
  }
});
