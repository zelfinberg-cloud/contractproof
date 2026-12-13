import { validateDiff, validateKeyDocument, validateRelease, type CompatibilityDiffReport, type KeyDocument, type OpenApiDocument, type ReleaseManifest } from "@contractproof/cap-spec";
import { CliError } from "../errors.js";
import { readJson } from "../io.js";

export interface LoadedBundle {
  manifest: ReleaseManifest;
  diff: CompatibilityDiffReport;
  openapi?: OpenApiDocument;
  providerKeys?: KeyDocument;
}

/** Loads a release either from a cap.bundle.v1 file or from separate manifest/diff files. */
export function loadRelease(opts: { bundle?: string | undefined; manifest?: string | undefined; diff?: string | undefined }): LoadedBundle {
  let manifest: unknown;
  let diff: unknown;
  let openapi: unknown;
  let providerKeys: unknown;
  if (opts.bundle) {
    const b = readJson(opts.bundle, 25 * 1024 * 1024) as Record<string, unknown>;
    if (b.schema_id !== "cap.bundle.v1") throw new CliError(opts.bundle + " is not a cap.bundle.v1 release bundle.");
    ({ manifest, diff } = b);
    openapi = b.openapi_canonical;
    providerKeys = b.provider_keys;
  } else {
    if (!opts.manifest || !opts.diff) throw new CliError("Provide --bundle, or both --manifest and --diff.");
    manifest = readJson(opts.manifest);
    diff = readJson(opts.diff);
  }
  const mv = validateRelease(manifest);
  if (!mv.valid) throw new CliError("Invalid release manifest: " + mv.errors.map((e) => e.path + " " + e.message).join("; "));
  const dv = validateDiff(diff);
  if (!dv.valid) throw new CliError("Invalid diff report: " + dv.errors.map((e) => e.path + " " + e.message).join("; "));
  const out: LoadedBundle = { manifest: mv.value!, diff: dv.value! };
  if (openapi && typeof openapi === "object") out.openapi = openapi as OpenApiDocument;
  if (providerKeys) {
    const kv = validateKeyDocument(providerKeys);
    if (!kv.valid) throw new CliError("Invalid provider key document in bundle.");
    out.providerKeys = kv.value!;
  }
  return out;
}

export function loadKeyDoc(path: string): KeyDocument {
  const v = validateKeyDocument(readJson(path));
  if (!v.valid) throw new CliError("Invalid key document " + path + ": " + v.errors.map((e) => e.path + " " + e.message).join("; "));
  return v.value!;
}
