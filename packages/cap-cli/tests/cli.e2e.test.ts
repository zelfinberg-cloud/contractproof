import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const CLI = join(here, "..", "dist", "index.js");
const EXAMPLE = join(here, "..", "..", "..", "examples", "payments-ledger");
const BLOCK = join(here, "block-network.mjs");
const NOW = "2026-12-13T12:00:00.000Z";

let work: string;

interface Run { code: number; out: string; err: string }
function cap(args: string[], opts: { cwd?: string; env?: Record<string, string>; offline?: boolean } = {}): Run {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", NO_COLOR: "1", CAP_NOW: NOW, ...opts.env };
  const nodeArgs = opts.offline === false ? [] : ["--import", BLOCK];
  const r = spawnSync(process.execPath, [...nodeArgs, CLI, ...args], { cwd: opts.cwd ?? work, env, encoding: "utf8" });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}
const json = (p: string) => JSON.parse(readFileSync(join(work, p), "utf8"));

beforeAll(() => {
  if (!existsSync(CLI)) throw new Error("CLI not built: run pnpm build");
  work = mkdtempSync(join(tmpdir(), "cap-e2e-"));
  for (const f of ["openapi-v1.yaml", "openapi-v2.yaml", "consumers", "keys"]) cpSync(join(EXAMPLE, f), join(work, f), { recursive: true });
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("cap CLI basics", () => {
  it("prints help and version", () => {
    const h = cap(["--help"]);
    expect(h.code).toBe(0);
    expect(h.out).toContain("Commands:");
    expect(cap(["--version"]).out.trim()).toBe("1.0.0");
    expect(cap(["diff", "--help"]).out).toContain("cap diff <old-spec> <new-spec>");
  });
  it("rejects unknown commands and options with exit 2", () => {
    expect(cap(["frobnicate"]).code).toBe(2);
    expect(cap(["diff", "--bogus", "a", "b"]).code).toBe(2);
  });
  it("emits no ANSI colour codes in CI", () => {
    const r = cap(["diff", "openapi-v1.yaml", "openapi-v2.yaml"], { env: { CI: "true" } });
    // eslint-disable-next-line no-control-regex
    expect(r.out).not.toMatch(/\u001b\[/);
  });
});

describe("provider workflow (offline)", () => {
  it("cap init creates config and refuses to overwrite", () => {
    const r = cap(["init", "--org-name", "Ledgerly Inc.", "--identity-uri", "https://ledgerly.example", "--org-id", "7d0c5e9a-1f3b-4c2a-9e51-0a6b2c4d8e10", "--api-name", "Payments Ledger API", "--base-url", "https://api.payments-ledger.example/v1"]);
    expect(r.code).toBe(0);
    expect(json(".cap/config.json").organization.display_name).toBe("Ledgerly Inc.");
    expect(cap(["init"]).code).toBe(2);
  });

  it("cap keygen writes a 0600 private key and a valid public key document", () => {
    const r = cap(["keygen"]);
    expect(r.code).toBe(0);
    expect(statSync(join(work, "keys/provider.key")).mode & 0o777).toBe(0o600);
    const doc = json("keys/cap-keys.json");
    expect(doc.schema_id).toBe("cap.keys.v1");
    expect(doc.keys[0].public_key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(readFileSync(join(work, "keys/cap-keys.json"), "utf8")).not.toContain("private_key");
    expect(cap(["keygen"]).code).toBe(2);
  });

  it("cap diff exits 1 on a breaking change and lists the changes", () => {
    const r = cap(["diff", "openapi-v1.yaml", "openapi-v2.yaml"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("BREAKING");
    expect(r.out).toContain("ENDPOINT_REMOVED");
    expect(r.out).toContain("7 breaking");
  });

  it("cap diff exits 0 for a non-breaking change", () => {
    const v1 = readFileSync(join(work, "openapi-v1.yaml"), "utf8");
    writeFileSync(join(work, "nb.yaml"), v1.replace("  /accounts:\n", "  /health:\n    get:\n      responses:\n        \"200\":\n          description: ok\n  /accounts:\n"));
    const r = cap(["diff", "openapi-v1.yaml", "nb.yaml"]);
    expect(r.out).toContain("NON-BREAKING");
    expect(r.code).toBe(0);
    expect(cap(["diff", "openapi-v1.yaml", "openapi-v1.yaml"]).out).toContain("NO CHANGE");
  });

  it("cap diff exits 1 for an indeterminate change unless policy allows it", () => {
    const v1 = readFileSync(join(work, "openapi-v1.yaml"), "utf8");
    writeFileSync(join(work, "ind.yaml"), v1.replace("operationId: listAccounts", "operationId: listAllAccounts"));
    expect(cap(["diff", "openapi-v1.yaml", "ind.yaml"]).code).toBe(1);
    expect(cap(["diff", "openapi-v1.yaml", "ind.yaml", "--fail-on", "breaking"]).code).toBe(0);
    expect(cap(["diff", "openapi-v1.yaml", "openapi-v2.yaml", "--fail-on", "none"]).code).toBe(0);
  });

  it("cap diff --format json is deterministic and gateable", () => {
    const a = cap(["diff", "openapi-v1.yaml", "openapi-v2.yaml", "--format", "json", "--output", "diff-a.json"]);
    cap(["diff", "openapi-v1.yaml", "openapi-v2.yaml", "--format", "json", "--output", "diff-b.json"]);
    expect(a.code).toBe(1);
    expect(readFileSync(join(work, "diff-a.json"), "utf8")).toBe(readFileSync(join(work, "diff-b.json"), "utf8"));
    expect(json("diff-a.json").summary.breaking_changes).toBe(7);
    expect(cap(["gate", "diff-a.json"]).code).toBe(1);
    expect(cap(["gate", "diff-a.json", "--fail-on", "indeterminate"]).code).toBe(0);
    expect(cap(["diff", "openapi-v1.yaml", "openapi-v2.yaml", "--format", "markdown"]).out).toContain("| breaking | `ENDPOINT_REMOVED`");
  });

  it("cap release signs a first release (indeterminate baseline) and a subsequent release", () => {
    const first = cap(["release", "--spec", "openapi-v1.yaml", "--out", "rel/v1"]);
    expect(first.code).toBe(0);
    expect(json("rel/v1/compatibility.diff.cap.json").classification).toBe("indeterminate");
    const second = cap(["release", "--spec", "openapi-v2.yaml", "--previous", "openapi-v1.yaml", "--previous-manifest", "rel/v1/release.manifest.cap.json", "--out", "rel/v2"]);
    expect(second.code).toBe(0);
    const m2 = json("rel/v2/release.manifest.cap.json");
    expect(m2.release.previous_release_id).toBe(json("rel/v1/release.manifest.cap.json").release_id);
    expect(json("rel/v2/compatibility.diff.cap.json").classification).toBe("breaking");
    for (const f of ["release.manifest.cap.json", "compatibility.diff.cap.json", "openapi.canonical.json", "release.bundle.cap.json"]) expect(existsSync(join(work, "rel/v2", f))).toBe(true);
    expect(cap(["inspect", "rel/v2/release.manifest.cap.json"]).out).toContain("Payments Ledger API 2.0.0");
    expect(cap(["inspect", "rel/v2/compatibility.diff.cap.json"]).out).toContain("BREAKING");
  });
});

describe("consumer workflow (offline)", () => {
  const consumer = ["--key", "keys/initech-billing.demo.key", "--org-id", "1f3a4b5c-6d7e-4f80-9192-a3b4c5d6e7f4", "--org-name", "Initech Billing", "--identity-uri", "https://initech-billing.example"];
  const verifyArgs = (receipt: string, keys = "keys/initech-billing.cap-keys.json") => ["verify", receipt, "--bundle", "rel/v2/release.bundle.cap.json", "--provider-keys", "keys/cap-keys.json", "--consumer-keys", keys];

  it("verified_replay attestation runs the suite and signs an accepted receipt", () => {
    const r = cap(["attest", "--bundle", "rel/v2/release.bundle.cap.json", "--provider-keys", "keys/cap-keys.json", ...consumer, "--suite", "consumers/initech-billing.suite.json", "--out", "replay.cap.json"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("VERIFIED_REPLAY");
    const receipt = json("replay.cap.json");
    expect(receipt.attestation_mode).toBe("verified_replay");
    expect(receipt.consumer_test_summary).toMatchObject({ result: "accepted", total_tests: 3, passed: 3, failed: 0 });
  });

  it("cap verify passes a valid receipt with exit 0", () => {
    const r = cap(verifyArgs("replay.cap.json"));
    expect(r.code).toBe(0);
    expect(r.out).toContain("OVERALL               VALID");
    const j = JSON.parse(cap([...verifyArgs("replay.cap.json"), "--format", "json"]).out);
    expect(j.labels).toEqual(expect.arrayContaining(["VERIFIED_REPLAY", "ACCEPTED", "BREAKING_DETECTED"]));
  });

  it("self_reported attestation is labelled honestly", () => {
    const r = cap(["attest", "--bundle", "rel/v2/release.bundle.cap.json", "--provider-keys", "keys/cap-keys.json", ...consumer, "--mode", "self_reported", "--suite", "consumers/initech-billing.suite.json", "--total", "10", "--passed", "10", "--failed", "0", "--out", "self.cap.json"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("SELF_REPORTED");
    expect(json("self.cap.json").consumer_test_summary.execution_started_at).toBeNull();
    const v = JSON.parse(cap([...verifyArgs("self.cap.json"), "--format", "json"]).out);
    expect(v.overall).toBe("VALID");
    expect(v.labels).toContain("SELF_REPORTED");
    expect(v.labels).not.toContain("VERIFIED_REPLAY");
  });

  it("a failing suite produces a signed rejection (exit 1) that still verifies cryptographically", () => {
    const r = cap(["attest", "--bundle", "rel/v2/release.bundle.cap.json", "--provider-keys", "keys/cap-keys.json", ...consumer, "--suite", "consumers/umbrella-marketplace.suite.json", "--out", "rejected.cap.json"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("fee_amount");
    expect(json("rejected.cap.json").consumer_test_summary.result).toBe("rejected");
    const v = cap(verifyArgs("rejected.cap.json"));
    expect(v.code).toBe(0);
    expect(v.out).toContain("REJECTED");
  });

  it("rejects a tampered receipt with exit 3", () => {
    const t = json("replay.cap.json");
    t.consumer_test_summary.passed = 2;
    t.consumer_test_summary.failed = 1;
    t.consumer_test_summary.result = "rejected";
    writeFileSync(join(work, "tampered.cap.json"), JSON.stringify(t));
    const r = cap(verifyArgs("tampered.cap.json"));
    expect(r.code).toBe(3);
    expect(r.out).toContain("INVALID");
  });

  it("rejects a 1-byte tamper of the serialized receipt with exit 3", () => {
    const text = readFileSync(join(work, "replay.cap.json"), "utf8");
    writeFileSync(join(work, "byte.cap.json"), text.replace("Initech Billing", "Initech Billinh"));
    expect(cap(verifyArgs("byte.cap.json")).code).toBe(3);
  });

  it("rejects the wrong consumer key with exit 3", () => {
    expect(cap(verifyArgs("replay.cap.json", "keys/acme-checkout.cap-keys.json")).code).toBe(3);
  });

  it("rejects an expired receipt with exit 3", () => {
    cap(["attest", "--bundle", "rel/v2/release.bundle.cap.json", "--provider-keys", "keys/cap-keys.json", ...consumer, "--suite", "consumers/initech-billing.suite.json", "--expires-in-days", "1", "--out", "short.cap.json"], { env: { CAP_NOW: "2026-12-10T00:00:00.000Z" } });
    const r = cap(verifyArgs("short.cap.json"));
    expect(r.code).toBe(3);
    expect(r.out).toContain("EXPIRED");
  });

  it("rejects receipts signed by a key revoked before signing", () => {
    const doc = json("keys/initech-billing.cap-keys.json");
    doc.keys[0].status = "revoked";
    doc.keys[0].revoked_at = "2026-12-01T00:00:00.000Z";
    writeFileSync(join(work, "revoked-keys.json"), JSON.stringify(doc));
    const r = cap(verifyArgs("replay.cap.json", "revoked-keys.json"));
    expect(r.code).toBe(3);
    expect(r.out).toContain("revoked");
  });

  it("refuses to attest to a release whose provider signature does not verify", () => {
    const b = json("rel/v2/release.bundle.cap.json");
    b.manifest.api_identity.name = "Forged API";
    writeFileSync(join(work, "forged.bundle.json"), JSON.stringify(b));
    const r = cap(["attest", "--bundle", "forged.bundle.json", "--provider-keys", "keys/cap-keys.json", ...consumer, "--suite", "consumers/initech-billing.suite.json", "--out", "x.cap.json"]);
    expect(r.code).toBe(3);
  });

  it("reports malformed artifacts and missing files with exit 2", () => {
    writeFileSync(join(work, "dup.json"), '{"schema_id":"cap.receipt.v1","schema_id":"x"}');
    expect(cap(["verify", "dup.json"]).code).toBe(2);
    expect(cap(["inspect", "dup.json"]).err).toContain("Duplicate");
    expect(cap(["verify", "missing.json"]).code).toBe(2);
    expect(cap(["attest", "--bundle", "rel/v2/release.bundle.cap.json", ...consumer]).code).toBe(2);
  });

  it("encrypts keys with CAP_KEY_PASSPHRASE and rejects a wrong passphrase", () => {
    const enc = cap(["keygen", "--out", "keys/enc.key", "--keys-out", "keys/enc.json", "--key-id", "enc-1"], { env: { CAP_KEY_PASSPHRASE: "correct horse battery staple" } });
    expect(enc.code).toBe(0);
    expect(readFileSync(join(work, "keys/enc.key"), "utf8")).not.toContain('"private_key"');
    const wrong = cap(["release", "--spec", "openapi-v1.yaml", "--key", "keys/enc.key", "--out", "rel/enc"], { env: { CAP_KEY_PASSPHRASE: "wrong" } });
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain("wrong passphrase");
    const right = cap(["release", "--spec", "openapi-v1.yaml", "--key", "keys/enc.key", "--out", "rel/enc"], { env: { CAP_KEY_PASSPHRASE: "correct horse battery staple" } });
    expect(right.code).toBe(0);
  });

  it("works with outbound network access blocked (offline guarantee)", () => {
    const probe = spawnSync(process.execPath, ["--import", BLOCK, "-e", "fetch('https://example.com').catch(e=>{console.log(e.message)})"], { encoding: "utf8" });
    expect(probe.stdout + probe.stderr).toContain("NETWORK_ACCESS_BLOCKED");
    // Every test above already ran with the network blocked; re-run the full chain explicitly.
    expect(cap(["diff", "openapi-v1.yaml", "openapi-v2.yaml", "--fail-on", "none"]).code).toBe(0);
    expect(cap(verifyArgs("replay.cap.json")).code).toBe(0);
  });
});

describe("committed Payments Ledger demo evidence", () => {
  const v = (receipt: string, consumer: string) => cap(["verify", join(EXAMPLE, "receipts", receipt), "--bundle", join(EXAMPLE, "releases/v2/release.bundle.cap.json"), "--provider-keys", join(EXAMPLE, "keys/ledgerly.cap-keys.json"), "--consumer-keys", join(EXAMPLE, "keys", consumer + ".cap-keys.json")]);
  it.each([
    ["northwind-treasury.receipt.cap.json", "northwind-treasury", 0, "VERIFIED_REPLAY"],
    ["acme-checkout.receipt.cap.json", "acme-checkout", 0, "VERIFIED_REPLAY"],
    ["globex-payroll.receipt.cap.json", "globex-payroll", 0, "SELF_REPORTED"],
    ["initech-billing.receipt.cap.json", "initech-billing", 0, "VERIFIED_REPLAY"],
    ["umbrella-marketplace.rejected.receipt.cap.json", "umbrella-marketplace", 0, "VERIFIED_REPLAY"],
    ["expired.receipt.cap.json", "northwind-treasury", 3, "SELF_REPORTED"]
  ])("%s verifies with exit %s", (receipt, consumer, code, mode) => {
    const r = v(receipt, consumer);
    expect(r.code).toBe(code);
    expect(r.out).toContain(mode);
  });
});
