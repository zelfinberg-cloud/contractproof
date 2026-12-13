import { artifactSha256 } from "../canonicalization/hash.js";
import { DIFF_ENGINE_NAME, DIFF_ENGINE_VERSION, DIFF_RULESET_VERSION, PROTOCOL_VERSION } from "../constants.js";
import { signDiff } from "../crypto/signatures.js";
import { compareOpenApi } from "../openapi/compatibility.js";
import type { ParsedOpenApi } from "../openapi/parser.js";
import type { CompatibilityDiffReport, Unsigned } from "../types.js";

export interface BuildDiffInput {
  diffId: string;
  providerManifestSha256: string;
  previousManifestSha256: string | null;
  oldSpec: ParsedOpenApi | null;
  newSpec: ParsedOpenApi;
  createdAt: string;
  signerKeyId: string;
}

export function buildDiffReport(input: BuildDiffInput): Unsigned<CompatibilityDiffReport> {
  const result = compareOpenApi(input.oldSpec, input.newSpec);
  return {
    schema_id: "cap.diff.v1",
    protocol_version: PROTOCOL_VERSION,
    diff_id: input.diffId,
    provider_manifest_sha256: input.providerManifestSha256,
    previous_manifest_sha256: input.previousManifestSha256,
    old_spec_sha256: input.oldSpec ? input.oldSpec.documentSha256 : null,
    new_spec_sha256: input.newSpec.documentSha256,
    classification: result.classification,
    summary: result.summary,
    changes: result.changes,
    engine: { name: DIFF_ENGINE_NAME, version: DIFF_ENGINE_VERSION, ruleset_version: DIFF_RULESET_VERSION },
    created_at: input.createdAt,
    signer_key_id: input.signerKeyId
  };
}

export function createSignedDiff(input: BuildDiffInput, privateKey: string): { diff: CompatibilityDiffReport; sha256: string } {
  const diff = signDiff(buildDiffReport(input), privateKey);
  return { diff, sha256: artifactSha256(diff) };
}
