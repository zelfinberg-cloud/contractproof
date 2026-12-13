import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  artifactSha256,
  CAP_VERSION,
  createSignedReceipt,
  openApiFromValue,
  outcomeFromTotals,
  RUNNER_NAME,
  sha256Canonical,
  validateReceipt,
  verifyArtifactSignature,
  type AttestationMode,
  type OrgIdentity,
  type TestResult
} from "@contractproof/cap-spec";
import { loadConfig } from "../config/config.js";
import { CliError, EXIT } from "../errors.js";
import { nowIso, readJson, writeJson } from "../io.js";
import { loadKeyFile } from "../key-storage/keys.js";
import { c, print, printErr, table } from "../output/format.js";
import { runReplay, validateSuite } from "../replay/runner.js";
import { loadKeyDoc, loadRelease } from "./bundle.js";

export const help = `cap attest --bundle <release.bundle.cap.json> --key <consumer.key> [options]

Sign a CAP-1 ConsumerAcceptanceReceipt for an exact provider release. Execution happens locally.

Modes:
  --mode verified_replay   The official runner replays --suite against the release (default)
  --mode self_reported     You declare results with --result/--total/--passed/--failed/--skipped

Options:
  --bundle <path>              Release bundle (or --manifest + --diff)
  --manifest <path>            release.manifest.cap.json
  --diff <path>                compatibility.diff.cap.json
  --openapi <path>             Canonical OpenAPI document (required with --manifest for verified_replay)
  --provider-keys <path>       Trusted provider cap-keys.json (default: keys embedded in the bundle)
  --key <path>                 Consumer private key file
  --org-id <uuid>              Consumer organisation id (default: from .cap/config.json)
  --org-name <name>            Consumer organisation display name
  --identity-uri <uri>         Consumer identity URI
  --suite <path>               cap.consumer-suite.v1 replay suite
  --test-bundle-sha256 <hex>   Test bundle hash for self_reported mode without --suite
  --result <r>                 accepted | rejected | inconclusive (self_reported)
  --total/--passed/--failed/--skipped <n>   Test counts (self_reported)
  --expires-in-days <n>        Receipt lifetime (default: 365; 0 = no expiry)
  --receipt-id <uuid>          Explicit receipt id (default: random UUID)
  --out <path>                 Output path (default: acceptance.receipt.cap.json)`;

const int = (v: string | undefined, name: string): number => {
  if (v === undefined) throw new CliError("--" + name + " is required in self_reported mode.");
  if (!/^\d+$/.test(v)) throw new CliError("--" + name + " must be a non-negative integer.");
  return Number(v);
};

export async function run(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      bundle: { type: "string" }, manifest: { type: "string" }, diff: { type: "string" }, openapi: { type: "string" },
      "provider-keys": { type: "string" }, key: { type: "string" }, mode: { type: "string" },
      "org-id": { type: "string" }, "org-name": { type: "string" }, "identity-uri": { type: "string" },
      suite: { type: "string" }, "test-bundle-sha256": { type: "string" }, result: { type: "string" },
      total: { type: "string" }, passed: { type: "string" }, failed: { type: "string" }, skipped: { type: "string" },
      "expires-in-days": { type: "string" }, "receipt-id": { type: "string" }, out: { type: "string" }
    },
    strict: true
  });
  const mode = (values.mode ?? "verified_replay") as AttestationMode;
  if (mode !== "verified_replay" && mode !== "self_reported") throw new CliError("--mode must be verified_replay or self_reported.");
  const cfg = loadConfig();
  const keyPath = values.key ?? cfg?.signing.private_key_path;
  if (!keyPath) throw new CliError("--key is required.");
  const key = loadKeyFile(resolve(keyPath));
  const consumer: OrgIdentity | null = values["org-id"] && values["identity-uri"]
    ? { org_id: values["org-id"], display_name: values["org-name"] ?? values["identity-uri"], identity_uri: values["identity-uri"] }
    : cfg?.organization ?? null;
  if (!consumer) throw new CliError("Consumer identity required: --org-id, --org-name and --identity-uri (or .cap/config.json).");

  const release = loadRelease({ bundle: values.bundle, manifest: values.manifest, diff: values.diff });
  if (values.openapi) release.openapi = readJson(values.openapi, 20 * 1024 * 1024) as never;

  // Verify provider evidence before attesting to it.
  const providerKeys = values["provider-keys"] ? loadKeyDoc(values["provider-keys"]) : release.providerKeys;
  if (!providerKeys) throw new CliError("Provider keys required to verify the release (--provider-keys).");
  if (!values["provider-keys"]) printErr(c.yellow("note") + ": provider key taken from the bundle itself; pass --provider-keys with the key published at the provider's identity URI for independent trust.");
  const pk = providerKeys.keys.find((k) => k.key_id === release.manifest.signer_key_id);
  if (!pk) throw new CliError("Provider signing key " + release.manifest.signer_key_id + " not found in provider key document.");
  const mSig = await verifyArtifactSignature("release", release.manifest, pk.public_key);
  const dk = providerKeys.keys.find((k) => k.key_id === release.diff.signer_key_id);
  const dSig = dk ? await verifyArtifactSignature("diff", release.diff, dk.public_key) : { valid: false };
  const manifestSha = artifactSha256(release.manifest);
  if (!mSig.valid || !dSig.valid) throw new CliError("Provider signatures on the release do not verify; refusing to attest.", EXIT.UNVERIFIED);
  if (release.diff.provider_manifest_sha256 !== manifestSha) throw new CliError("Diff report does not reference this release manifest.", EXIT.UNVERIFIED);
  const diffSha = artifactSha256(release.diff);

  let totals: { total: number; passed: number; failed: number; skipped: number };
  let result: TestResult;
  let testBundleSha256: string;
  let started: string | null = null;
  let finished: string | null = null;

  if (mode === "verified_replay") {
    if (!values.suite) throw new CliError("--suite is required for verified_replay.");
    if (!release.openapi) throw new CliError("The release OpenAPI document is required (use a bundle or --openapi).");
    const parsed = openApiFromValue(release.openapi);
    if (parsed.documentSha256 !== release.manifest.openapi.document_sha256) {
      throw new CliError("OpenAPI document does not match the manifest's document_sha256.", EXIT.UNVERIFIED);
    }
    const suite = validateSuite(readJson(values.suite));
    started = nowIso();
    const report = runReplay(parsed.document, suite);
    finished = nowIso();
    totals = { total: report.total, passed: report.passed, failed: report.failed, skipped: report.skipped };
    result = outcomeFromTotals(totals);
    testBundleSha256 = report.suite_sha256;
    print(c.bold("CAP-1 VERIFIED REPLAY") + "  " + suite.name);
    print(table(report.cases.map((r) => [r.status === "passed" ? c.green("PASS") : c.red("FAIL"), r.id, r.operation, r.failures.join(" ")]), ["STATUS", "CASE", "OPERATION", "DETAIL"]));
    print("");
  } else {
    totals = { total: int(values.total, "total"), passed: int(values.passed, "passed"), failed: int(values.failed, "failed"), skipped: int(values.skipped ?? "0", "skipped") };
    result = (values.result ?? outcomeFromTotals(totals)) as TestResult;
    if (!["accepted", "rejected", "inconclusive"].includes(result)) throw new CliError("--result must be accepted, rejected or inconclusive.");
    if (values.suite) testBundleSha256 = sha256Canonical(validateSuite(readJson(values.suite)) as never);
    else if (values["test-bundle-sha256"] && /^[a-f0-9]{64}$/.test(values["test-bundle-sha256"])) testBundleSha256 = values["test-bundle-sha256"];
    else throw new CliError("self_reported mode needs --suite or --test-bundle-sha256 (64 lowercase hex).");
  }

  const issuedAt = nowIso();
  const days = values["expires-in-days"] === undefined ? 365 : int(values["expires-in-days"], "expires-in-days");
  const expiresAt = days === 0 ? null : new Date(Date.parse(issuedAt) + days * 86_400_000).toISOString();
  const runtimeDigest = sha256Canonical({ runner: RUNNER_NAME, version: CAP_VERSION, node: process.versions.node.split(".")[0] ?? "", platform: process.platform, arch: process.arch });
  let signed;
  try {
    signed = createSignedReceipt({
      receiptId: values["receipt-id"] ?? randomUUID(),
      providerManifestSha256: manifestSha,
      diffSha256: diffSha,
      consumer,
      attestationMode: mode,
      result,
      totals,
      testBundleSha256,
      runtimeDigest,
      executionStartedAt: started,
      executionFinishedAt: finished,
      signerKeyId: key.keyId,
      issuedAt,
      expiresAt
    }, key.privateKey);
  } catch (e) {
    throw new CliError("Cannot sign receipt: " + (e as Error).message);
  }
  const v = validateReceipt(signed.receipt);
  if (!v.valid) throw new CliError("Receipt violates CAP-1 invariants: " + v.errors.map((e) => e.path + " " + e.message).join("; "));
  const out = values.out ?? "acceptance.receipt.cap.json";
  writeJson(out, signed.receipt);
  const resLabel = result === "accepted" ? c.green("ACCEPTED") : result === "rejected" ? c.red("REJECTED") : c.yellow("INCONCLUSIVE");
  print(c.green("✔") + " Signed receipt " + c.bold(signed.receipt.receipt_id));
  print("  Attestation   " + (mode === "verified_replay" ? c.green("VERIFIED_REPLAY") : c.blue("SELF_REPORTED")));
  print("  Result        " + resLabel + " (" + totals.passed + "/" + totals.total + " passed, " + totals.failed + " failed, " + totals.skipped + " skipped)");
  print("  Receipt hash  " + signed.sha256);
  print("  Written to    " + out);
  return result === "accepted" ? EXIT.OK : EXIT.POLICY;
}
