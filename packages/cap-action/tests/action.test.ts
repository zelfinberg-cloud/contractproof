import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compareOpenApi, parseOpenApi, type VerificationResult } from "@contractproof/cap-spec";
import { runAction } from "../src/index.js";
import { upsertComment } from "../src/github.js";
import { COMMENT_MARKER, md, renderComment } from "../src/pr-comment.js";
import { evaluateGate, parseFailOn, type ReceiptOutcome } from "../src/release-gate.js";

const here = dirname(fileURLToPath(import.meta.url));
const EX = join(here, "..", "..", "..", "examples", "payments-ledger");
const NOW = "2026-12-13T12:00:00.000Z";
const v1 = parseOpenApi(readFileSync(join(EX, "openapi-v1.yaml"), "utf8"));
const v2 = parseOpenApi(readFileSync(join(EX, "openapi-v2.yaml"), "utf8"));
const breaking = compareOpenApi(v1, v2);
const same = compareOpenApi(v1, v1);

const vr = (over: Partial<VerificationResult>): VerificationResult => ({
  overall: "VALID", checks: [], attestation_mode: "verified_replay", test_result: "accepted", expiry: "VALID", labels: ["VERIFIED_REPLAY", "ACCEPTED"],
  receipt_sha256: "a".repeat(64), manifest_sha256: null, diff_sha256: null, canonical_receipt: null, crypto_engine: "noble", verified_at: NOW, ...over
});
const receipt = (consumer: string, over: Partial<VerificationResult> = {}): ReceiptOutcome => ({ file: consumer + ".cap.json", consumer, result: vr(over) });
const policy = { failOn: parseFailOn("breaking,indeterminate"), breakingRequiresAcceptance: false, minAcceptances: 1 };

describe("release gate", () => {
  it("passes when there are no changes", () => expect(evaluateGate(same, [], policy).pass).toBe(true));
  it("fails on breaking changes by default", () => {
    const g = evaluateGate(breaking, [], policy);
    expect(g.pass).toBe(false);
    expect(g.reasons[0]).toContain("breaking");
  });
  it("lets verified acceptance evidence cover breaking changes when configured", () => {
    const p = { ...policy, breakingRequiresAcceptance: true, minAcceptances: 2 };
    expect(evaluateGate(breaking, [receipt("A")], p).pass).toBe(false);
    expect(evaluateGate(breaking, [receipt("A"), receipt("B", { attestation_mode: "self_reported" })], p).pass).toBe(true);
  });
  it("always fails on cryptographically invalid evidence", () => {
    const g = evaluateGate(same, [receipt("A", { overall: "INVALID", labels: ["SIGNATURE_INVALID"] })], policy);
    expect(g.pass).toBe(false);
    expect(g.reasons.join(" ")).toContain("failed cryptographic verification");
  });
  it("fails when a consumer rejected the release", () => {
    const g = evaluateGate(same, [receipt("Umbrella", { test_result: "rejected" })], policy);
    expect(g.pass).toBe(false);
    expect(g.reasons.join(" ")).toContain("Umbrella");
  });
  it("respects fail-on none", () => expect(evaluateGate(breaking, [], { ...policy, failOn: parseFailOn("none") }).pass).toBe(true));
  it("rejects unknown fail-on values", () => expect(() => parseFailOn("explode")).toThrow());
});

describe("PR comment", () => {
  const input = (receipts: ReceiptOutcome[]) => ({ apiTitle: "Payments Ledger API 2.0.0", oldSpecSha256: v1.documentSha256, newSpecSha256: v2.documentSha256, rulesetVersion: "cap-rules-2026.12.1", diff: breaking, receipts, gate: evaluateGate(breaking, receipts, policy) });

  it("is deterministic regardless of receipt order", () => {
    const a = renderComment(input([receipt("Acme"), receipt("Northwind")]));
    const b = renderComment(input([receipt("Northwind"), receipt("Acme")]));
    expect(a).toBe(b);
  });

  it("contains the marker, gate status, breaking table and receipt statuses", () => {
    const c = renderComment(input([receipt("Northwind"), receipt("Globex", { attestation_mode: "self_reported", labels: ["SELF_REPORTED", "ACCEPTED"] }), receipt("Mallory", { overall: "INVALID", labels: ["SIGNATURE_INVALID"] })]));
    expect(c.startsWith(COMMENT_MARKER)).toBe(true);
    expect(c).toContain("**Release gate: ❌ FAIL**");
    expect(c).toContain("### Breaking changes (7)");
    expect(c).toContain("| 🔴 Breaking | `ENDPOINT_REMOVED` |");
    expect(c).toContain("<details><summary>Non-breaking changes (6)</summary>");
    expect(c).toContain("| Northwind | ✅ VALID · VERIFIED_REPLAY | ACCEPTED |");
    expect(c).toContain("| Globex | ✅ VALID · SELF_REPORTED | ACCEPTED |");
    expect(c).toContain("| Mallory | ❌ SIGNATURE_INVALID |");
  });

  it("neutralises HTML and table syntax from untrusted organisation names", () => {
    const c = renderComment(input([receipt("<img src=x onerror=alert(1)>|pwn")]));
    expect(c).not.toContain("<img");
    expect(c).toContain("&lt;img src=x onerror=alert(1)&gt;\\|pwn");
    expect(md("a\nb")).toBe("a b");
  });

  it("matches the full expected comment for a clean non-breaking release", () => {
    const c = renderComment({ apiTitle: "Payments Ledger API 1.0.0", oldSpecSha256: v1.documentSha256, newSpecSha256: v1.documentSha256, rulesetVersion: "cap-rules-2026.12.1", diff: same, receipts: [], gate: evaluateGate(same, [], policy) });
    expect(c).toBe([
      COMMENT_MARKER,
      "## ContractProof CAP-1 · Payments Ledger API 1.0.0",
      "",
      "**Release gate: ✅ PASS** · Classification **NO-CHANGE** · 0 breaking · 0 non-breaking · 0 indeterminate",
      "",
      "> All CAP-1 policy checks passed.",
      "",
      "### Consumer acceptance receipts (0)",
      "",
      "_No consumer receipts supplied._",
      "",
      "<sub>Ruleset `cap-rules-2026.12.1` · old spec `" + v1.documentSha256.slice(0, 12) + "` → new spec `" + v1.documentSha256.slice(0, 12) + "` · Verify locally: `npx @contractproof/cap verify <receipt> --bundle release.bundle.cap.json`</sub>",
      ""
    ].join("\n"));
  });
});

describe("action runner (integration)", () => {
  let tmp: string;
  const env: Record<string, string | undefined> = {};
  const setEnv = (vars: Record<string, string>) => {
    for (const [k, v] of Object.entries(vars)) {
      if (!(k in env)) env[k] = process.env[k];
      process.env[k] = v;
    }
  };
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "cap-action-"));
    mkdirSync(join(tmp, "receipts"));
    setEnv({ GITHUB_OUTPUT: join(tmp, "out.txt"), GITHUB_STEP_SUMMARY: join(tmp, "summary.md"), CAP_NOW: NOW, INPUT_COMMENT: "false", "INPUT_OLD-SPEC": join(EX, "openapi-v1.yaml"), "INPUT_NEW-SPEC": join(EX, "openapi-v2.yaml") });
    writeFileSync(join(tmp, "out.txt"), "");
  });
  afterEach(() => {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    for (const k of Object.keys(env)) delete env[k];
    rmSync(tmp, { recursive: true, force: true });
  });
  const outputs = () => Object.fromEntries(readFileSync(join(tmp, "out.txt"), "utf8").trim().split("\n").map((l) => l.split("=") as [string, string]));
  const withReceipts = (files: string[], extra: Record<string, string> = {}) => {
    for (const f of files) cpSync(join(EX, "receipts", f), join(tmp, "receipts", f));
    setEnv({ INPUT_RECEIPTS: join(tmp, "receipts"), INPUT_BUNDLE: join(EX, "releases/v2/release.bundle.cap.json"), "INPUT_PROVIDER-KEYS": join(EX, "keys/ledgerly.cap-keys.json"), "INPUT_CONSUMER-KEYS": join(EX, "keys"), ...extra });
  };
  const quiet = () => undefined;

  it("fails the gate on the breaking Payments Ledger release without acceptance evidence", async () => {
    const r = await runAction(quiet);
    expect(r.exitCode).toBe(1);
    expect(outputs()).toMatchObject({ classification: "breaking", "breaking-changes": "7", gate: "fail" });
    expect(readFileSync(join(tmp, "summary.md"), "utf8")).toBe(r.comment);
  });

  it("passes when every receipt is VALID + ACCEPTED and policy allows acceptance-covered breaking changes", async () => {
    withReceipts(["northwind-treasury.receipt.cap.json", "acme-checkout.receipt.cap.json", "globex-payroll.receipt.cap.json"], { "INPUT_BREAKING-REQUIRES-ACCEPTANCE": "true", "INPUT_MIN-ACCEPTANCES": "3" });
    const r = await runAction(quiet);
    expect(r.exitCode).toBe(0);
    expect(outputs()).toMatchObject({ gate: "pass", "verified-receipts": "3" });
    expect(r.comment).toContain("Globex Payroll | ✅ VALID · SELF_REPORTED");
    expect(r.comment).toContain("Northwind Treasury | ✅ VALID · VERIFIED_REPLAY");
  });

  it("fails when a consumer rejected the release", async () => {
    withReceipts(["northwind-treasury.receipt.cap.json", "umbrella-marketplace.rejected.receipt.cap.json"], { "INPUT_BREAKING-REQUIRES-ACCEPTANCE": "true" });
    const r = await runAction(quiet);
    expect(r.exitCode).toBe(1);
    expect(r.comment).toContain("Umbrella Marketplace | ✅ VALID · VERIFIED_REPLAY | REJECTED");
  });

  it("fails on tampered or expired evidence", async () => {
    withReceipts(["expired.receipt.cap.json"], { "INPUT_BREAKING-REQUIRES-ACCEPTANCE": "true" });
    const t = JSON.parse(readFileSync(join(EX, "receipts/acme-checkout.receipt.cap.json"), "utf8"));
    t.consumer_test_summary.total_tests += 1;
    t.consumer_test_summary.passed += 1;
    writeFileSync(join(tmp, "receipts", "tampered.cap.json"), JSON.stringify(t));
    const r = await runAction(quiet);
    expect(r.exitCode).toBe(1);
    expect(r.comment).toContain("⏳ EXPIRED");
    expect(r.comment).toContain("❌ SIGNATURE_INVALID");
  });

  it("runs the bundled dist entrypoint with deterministic exit codes", () => {
    const run = (extra: Record<string, string>) => spawnSync(process.execPath, [join(here, "..", "dist", "index.js")], { env: { PATH: process.env.PATH ?? "", CAP_NOW: NOW, INPUT_COMMENT: "false", "INPUT_OLD-SPEC": join(EX, "openapi-v1.yaml"), "INPUT_NEW-SPEC": join(EX, "openapi-v2.yaml"), ...extra }, encoding: "utf8" });
    const fail = run({});
    expect(fail.status).toBe(1);
    expect(fail.stdout).toContain("CAP-1 release gate: FAIL");
    expect(run({ "INPUT_FAIL-ON": "none" }).status).toBe(0);
    const bad = run({ "INPUT_OLD-SPEC": join(tmp, "missing.yaml") });
    expect(bad.status).toBe(2);
    expect(bad.stdout).toContain("::error::");
  });
});

describe("PR comment upsert", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "cap-gh-"));
    writeFileSync(join(tmp, "event.json"), JSON.stringify({ pull_request: { number: 42 } }));
    process.env.GITHUB_EVENT_PATH = join(tmp, "event.json");
    process.env.GITHUB_REPOSITORY = "contractproof/demo";
  });
  afterEach(() => {
    delete process.env.GITHUB_EVENT_PATH;
    delete process.env.GITHUB_REPOSITORY;
    rmSync(tmp, { recursive: true, force: true });
  });
  it("creates a comment when none exists", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => new Response(init?.method === "POST" ? "{}" : "[]", { status: init?.method === "POST" ? 201 : 200 }));
    expect(await upsertComment("t", COMMENT_MARKER + "\nbody", fetchMock as unknown as typeof fetch)).toBe("created");
    expect(String(fetchMock.mock.calls[1]![0])).toBe("https://api.github.com/repos/contractproof/demo/issues/42/comments");
  });
  it("updates the existing marker comment", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => new Response(init?.method === "PATCH" ? "{}" : JSON.stringify([{ id: 7, body: "other" }, { id: 9, body: COMMENT_MARKER + "\nold" }]), { status: 200 }));
    expect(await upsertComment("t", COMMENT_MARKER + "\nnew", fetchMock as unknown as typeof fetch)).toBe("updated");
    expect(String(fetchMock.mock.calls[1]![0])).toBe("https://api.github.com/repos/contractproof/demo/issues/comments/9");
  });
});
