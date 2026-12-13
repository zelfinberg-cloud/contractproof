import { parseArgs } from "node:util";
import {
  artifactSha256,
  canonicalize,
  detectArtifactKind,
  validateDiff,
  validateKeyDocument,
  validateReceipt,
  validateRelease,
  withoutSignature,
  type CompatibilityDiffReport,
  type ConsumerAcceptanceReceipt,
  type KeyDocument,
  type ReleaseManifest
} from "@contractproof/cap-spec";
import { CliError, EXIT } from "../errors.js";
import { readJson } from "../io.js";
import { c, print, severityLabel, table } from "../output/format.js";

export const help = `cap inspect <artifact.cap.json> [--format text|json]

Show the contents, content hash and canonical size of any CAP-1 artifact. Does not verify signatures
(use cap verify for that).`;

export function run(argv: string[]): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { format: { type: "string" } }, strict: true });
  if (positionals.length !== 1) throw new CliError("Usage: cap inspect <artifact.cap.json>");
  const doc = readJson(positionals[0]!) as Record<string, unknown>;
  const kind = detectArtifactKind(doc);
  if (!kind) throw new CliError("Not a CAP-1 artifact (unknown schema_id).");
  const validation = kind === "release" ? validateRelease(doc) : kind === "diff" ? validateDiff(doc) : kind === "receipt" ? validateReceipt(doc) : validateKeyDocument(doc);
  const hash = kind === "keys" ? null : artifactSha256(doc);
  const canonicalBytes = kind === "keys" ? null : new TextEncoder().encode(canonicalize(withoutSignature(doc))).length;
  if (values.format === "json") {
    print(JSON.stringify({ kind, schema_id: doc.schema_id, valid: validation.valid, errors: validation.errors, content_sha256: hash, canonical_bytes: canonicalBytes }, null, 2));
    return validation.valid ? EXIT.OK : EXIT.INVALID;
  }
  const rows: string[][] = [["Artifact", String(doc.schema_id)], ["Schema", validation.valid ? c.green("VALID") : c.red("INVALID")]];
  if (hash) rows.push(["Content SHA-256", hash], ["Canonical size", canonicalBytes + " bytes (RFC 8785)"]);
  if (kind === "receipt") {
    const r = doc as unknown as ConsumerAcceptanceReceipt;
    rows.push(
      ["Consumer", r.consumer_org_identity?.display_name + " <" + r.consumer_org_identity?.identity_uri + ">"],
      ["Attestation mode", r.attestation_mode === "verified_replay" ? c.green("VERIFIED_REPLAY") : r.attestation_mode === "self_reported" ? c.blue("SELF_REPORTED") : String(r.attestation_mode)],
      ["Result", String(r.consumer_test_summary?.result).toUpperCase()],
      ["Tests", r.consumer_test_summary?.passed + "/" + r.consumer_test_summary?.total_tests + " passed, " + r.consumer_test_summary?.failed + " failed, " + r.consumer_test_summary?.skipped + " skipped"],
      ["Manifest SHA-256", String(r.provider_manifest_sha256)],
      ["Diff SHA-256", String(r.diff_sha256)],
      ["Signer key", String(r.signer_key_id)],
      ["Issued", String(r.issued_at)],
      ["Expires", String(r.expires_at ?? "never")]
    );
  } else if (kind === "release") {
    const m = doc as unknown as ReleaseManifest;
    rows.push(["Provider", m.provider_org_identity?.display_name], ["API", m.api_identity?.name + " " + m.release?.version], ["Environment", String(m.release?.environment)], ["OpenAPI", m.openapi?.spec_version + " sha256 " + m.openapi?.document_sha256], ["Signer key", String(m.signer_key_id)], ["Created", String(m.created_at)]);
  } else if (kind === "diff") {
    const d = doc as unknown as CompatibilityDiffReport;
    rows.push(["Classification", String(d.classification).toUpperCase()], ["Changes", d.summary?.breaking_changes + " breaking, " + d.summary?.non_breaking_changes + " non-breaking, " + d.summary?.indeterminate_changes + " indeterminate"], ["Ruleset", d.engine?.ruleset_version], ["Manifest SHA-256", String(d.provider_manifest_sha256)]);
  } else {
    const k = doc as unknown as KeyDocument;
    rows.push(["Organisation", (k.display_name ?? "") + " <" + k.identity_uri + ">"], ...k.keys.map((key) => ["Key " + key.key_id, key.status + " · " + key.public_key]));
  }
  print(c.bold("CAP-1 INSPECT"));
  print(table(rows));
  if (kind === "diff" && validation.valid) {
    const d = doc as unknown as CompatibilityDiffReport;
    print("");
    print(table(d.changes.map((ch) => [severityLabel(ch.severity), ch.rule_id, ch.description]), ["SEVERITY", "RULE", "DESCRIPTION"]));
  }
  if (!validation.valid) {
    print("");
    for (const e of validation.errors) print(c.red("  ✖ ") + e.path + " " + e.message);
  }
  return validation.valid ? EXIT.OK : EXIT.INVALID;
}
