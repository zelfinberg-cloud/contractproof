import { artifactSha256, validateReceipt, verifyBundle, type ConsumerAcceptanceReceipt, type VerificationResult } from "@contractproof/cap-spec";
import type { CapRepository, Organization, Release, StoredReceipt } from "../repository";
import { HttpError } from "../security/http";
import { newId, nowIso } from "../security/crypto";
import { appendAudit } from "./audit";
import { keyDocument } from "./keys";

export interface SubmitResult {
  accepted_for_storage: boolean;
  duplicate: boolean;
  cryptographic_verification: "valid";
  attestation_mode: "verified_replay" | "self_reported";
  consumer_result: "accepted" | "rejected" | "inconclusive";
  receipt_id: string;
  receipt_sha256: string;
  consumer_org_id: string;
  verification: Pick<VerificationResult, "overall" | "checks" | "labels" | "expiry">;
}

function failureCode(v: VerificationResult): [string, string] {
  if (v.labels.includes("SIGNATURE_INVALID")) return ["INVALID_RECEIPT_SIGNATURE", "The receipt signature could not be verified."];
  if (v.labels.includes("HASH_MISMATCH")) return ["RECEIPT_RELEASE_MISMATCH", "The receipt is not bound to this release's manifest and diff hashes."];
  if (v.labels.includes("EXPIRED")) return ["RECEIPT_EXPIRED", "The receipt has expired."];
  const failed = v.checks.find((c) => c.status === "FAIL");
  return ["RECEIPT_VERIFICATION_FAILED", failed ? failed.label + ": " + failed.detail : "Receipt verification failed."];
}

/**
 * Server-side receipt ingestion. Independently re-verifies schema, hash bindings to the stored release,
 * the consumer signature against the invited consumer's registered key document, provider signatures and
 * expiry; then records it append-only with replay protection on receipt_id. Never executes consumer code.
 */
export async function submitReceipt(repo: CapRepository, provider: Organization, release: Release, receipt: unknown, opts: { actor: string; declaredSha256?: string; now?: string }): Promise<SubmitResult> {
  const now = opts.now ?? nowIso();
  if (release.status !== "published") throw new HttpError(409, "RELEASE_NOT_PUBLISHED", "Receipts can only be submitted for published releases.");
  const schema = validateReceipt(receipt);
  if (!schema.valid) throw new HttpError(422, "INVALID_RECEIPT_SCHEMA", "The receipt is not a valid cap.receipt.v1 artifact.", schema.errors.slice(0, 10));
  const r = schema.value as ConsumerAcceptanceReceipt;
  const sha = artifactSha256(r);
  if (opts.declaredSha256 !== undefined && opts.declaredSha256 !== sha) throw new HttpError(422, "HASH_MISMATCH", "receipt_sha256 does not match the canonical receipt content.");

  const invitation = repo.getInvitation(release.api_id, r.consumer_org_identity.org_id);
  if (!invitation) throw new HttpError(403, "CONSUMER_NOT_INVITED", "The receipt's consumer organisation is not an invited consumer of this API.");

  const v = await verifyBundle({ receipt: r, manifest: release.manifest, diff: release.diff, consumerKeys: invitation.key_document, providerKeys: keyDocument(repo, provider), now, requireArtifacts: true });
  if (v.overall !== "VALID") {
    const [code, message] = failureCode(v);
    throw new HttpError(422, code, message, v.checks.filter((c) => c.status === "FAIL"));
  }

  const summary = { overall: v.overall, checks: v.checks, labels: v.labels, expiry: v.expiry };
  const base = { cryptographic_verification: "valid" as const, attestation_mode: r.attestation_mode, consumer_result: r.consumer_test_summary.result, receipt_id: r.receipt_id, receipt_sha256: sha, consumer_org_id: r.consumer_org_identity.org_id, verification: summary };
  const existing = repo.getReceiptByReceiptId(r.receipt_id);
  if (existing) {
    if (existing.receipt_sha256 === sha && existing.release_id === release.id) return { accepted_for_storage: true, duplicate: true, ...base };
    throw new HttpError(409, "RECEIPT_REPLAY", "A different receipt with this receipt_id was already recorded.");
  }
  const row: StoredReceipt = {
    id: newId(), provider_org_id: provider.id, consumer_org_id: r.consumer_org_identity.org_id, release_id: release.id, receipt_id: r.receipt_id, receipt_sha256: sha,
    receipt: r, attestation_mode: r.attestation_mode, result: r.consumer_test_summary.result, signer_key_id: r.signer_key_id, issued_at: r.issued_at, expires_at: r.expires_at, created_at: now
  };
  repo.transaction(() => {
    repo.insertReceipt(row);
    appendAudit(repo, { orgId: provider.id, actor: opts.actor, type: "receipt.recorded", resourceType: "receipt", resourceId: r.receipt_id, metadata: { release_id: release.id, consumer_org_id: row.consumer_org_id, attestation_mode: row.attestation_mode, result: row.result, receipt_sha256: sha } }, now);
  });
  return { accepted_for_storage: true, duplicate: false, ...base };
}
