import { Router } from "express";
import { env } from "../config/env.js";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.json({
    status: "ok",
    service: "nibash-server",
    authConfigured: env.authConfigured,
    googleConfigured: env.googleConfigured,
    stripeConfigured: env.stripeConfigured,
    geminiConfigured: env.geminiConfigured,
    timestamp: new Date().toISOString(),
  });
});
