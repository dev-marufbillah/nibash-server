import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmetImport from "helmet";
import type { HelmetOptions } from "helmet";
import { authHandler } from "./config/auth.js";
import { env } from "./config/env.js";
import { adminRouter } from "./routes/admin.js";
import { brandRouter } from "./routes/brand.js";
import { healthRouter } from "./routes/health.js";
import { meRouter } from "./routes/me.js";
import { propertiesRouter } from "./routes/properties.js";
import { siteContentRouter } from "./routes/site-content.js";
import { requestsRouter } from "./routes/requests.js";
import { categoriesRouter } from "./routes/categories.js";
import { bookingsRouter } from "./routes/bookings.js";
import { notificationsRouter } from "./routes/notifications.js";
import { latestReviewsRouter, reviewsRouter } from "./routes/reviews.js";
import { paymentsRouter, paymentsWebhookHandler } from "./routes/payments.js";
import { analyticsRouter } from "./routes/analytics.js";
import { assistantRouter } from "./routes/assistant.js";
import { managerRouter } from "./routes/manager.js";

type HelmetFn = (
  options?: HelmetOptions,
) => (req: Request, res: Response, next: NextFunction) => void;

const helmet = (((helmetImport as unknown) as { default?: HelmetFn }).default ??
  helmetImport) as HelmetFn;

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(
  cors({
    credentials: true,
    origin(origin, callback) {
      callback(null, !origin || env.corsOrigins.includes(origin));
    },
  }),
);

// Better Auth owns its request-body parsing, so mount it before express.json().
if (authHandler) {
  const handler = authHandler;
  app.all(["/api/auth", "/api/auth/*splat"], (req, res) => {
    void handler(req, res);
  });
} else {
  app.all(["/api/auth", "/api/auth/*splat"], (_req, res) => {
    res.status(503).json({ error: "Authentication is not configured" });
  });
}

// Stripe webhook needs the raw body for signature verification — mount before express.json().
app.use("/api/payments/webhook", express.raw({ type: "application/json" }), paymentsWebhookHandler);

app.use(express.json({ limit: "1mb" }));

app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests. Please try again shortly." },
  }),
);

app.get("/", (_req, res) => {
  res.json({ service: "nibash-server", status: "ok", authConfigured: env.authConfigured });
});
app.use("/api/health", healthRouter);
app.use("/api/brand", brandRouter);
app.use("/api/properties", reviewsRouter);
app.use("/api/properties", propertiesRouter);
app.use("/api/reviews", latestReviewsRouter);
app.use("/api/bookings", bookingsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/admin/analytics", analyticsRouter);
app.use("/api/assistant", assistantRouter);
app.use("/api/manager", managerRouter);
app.use("/api/site-content", siteContentRouter);
app.use("/api/requests", requestsRouter);
app.use("/api/categories", categoriesRouter);
app.use("/api/me", meRouter);
app.use("/api/admin", adminRouter);

app.use((_req, res) => {
  res.status(404).json({ error: "Route not found" });
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message =
    error instanceof Error && !env.isProduction ? error.message : "Internal server error";
  res.status(500).json({ error: message });
});
