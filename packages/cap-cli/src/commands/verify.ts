import { parseArgs } from "node:util";
import { verifyBundle, type KeyInput } from "@contractproof/cap-spec";
import { CliError, EXIT } from "../errors.js";
import { nowIso, readJson } from "../io.js";
import { c, print, statusLabel, table } from "../output/format.js";
import { loadKeyDoc, loadRelease } from "./bundle.js";

export const help = `cap verify <receipt.cap.json> [options]

Offline CAP-1 verification (spec section 2.9). Exit 0 = VALID, 3 = INVALID.

Options:
  --bundle <path>            Release bundle (provides manifest, diff and provider keys)
  --manifest <path>          release.manifest.cap.json
  --diff <path>              compatibility.diff.cap.json
  --consumer-keys <path>     Trusted consumer cap-keys.json
  --consumer-public-key <k>  Raw consumer public key (authenticity not established)
  --provider-keys <path>     Trusted provider cap-keys.json (default: bundle keys)
  --now <rfc3339>            Trusted current time (default: CAP_NOW or system clock)
  --receipt-only             Skip manifest/diff checks (inspection mode)
  --format <text|json>       Output format (default: text)`;

export async function run(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      bundle: { type: "string" }, manifest: { type: "string" }, diff: { type: "string" },
      "consumer-keys": { type: "string" }, "consumer-public-key": { type: "string" }, "provider-keys": { type: "string" },
      now: { type: "string" }, "receipt-only": { type: "boolean" }, format: { type: "string" }
    },
    strict: true
  });
  if (positionals.length !== 1) throw new CliError("Usage: cap verify <receipt.cap.json>");
  const receipt = readJson(positionals[0]!);
  const now = values.now ?? nowIso();
  if (Number.isNaN(Date.parse(now))) throw new CliError("--now must be an RFC 3339 timestamp.");

  let manifest: unknown;
  let diff: unknown;
  let providerKeys: KeyInput | undefined;
  if (!values["receipt-only"]) {
    if (values.bundle) {
      const r = loadRelease({ bundle: values.bundle });
      manifest = r.manifest;
      diff = r.diff;
      providerKeys = r.providerKeys;
    } else {
      if (values.manifest) manifest = readJson(values.manifest);
      if (values.diff) diff = readJson(values.diff);
    }
  }
  if (values["provider-keys"]) providerKeys = loadKeyDoc(values["provider-keys"]);
  let consumerKeys: KeyInput | undefined;
  if (values["consumer-keys"]) consumerKeys = loadKeyDoc(values["consumer-keys"]);
  else if (values["consumer-public-key"]) consumerKeys = { public_key: values["consumer-public-key"] };

  const result = await verifyBundle({
    receipt,
    ...(manifest !== undefined ? { manifest } : {}),
    ...(diff !== undefined ? { diff } : {}),
    ...(consumerKeys ? { consumerKeys } : {}),
    ...(providerKeys ? { providerKeys } : {}),
    now,
    requireArtifacts: !values["receipt-only"],
    engine: "auto"
  });

  if (values.format === "json") {
    print(JSON.stringify(result, null, 2));
  } else if (!values.format || values.format === "text") {
    print(c.bold("CAP-1 VERIFICATION"));
    print(table(result.checks.map((ch) => [ch.label, statusLabel(ch.status), ch.status === "PASS" ? c.dim(ch.detail.length > 72 ? ch.detail.slice(0, 69) + "..." : ch.detail) : ch.detail])));
    print("");
    print("Attestation mode      " + (result.attestation_mode === "verified_replay" ? c.green("VERIFIED_REPLAY") : result.attestation_mode === "self_reported" ? c.blue("SELF_REPORTED") : "UNKNOWN"));
    print("Test result           " + (result.test_result ?? "unknown").toUpperCase());
    print("Expiry                " + result.expiry);
    print("Receipt SHA-256       " + (result.receipt_sha256 ?? "n/a"));
    print("OVERALL               " + statusLabel(result.overall));
  } else {
    throw new CliError("--format must be text or json.");
  }
  return result.overall === "VALID" ? EXIT.OK : EXIT.UNVERIFIED;
}
