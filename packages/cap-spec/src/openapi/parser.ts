import { isAlias, isCollection, isScalar, parseDocument, visit } from "yaml";
import { assertJsonValue, OPENAPI_JSON_LIMITS, parseStrictJson, type JsonValue } from "../canonicalization/jcs.js";
import { sha256Canonical } from "../canonicalization/hash.js";
import { CapError } from "../errors.js";
import type { ReleaseManifest } from "../types.js";

export type OpenApiSpecVersion = ReleaseManifest["openapi"]["spec_version"];
export const SUPPORTED_OPENAPI_VERSIONS: readonly OpenApiSpecVersion[] = ["3.0.0", "3.0.1", "3.0.2", "3.0.3", "3.0.4", "3.1.0", "3.1.1", "3.1.2"];

export type OpenApiDocument = { [key: string]: JsonValue };

export interface ParsedOpenApi {
  document: OpenApiDocument;
  specVersion: OpenApiSpecVersion;
  dialect: "3.0" | "3.1";
  format: "json" | "yaml";
  /** SHA-256 of the RFC 8785 canonical JSON form of the parsed document. */
  documentSha256: string;
}

const CORE_TAGS = new Set([
  "tag:yaml.org,2002:str",
  "tag:yaml.org,2002:int",
  "tag:yaml.org,2002:float",
  "tag:yaml.org,2002:bool",
  "tag:yaml.org,2002:null",
  "tag:yaml.org,2002:map",
  "tag:yaml.org,2002:seq"
]);

/**
 * Strict YAML policy: YAML 1.2 core schema, no aliases/anchors, no custom tags, no duplicate keys,
 * no warnings tolerated. The result is the JSON data model.
 */
export function parseYamlStrict(text: string): JsonValue {
  const doc = parseDocument(text, { uniqueKeys: true, schema: "core", strict: true, prettyErrors: false, version: "1.2" });
  if (doc.errors.length) throw new CapError("MALFORMED_YAML", doc.errors[0]!.message);
  if (doc.warnings.length) throw new CapError("MALFORMED_YAML", doc.warnings[0]!.message);
  visit(doc, (_key, node) => {
    if (isAlias(node)) throw new CapError("YAML_ALIAS_REJECTED", "YAML aliases are not permitted in CAP-1 inputs.");
    if ((isScalar(node) || isCollection(node)) && node.tag && !CORE_TAGS.has(node.tag)) {
      throw new CapError("YAML_TAG_REJECTED", `Custom YAML tag "${node.tag}" is not permitted.`);
    }
    if ((isScalar(node) || isCollection(node)) && node.anchor) {
      throw new CapError("YAML_ALIAS_REJECTED", "YAML anchors are not permitted in CAP-1 inputs.");
    }
  });
  const value = doc.toJS({ maxAliasCount: 0 }) as unknown;
  assertJsonValue(value, OPENAPI_JSON_LIMITS.maxDepth);
  return value;
}

export function detectFormat(text: string): "json" | "yaml" {
  const t = text.replace(/^\uFEFF/, "").trimStart();
  return t.startsWith("{") ? "json" : "yaml";
}

/** Parses an OpenAPI 3.0.x / 3.1.x document from JSON or YAML text. Performs no network access. */
export function parseOpenApi(text: string, format?: "json" | "yaml"): ParsedOpenApi {
  const fmt = format ?? detectFormat(text);
  if (new TextEncoder().encode(text).length > OPENAPI_JSON_LIMITS.maxBytes) {
    throw new CapError("OPENAPI_TOO_LARGE", "OpenAPI document exceeds the 20 MB limit.");
  }
  const value = fmt === "json" ? parseStrictJson(text, OPENAPI_JSON_LIMITS) : parseYamlStrict(text);
  return fromValue(value, fmt);
}

export function fromValue(value: unknown, format: "json" | "yaml" = "json"): ParsedOpenApi {
  assertJsonValue(value, OPENAPI_JSON_LIMITS.maxDepth);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new CapError("INVALID_OPENAPI", "OpenAPI document must be an object.");
  }
  const doc = value as OpenApiDocument;
  const v = doc.openapi;
  if (typeof v !== "string") {
    throw new CapError("INVALID_OPENAPI", doc.swagger ? "Swagger 2.0 is not supported; CAP-1 requires OpenAPI 3.0.x or 3.1.x." : "Missing 'openapi' version field.");
  }
  if (!(SUPPORTED_OPENAPI_VERSIONS as readonly string[]).includes(v)) {
    throw new CapError("UNSUPPORTED_OPENAPI_VERSION", `OpenAPI version "${v}" is not supported.`);
  }
  if (doc.paths !== undefined && (typeof doc.paths !== "object" || doc.paths === null || Array.isArray(doc.paths))) {
    throw new CapError("INVALID_OPENAPI", "'paths' must be an object.");
  }
  if (!doc.info || typeof doc.info !== "object") throw new CapError("INVALID_OPENAPI", "Missing 'info' object.");
  return {
    document: doc,
    specVersion: v as OpenApiSpecVersion,
    dialect: v.startsWith("3.0") ? "3.0" : "3.1",
    format,
    documentSha256: sha256Canonical(doc)
  };
}
