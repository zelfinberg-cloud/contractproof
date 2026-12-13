import { artifactSha256 } from "../canonicalization/hash.js";
import { CAP_VERSION, PROTOCOL_VERSION, RUNNER_NAME } from "../constants.js";
import { signReceipt } from "../crypto/signatures.js";
import type { AttestationMode, ConsumerAcceptanceReceipt, ConsumerTestSummary, OrgIdentity, TestResult, Unsigned } from "../types.js";

export interface BuildReceiptInput {
  receiptId: string;
  providerManifestSha256: string;
  diffSha256: string;
  consumer: OrgIdentity;
  attestationMode: AttestationMode;
  result: TestResult;
  totals: { total: number; passed: number; failed: number; skipped: number };
  testBundleSha256: string;
  runnerVersion?: string;
  runtimeDigest: string;
  executionStartedAt?: string | null;
  executionFinishedAt?: string | null;
  signerKeyId: string;
  issuedAt: string;
  expiresAt: string | null;
}

export function buildReceipt(input: BuildReceiptInput): Unsigned<ConsumerAcceptanceReceipt> {
  const summary: ConsumerTestSummary = {
    result: input.result,
    total_tests: input.totals.total,
    passed: input.totals.passed,
    failed: input.totals.failed,
    skipped: input.totals.skipped,
    test_bundle_sha256: input.testBundleSha256,
    runner: { name: RUNNER_NAME, version: input.runnerVersion ?? CAP_VERSION, runtime_digest: input.runtimeDigest },
    execution_started_at: input.executionStartedAt ?? null,
    execution_finished_at: input.executionFinishedAt ?? null
  };
  return {
    schema_id: "cap.receipt.v1",
    protocol_version: PROTOCOL_VERSION,
    receipt_id: input.receiptId,
    provider_manifest_sha256: input.providerManifestSha256,
    diff_sha256: input.diffSha256,
    consumer_org_identity: { ...input.consumer },
    attestation_mode: input.attestationMode,
    consumer_test_summary: summary,
    signer_key_id: input.signerKeyId,
    issued_at: input.issuedAt,
    expires_at: input.expiresAt
  };
}

export function createSignedReceipt(input: BuildReceiptInput, privateKey: string): { receipt: ConsumerAcceptanceReceipt; sha256: string } {
  const receipt = signReceipt(buildReceipt(input), privateKey);
  return { receipt, sha256: artifactSha256(receipt) };
}

/** Determines the outcome from executed test counts using the V1 default policy (no skips). */
export function outcomeFromTotals(t: { total: number; failed: number; skipped: number }): TestResult {
  if (t.failed > 0) return "rejected";
  if (t.skipped > 0 || t.total === 0) return "inconclusive";
  return "accepted";
}
