import type { PublicUser } from "../lib/users.js";

declare global {
  namespace Express {
    interface Request {
      currentUser?: PublicUser;
      authUserId?: string;
    }
  }
}

export {};
