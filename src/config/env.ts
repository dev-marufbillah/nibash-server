import "dotenv/config";
import { z } from "zod";

const rawEnv = Object.fromEntries(
  Object.entries(process.env).map(([key, value]) => [key, value?.trim() === "" ? undefined : value]),
);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().url().default("http://localhost:3000"),
  CORS_ORIGINS: z.string().default(""),
  MONGODB_URI: z.string().min(10).optional(),
  MONGODB_DB_NAME: z.string().min(1).default("nibash"),
  BETTER_AUTH_SECRET: z.string().optional(),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:5000"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_BDT_PER_USD: z.coerce.number().positive().optional(),
  GEMINI_API_KEY: z.string().optional(),
  JWT_ISSUER: z.string().url().optional(),
  JWT_AUDIENCE: z.string().optional(),
});

const parsed = envSchema.safeParse(rawEnv);
if (!parsed.success) {
  // Print only variable names, never values.
  const names = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Invalid server environment configuration: ${names}`);
}

const isProduction = parsed.data.NODE_ENV === "production";
const betterAuthUrl = parsed.data.BETTER_AUTH_URL.replace(/\/+$/, "");
const mongoUri =
  parsed.data.MONGODB_URI ?? (isProduction ? undefined : "mongodb://127.0.0.1:27017");
const betterAuthSecret = parsed.data.BETTER_AUTH_SECRET;
const extraOrigins = parsed.data.CORS_ORIGINS.split(",")
  .map((value) => value.trim())
  .filter(Boolean);

export const env = {
  ...parsed.data,
  BETTER_AUTH_URL: betterAuthUrl,
  isProduction,
  mongoUri,
  betterAuthSecret,
  authConfigured: Boolean(
    mongoUri && betterAuthSecret && betterAuthSecret.length >= 32,
  ),
  googleConfigured: Boolean(parsed.data.GOOGLE_CLIENT_ID && parsed.data.GOOGLE_CLIENT_SECRET),
  stripeConfigured: Boolean(parsed.data.STRIPE_SECRET_KEY),
  stripeWebhookConfigured: Boolean(parsed.data.STRIPE_WEBHOOK_SECRET),
  stripeWebhookSecret: parsed.data.STRIPE_WEBHOOK_SECRET,
  /** Documented display/charge rule: 1 USD = this many BDT (default 120). */
  bdtPerUsd: parsed.data.STRIPE_BDT_PER_USD ?? 120,
  geminiConfigured: Boolean(parsed.data.GEMINI_API_KEY),
  jwtIssuer: parsed.data.JWT_ISSUER?.replace(/\/+$/, "") ?? betterAuthUrl,
  jwtAudience: parsed.data.JWT_AUDIENCE ?? betterAuthUrl,
  corsOrigins: Array.from(new Set([parsed.data.CLIENT_URL, ...extraOrigins])),
};
