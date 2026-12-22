export const ROLES = ["admin", "manager", "customer"] as const;
export const USER_STATUSES = ["active", "pending", "suspended"] as const;

export type Role = (typeof ROLES)[number];
export type UserStatus = (typeof USER_STATUSES)[number];

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  emailVerified: boolean;
  role: Role;
  status: UserStatus;
  createdAt?: string;
  updatedAt?: string;
}

function dateString(value: unknown): string | undefined {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  return undefined;
}

function validRole(value: unknown): Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value)
    ? (value as Role)
    : "customer";
}

function validStatus(value: unknown): UserStatus {
  return typeof value === "string" && (USER_STATUSES as readonly string[]).includes(value)
    ? (value as UserStatus)
    : "active";
}

export function toPublicUser(doc: Record<string, unknown>): PublicUser {
  const rawId = doc.id ?? doc._id;
  return {
    id: rawId === undefined || rawId === null ? "" : String(rawId),
    name: typeof doc.name === "string" ? doc.name : "",
    email: typeof doc.email === "string" ? doc.email : "",
    image: typeof doc.image === "string" ? doc.image : null,
    emailVerified: Boolean(doc.emailVerified),
    role: validRole(doc.role),
    status: validStatus(doc.status),
    createdAt: dateString(doc.createdAt),
    updatedAt: dateString(doc.updatedAt),
  };
}
