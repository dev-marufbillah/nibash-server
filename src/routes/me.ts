import { Router } from "express";
import { z } from "zod";
import { updateUserById } from "../config/mongodb.js";
import { toPublicUser } from "../lib/users.js";
import { requireAuth } from "../middleware/auth.js";

export const meRouter = Router();

const profileSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(80).optional(),
    image: z.string().trim().url().max(2048).nullable().optional(),
  })
  .refine((value) => value.name !== undefined || value.image !== undefined, {
    message: "Nothing to update",
  });

meRouter.use(requireAuth);

meRouter.get("/", (req, res) => {
  res.json({ user: req.currentUser });
});

meRouter.patch("/profile", async (req, res, next) => {
  try {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success || !req.currentUser) {
      return res.status(400).json({
        error: "Invalid profile data",
        issues: parsed.success ? [] : parsed.error.issues.map((issue) => issue.message),
      });
    }
    const update: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) update.name = parsed.data.name;
    if (parsed.data.image !== undefined) update.image = parsed.data.image;
    const doc = await updateUserById(req.currentUser.id, update);
    if (!doc) return res.status(404).json({ error: "User not found" });
    return res.json({ user: toPublicUser(doc) });
  } catch (error) {
    return next(error);
  }
});
