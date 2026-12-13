export type AttestationMode = "verified_replay" | "self_reported";
export const ATTESTATION_MODES: readonly AttestationMode[] = ["verified_replay", "self_reported"];

export interface Ed25519Signature {
  algorithm: "Ed25519";
  encoding: "base64url";
  value: string;
}

export interface OrgIdentity {
  org_id: string;
  display_name: string;
  identity_uri: string;
}

export interface ReleaseManifest {
  schema_id: "cap.release.v1";
  protocol_version: "1.0.0";
  release_id: string;
  provider_org_identity: OrgIdentity;
  api_identity: { api_id: string; name: string; base_url: string; description?: string };
  release: {
    version: string;
    environment: "development" | "staging" | "production";
    previous_release_id: string | null;
    source_commit?: string | null;
  };
  openapi: {
    spec_version: "3.0.0" | "3.0.1" | "3.0.2" | "3.0.3" | "3.0.4" | "3.1.0" | "3.1.1" | "3.1.2";
    document_sha256: string;
    canonicalization: "RFC8785";
    format: "json" | "yaml";
  };
  artifacts: Array<{ name: string; media_type: string; sha256: string }>;
  created_at: string;
  signer_key_id: string;
  signature: Ed25519Signature;
}

export type ChangeSeverity = "breaking" | "non_breaking" | "indeterminate";
export type ChangeCategory =
  | "endpoint" | "method" | "parameter" | "request_body" | "response" | "schema" | "security" | "server" | "operation";
export type DiffClassification = "no_change" | "non_breaking" | "breaking" | "indeterminate";

export interface DiffChange {
  change_id: string;
  category: ChangeCategory;
  severity: ChangeSeverity;
  path: string;
  description: string;
  rule_id: string;
  old_value_sha256?: string | null;
  new_value_sha256?: string | null;
}

export interface CompatibilityDiffReport {
  schema_id: "cap.diff.v1";
  protocol_version: "1.0.0";
  diff_id: string;
  provider_manifest_sha256: string;
  previous_manifest_sha256: string | null;
  old_spec_sha256: string | null;
  new_spec_sha256: string;
  classification: DiffClassification;
  summary: { total_changes: number; breaking_changes: number; non_breaking_changes: number; indeterminate_changes: number };
  changes: DiffChange[];
  engine: { name: "contractproof-diff"; version: string; ruleset_version: string };
  created_at: string;
  signer_key_id: string;
  signature: Ed25519Signature;
}

export type TestResult = "accepted" | "rejected" | "inconclusive";

export interface ConsumerTestSummary {
  result: TestResult;
  total_tests: number;
  passed: number;
  failed: number;
  skipped: number;
  test_bundle_sha256: string;
  runner: { name: "contractproof-cap"; version: string; runtime_digest: string };
  execution_started_at?: string | null;
  execution_finished_at?: string | null;
}

export interface ConsumerAcceptanceReceipt {
  schema_id: "cap.receipt.v1";
  protocol_version: "1.0.0";
  receipt_id: string;
  provider_manifest_sha256: string;
  diff_sha256: string;
  consumer_org_identity: OrgIdentity;
  attestation_mode: AttestationMode;
  consumer_test_summary: ConsumerTestSummary;
  signer_key_id: string;
  issued_at: string;
  expires_at: string | null;
  signature: Ed25519Signature;
}

export type KeyStatus = "active" | "retired" | "revoked";

export interface KeyEntry {
  key_id: string;
  algorithm: "Ed25519";
  public_key: string;
  status: KeyStatus;
  valid_from: string;
  valid_until: string | null;
  revoked_at?: string | null;
}

export interface KeyDocument {
  schema_id: "cap.keys.v1";
  org_id: string;
  display_name?: string;
  identity_uri: string;
  keys: KeyEntry[];
}

export type Unsigned<T> = Omit<T, "signature">;
