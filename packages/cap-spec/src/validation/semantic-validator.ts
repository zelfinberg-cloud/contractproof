import { KNOWN_RUNNER_VERSIONS } from "../constants.js";
import type { CompatibilityDiffReport, ConsumerAcceptanceReceipt, KeyDocument, ReleaseManifest } from "../types.js";
import type { ValidationIssue } from "./schema-validator.js";

const RFC3339_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

function issue(path: string, message: string): ValidationIssue {
  return { path, message, kind: "semantic" };
}

function ts(path: string, v: string | null | undefined, out: ValidationIssue[]): number | null {
  if (v === null || v === undefined) return null;
  if (!RFC3339_MS.test(v) || Number.isNaN(Date.parse(v))) {
    out.push(issue(path, "must be an RFC 3339 UTC timestamp with at most millisecond precision"));
    return null;
  }
  return Date.parse(v);
}

/** Cross-field invariants of cap.receipt.v1 that JSON Schema cannot express (spec section 2.5). */
export function semanticReceiptErrors(r: ConsumerAcceptanceReceipt): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const s = r.consumer_test_summary;
  if (s.passed + s.failed + s.skipped !== s.total_tests) {
    out.push(issue("/consumer_test_summary", "passed + failed + skipped must equal total_tests"));
  }
  if (s.result === "accepted" && (s.failed !== 0 || s.skipped !== 0)) {
    out.push(issue("/consumer_test_summary/result", "accepted requires zero failed and zero skipped tests"));
  }
  if (s.result === "accepted" && s.total_tests === 0) {
    out.push(issue("/consumer_test_summary/result", "accepted requires at least one executed test"));
  }
  if (s.result === "rejected" && s.failed < 1) {
    out.push(issue("/consumer_test_summary/result", "rejected requires at least one failed test"));
  }
  const issued = ts("/issued_at", r.issued_at, out);
  const expires = ts("/expires_at", r.expires_at, out);
  const started = ts("/consumer_test_summary/execution_started_at", s.execution_started_at, out);
  const finished = ts("/consumer_test_summary/execution_finished_at", s.execution_finished_at, out);
  if (issued !== null && expires !== null && expires <= issued) {
    out.push(issue("/expires_at", "expires_at must be later than issued_at"));
  }
  if (r.attestation_mode === "verified_replay") {
    if (started === null || finished === null) {
      out.push(issue("/consumer_test_summary", "verified_replay requires execution_started_at and execution_finished_at"));
    } else {
      if (finished < started) out.push(issue("/consumer_test_summary/execution_finished_at", "execution must finish after it starts"));
      if (issued !== null && finished > issued) out.push(issue("/issued_at", "verified_replay receipt cannot be issued before execution finished"));
    }
    if (!KNOWN_RUNNER_VERSIONS.includes(s.runner.version)) {
      out.push(issue("/consumer_test_summary/runner/version", `verified_replay requires a known official runner version (${KNOWN_RUNNER_VERSIONS.join(", ")})`));
    }
  }
  return out;
}

export function semanticReleaseErrors(m: ReleaseManifest): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  ts("/created_at", m.created_at, out);
  if (m.release.previous_release_id === m.release_id) {
    out.push(issue("/release/previous_release_id", "a release cannot be its own predecessor"));
  }
  const names = new Set<string>();
  m.artifacts.forEach((a, i) => {
    if (names.has(a.name)) out.push(issue(`/artifacts/${i}/name`, "artifact names must be unique"));
    names.add(a.name);
  });
  return out;
}

export function semanticDiffErrors(d: CompatibilityDiffReport): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  ts("/created_at", d.created_at, out);
  const count = (sev: string) => d.changes.filter((c) => c.severity === sev).length;
  const b = count("breaking");
  const n = count("non_breaking");
  const i = count("indeterminate");
  const s = d.summary;
  if (s.total_changes !== d.changes.length) out.push(issue("/summary/total_changes", "must equal the number of changes"));
  if (s.breaking_changes !== b) out.push(issue("/summary/breaking_changes", "does not match the changes list"));
  if (s.non_breaking_changes !== n) out.push(issue("/summary/non_breaking_changes", "does not match the changes list"));
  if (s.indeterminate_changes !== i) out.push(issue("/summary/indeterminate_changes", "does not match the changes list"));
  const expected = d.old_spec_sha256 === null || i > 0 ? "indeterminate" : b > 0 ? "breaking" : n > 0 ? "non_breaking" : "no_change";
  const expectedWithBreaking = b > 0 ? "breaking" : expected;
  if (d.classification !== expectedWithBreaking) {
    out.push(issue("/classification", `must be "${expectedWithBreaking}" for the listed changes`));
  }
  const ids = new Set<string>();
  d.changes.forEach((c, idx) => {
    if (ids.has(c.change_id)) out.push(issue(`/changes/${idx}/change_id`, "change_id must be unique"));
    ids.add(c.change_id);
  });
  return out;
}

export function semanticKeysErrors(k: KeyDocument): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const ids = new Set<string>();
  k.keys.forEach((key, i) => {
    if (ids.has(key.key_id)) out.push(issue(`/keys/${i}/key_id`, "key_id must be unique"));
    ids.add(key.key_id);
    const from = ts(`/keys/${i}/valid_from`, key.valid_from, out);
    const until = ts(`/keys/${i}/valid_until`, key.valid_until, out);
    if (from !== null && until !== null && until <= from) out.push(issue(`/keys/${i}/valid_until`, "must be later than valid_from"));
    if (key.status === "revoked" && !key.revoked_at) out.push(issue(`/keys/${i}/revoked_at`, "revoked keys must declare revoked_at"));
  });
  return out;
}
