import { canonicalize } from "@contractproof/cap-spec";
import type { CapRepository } from "../repository";
import { newId, nowIso, sha256 } from "../security/crypto";

/** Appends a hash-chained audit event. Each event commits to its predecessor's hash. */
export function appendAudit(repo: CapRepository, e: { orgId: string; actor: string; type: string; resourceType: string; resourceId?: string | null; metadata?: Record<string, string | number | boolean | null> }, at = nowIso()): void {
  const prev = repo.lastAuditEvent(e.orgId);
  const body = { seq: (prev?.seq ?? 0) + 1, org_id: e.orgId, actor_type: e.actor, event_type: e.type, resource_type: e.resourceType, resource_id: e.resourceId ?? null, metadata: e.metadata ?? {}, previous_event_hash: prev?.event_hash ?? null, created_at: at };
  repo.insertAuditEvent({ id: newId(), ...body, event_hash: sha256(canonicalize(body)) });
}
