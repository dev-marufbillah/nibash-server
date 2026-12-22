import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { findUserById } from "../config/mongodb.js";
import { toPublicUser, type Role } from "../lib/users.js";

const jwks = createRemoteJWKSet(new URL(`${env.BETTER_AUTH_URL}/api/auth/jwks`));

function unauthorized(res: Response, message = "Authentication required") {
  return res.status(401).json({ error: message });
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!env.authConfigured) {
    return res.status(503).json({ error: "Authentication is not configured" });
  }

  const header = req.get("authorization") ?? "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return unauthorized(res);

  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: env.jwtIssuer,
      audience: env.jwtAudience,
      algorithms: ["EdDSA", "ES256", "RS256"],
    });
    if (typeof payload.sub !== "string" || !payload.sub) {
      return unauthorized(res, "Invalid authentication token");
    }

    const doc = await findUserById(payload.sub);
    if (!doc) return unauthorized(res, "User not found");

    const user = toPublicUser(doc);
    if (!user.id || user.status === "suspended") {
      return res.status(403).json({ error: "This account is not active" });
    }

    req.currentUser = user;
    req.authUserId = user.id;
    return next();
  } catch (error) {
    if (error instanceof errors.JWTExpired) {
      return unauthorized(res, "Authentication token expired");
    }
    if (error instanceof errors.JOSEError || error instanceof errors.JWKSTimeout) {
      return unauthorized(res, "Invalid authentication token");
    }
    return next(error);
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.currentUser) return unauthorized(res);
    if (req.currentUser.status !== "active" || !roles.includes(req.currentUser.role)) {
      return res.status(403).json({ error: "You do not have permission to perform this action" });
    }
    return next();
  };
}
