import { describe, expect, it } from "vitest";
import {
  artifactSha256,
  base64urlDecodeStrict,
  base64urlEncode,
  generateKeyPair,
  publicKeyFromPrivate,
  signDiff,
  signingInput,
  signReceipt,
  signRelease,
  verifyArtifactSignature,
  verifyBundle,
  verifyBytes,
  verifyDiff,
  verifyReceipt,
  verifyRelease,
  type ConsumerAcceptanceReceipt
} from "../src/index.js";
import { buildBundle, clone, CONSUMER, consumerDoc, consumerKeys, keyDoc, NOW, providerDoc, providerKeys, strangerKeys } from "./helpers.js";

const check = (r: Awaited<ReturnType<typeof verifyBundle>>, id: string) => r.checks.find((c) => c.id === id)?.status;
const full = (b: ReturnType<typeof buildBundle>, over: Partial<Parameters<typeof verifyBundle>[0]> = {}) =>
  verifyBundle({ receipt: b.receipt, manifest: b.manifest, diff: b.diff, consumerKeys: consumerDoc(), providerKeys: providerDoc(), now: NOW, ...over });

describe("Ed25519 keys and encodings", () => {
  it("generates valid 32-byte key pairs and derives the public key", async () => {
    const kp = generateKeyPair();
    expect(base64urlDecodeStrict(kp.privateKey, 32)).toHaveLength(32);
    expect(base64urlDecodeStrict(kp.publicKey, 32)).toHaveLength(32);
    expect(publicKeyFromPrivate(kp.privateKey)).toBe(kp.publicKey);
  });

  it("round-trips base64url and rejects malformed values", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(base64urlDecodeStrict(base64urlEncode(bytes))).toEqual(bytes);
    for (const bad of ["ab+c", "ab/c", "abc=", "a", "ab$c", "AB"]) {
      expect(() => base64urlDecodeStrict(bad)).toThrow();
    }
  });

  it("verifies with both WebCrypto and the bundled engine", async () => {
    const msg = new TextEncoder().encode("CAP-1");
    const sig = (await import("../src/index.js")).signBytes(msg, consumerKeys.privateKey);
    const auto = await verifyBytes(msg, sig, consumerKeys.publicKey);
    const noble = await verifyBytes(msg, sig, consumerKeys.publicKey, { engine: "noble" });
    expect(auto.valid).toBe(true);
    expect(noble).toEqual({ valid: true, engine: "noble" });
  });
});

describe("artifact signatures", () => {
  const b = buildBundle();

  it("signs and verifies a release, a diff and a receipt", async () => {
    expect((await verifyRelease(b.manifest, providerKeys.publicKey)).valid).toBe(true);
    expect((await verifyDiff(b.diff, providerKeys.publicKey)).valid).toBe(true);
    expect((await verifyReceipt(b.receipt, consumerKeys.publicKey)).valid).toBe(true);
  });

  it("uses domain-separated signing input with exactly one 0x0A", () => {
    const input = new TextDecoder().decode(signingInput("receipt", b.receipt));
    expect(input.startsWith("CAP-1-RECEIPT-ED25519-V1\n{")).toBe(true);
    expect(input).not.toContain('"signature"');
  });

  it("excludes the signature from the content hash", () => {
    const resigned = signReceipt(b.receipt, consumerKeys.privateKey);
    expect(artifactSha256(resigned)).toBe(artifactSha256(b.receipt));
  });

  it("rejects the wrong public key", async () => {
    const r = await verifyReceipt(b.receipt, strangerKeys.publicKey);
    expect(r.valid).toBe(false);
    expect(r.signature?.error?.code).toBe("SIGNATURE_INVALID");
  });

  it("rejects a modified signature", async () => {
    const t = clone(b.receipt);
    const v = t.signature.value;
    t.signature.value = (v[0] === "A" ? "B" : "A") + v.slice(1);
    expect((await verifyReceipt(t, consumerKeys.publicKey)).valid).toBe(false);
  });

  it("rejects a truncated signature", async () => {
    const t = clone(b.receipt);
    t.signature.value = t.signature.value.slice(0, 80);
    const r = await verifyArtifactSignature("receipt", t, consumerKeys.publicKey);
    expect(r.valid).toBe(false);
    expect(r.error?.code).toBe("INVALID_SIGNATURE_ENCODING");
  });

  it("rejects invalid base64url in the signature", async () => {
    const t = clone(b.receipt);
    t.signature.value = "+" + t.signature.value.slice(1);
    expect((await verifyArtifactSignature("receipt", t, consumerKeys.publicKey)).error?.code).toBe("INVALID_SIGNATURE_ENCODING");
  });

  it("rejects malformed public keys", async () => {
    expect((await verifyArtifactSignature("receipt", b.receipt, "abc")).error?.code).toBe("INVALID_PUBLIC_KEY");
    expect((await verifyArtifactSignature("receipt", b.receipt, base64urlEncode(new Uint8Array(33)))).error?.code).toBe("INVALID_PUBLIC_KEY");
  });

  it("rejects signature-domain substitution and reuse across artifact types", async () => {
    // A receipt signature presented as a release signature must fail.
    expect((await verifyArtifactSignature("release", b.receipt, consumerKeys.publicKey)).valid).toBe(false);
    expect((await verifyArtifactSignature("diff", b.manifest, providerKeys.publicKey)).valid).toBe(false);
    const forged = { ...clone(b.diff), signature: clone(b.manifest.signature) };
    expect((await verifyArtifactSignature("diff", forged, providerKeys.publicKey)).valid).toBe(false);
  });

  it("rejects an unknown algorithm and a missing signature", async () => {
    const t = clone(b.receipt) as unknown as { signature: { algorithm: string } };
    t.signature.algorithm = "ES256";
    expect((await verifyArtifactSignature("receipt", t, consumerKeys.publicKey)).error?.code).toBe("UNSUPPORTED_ALGORITHM");
    const { signature: _s, ...unsigned } = clone(b.receipt);
    expect((await verifyArtifactSignature("receipt", unsigned, consumerKeys.publicKey)).error?.code).toBe("SIGNATURE_MISSING");
  });

  it("detects a 1-byte tamper anywhere in the serialized receipt payload", async () => {
    const text = JSON.stringify(b.receipt);
    const sigStart = text.indexOf('"signature"');
    let tampered = 0;
    for (let i = 0; i < sigStart; i++) {
      const ch = text[i]!;
      if (!/[0-9a-f]/.test(ch)) continue;
      const replacement = ch === "a" ? "b" : ch === "0" ? "1" : ch === "9" ? "8" : "a";
      const mutated = text.slice(0, i) + replacement + text.slice(i + 1);
      let parsed: unknown;
      try { parsed = JSON.parse(mutated); } catch { continue; }
      const r = await verifyArtifactSignature("receipt", parsed, consumerKeys.publicKey);
      expect(r.valid, "byte " + i).toBe(false);
      tampered++;
      if (tampered >= 40) break;
    }
    expect(tampered).toBeGreaterThanOrEqual(40);
  });

  it("signs releases and diffs deterministically (Ed25519 is deterministic)", () => {
    expect(signRelease(b.manifest, providerKeys.privateKey).signature.value).toBe(b.manifest.signature.value);
    expect(signDiff(b.diff, providerKeys.privateKey).signature.value).toBe(b.diff.signature.value);
  });
});

describe("receipt tamper matrix", () => {
  const b = buildBundle();
  const mutations: Array<[string, (r: ConsumerAcceptanceReceipt) => void]> = [
    ["change consumer organisation", (r) => { r.consumer_org_identity.display_name = "Evil Corp"; }],
    ["change result from accepted to rejected", (r) => { r.consumer_test_summary.result = "rejected"; r.consumer_test_summary.passed = 11; r.consumer_test_summary.failed = 1; }],
    ["change manifest hash", (r) => { r.provider_manifest_sha256 = "f".repeat(64); }],
    ["change diff hash", (r) => { r.diff_sha256 = "e".repeat(64); }],
    ["change issued timestamp", (r) => { r.issued_at = "2026-12-11T10:00:04.000Z"; }],
    ["change expiry", (r) => { r.expires_at = "2030-01-01T00:00:00.000Z"; }],
    ["change signing key ID", (r) => { r.signer_key_id = "northwind-2026-002"; }],
    ["modify test count", (r) => { r.consumer_test_summary.total_tests = 13; r.consumer_test_summary.passed = 13; }],
    ["modify test bundle hash", (r) => { r.consumer_test_summary.test_bundle_sha256 = "c".repeat(64); }],
    ["change attestation mode", (r) => { r.attestation_mode = "self_reported"; }]
  ];
  it.each(mutations)("%s => signature invalid", async (_name, mutate) => {
    const t = clone(b.receipt);
    mutate(t);
    expect((await verifyArtifactSignature("receipt", t, consumerKeys.publicKey)).valid).toBe(false);
  });

  it("remove signature => verification failure", async () => {
    const { signature: _s, ...unsigned } = clone(b.receipt);
    const r = await full(b, { receipt: unsigned });
    expect(r.overall).toBe("INVALID");
  });

  it("use another protocol domain => verification failure", async () => {
    const t = clone(b.receipt);
    t.signature = signRelease(b.receipt as never, consumerKeys.privateKey).signature;
    const r = await full(b, { receipt: t });
    expect(check(r, "consumer_signature")).toBe("FAIL");
    expect(r.labels).toContain("SIGNATURE_INVALID");
  });
});

describe("offline bundle verification", () => {
  it("passes a complete valid verified_replay bundle", async () => {
    const b = buildBundle();
    const r = await full(b);
    expect(r.overall).toBe("VALID");
    expect(r.checks.every((c) => c.status === "PASS")).toBe(true);
    expect(r.attestation_mode).toBe("verified_replay");
    expect(r.labels).toEqual(expect.arrayContaining(["VERIFIED_REPLAY", "ACCEPTED"]));
    expect(r.labels).not.toContain("SELF_REPORTED");
    expect(r.receipt_sha256).toBe(artifactSha256(b.receipt));
  });

  it("labels self_reported receipts honestly and never as verified_replay", async () => {
    const r = await full(buildBundle({ mode: "self_reported" }));
    expect(r.overall).toBe("VALID");
    expect(r.attestation_mode).toBe("self_reported");
    expect(r.labels).toContain("SELF_REPORTED");
    expect(r.labels).not.toContain("VERIFIED_REPLAY");
  });

  it("rejects an expired receipt against the trusted current time", async () => {
    const b = buildBundle({ expiresAt: "2026-12-12T00:00:00.000Z" });
    const r = await full(b);
    expect(r.overall).toBe("INVALID");
    expect(r.expiry).toBe("EXPIRED");
    expect(r.labels).toContain("EXPIRED");
  });

  it("rejects a manifest hash mismatch", async () => {
    const b = buildBundle();
    const m = clone(b.manifest);
    m.release.version = "2.0.1";
    const r = await full(b, { manifest: signRelease(m, providerKeys.privateKey) });
    expect(check(r, "manifest_hash")).toBe("FAIL");
    expect(check(r, "provider_signature")).toBe("PASS");
    expect(r.labels).toContain("HASH_MISMATCH");
    expect(r.overall).toBe("INVALID");
  });

  it("rejects a diff hash mismatch", async () => {
    const b = buildBundle();
    const d = clone(b.diff);
    d.created_at = "2026-12-10T09:00:01.000Z";
    const r = await full(b, { diff: signDiff(d, providerKeys.privateKey) });
    expect(check(r, "diff_hash")).toBe("FAIL");
    expect(r.overall).toBe("INVALID");
  });

  it("rejects a tampered manifest signature", async () => {
    const b = buildBundle();
    const m = clone(b.manifest);
    m.api_identity.name = "Other API";
    const r = await full(b, { manifest: m });
    expect(check(r, "provider_signature")).toBe("FAIL");
  });

  it("rejects a key document belonging to another organisation", async () => {
    const b = buildBundle();
    const wrongOrg = keyDoc({ ...CONSUMER, org_id: "99999999-9999-4999-8999-999999999999" }, "northwind-2026-001", consumerKeys.publicKey);
    const r = await full(b, { consumerKeys: wrongOrg });
    expect(check(r, "consumer_signature")).toBe("PASS");
    expect(check(r, "key_identity")).toBe("FAIL");
    expect(r.overall).toBe("INVALID");
  });

  it("verifies historical signatures from a retired key", async () => {
    const b = buildBundle();
    const retired = keyDoc(CONSUMER, "northwind-2026-001", consumerKeys.publicKey, { status: "retired", valid_until: "2026-12-12T00:00:00.000Z" });
    const r = await full(b, { consumerKeys: retired });
    expect(check(r, "key_validity")).toBe("PASS");
    expect(r.overall).toBe("VALID");
  });

  it("rejects signatures made after the key validity window", async () => {
    const b = buildBundle();
    const expired = keyDoc(CONSUMER, "northwind-2026-001", consumerKeys.publicKey, { status: "retired", valid_until: "2026-12-01T00:00:00.000Z" });
    expect(check(await full(b, { consumerKeys: expired }), "key_validity")).toBe("FAIL");
  });

  it("reports revoked keys with revocation timing", async () => {
    const b = buildBundle();
    const after = keyDoc(CONSUMER, "northwind-2026-001", consumerKeys.publicKey, { status: "revoked", revoked_at: "2026-12-12T00:00:00.000Z" });
    const ra = await full(b, { consumerKeys: after });
    expect(check(ra, "key_validity")).toBe("WARN");
    expect(ra.checks.find((c) => c.id === "key_validity")!.detail).toMatch(/currently revoked/);
    const before = keyDoc(CONSUMER, "northwind-2026-001", consumerKeys.publicKey, { status: "revoked", revoked_at: "2026-12-01T00:00:00.000Z" });
    const rb = await full(b, { consumerKeys: before });
    expect(check(rb, "key_validity")).toBe("FAIL");
    expect(rb.overall).toBe("INVALID");
  });

  it("supports receipt-only inspection with a raw key while flagging unproven key authenticity", async () => {
    const b = buildBundle();
    const r = await verifyBundle({ receipt: b.receipt, consumerKeys: { public_key: consumerKeys.publicKey }, now: NOW, requireArtifacts: false });
    expect(r.overall).toBe("VALID");
    expect(check(r, "manifest_hash")).toBe("SKIP");
    expect(check(r, "key_identity")).toBe("WARN");
  });

  it("fails closed when artifacts or keys are missing", async () => {
    const b = buildBundle();
    const r = await verifyBundle({ receipt: b.receipt, now: NOW });
    expect(r.overall).toBe("INVALID");
    expect(check(r, "consumer_signature")).toBe("FAIL");
    expect(check(r, "manifest_hash")).toBe("FAIL");
  });

  it("reports breaking diffs separately from cryptographic validity", async () => {
    const r = await full(buildBundle());
    expect(r.labels).not.toContain("BREAKING_DETECTED");
    expect(r.overall).toBe("VALID");
  });
});
