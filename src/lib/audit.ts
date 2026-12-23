import { getDb } from "../config/mongodb.js";

interface AuditActor {
  id?: string;
  email?: string;
}

/**
 * Best-effort audit trail for privileged mutations. Failures are
 * swallowed so auditing can never break the underlying operation.
 */
export async function logAudit(
  actor: AuditActor | undefined,
  action: string,
  targetType: string,
  targetId: string,
  meta: Record<string, unknown> = {},
): Promise<void> {
  try {
    const db = await getDb();
    await db.collection("audit_log").insertOne({
      actorId: actor?.id ?? "",
      actorEmail: actor?.email ?? "",
      action,
      targetType,
      targetId,
      meta,
      createdAt: new Date(),
    } as never);
  } catch {
    // Audit is best-effort by design.
  }
}
