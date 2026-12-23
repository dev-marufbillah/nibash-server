import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { getDb } from "../config/mongodb.js";
import { requireAuth } from "../middleware/auth.js";
import { toPublicProperty } from "../lib/properties.js";

export const assistantRouter = Router();
assistantRouter.use(requireAuth);

const chatSchema = z.strictObject({
  message: z.string().trim().min(1).max(1000),
  history: z
    .array(
      z.strictObject({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(2000),
      }),
    )
    .max(20)
    .optional()
    .default([]),
});

/**
 * POST /api/assistant/chat — Gemini-backed property assistant.
 * The catalogue given to the model is built from published properties in
 * the database only, and every slug it returns is re-validated against
 * that same set before responding — the model cannot invent properties.
 */
assistantRouter.post("/chat", async (req, res, next) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid assistant message",
        issues: parsed.error.issues.map((issue) => issue.message),
      });
    }
    if (!env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "AI assistant is not configured yet" });
    }

    const db = await getDb();
    const propertyDocs = await db
      .collection("properties")
      .find({ published: { $ne: false } })
      .sort({ featured: -1, name: 1 })
      .limit(60)
      .toArray();
    const properties = propertyDocs.map((doc) =>
      toPublicProperty(doc as Record<string, unknown>),
    );
    const bySlug = new Map(properties.map((p) => [p.slug, p]));

    const catalogue = properties
      .map(
        (p) =>
          `- slug="${p.slug}" | ${p.name} | ${p.categoryLabel} | ${p.area}, ${p.city} | status=${p.status} | beds=${p.beds ?? "?"} baths=${p.baths ?? "?"} size=${p.sizeSqft ?? "?"} sqft | price=${p.priceText || "on request"} | reservation=${p.reservationAmountBDT} BDT`,
      )
      .join("\n");

    const systemInstruction = [
      "You are the Nibash Estates property assistant.",
      "Recommend ONLY properties from the catalogue below. Never invent properties, areas, prices or amenities.",
      "If nothing matches, say so politely and suggest the closest matches from the catalogue.",
      "Answer in the user's language (English or Bangla). Keep replies helpful and concise.",
      'Respond with JSON only: {"reply": string, "recommendedSlugs": string[]} where recommendedSlugs contains 1-3 catalogue slugs that best match, or [] if none fit.',
      "",
      "CATALOGUE:",
      catalogue || "(no properties published right now)",
    ].join("\n");

    const contents = [
      ...parsed.data.history.map((turn) => ({
        role: turn.role === "assistant" ? "model" : "user",
        parts: [{ text: turn.content }],
      })),
      { role: "user", parts: [{ text: parsed.data.message }] },
    ];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let upstream: Response;
    try {
      upstream = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
            generationConfig: {
              temperature: 0.4,
              responseMimeType: "application/json",
            },
          }),
          signal: controller.signal,
        },
      );
    } catch {
      clearTimeout(timeout);
      return res.status(502).json({ error: "AI assistant is temporarily unavailable" });
    }
    clearTimeout(timeout);

    if (!upstream.ok) {
      return res.status(502).json({ error: "AI assistant is temporarily unavailable" });
    }

    type GeminiResponse = {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const data = (await upstream.json()) as GeminiResponse;
    const rawText = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
    let reply = "Sorry, I could not answer that. Please try browsing the available properties.";
    let recommendedSlugs: string[] = [];
    try {
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const parsedJson = JSON.parse(cleaned) as { reply?: unknown; recommendedSlugs?: unknown };
      if (typeof parsedJson.reply === "string" && parsedJson.reply.trim()) {
        reply = parsedJson.reply.trim();
      }
      if (Array.isArray(parsedJson.recommendedSlugs)) {
        recommendedSlugs = parsedJson.recommendedSlugs
          .filter((slug): slug is string => typeof slug === "string")
          .filter((slug) => bySlug.has(slug))
          .slice(0, 3);
      }
    } catch {
      if (rawText.trim()) reply = rawText.trim();
    }

    return res.json({
      reply,
      recommended: recommendedSlugs
        .map((slug) => bySlug.get(slug))
        .filter((p): p is NonNullable<typeof p> => Boolean(p)),
    });
  } catch (error) {
    return next(error);
  }
});
