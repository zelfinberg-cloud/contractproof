export const PROTOCOL_VERSION = "1.0.0" as const;
export const CAP_VERSION = "1.0.0";
export const DIFF_ENGINE_NAME = "contractproof-diff" as const;
export const DIFF_ENGINE_VERSION = "1.0.0";
export const DIFF_RULESET_VERSION = "cap-rules-2026.12.1";
export const RUNNER_NAME = "contractproof-cap" as const;
/** Official CAP runner versions allowed to produce verified_replay receipts. */
export const KNOWN_RUNNER_VERSIONS: readonly string[] = ["1.0.0"];

export const DOMAIN_SEPARATORS = {
  release: "CAP-1-RELEASE-ED25519-V1",
  diff: "CAP-1-DIFF-ED25519-V1",
  receipt: "CAP-1-RECEIPT-ED25519-V1"
} as const;

export type ArtifactKind = keyof typeof DOMAIN_SEPARATORS;

export const SCHEMA_IDS = {
  release: "cap.release.v1",
  diff: "cap.diff.v1",
  receipt: "cap.receipt.v1",
  keys: "cap.keys.v1"
} as const;
