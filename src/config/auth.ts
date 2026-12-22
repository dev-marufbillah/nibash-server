import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { jwt } from "better-auth/plugins";
import { brandConfig } from "./brand.js";
import { env } from "./env.js";
import { getMongoClientInstance } from "./mongodb.js";

function createAuth() {
  if (!env.authConfigured || !env.betterAuthSecret || !env.mongoUri) return null;

  const client = getMongoClientInstance();
  const db = client.db(env.MONGODB_DB_NAME);
  const useTransactions = env.mongoUri.startsWith("mongodb+srv://");

  return betterAuth({
    appName: brandConfig.name,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.betterAuthSecret,
    trustedOrigins: env.corsOrigins,
    database: mongodbAdapter(db, useTransactions ? { client } : { transaction: false }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      requireEmailVerification: false,
      autoSignIn: true,
      revokeSessionsOnPasswordReset: true,
    },
    ...(env.googleConfigured
      ? {
          socialProviders: {
            google: {
              clientId: env.GOOGLE_CLIENT_ID as string,
              clientSecret: env.GOOGLE_CLIENT_SECRET as string,
              accessType: "offline",
              prompt: "consent",
            },
          },
        }
      : {}),
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "customer",
          input: false,
          index: true,
        },
        status: {
          type: "string",
          required: false,
          defaultValue: "active",
          input: false,
          index: true,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    rateLimit: {
      enabled: true,
      window: 10,
      max: 100,
      storage: "database",
      customRules: {
        "/sign-in/email": { window: 10, max: 5 },
        "/sign-up/email": { window: 60, max: 10 },
        "/request-password-reset": { window: 60, max: 5 },
      },
    },
    plugins: [jwt()],
  });
}

export const auth = createAuth();
export const authHandler = auth ? toNodeHandler(auth.handler) : null;
