import {
  createSignedDiff,
  createSignedReceipt,
  createSignedRelease,
  keyPairFromSeed,
  openApiFromValue,
  type KeyDocument,
  type OrgIdentity,
  type ParsedOpenApi
} from "../src/index.js";

export const PROVIDER: OrgIdentity = { org_id: "11111111-1111-4111-8111-111111111111", display_name: "Ledgerly Inc.", identity_uri: "https://ledgerly.example" };
export const CONSUMER: OrgIdentity = { org_id: "22222222-2222-4222-8222-222222222222", display_name: "Northwind Treasury", identity_uri: "https://northwind.example" };

export const providerKeys = keyPairFromSeed(new Uint8Array(32).fill(1));
export const consumerKeys = keyPairFromSeed(new Uint8Array(32).fill(2));
export const strangerKeys = keyPairFromSeed(new Uint8Array(32).fill(3));

export function keyDoc(identity: OrgIdentity, keyId: string, publicKey: string, extra: Partial<KeyDocument["keys"][number]> = {}): KeyDocument {
  return {
    schema_id: "cap.keys.v1",
    org_id: identity.org_id,
    display_name: identity.display_name,
    identity_uri: identity.identity_uri,
    keys: [{ key_id: keyId, algorithm: "Ed25519", public_key: publicKey, status: "active", valid_from: "2026-01-01T00:00:00.000Z", valid_until: null, ...extra }]
  };
}

export const providerDoc = () => keyDoc(PROVIDER, "ledgerly-2026-001", providerKeys.publicKey);
export const consumerDoc = () => keyDoc(CONSUMER, "northwind-2026-001", consumerKeys.publicKey);

export function spec(paths: Record<string, unknown>, extra: Record<string, unknown> = {}, version = "3.1.0"): ParsedOpenApi {
  return openApiFromValue({ openapi: version, info: { title: "T", version: "1" }, paths, ...extra });
}

export const NOW = "2026-12-13T12:00:00.000Z";

export function buildBundle(options: { mode?: "verified_replay" | "self_reported"; expiresAt?: string | null; issuedAt?: string } = {}) {
  const v1 = spec({ "/a": { get: { responses: { "200": { description: "ok" } } } } });
  const v2 = spec({ "/a": { get: { responses: { "200": { description: "ok" } } } }, "/b": { get: { responses: { "200": { description: "ok" } } } } });
  const { manifest, sha256: manifestSha } = createSignedRelease({
    releaseId: "33333333-3333-4333-8333-333333333333",
    provider: PROVIDER,
    api: { api_id: "44444444-4444-4444-8444-444444444444", name: "Payments API", base_url: "https://api.ledgerly.example" },
    version: "2.0.0",
    environment: "production",
    previousReleaseId: null,
    spec: v2,
    createdAt: "2026-12-10T09:00:00.000Z",
    signerKeyId: "ledgerly-2026-001"
  }, providerKeys.privateKey);
  const { diff, sha256: diffSha } = createSignedDiff({
    diffId: "55555555-5555-4555-8555-555555555555",
    providerManifestSha256: manifestSha,
    previousManifestSha256: null,
    oldSpec: v1,
    newSpec: v2,
    createdAt: "2026-12-10T09:00:00.000Z",
    signerKeyId: "ledgerly-2026-001"
  }, providerKeys.privateKey);
  const mode = options.mode ?? "verified_replay";
  const { receipt } = createSignedReceipt({
    receiptId: "66666666-6666-4666-8666-666666666666",
    providerManifestSha256: manifestSha,
    diffSha256: diffSha,
    consumer: CONSUMER,
    attestationMode: mode,
    result: "accepted",
    totals: { total: 12, passed: 12, failed: 0, skipped: 0 },
    testBundleSha256: "a".repeat(64),
    runtimeDigest: "b".repeat(64),
    executionStartedAt: mode === "verified_replay" ? "2026-12-11T10:00:00.000Z" : null,
    executionFinishedAt: mode === "verified_replay" ? "2026-12-11T10:00:02.500Z" : null,
    signerKeyId: "northwind-2026-001",
    issuedAt: options.issuedAt ?? "2026-12-11T10:00:03.000Z",
    expiresAt: options.expiresAt === undefined ? "2027-12-11T10:00:03.000Z" : options.expiresAt
  }, consumerKeys.privateKey);
  return { manifest, diff, receipt, manifestSha, diffSha };
}

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
