import type { CompatibilityResult, StatusLabel } from "@contractproof/cap-spec";
import type { GateDecision, ReceiptOutcome } from "./release-gate.js";

export const COMMENT_MARKER = "<!-- contractproof-cap-1 -->";

export interface CommentInput {
  apiTitle: string;
  oldSpecSha256: string;
  newSpecSha256: string;
  rulesetVersion: string;
  diff: CompatibilityResult;
  receipts: ReceiptOutcome[];
  gate: GateDecision;
}

/** Escapes text for a Markdown table cell and neutralises HTML. */
export function md(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

const sevIcon: Record<string, string> = { breaking: "🔴 Breaking", non_breaking: "🟢 Non-breaking", indeterminate: "🟠 Indeterminate" };

function labelFor(r: ReceiptOutcome): string {
  if (r.result.labels.includes("SIGNATURE_INVALID")) return "❌ SIGNATURE_INVALID";
  if (r.result.labels.includes("HASH_MISMATCH")) return "❌ HASH_MISMATCH";
  if (r.result.labels.includes("EXPIRED")) return "⏳ EXPIRED";
  if (r.result.overall !== "VALID") return "❌ INVALID";
  const mode: StatusLabel | null = r.result.attestation_mode === "verified_replay" ? "VERIFIED_REPLAY" : r.result.attestation_mode === "self_reported" ? "SELF_REPORTED" : null;
  return "✅ VALID · " + (mode ?? "UNKNOWN");
}

/** Generates the deterministic Markdown PR comment. Contains no secrets and no API payloads. */
export function renderComment(input: CommentInput): string {
  const { diff, receipts, gate } = input;
  const cls = diff.classification.toUpperCase().replace("_", "-");
  const lines: string[] = [
    COMMENT_MARKER,
    "## ContractProof CAP-1 · " + md(input.apiTitle),
    "",
    "**Release gate: " + (gate.pass ? "✅ PASS" : "❌ FAIL") + "** · Classification **" + cls + "** · " +
      diff.summary.breaking_changes + " breaking · " + diff.summary.non_breaking_changes + " non-breaking · " + diff.summary.indeterminate_changes + " indeterminate",
    ""
  ];
  for (const r of gate.reasons) lines.push("> " + md(r));
  lines.push("");
  const breaking = diff.changes.filter((c) => c.severity === "breaking");
  const indeterminate = diff.changes.filter((c) => c.severity === "indeterminate");
  const nonBreaking = diff.changes.filter((c) => c.severity === "non_breaking");
  const changeTable = (title: string, list: typeof diff.changes) => {
    if (!list.length) return;
    lines.push("### " + title + " (" + list.length + ")", "", "| Severity | Rule | Location | Description |", "| --- | --- | --- | --- |");
    for (const c of list) lines.push("| " + sevIcon[c.severity] + " | `" + c.rule_id + "` | `" + md(c.path) + "` | " + md(c.description) + " |");
    lines.push("");
  };
  changeTable("Breaking changes", breaking);
  changeTable("Indeterminate changes", indeterminate);
  if (nonBreaking.length) {
    lines.push("<details><summary>Non-breaking changes (" + nonBreaking.length + ")</summary>", "");
    lines.push("| Rule | Location | Description |", "| --- | --- | --- |");
    for (const c of nonBreaking) lines.push("| `" + c.rule_id + "` | `" + md(c.path) + "` | " + md(c.description) + " |");
    lines.push("", "</details>", "");
  }
  lines.push("### Consumer acceptance receipts (" + receipts.length + ")", "");
  if (!receipts.length) {
    lines.push("_No consumer receipts supplied._", "");
  } else {
    lines.push("| Consumer | Verification | Outcome | Receipt SHA-256 |", "| --- | --- | --- | --- |");
    for (const r of [...receipts].sort((a, b) => (a.consumer < b.consumer ? -1 : a.consumer > b.consumer ? 1 : a.file < b.file ? -1 : 1))) {
      lines.push("| " + md(r.consumer) + " | " + labelFor(r) + " | " + (r.result.test_result ?? "unknown").toUpperCase() + " | `" + (r.result.receipt_sha256 ?? "n/a").slice(0, 16) + "…` |");
    }
    lines.push("");
    lines.push("_VERIFIED_REPLAY means the official CAP runner executed the consumer's replay suite locally; it is a signed consumer assertion, not third-party or hardware attestation. SELF_REPORTED means the consumer signed its own results._", "");
  }
  lines.push("<sub>Ruleset `" + md(input.rulesetVersion) + "` · old spec `" + input.oldSpecSha256.slice(0, 12) + "` → new spec `" + input.newSpecSha256.slice(0, 12) + "` · Verify locally: `npx @contractproof/cap verify <receipt> --bundle release.bundle.cap.json`</sub>");
  return lines.join("\n") + "\n";
}
