import type { CompatibilityResult, DiffClassification, VerificationResult } from "@contractproof/cap-spec";

export interface ReceiptOutcome {
  file: string;
  consumer: string;
  result: VerificationResult;
}

export interface GatePolicy {
  failOn: DiffClassification[];
  breakingRequiresAcceptance: boolean;
  minAcceptances: number;
}

export interface GateDecision {
  pass: boolean;
  reasons: string[];
}

export function parseFailOn(v: string | undefined): DiffClassification[] {
  const raw = (v ?? "breaking,indeterminate").trim();
  if (!raw || raw === "none") return [];
  const out = raw.split(",").map((s) => s.trim()).filter(Boolean);
  for (const x of out) if (!["breaking", "indeterminate", "non_breaking", "no_change"].includes(x)) throw new Error("Unknown fail-on value: " + x);
  return out as DiffClassification[];
}

/** Deterministic release gate: diff policy plus cryptographic acceptance evidence. */
export function evaluateGate(diff: CompatibilityResult, receipts: ReceiptOutcome[], policy: GatePolicy): GateDecision {
  const reasons: string[] = [];
  const invalid = receipts.filter((r) => r.result.overall !== "VALID");
  if (invalid.length) reasons.push(invalid.length + " receipt(s) failed cryptographic verification: " + invalid.map((r) => r.file).join(", "));
  const accepted = receipts.filter((r) => r.result.overall === "VALID" && r.result.test_result === "accepted");
  const rejected = receipts.filter((r) => r.result.overall === "VALID" && r.result.test_result !== "accepted");
  if (rejected.length) reasons.push(rejected.length + " consumer(s) did not accept this release: " + rejected.map((r) => r.consumer).join(", "));
  let diffBlocks = policy.failOn.includes(diff.classification);
  if (diffBlocks && diff.classification === "breaking" && policy.breakingRequiresAcceptance) {
    const coveredByEvidence = !invalid.length && !rejected.length && accepted.length >= policy.minAcceptances && diff.summary.indeterminate_changes === 0;
    if (coveredByEvidence) diffBlocks = false;
    else reasons.push("Breaking changes require " + policy.minAcceptances + " VALID + ACCEPTED receipt(s); found " + accepted.length + ".");
  } else if (diffBlocks) {
    reasons.push("Compatibility classification '" + diff.classification + "' is blocked by policy (fail-on: " + policy.failOn.join(",") + ").");
  }
  const pass = !diffBlocks && !invalid.length && !rejected.length;
  return { pass, reasons: pass ? ["All CAP-1 policy checks passed."] : reasons };
}
