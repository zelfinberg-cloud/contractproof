import { artifactSha256 } from "../canonicalization/hash.js";
import { PROTOCOL_VERSION } from "../constants.js";
import { signRelease } from "../crypto/signatures.js";
import type { ParsedOpenApi } from "../openapi/parser.js";
import type { OrgIdentity, ReleaseManifest, Unsigned } from "../types.js";

export interface BuildReleaseInput {
  releaseId: string;
  provider: OrgIdentity;
  api: ReleaseManifest["api_identity"];
  version: string;
  environment: ReleaseManifest["release"]["environment"];
  previousReleaseId: string | null;
  sourceCommit?: string | null;
  spec: ParsedOpenApi;
  /** Additional artifact hashes, e.g. the raw OpenAPI file bytes. */
  artifacts?: ReleaseManifest["artifacts"];
  createdAt: string;
  signerKeyId: string;
}

export function buildReleaseManifest(input: BuildReleaseInput): Unsigned<ReleaseManifest> {
  const release: ReleaseManifest["release"] = {
    version: input.version,
    environment: input.environment,
    previous_release_id: input.previousReleaseId
  };
  if (input.sourceCommit !== undefined) release.source_commit = input.sourceCommit;
  const api: ReleaseManifest["api_identity"] = { api_id: input.api.api_id, name: input.api.name, base_url: input.api.base_url };
  if (input.api.description !== undefined) api.description = input.api.description;
  return {
    schema_id: "cap.release.v1",
    protocol_version: PROTOCOL_VERSION,
    release_id: input.releaseId,
    provider_org_identity: { ...input.provider },
    api_identity: api,
    release,
    openapi: {
      spec_version: input.spec.specVersion,
      document_sha256: input.spec.documentSha256,
      canonicalization: "RFC8785",
      format: input.spec.format
    },
    artifacts: [
      { name: "openapi.canonical.json", media_type: "application/json", sha256: input.spec.documentSha256 },
      ...(input.artifacts ?? [])
    ],
    created_at: input.createdAt,
    signer_key_id: input.signerKeyId
  };
}

export function createSignedRelease(input: BuildReleaseInput, privateKey: string): { manifest: ReleaseManifest; sha256: string } {
  const manifest = signRelease(buildReleaseManifest(input), privateKey);
  return { manifest, sha256: artifactSha256(manifest) };
}
