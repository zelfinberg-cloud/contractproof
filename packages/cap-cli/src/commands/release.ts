import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  artifactSha256,
  createSignedDiff,
  createSignedRelease,
  parseOpenApi,
  sha256Hex,
  validateRelease,
  type ReleaseManifest
} from "@contractproof/cap-spec";
import { loadConfig } from "../config/config.js";
import { CliError, EXIT } from "../errors.js";
import { nowIso, readJson, readText, writeJson } from "../io.js";
import { keyDocument, loadKeyFile } from "../key-storage/keys.js";
import { c, print } from "../output/format.js";
import { renderText } from "./diff.js";

export const help = `cap release --spec <openapi> [options]

Create a signed CAP-1 ReleaseManifest and CompatibilityDiffReport plus a portable release bundle.

Options:
  --spec <path>                 Candidate OpenAPI document (JSON or YAML)
  --previous <path>             Previous OpenAPI document (omit for a first release)
  --previous-manifest <path>    Previous release.manifest.cap.json (links release history)
  --version <version>           Release version (default: info.version of the spec)
  --environment <env>           development | staging | production (default: from config)
  --key <path>                  Provider private key (default: from config)
  --out <dir>                   Output directory (default: .cap/artifacts)
  --release-id <uuid>           Explicit release id (default: random UUID)
  --diff-id <uuid>              Explicit diff id (default: random UUID)
  --source-commit <sha>         Source commit recorded in the manifest`;

export function run(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      spec: { type: "string" },
      previous: { type: "string" },
      "previous-manifest": { type: "string" },
      version: { type: "string" },
      environment: { type: "string" },
      key: { type: "string" },
      out: { type: "string" },
      "release-id": { type: "string" },
      "diff-id": { type: "string" },
      "source-commit": { type: "string" }
    },
    strict: true
  });
  if (!values.spec) throw new CliError("--spec is required.");
  const cfg = loadConfig();
  if (!cfg) throw new CliError("No .cap/config.json found. Run 'cap init' first.");
  if (!cfg.api) throw new CliError(".cap/config.json has no api section.");
  const key = loadKeyFile(resolve(values.key ?? cfg.signing.private_key_path));
  const specText = readText(values.spec);
  const parse = (text: string, label: string) => {
    try { return parseOpenApi(text); } catch (e) { throw new CliError("Cannot parse " + label + ": " + (e as Error).message); }
  };
  const spec = parse(specText, values.spec);
  const prev = values.previous ? parse(readText(values.previous), values.previous) : null;
  let previousManifest: ReleaseManifest | null = null;
  if (values["previous-manifest"]) {
    const v = validateRelease(readJson(values["previous-manifest"]));
    if (!v.valid) throw new CliError("Previous manifest is invalid: " + v.errors.map((e) => e.path + " " + e.message).join("; "));
    previousManifest = v.value!;
  }
  const env = values.environment ?? cfg.environment;
  if (!["development", "staging", "production"].includes(env)) throw new CliError("--environment must be development, staging or production.");
  const info = spec.document.info as { version?: unknown };
  const version = values.version ?? (typeof info.version === "string" ? info.version : "");
  if (!version) throw new CliError("--version is required when info.version is missing.");
  const createdAt = nowIso();
  const rawBytes = readFileSync(resolve(values.spec));
  const { manifest, sha256: manifestSha } = createSignedRelease({
    releaseId: values["release-id"] ?? randomUUID(),
    provider: cfg.organization,
    api: cfg.api,
    version,
    environment: env as ReleaseManifest["release"]["environment"],
    previousReleaseId: previousManifest?.release_id ?? null,
    ...(values["source-commit"] ? { sourceCommit: values["source-commit"] } : {}),
    spec,
    artifacts: [{ name: "openapi.source." + spec.format, media_type: spec.format === "json" ? "application/json" : "application/yaml", sha256: sha256Hex(rawBytes) }],
    createdAt,
    signerKeyId: key.keyId
  }, key.privateKey);
  const v = validateRelease(manifest);
  if (!v.valid) throw new CliError("Generated manifest is invalid: " + v.errors.map((e) => e.path + " " + e.message).join("; "));
  const previousManifestSha = previousManifest ? artifactSha256(previousManifest) : null;
  const { diff, sha256: diffSha } = createSignedDiff({
    diffId: values["diff-id"] ?? randomUUID(),
    providerManifestSha256: manifestSha,
    previousManifestSha256: previousManifestSha,
    oldSpec: prev,
    newSpec: spec,
    createdAt,
    signerKeyId: key.keyId
  }, key.privateKey);
  const out = resolve(values.out ?? join(".cap", "artifacts"));
  const providerKeys = keyDocument(cfg.organization, key.keyId, key.publicKey, createdAt);
  writeJson(join(out, "release.manifest.cap.json"), manifest);
  writeJson(join(out, "compatibility.diff.cap.json"), diff);
  writeJson(join(out, "openapi.canonical.json"), spec.document);
  writeJson(join(out, "release.bundle.cap.json"), {
    schema_id: "cap.bundle.v1",
    manifest,
    diff,
    openapi_canonical: spec.document,
    provider_keys: providerKeys
  });
  print(renderText({ classification: diff.classification, summary: diff.summary, changes: diff.changes }, "CAP-1 RELEASE " + manifest.api_identity.name + " " + version));
  print("");
  print(c.green("✔") + " Signed release " + c.bold(manifest.release_id) + " with " + key.keyId);
  print("  Manifest SHA-256  " + manifestSha);
  print("  Diff SHA-256      " + diffSha);
  print("  OpenAPI SHA-256   " + spec.documentSha256);
  print("  Artifacts         " + out);
  return EXIT.OK;
}
