import { describe, expect, it } from "vitest";
import { signReceipt, validateDiff, validateKeyDocument, validateReceipt, validateRelease, type ConsumerAcceptanceReceipt } from "../src/index.js";
import { buildBundle, clone, consumerDoc, consumerKeys, providerDoc } from "./helpers.js";

const b = buildBundle();
const resign = (mut: (r: ConsumerAcceptanceReceipt) => void) => {
  const r = clone(b.receipt);
  mut(r);
  return signReceipt(r, consumerKeys.privateKey);
};
const msgs = (v: { errors: Array<{ message: string }> }) => v.errors.map((e) => e.message).join(" | ");

describe("CAP-1 schema validation", () => {
  it("accepts valid artifacts", () => {
    expect(validateRelease(b.manifest).valid).toBe(true);
    expect(validateDiff(b.diff).valid).toBe(true);
    expect(validateReceipt(b.receipt).valid).toBe(true);
    expect(validateKeyDocument(providerDoc()).valid).toBe(true);
    expect(validateKeyDocument(consumerDoc()).valid).toBe(true);
  });

  it("rejects unexpected fields", () => {
    const r = { ...clone(b.receipt), injected: "<script>" };
    const v = validateReceipt(r);
    expect(v.valid).toBe(false);
    expect(msgs(v)).toContain('unexpected property "injected"');
  });

  it("rejects unsupported schema versions", () => {
    expect(validateReceipt({ ...clone(b.receipt), schema_id: "cap.receipt.v2" }).valid).toBe(false);
    expect(validateRelease({ ...clone(b.manifest), protocol_version: "2.0.0" }).valid).toBe(false);
  });

  it("enforces the attestation_mode enum strictly", () => {
    for (const mode of ["verified", "VERIFIED_REPLAY", "hardware_attested", ""]) {
      expect(validateReceipt({ ...clone(b.receipt), attestation_mode: mode }).valid).toBe(false);
    }
  });

  it("rejects malformed hashes, uuids and signatures", () => {
    expect(validateReceipt({ ...clone(b.receipt), diff_sha256: "ABC" }).valid).toBe(false);
    expect(validateReceipt({ ...clone(b.receipt), receipt_id: "not-a-uuid" }).valid).toBe(false);
    const r = clone(b.receipt);
    r.signature.value = r.signature.value + "AA";
    expect(validateReceipt(r).valid).toBe(false);
  });

  it("rejects malformed key documents", () => {
    const d = consumerDoc();
    d.keys[0]!.public_key = "short";
    expect(validateKeyDocument(d).valid).toBe(false);
    const dup = consumerDoc();
    dup.keys.push({ ...dup.keys[0]! });
    expect(validateKeyDocument(dup).valid).toBe(false);
    const revoked = consumerDoc();
    revoked.keys[0]!.status = "revoked";
    expect(msgs(validateKeyDocument(revoked))).toContain("revoked_at");
  });
});

describe("receipt semantic invariants", () => {
  it("requires passed + failed + skipped = total_tests", () => {
    const v = validateReceipt(resign((r) => { r.consumer_test_summary.total_tests = 99; }));
    expect(msgs(v)).toContain("must equal total_tests");
  });
  it("accepted requires zero failed and zero skipped", () => {
    const v = validateReceipt(resign((r) => { r.consumer_test_summary.passed = 11; r.consumer_test_summary.skipped = 1; }));
    expect(msgs(v)).toContain("zero failed and zero skipped");
  });
  it("rejected requires at least one failure", () => {
    const v = validateReceipt(resign((r) => { r.consumer_test_summary.result = "rejected"; }));
    expect(msgs(v)).toContain("at least one failed");
  });
  it("verified_replay requires execution timestamps", () => {
    const v = validateReceipt(resign((r) => { r.consumer_test_summary.execution_started_at = null; }));
    expect(msgs(v)).toContain("execution_started_at");
  });
  it("verified_replay requires a known runner version", () => {
    const v = validateReceipt(resign((r) => { r.consumer_test_summary.runner.version = "9.9.9"; }));
    expect(msgs(v)).toContain("known official runner version");
  });
  it("self_reported may omit execution timestamps", () => {
    const v = validateReceipt(resign((r) => {
      r.attestation_mode = "self_reported";
      r.consumer_test_summary.execution_started_at = null;
      r.consumer_test_summary.execution_finished_at = null;
    }));
    expect(v.valid).toBe(true);
  });
  it("expires_at must be later than issued_at", () => {
    const v = validateReceipt(resign((r) => { r.expires_at = r.issued_at; }));
    expect(msgs(v)).toContain("later than issued_at");
  });
  it("rejects non-UTC-ms timestamps", () => {
    const v = validateReceipt(resign((r) => { r.issued_at = "2026-12-11T10:00:03.123456Z"; }));
    expect(v.valid).toBe(false);
  });
});

describe("diff semantic invariants", () => {
  it("summary and classification must match the change list", () => {
    const d = clone(b.diff);
    d.summary.total_changes = 0;
    expect(validateDiff(d).valid).toBe(false);
    const c = clone(b.diff);
    c.classification = "no_change";
    expect(validateDiff(c).errors.map((e) => e.path)).toContain("/classification");
  });
});
