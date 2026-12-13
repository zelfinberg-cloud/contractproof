import { artifactSha256, resolveKey, sha256Canonical, validateDiff, validateRelease, verifyDiff, verifyRelease, type CompatibilityDiffReport, type KeyDocument, type ReleaseManifest } from "@contractproof/cap-spec";
import type { CapRepository, Invitation, Organization, Release, StoredReceipt } from "../repository";
import { HttpError } from "../security/http";
import { nowIso } from "../security/crypto";
import { appendAudit } from "./audit";
import { keyDocument } from "./keys";

export interface CreateReleaseInput { manifest: unknown; diff: unknown; openapi_canonical: unknown }

/**
 * Registers a provider-signed release. The server never signs on the provider's behalf: it verifies the
 * manifest and diff signatures against the organisation's registered keys and the hash bindings between them.
 */
export async function createRelease(repo: CapRepository, org: Organization, input: CreateReleaseInput, actor: string, now = nowIso()): Promise<{ release: Release; created: boolean }> {
  const mv = validateRelease(input.manifest);
  if (!mv.valid) throw new HttpError(422, "INVALID_MANIFEST", "Manifest is not a valid cap.release.v1 artifact.", mv.errors.slice(0, 10));
  const dv = validateDiff(input.diff);
  if (!dv.valid) throw new HttpError(422, "INVALID_DIFF", "Diff is not a valid cap.diff.v1 artifact.", dv.errors.slice(0, 10));
  const manifest = mv.value as ReleaseManifest;
  const diff = dv.value as CompatibilityDiffReport;
  if (manifest.provider_org_identity.org_id !== org.id) throw new HttpError(403, "ORGANIZATION_MISMATCH", "Manifest provider identity does not match the authenticated organisation.");
  const api = repo.getApi(org.id, manifest.api_identity.api_id);
  if (!api) throw new HttpError(404, "API_NOT_FOUND", "The manifest references an API that is not registered for this organisation.");
  if (input.openapi_canonical === undefined || input.openapi_canonical === null || typeof input.openapi_canonical !== "object") throw new HttpError(422, "OPENAPI_REQUIRED", "openapi_canonical document is required.");
  const openapiSha = sha256Canonical(input.openapi_canonical);
  if (openapiSha !== manifest.openapi.document_sha256) throw new HttpError(422, "HASH_MISMATCH", "openapi_canonical does not match manifest.openapi.document_sha256.");
  const manifestSha = artifactSha256(manifest);
  const diffSha = artifactSha256(diff);
  if (diff.provider_manifest_sha256 !== manifestSha) throw new HttpError(422, "HASH_MISMATCH", "Diff does not reference the supplied manifest.");
  if (diff.new_spec_sha256 !== openapiSha) throw new HttpError(422, "HASH_MISMATCH", "Diff new_spec_sha256 does not match the release OpenAPI document.");

  const keys = keyDocument(repo, org);
  const sig = await verifyProviderArtifacts(manifest, diff, keys);
  if (!sig.ok) throw new HttpError(422, "INVALID_PROVIDER_SIGNATURE", "Provider signature verification failed.", sig.checks);

  const existing = repo.getReleaseByManifest(api.id, manifestSha);
  if (existing) return { release: existing, created: false };
  const release: Release = {
    id: manifest.release_id, org_id: org.id, api_id: api.id, release_version: manifest.release.version, environment: manifest.release.environment,
    manifest_sha256: manifestSha, diff_sha256: diffSha, openapi_sha256: openapiSha, manifest, diff, openapi_canonical: input.openapi_canonical,
    classification: diff.classification, status: "published", created_at: manifest.created_at
  };
  repo.transaction(() => {
    repo.insertRelease(release);
    appendAudit(repo, { orgId: org.id, actor, type: "release.published", resourceType: "release", resourceId: release.id, metadata: { version: release.release_version, manifest_sha256: manifestSha, classification: diff.classification } }, now);
  });
  return { release, created: true };
}

/** Verifies the manifest and diff provider signatures against an identity-bound key document. */
export async function verifyProviderArtifacts(manifest: ReleaseManifest, diff: CompatibilityDiffReport, keys: KeyDocument) {
  const checks: { id: string; status: "PASS" | "FAIL"; detail: string }[] = [];
  for (const [id, artifact, kind] of [["provider_signature", manifest, "release"], ["diff_signature", diff, "diff"]] as const) {
    const signedAt = artifact.created_at;
    const res = resolveKey(keys, artifact.signer_key_id, manifest.provider_org_identity, signedAt);
    if (!res.key || !res.identityBound || (res.validity !== "valid" && res.validity !== "revoked_after_signing")) {
      checks.push({ id, status: "FAIL", detail: res.key && !res.identityBound ? "Key document identity does not match provider." : res.detail });
      continue;
    }
    const v = kind === "release" ? await verifyRelease(artifact, res.key.public_key) : await verifyDiff(artifact, res.key.public_key);
    checks.push({ id, status: v.valid ? "PASS" : "FAIL", detail: v.valid ? "Ed25519 signature valid." : v.signature?.error?.message ?? v.schemaErrors.join("; ") });
  }
  return { ok: checks.every((c) => c.status === "PASS"), checks };
}

export type ConsumerStatus = "VERIFIED_REPLAY" | "SELF_REPORTED" | "REJECTED" | "INCONCLUSIVE" | "EXPIRED" | "PENDING";

export interface MatrixRow {
  consumer: { org_id: string; display_name: string; identity_uri: string };
  status: ConsumerStatus;
  receipt: null | { receipt_id: string; receipt_sha256: string; attestation_mode: string; result: string; issued_at: string; expires_at: string | null; total_tests: number; passed: number; failed: number; signer_key_id: string };
}

export interface ReleaseView {
  release: Omit<Release, "manifest" | "diff" | "openapi_canonical"> & { diff_summary: CompatibilityDiffReport["summary"] };
  matrix: MatrixRow[];
  gate: { state: "PASS" | "BLOCKED" | "PENDING"; reason: string; required: number; accepted: number; verified_replay: number; self_reported: number; rejected: number; pending: number };
  receipts_issued: number;
}

/** Latest receipt per invited consumer organisation, bound through the invitation's verified key document. */
export function buildReleaseView(release: Release, invitations: Invitation[], receipts: StoredReceipt[], now = nowIso()): ReleaseView {
  const t = Date.parse(now);
  const matrix: MatrixRow[] = invitations.map((inv) => {
    const latest = receipts.filter((r) => r.consumer_org_id === inv.consumer_org_id).sort((a, b) => b.issued_at.localeCompare(a.issued_at))[0];
    const consumer = { org_id: inv.consumer.id, display_name: inv.consumer.display_name, identity_uri: inv.consumer.identity_uri };
    if (!latest) return { consumer, status: "PENDING", receipt: null };
    const expired = latest.expires_at !== null && Date.parse(latest.expires_at) <= t;
    const status: ConsumerStatus = expired ? "EXPIRED" : latest.result === "rejected" ? "REJECTED" : latest.result === "inconclusive" ? "INCONCLUSIVE" : latest.attestation_mode === "verified_replay" ? "VERIFIED_REPLAY" : "SELF_REPORTED";
    const s = latest.receipt.consumer_test_summary;
    return { consumer, status, receipt: { receipt_id: latest.receipt_id, receipt_sha256: latest.receipt_sha256, attestation_mode: latest.attestation_mode, result: latest.result, issued_at: latest.issued_at, expires_at: latest.expires_at, total_tests: s.total_tests, passed: s.passed, failed: s.failed, signer_key_id: latest.signer_key_id } };
  });
  const count = (...st: ConsumerStatus[]) => matrix.filter((m) => st.includes(m.status)).length;
  const verified = count("VERIFIED_REPLAY");
  const self = count("SELF_REPORTED");
  const accepted = verified + self;
  const rejected = count("REJECTED");
  const pending = matrix.length - accepted - rejected;
  const needsAcceptance = release.classification === "breaking" || release.classification === "indeterminate";
  let state: ReleaseView["gate"]["state"];
  let reason: string;
  if (!needsAcceptance) { state = "PASS"; reason = "No breaking or indeterminate changes; consumer acceptance not required."; }
  else if (rejected > 0) { state = "BLOCKED"; reason = rejected + " consumer organisation" + (rejected === 1 ? "" : "s") + " rejected this release."; }
  else if (accepted === matrix.length && matrix.length > 0) { state = "PASS"; reason = "Every invited consumer organisation signed an acceptance receipt."; }
  else { state = "PENDING"; reason = pending + " of " + matrix.length + " consumer organisations have not accepted yet."; }
  return {
    release: {
      id: release.id, org_id: release.org_id, api_id: release.api_id, release_version: release.release_version, environment: release.environment,
      manifest_sha256: release.manifest_sha256, diff_sha256: release.diff_sha256, openapi_sha256: release.openapi_sha256,
      classification: release.classification, status: release.status, created_at: release.created_at, diff_summary: release.diff.summary
    },
    matrix,
    gate: { state, reason, required: matrix.length, accepted, verified_replay: verified, self_reported: self, rejected, pending },
    receipts_issued: receipts.length
  };
}

