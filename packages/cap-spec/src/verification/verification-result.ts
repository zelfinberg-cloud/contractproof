import type { AttestationMode, TestResult } from "../types.js";
import type { CryptoEngine } from "../crypto/ed25519.js";

export type CheckStatus = "PASS" | "FAIL" | "WARN" | "SKIP";

export interface VerificationCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

/** Display vocabulary from spec section 5.3. Each label is a separate concept. */
export type StatusLabel =
  | "VERIFIED_REPLAY"
  | "SELF_REPORTED"
  | "BREAKING_DETECTED"
  | "INDETERMINATE"
  | "SIGNATURE_INVALID"
  | "HASH_MISMATCH"
  | "ACCEPTED"
  | "REJECTED"
  | "INCONCLUSIVE"
  | "EXPIRED"
  | "PENDING";

export interface VerificationResult {
  overall: "VALID" | "INVALID";
  checks: VerificationCheck[];
  attestation_mode: AttestationMode | null;
  test_result: TestResult | null;
  expiry: "VALID" | "EXPIRED" | "NO_EXPIRY" | "UNKNOWN";
  labels: StatusLabel[];
  receipt_sha256: string | null;
  manifest_sha256: string | null;
  diff_sha256: string | null;
  canonical_receipt: string | null;
  crypto_engine: CryptoEngine | null;
  verified_at: string;
}

export function formatVerification(result: VerificationResult): string {
  const lines = ["CAP-1 VERIFICATION"];
  for (const c of result.checks) lines.push(c.label.padEnd(22) + c.status + (c.status === "PASS" ? "" : "  " + c.detail));
  lines.push("Attestation mode".padEnd(22) + (result.attestation_mode ? result.attestation_mode.toUpperCase() : "UNKNOWN"));
  lines.push("Test result".padEnd(22) + (result.test_result ? result.test_result.toUpperCase() : "UNKNOWN"));
  lines.push("Expiry".padEnd(22) + result.expiry);
  lines.push("OVERALL".padEnd(22) + result.overall);
  return lines.join("\n");
}
