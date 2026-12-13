import { artifactSha256, withoutSignature } from "../canonicalization/hash.js";
import { canonicalize } from "../canonicalization/jcs.js";
import { resolveKey, type KeyResolution } from "../crypto/key-identity.js";
import { verifyArtifactSignature, type SignatureCheck } from "../crypto/signatures.js";
import type { CryptoEngine } from "../crypto/ed25519.js";
import type { ArtifactKind } from "../constants.js";
import type { CompatibilityDiffReport, ConsumerAcceptanceReceipt, KeyDocument, OrgIdentity, ReleaseManifest } from "../types.js";
import { validateDiff, validateKeyDocument, validateReceipt, validateRelease, type ValidationResult } from "../validation/schema-validator.js";
import type { StatusLabel, VerificationCheck, VerificationResult } from "./verification-result.js";

/** A raw public key supplied by the user, without an identity document. */
export interface RawPublicKey {
  public_key: string;
  key_id?: string;
}

export type KeyInput = KeyDocument | RawPublicKey;

export interface VerifyBundleInput {
  receipt: unknown;
  manifest?: unknown;
  diff?: unknown;
  consumerKeys?: KeyInput;
  providerKeys?: KeyInput;
  /** Explicitly supplied trusted current time (RFC 3339). */
  now: string;
  /** When true (default) missing manifest/diff/provider keys are failures rather than skips. */
  requireArtifacts?: boolean;
  engine?: CryptoEngine | "auto";
}

function isRawKey(k: KeyInput): k is RawPublicKey {
  return (k as KeyDocument).schema_id !== "cap.keys.v1";
}

interface KeyLookup {
  publicKey?: string;
  resolution: KeyResolution | null;
  raw: boolean;
  docErrors: string[];
}

function lookup(keys: KeyInput | undefined, keyId: string, identity: OrgIdentity | null, signedAt: string): KeyLookup {
  if (!keys) return { resolution: null, raw: false, docErrors: [] };
  if (isRawKey(keys)) {
    return { publicKey: keys.public_key, resolution: null, raw: true, docErrors: [] };
  }
  const v = validateKeyDocument(keys);
  if (!v.valid) return { resolution: null, raw: false, docErrors: v.errors.map((e) => e.path + " " + e.message) };
  const resolution = resolveKey(keys, keyId, identity, signedAt);
  const lk: KeyLookup = { resolution, raw: false, docErrors: [] };
  if (resolution.key) lk.publicKey = resolution.key.public_key;
  return lk;
}

const schemaDetail = (v: ValidationResult<unknown>) => (v.valid ? "Valid against schema and semantic invariants." : v.errors.slice(0, 5).map((e) => e.path + " " + e.message).join("; "));

/**
 * Full offline verification algorithm (spec section 2.9). Performs no network access and never
 * fetches identity documents: keys must be supplied by the caller.
 */
export async function verifyBundle(input: VerifyBundleInput): Promise<VerificationResult> {
  const checks: VerificationCheck[] = [];
  const labels = new Set<StatusLabel>();
  const requireAll = input.requireArtifacts !== false;
  const add = (id: string, label: string, status: VerificationCheck["status"], detail: string): void => {
    checks.push({ id, label, status, detail });
  };
  const missing = (id: string, label: string, what: string): void => add(id, label, requireAll ? "FAIL" : "SKIP", requireAll ? what + " was not supplied." : what + " not supplied; check skipped.");
  let engine: CryptoEngine | null = null;

  const rv = validateReceipt(input.receipt);
  add("receipt_schema", "Receipt schema", rv.valid ? "PASS" : "FAIL", schemaDetail(rv));
  const receipt = (rv.valid ? rv.value : input.receipt) as ConsumerAcceptanceReceipt;
  const receiptShaped = !!receipt && typeof receipt === "object" && !Array.isArray(receipt);

  let receiptSha: string | null = null;
  let canonical: string | null = null;
  if (receiptShaped) {
    try {
      canonical = canonicalize(withoutSignature(receipt));
      receiptSha = artifactSha256(receipt);
    } catch {
      canonical = null;
    }
  }

  // Manifest
  let manifest: ReleaseManifest | null = null;
  let manifestSha: string | null = null;
  if (input.manifest === undefined) {
    missing("manifest_schema", "Manifest schema", "ReleaseManifest");
  } else {
    const mv = validateRelease(input.manifest);
    add("manifest_schema", "Manifest schema", mv.valid ? "PASS" : "FAIL", schemaDetail(mv));
    if (mv.valid) manifest = mv.value!;
    try { manifestSha = artifactSha256(input.manifest as object); } catch { manifestSha = null; }
  }
  // Diff
  let diff: CompatibilityDiffReport | null = null;
  let diffSha: string | null = null;
  if (input.diff === undefined) {
    missing("diff_schema", "Diff schema", "CompatibilityDiffReport");
  } else {
    const dv = validateDiff(input.diff);
    add("diff_schema", "Diff schema", dv.valid ? "PASS" : "FAIL", schemaDetail(dv));
    if (dv.valid) diff = dv.value!;
    try { diffSha = artifactSha256(input.diff as object); } catch { diffSha = null; }
  }

  // Hash bindings
  if (input.manifest === undefined) missing("manifest_hash", "Manifest SHA-256", "ReleaseManifest");
  else if (manifestSha && receiptShaped && manifestSha === receipt.provider_manifest_sha256) add("manifest_hash", "Manifest SHA-256", "PASS", manifestSha);
  else {
    add("manifest_hash", "Manifest SHA-256", "FAIL", `Receipt references ${receiptShaped ? String(receipt.provider_manifest_sha256) : "unknown"}, manifest hashes to ${manifestSha ?? "unhashable"}.`);
    labels.add("HASH_MISMATCH");
  }
  if (input.diff === undefined) missing("diff_hash", "Diff SHA-256", "CompatibilityDiffReport");
  else {
    const diffBinds = diffSha && receiptShaped && diffSha === receipt.diff_sha256;
    const diffToManifest = !diff || !manifestSha || diff.provider_manifest_sha256 === manifestSha;
    if (diffBinds && diffToManifest) add("diff_hash", "Diff SHA-256", "PASS", diffSha!);
    else {
      add("diff_hash", "Diff SHA-256", "FAIL", !diffBinds ? `Receipt references ${receiptShaped ? String(receipt.diff_sha256) : "unknown"}, diff hashes to ${diffSha ?? "unhashable"}.` : "Diff report does not reference the supplied release manifest.");
      labels.add("HASH_MISMATCH");
    }
  }

  // Consumer signature
  const consumerLookup = receiptShaped && typeof receipt.signer_key_id === "string"
    ? lookup(input.consumerKeys, receipt.signer_key_id, rv.valid ? receipt.consumer_org_identity : null, String(receipt.issued_at))
    : { resolution: null, raw: false, docErrors: [] } as KeyLookup;
  let consumerSig: SignatureCheck | null = null;
  if (!input.consumerKeys) {
    add("consumer_signature", "Consumer signature", "FAIL", "No consumer public key supplied; signatures cannot be verified without a trusted key.");
  } else if (consumerLookup.docErrors.length) {
    add("consumer_signature", "Consumer signature", "FAIL", "Consumer key document invalid: " + consumerLookup.docErrors.join("; "));
  } else if (!consumerLookup.publicKey) {
    add("consumer_signature", "Consumer signature", "FAIL", consumerLookup.resolution?.detail ?? "Signing key not found.");
  } else {
    consumerSig = await verifyArtifactSignature("receipt", input.receipt, consumerLookup.publicKey);
    engine = consumerSig.engine ?? engine;
    add("consumer_signature", "Consumer signature", consumerSig.valid ? "PASS" : "FAIL", consumerSig.valid ? `Ed25519 signature valid (${consumerSig.engine}).` : consumerSig.error!.message);
    if (!consumerSig.valid) labels.add("SIGNATURE_INVALID");
  }

  // Provider signatures (manifest + diff)
  const providerCheck = async (kind: ArtifactKind, id: string, label: string, artifact: unknown, parsed: ReleaseManifest | CompatibilityDiffReport | null, identity: OrgIdentity | null): Promise<KeyLookup | undefined> => {
    if (artifact === undefined) { missing(id, label, kind === "release" ? "ReleaseManifest" : "CompatibilityDiffReport"); return undefined; }
    if (!input.providerKeys) { missing(id, label, "Provider public key"); return undefined; }
    const keyId = parsed?.signer_key_id ?? (artifact as { signer_key_id?: string })?.signer_key_id ?? "";
    const signedAt = (parsed?.created_at ?? (artifact as { created_at?: string })?.created_at ?? "") as string;
    const lk = lookup(input.providerKeys, keyId, identity, signedAt);
    if (lk.docErrors.length) { add(id, label, "FAIL", "Provider key document invalid: " + lk.docErrors.join("; ")); return undefined; }
    if (!lk.publicKey) { add(id, label, "FAIL", lk.resolution?.detail ?? "Provider signing key not found."); return undefined; }
    const sig = await verifyArtifactSignature(kind, artifact, lk.publicKey);
    engine = sig.engine ?? engine;
    if (!sig.valid) labels.add("SIGNATURE_INVALID");
    add(id, label, sig.valid ? "PASS" : "FAIL", sig.valid ? `Ed25519 signature valid (${sig.engine}).` : sig.error!.message);
    return lk;
  };
  const provManifest = await providerCheck("release", "provider_signature", "Provider signature", input.manifest, manifest, manifest?.provider_org_identity ?? null);
  const provDiff = await providerCheck("diff", "diff_signature", "Diff signature", input.diff, diff, manifest?.provider_org_identity ?? null);

  // Key identity
  const identityIssues: string[] = [];
  const identityWarn: string[] = [];
  if (consumerLookup.raw) identityWarn.push("Consumer key supplied as a raw public key: signature validity is proven, key authenticity (identity binding) is not.");
  else if (consumerLookup.resolution && !consumerLookup.resolution.identityBound) identityIssues.push("Consumer key document does not belong to the declared consumer organisation.");
  else if (!consumerLookup.resolution) identityIssues.push("Consumer identity could not be resolved.");
  for (const lk of [provManifest, provDiff]) {
    if (!lk) continue;
    if (lk.raw) identityWarn.push("Provider key supplied as a raw public key without an identity document.");
    else if (lk.resolution && !lk.resolution.identityBound) identityIssues.push("Provider key document does not belong to the provider declared in the manifest.");
  }
  if (identityIssues.length) add("key_identity", "Key identity", "FAIL", identityIssues.join(" "));
  else if (identityWarn.length) add("key_identity", "Key identity", "WARN", [...new Set(identityWarn)].join(" "));
  else add("key_identity", "Key identity", "PASS", "Signing keys are bound to the declared organisation identities.");

  // Key validity
  const validity: KeyResolution[] = [consumerLookup.resolution, provManifest?.resolution ?? null, provDiff?.resolution ?? null].filter((r): r is KeyResolution => !!r && r.found);
  const bad = validity.filter((r) => r.validity !== "valid" && r.validity !== "revoked_after_signing");
  const warn = validity.filter((r) => r.validity === "revoked_after_signing");
  if (bad.length) add("key_validity", "Key validity", "FAIL", bad.map((r) => r.detail).join(" "));
  else if (warn.length) add("key_validity", "Key validity", "WARN", warn.map((r) => r.detail).join(" "));
  else if (validity.length) add("key_validity", "Key validity", "PASS", "All signing keys were valid at their signing times.");
  else add("key_validity", "Key validity", consumerLookup.raw ? "WARN" : "FAIL", consumerLookup.raw ? "Validity window unknown for a raw public key." : "No key validity information available.");

  // Expiry against trusted time
  let expiry: VerificationResult["expiry"] = "UNKNOWN";
  const now = Date.parse(input.now);
  if (receiptShaped && rv.valid) {
    if (receipt.expires_at === null) {
      expiry = "NO_EXPIRY";
      add("expiry", "Expiry", "PASS", "Receipt does not expire.");
    } else if (Number.isNaN(now)) {
      add("expiry", "Expiry", "FAIL", "Trusted current time is invalid.");
    } else if (Date.parse(receipt.expires_at) <= now) {
      expiry = "EXPIRED";
      labels.add("EXPIRED");
      add("expiry", "Expiry", "FAIL", `Receipt expired at ${receipt.expires_at}.`);
    } else {
      expiry = "VALID";
      add("expiry", "Expiry", "PASS", `Valid until ${receipt.expires_at}.`);
    }
    if (Date.parse(receipt.issued_at) > now + 5 * 60_000) add("issued_at", "Issue time", "FAIL", "Receipt claims to be issued in the future.");
  } else {
    add("expiry", "Expiry", "FAIL", "Receipt is not schema-valid; expiry cannot be evaluated.");
  }

  // Attestation mode constraints (semantic validation already enforces them; report explicitly).
  const mode = receiptShaped && (receipt.attestation_mode === "verified_replay" || receipt.attestation_mode === "self_reported") ? receipt.attestation_mode : null;
  if (mode && rv.valid) {
    add("attestation_mode", "Attestation mode", "PASS", mode === "verified_replay"
      ? "verified_replay: the official CAP runner executed the declared replay suite locally. This is a signed consumer assertion, not hardware-backed or third-party attestation."
      : "self_reported: the consumer signed its own reported test results; execution was not performed by the official runner.");
  } else {
    add("attestation_mode", "Attestation mode", "FAIL", "Attestation mode constraints not satisfied.");
  }

  const testResult = receiptShaped && rv.valid ? receipt.consumer_test_summary.result : null;
  const overall = checks.some((c) => c.status === "FAIL") ? "INVALID" : "VALID";
  if (mode === "verified_replay") labels.add("VERIFIED_REPLAY");
  if (mode === "self_reported") labels.add("SELF_REPORTED");
  if (testResult === "accepted") labels.add("ACCEPTED");
  if (testResult === "rejected") labels.add("REJECTED");
  if (testResult === "inconclusive") labels.add("INCONCLUSIVE");
  if (diff?.classification === "breaking") labels.add("BREAKING_DETECTED");
  if (diff?.classification === "indeterminate") labels.add("INDETERMINATE");

  return {
    overall,
    checks,
    attestation_mode: mode,
    test_result: testResult,
    expiry,
    labels: [...labels],
    receipt_sha256: receiptSha,
    manifest_sha256: manifestSha,
    diff_sha256: diffSha,
    canonical_receipt: canonical,
    crypto_engine: engine,
    verified_at: input.now
  };
}

export interface ArtifactVerification {
  valid: boolean;
  schemaErrors: string[];
  signature: SignatureCheck | null;
  sha256: string | null;
}

async function verifyOne(kind: ArtifactKind, artifact: unknown, publicKey: string, validate: (d: unknown) => ValidationResult<unknown>): Promise<ArtifactVerification> {
  const v = validate(artifact);
  let sha: string | null = null;
  try { sha = artifactSha256(artifact as object); } catch { sha = null; }
  if (!v.valid) return { valid: false, schemaErrors: v.errors.map((e) => e.path + " " + e.message), signature: null, sha256: sha };
  const signature = await verifyArtifactSignature(kind, artifact, publicKey);
  return { valid: signature.valid, schemaErrors: [], signature, sha256: sha };
}

export const verifyRelease = (m: unknown, publicKey: string) => verifyOne("release", m, publicKey, validateRelease);
export const verifyDiff = (d: unknown, publicKey: string) => verifyOne("diff", d, publicKey, validateDiff);
export const verifyReceipt = (r: unknown, publicKey: string) => verifyOne("receipt", r, publicKey, validateReceipt);
