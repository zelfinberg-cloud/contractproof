import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  compareOpenApi,
  DIFF_RULESET_VERSION,
  parseOpenApi,
  parseStrictJson,
  validateKeyDocument,
  verifyBundle,
  type KeyDocument
} from "@contractproof/cap-spec";
import { getInput, setOutput, upsertComment, writeSummary } from "./github.js";
import { renderComment } from "./pr-comment.js";
import { evaluateGate, parseFailOn, type ReceiptOutcome } from "./release-gate.js";

export interface ActionResult {
  exitCode: number;
  comment: string;
}

function readJsonFile(path: string): unknown {
  return parseStrictJson(readFileSync(path), { maxBytes: 25 * 1024 * 1024, maxDepth: 64 });
}

function listJson(dir: string): string[] {
  return readdirSync(dir).filter((f) => f.endsWith(".json") && statSync(join(dir, f)).isFile()).sort();
}

/** Runs the CAP-1 gate: "cap diff" semantics, then "cap verify" for every receipt, then the policy. */
export async function runAction(log: (s: string) => void = (s) => process.stdout.write(s + "\n")): Promise<ActionResult> {
  const oldPath = getInput("old-spec");
  const newPath = getInput("new-spec");
  if (!oldPath || !newPath) throw new Error("Inputs old-spec and new-spec are required.");
  const oldSpec = parseOpenApi(readFileSync(oldPath, "utf8"));
  const newSpec = parseOpenApi(readFileSync(newPath, "utf8"));
  const diff = compareOpenApi(oldSpec, newSpec);
  log("CAP-1 diff: " + diff.classification + " (" + diff.summary.breaking_changes + " breaking, " + diff.summary.non_breaking_changes + " non-breaking, " + diff.summary.indeterminate_changes + " indeterminate)");

  const receipts: ReceiptOutcome[] = [];
  const receiptsDir = getInput("receipts");
  if (receiptsDir) {
    const bundlePath = getInput("bundle");
    if (!bundlePath) throw new Error("Input bundle is required when receipts are supplied.");
    const bundle = readJsonFile(bundlePath) as { schema_id?: string; manifest?: unknown; diff?: unknown; provider_keys?: KeyDocument };
    if (bundle.schema_id !== "cap.bundle.v1") throw new Error(bundlePath + " is not a cap.bundle.v1 release bundle.");
    const providerKeysPath = getInput("provider-keys");
    const providerKeys = providerKeysPath ? (readJsonFile(providerKeysPath) as KeyDocument) : bundle.provider_keys;
    const consumerDocs: KeyDocument[] = [];
    const keysDir = getInput("consumer-keys");
    if (keysDir) {
      for (const f of listJson(keysDir)) {
        const v = validateKeyDocument(readJsonFile(join(keysDir, f)));
        if (v.valid) consumerDocs.push(v.value!);
      }
    }
    const now = process.env.CAP_NOW ?? new Date().toISOString();
    for (const f of listJson(receiptsDir)) {
      let receipt: unknown;
      try {
        receipt = readJsonFile(join(receiptsDir, f));
      } catch {
        receipt = {};
      }
      const orgId = (receipt as { consumer_org_identity?: { org_id?: string } })?.consumer_org_identity?.org_id;
      const consumerKeys = consumerDocs.find((d) => d.org_id === orgId);
      const result = await verifyBundle({
        receipt,
        manifest: bundle.manifest,
        diff: bundle.diff,
        ...(consumerKeys ? { consumerKeys } : {}),
        ...(providerKeys ? { providerKeys } : {}),
        now
      });
      const consumer = (receipt as { consumer_org_identity?: { display_name?: string } })?.consumer_org_identity?.display_name ?? f;
      receipts.push({ file: f, consumer: String(consumer), result });
      log("CAP-1 verify " + f + ": " + result.overall + " " + (result.attestation_mode ?? "") + " " + (result.test_result ?? ""));
    }
  }

  const gate = evaluateGate(diff, receipts, {
    failOn: parseFailOn(getInput("fail-on", "breaking,indeterminate")),
    breakingRequiresAcceptance: getInput("breaking-requires-acceptance", "false") === "true",
    minAcceptances: Math.max(1, Number.parseInt(getInput("min-acceptances", "1"), 10) || 1)
  });
  const info = newSpec.document.info as { title?: unknown; version?: unknown };
  const comment = renderComment({
    apiTitle: String(info.title ?? "API") + " " + String(info.version ?? ""),
    oldSpecSha256: oldSpec.documentSha256,
    newSpecSha256: newSpec.documentSha256,
    rulesetVersion: DIFF_RULESET_VERSION,
    diff,
    receipts,
    gate
  });
  setOutput("classification", diff.classification);
  setOutput("breaking-changes", String(diff.summary.breaking_changes));
  setOutput("verified-receipts", String(receipts.filter((r) => r.result.overall === "VALID").length));
  setOutput("gate", gate.pass ? "pass" : "fail");
  writeSummary(comment);

  const token = getInput("github-token");
  if (getInput("comment", "true") === "true" && token && process.env.GITHUB_EVENT_NAME?.startsWith("pull_request")) {
    try {
      log("PR comment " + (await upsertComment(token, comment)));
    } catch (e) {
      log("warning: could not write PR comment: " + (e as Error).message);
    }
  }
  log("CAP-1 release gate: " + (gate.pass ? "PASS" : "FAIL"));
  for (const r of gate.reasons) log("  - " + r);
  return { exitCode: gate.pass ? 0 : 1, comment };
}
