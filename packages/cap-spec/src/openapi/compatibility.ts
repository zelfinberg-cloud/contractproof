import type { JsonValue } from "../canonicalization/jcs.js";
import { sha256Canonical } from "../canonicalization/hash.js";
import { deterministicUuid } from "../canonicalization/hash.js";
import { CapError } from "../errors.js";
import type { ChangeCategory, DiffChange, DiffClassification } from "../types.js";
import type { ParsedOpenApi } from "./parser.js";
import { deref, escapePointer, isObject, type JsonObject } from "./resolver.js";
import { compareSchema, semanticHash, type CompareContext, type RawChange } from "./schema-compare.js";

export const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

export interface CompatibilityResult {
  classification: DiffClassification;
  summary: { total_changes: number; breaking_changes: number; non_breaking_changes: number; indeterminate_changes: number };
  changes: DiffChange[];
}

interface Operation {
  method: string;
  path: string;
  /** Path with parameter names erased, e.g. /accounts/{} */
  key: string;
  pathParamNames: string[];
  op: JsonObject;
  pathItem: JsonObject;
}

const normalizePath = (p: string) => p.replace(/\{[^}]*\}/g, "{}");
const pathParams = (p: string) => [...p.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!);

function ptr(...segments: Array<string>): string {
  return "#/" + segments.map(escapePointer).join("/");
}

function operations(doc: JsonObject): Map<string, Operation> {
  const out = new Map<string, Operation>();
  const paths = isObject(doc.paths) ? doc.paths : {};
  for (const path of Object.keys(paths).sort()) {
    let item: JsonObject;
    try {
      const r = deref(doc, paths[path]);
      item = isObject(r.value) ? r.value : {};
    } catch {
      item = {};
    }
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isObject(op)) continue;
      const key = method.toUpperCase() + " " + normalizePath(path);
      out.set(key, { method, path, key, pathParamNames: pathParams(path), op, pathItem: item });
    }
  }
  return out;
}

interface Param {
  name: string;
  in: string;
  required: boolean;
  schema: JsonValue | undefined;
  contentKeys: string[] | null;
  style: string;
  explode: boolean;
  allowReserved: boolean;
  deprecated: boolean;
}

function collectParams(doc: JsonObject, o: Operation, rename: Map<string, string>): Map<string, Param> {
  const out = new Map<string, Param>();
  const add = (list: JsonValue | undefined) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const p = deref(doc, raw).value;
      if (!isObject(p) || typeof p.name !== "string" || typeof p.in !== "string") continue;
      let name = p.in === "header" ? p.name.toLowerCase() : p.name;
      if (p.in === "path" && rename.has(name)) name = rename.get(name)!;
      const style = typeof p.style === "string" ? p.style : p.in === "query" || p.in === "cookie" ? "form" : "simple";
      const explode = typeof p.explode === "boolean" ? p.explode : style === "form";
      let schema: JsonValue | undefined = p.schema;
      let contentKeys: string[] | null = null;
      if (isObject(p.content)) {
        contentKeys = Object.keys(p.content).sort();
        const first = p.content[contentKeys[0] ?? ""];
        schema = isObject(first) ? first.schema : undefined;
      }
      out.set(p.in + ":" + name, {
        name,
        in: p.in,
        required: p.in === "path" ? true : p.required === true,
        schema,
        contentKeys,
        style,
        explode,
        allowReserved: p.allowReserved === true,
        deprecated: p.deprecated === true
      });
    }
  };
  add(o.pathItem.parameters);
  add(o.op.parameters);
  return out;
}

function securityAlternatives(doc: JsonObject, op: JsonObject): string[] {
  const sec = op.security !== undefined ? op.security : doc.security;
  if (!Array.isArray(sec)) return ["{}"];
  if (sec.length === 0) return ["{}"];
  return [...new Set(sec.filter(isObject).map((alt) => {
    const norm: Record<string, string[]> = {};
    for (const k of Object.keys(alt).sort()) {
      const scopes = alt[k];
      norm[k] = Array.isArray(scopes) ? scopes.filter((s): s is string => typeof s === "string").sort() : [];
    }
    return JSON.stringify(norm);
  }))].sort();
}

function describeAlt(alt: string): string {
  const o = JSON.parse(alt) as Record<string, string[]>;
  const names = Object.keys(o);
  if (!names.length) return "anonymous access";
  return names.map((n) => (o[n]!.length ? n + " [" + o[n]!.join(", ") + "]" : n)).join(" AND ");
}

function responseCodes(doc: JsonObject, op: JsonObject): Map<string, JsonObject> {
  const out = new Map<string, JsonObject>();
  if (!isObject(op.responses)) return out;
  for (const code of Object.keys(op.responses).sort()) {
    const r = deref(doc, op.responses[code]).value;
    out.set(code.toUpperCase(), isObject(r) ? r : {});
  }
  return out;
}

function isSuccess(code: string): boolean {
  return /^2/.test(code);
}

/**
 * Deterministic OpenAPI 3.0/3.1 compatibility analysis. Pure function: no I/O, no clock, no randomness.
 * Pass old = null for a first release without a baseline (classified as indeterminate).
 */
export function compareOpenApi(oldSpec: ParsedOpenApi | null, newSpec: ParsedOpenApi): CompatibilityResult {
  const raw: RawChange[] = [];
  const emit = (c: RawChange) => raw.push(c);
  if (!oldSpec) {
    emit({ category: "operation", severity: "indeterminate", path: "#", rule_id: "BASELINE_MISSING", description: "First release without a baseline: compatibility cannot be established." });
    return finalize(raw, true);
  }
  const oldDoc = oldSpec.document;
  const newDoc = newSpec.document;
  if (oldSpec.dialect !== newSpec.dialect) {
    emit({ category: "schema", severity: "indeterminate", path: "#/openapi", rule_id: "OPENAPI_DIALECT_CHANGED", description: `OpenAPI dialect changed from ${oldSpec.specVersion} to ${newSpec.specVersion}; 3.0 nullable and 3.1 JSON Schema null unions are not treated as equivalent.`, old_value: oldSpec.specVersion, new_value: newSpec.specVersion });
  }
  const ctx: CompareContext = { oldDoc, newDoc, oldDialect: oldSpec.dialect, newDialect: newSpec.dialect, emit, seen: new Set() };
  try {
    compareDocuments(ctx);
  } catch (e) {
    const code = e instanceof CapError ? e.code : "ANALYSIS_FAILED";
    emit({ category: "operation", severity: "indeterminate", path: "#", rule_id: "ANALYSIS_INCOMPLETE", description: `Analysis could not complete (${code}); compatibility is indeterminate.` });
  }
  return finalize(raw, false);
}

function compareDocuments(ctx: CompareContext): void {
  const { oldDoc, newDoc, emit } = ctx;
  const oldOps = operations(oldDoc);
  const newOps = operations(newDoc);
  const oldPaths = new Set([...oldOps.values()].map((o) => normalizePath(o.path)));
  const newPaths = new Set([...newOps.values()].map((o) => normalizePath(o.path)));

  for (const [key, o] of oldOps) {
    if (newOps.has(key)) continue;
    const np = normalizePath(o.path);
    if (!newPaths.has(np)) {
      emit({ category: "endpoint", severity: "breaking", path: ptr("paths", o.path, o.method), rule_id: "ENDPOINT_REMOVED", description: `Endpoint ${o.method.toUpperCase()} ${o.path} was removed.` });
    } else {
      emit({ category: "method", severity: "breaking", path: ptr("paths", o.path, o.method), rule_id: "METHOD_REMOVED", description: `HTTP method ${o.method.toUpperCase()} was removed from ${o.path}.` });
    }
  }
  for (const [key, n] of newOps) {
    if (oldOps.has(key)) continue;
    const np = normalizePath(n.path);
    if (!oldPaths.has(np)) {
      emit({ category: "endpoint", severity: "non_breaking", path: ptr("paths", n.path, n.method), rule_id: "ENDPOINT_ADDED", description: `Endpoint ${n.method.toUpperCase()} ${n.path} was added.` });
    } else {
      emit({ category: "method", severity: "non_breaking", path: ptr("paths", n.path, n.method), rule_id: "METHOD_ADDED", description: `HTTP method ${n.method.toUpperCase()} was added to ${n.path}.` });
    }
  }
  for (const [key, o] of oldOps) {
    const n = newOps.get(key);
    if (n) compareOperation(ctx, o, n);
  }

  // Security schemes
  const oss = isObject(oldDoc.components) && isObject(oldDoc.components.securitySchemes) ? oldDoc.components.securitySchemes : {};
  const nss = isObject(newDoc.components) && isObject(newDoc.components.securitySchemes) ? newDoc.components.securitySchemes : {};
  for (const name of [...new Set([...Object.keys(oss), ...Object.keys(nss)])].sort()) {
    const p = ptr("components", "securitySchemes", name);
    if (oss[name] !== undefined && nss[name] === undefined) {
      emit({ category: "security", severity: "breaking", path: p, rule_id: "SECURITY_SCHEME_REMOVED", description: `Security scheme "${name}" was removed.` });
    } else if (oss[name] !== undefined && nss[name] !== undefined && semanticHash(safeDeref(oldDoc, oss[name])) !== semanticHash(safeDeref(newDoc, nss[name]))) {
      emit({ category: "security", severity: "indeterminate", path: p, rule_id: "SECURITY_SCHEME_CHANGED", description: `Security scheme "${name}" definition changed.`, old_value: oss[name], new_value: nss[name] });
    }
  }

  // Servers
  const urls = (doc: JsonObject) => new Set(Array.isArray(doc.servers) ? doc.servers.filter(isObject).map((s) => String(s.url)) : []);
  const os = urls(oldDoc);
  const ns = urls(newDoc);
  for (const u of [...os].sort()) if (!ns.has(u)) emit({ category: "server", severity: "indeterminate", path: ptr("servers"), rule_id: "SERVER_REMOVED", description: `Server URL ${u} was removed; impact depends on consumer configuration.`, old_value: u });
  for (const u of [...ns].sort()) if (!os.has(u)) emit({ category: "server", severity: "non_breaking", path: ptr("servers"), rule_id: "SERVER_ADDED", description: `Server URL ${u} was added.`, new_value: u });

  if (semanticHash(oldDoc.webhooks) !== semanticHash(newDoc.webhooks)) {
    emit({ category: "operation", severity: "indeterminate", path: ptr("webhooks"), rule_id: "WEBHOOKS_CHANGED", description: "Webhooks changed; outbound webhook compatibility is outside the deterministic V1 ruleset." });
  }
  const docText = (d: JsonObject) => (isObject(d.info) ? semanticHashDocs(d.info) : "");
  if (docText(oldDoc) !== docText(newDoc) && semanticHash(oldDoc.info) === semanticHash(newDoc.info)) {
    emit({ category: "operation", severity: "non_breaking", path: ptr("info"), rule_id: "DOCUMENTATION_CHANGED", description: "API-level documentation changed." });
  }
}

function safeDeref(doc: JsonObject, v: JsonValue | undefined): JsonValue {
  try { return deref(doc, v).value; } catch { return v ?? null; }
}

function semanticHashDocs(v: JsonObject): string {
  return sha256Canonical({ title: v.title ?? null, description: v.description ?? null, summary: v.summary ?? null });
}

function compareOperation(ctx: CompareContext, o: Operation, n: Operation): void {
  const { oldDoc, newDoc, emit } = ctx;
  const base = ["paths", n.path, n.method];
  const opLabel = n.method.toUpperCase() + " " + n.path;

  // Map renamed path template parameters positionally (e.g. {id} -> {accountId}).
  const rename = new Map<string, string>();
  n.pathParamNames.forEach((nm, i) => {
    const old = o.pathParamNames[i];
    if (old !== undefined && old !== nm) rename.set(nm, old);
  });

  if (o.op.deprecated !== true && n.op.deprecated === true) {
    emit({ category: "operation", severity: "non_breaking", path: ptr(...base, "deprecated"), rule_id: "OPERATION_DEPRECATED", description: `${opLabel} is now deprecated.` });
  }
  if (o.op.operationId !== n.op.operationId) {
    emit({ category: "operation", severity: "indeterminate", path: ptr(...base, "operationId"), rule_id: "OPERATION_ID_CHANGED", description: `operationId changed from "${String(o.op.operationId ?? "unset")}" to "${String(n.op.operationId ?? "unset")}"; generated clients may break.`, old_value: o.op.operationId ?? null, new_value: n.op.operationId ?? null });
  }
  if ((o.op.summary ?? null) !== (n.op.summary ?? null) || (o.op.description ?? null) !== (n.op.description ?? null)) {
    emit({ category: "operation", severity: "non_breaking", path: ptr(...base), rule_id: "DOCUMENTATION_CHANGED", description: `Documentation of ${opLabel} changed.` });
  }
  for (const k of ["callbacks", "servers"] as const) {
    if (semanticHash(o.op[k]) !== semanticHash(n.op[k])) {
      emit({ category: "operation", severity: "indeterminate", path: ptr(...base, k), rule_id: k === "callbacks" ? "OPERATION_CALLBACKS_CHANGED" : "OPERATION_SERVERS_CHANGED", description: `Operation ${k} changed.` });
    }
  }

  // Parameters
  const op = collectParams(oldDoc, o, new Map());
  const np = collectParams(newDoc, n, rename);
  for (const k of [...new Set([...op.keys(), ...np.keys()])].sort()) {
    const a = op.get(k);
    const b = np.get(k);
    const loc = (b ?? a)!.in;
    const name = (b ?? a)!.name;
    const p = ptr(...base, "parameters", loc, name);
    if (a && !b) {
      emit(a.required
        ? { category: "parameter", severity: "indeterminate", path: p, rule_id: "REQUIRED_PARAMETER_REMOVED", description: `Required ${loc} parameter "${name}" was removed; clients still sending it may be rejected or ignored.` }
        : { category: "parameter", severity: "non_breaking", path: p, rule_id: "OPTIONAL_PARAMETER_REMOVED", description: `Optional ${loc} parameter "${name}" was removed.` });
      continue;
    }
    if (!a && b) {
      emit(b.required
        ? { category: "parameter", severity: "breaking", path: p, rule_id: "REQUIRED_PARAMETER_ADDED", description: `New required ${loc} parameter "${name}".` }
        : { category: "parameter", severity: "non_breaking", path: p, rule_id: "OPTIONAL_PARAMETER_ADDED", description: `New optional ${loc} parameter "${name}".` });
      continue;
    }
    if (!a || !b) continue;
    if (!a.required && b.required) emit({ category: "parameter", severity: "breaking", path: p, rule_id: "PARAMETER_BECAME_REQUIRED", description: `${loc} parameter "${name}" changed from optional to required.` });
    if (a.required && !b.required) emit({ category: "parameter", severity: "non_breaking", path: p, rule_id: "PARAMETER_BECAME_OPTIONAL", description: `${loc} parameter "${name}" changed from required to optional.` });
    if (a.style !== b.style || a.explode !== b.explode || a.allowReserved !== b.allowReserved) {
      emit({ category: "parameter", severity: "breaking", path: p, rule_id: "PARAMETER_SERIALIZATION_CHANGED", description: `Serialization of ${loc} parameter "${name}" changed (style/explode/allowReserved).`, old_value: { style: a.style, explode: a.explode, allowReserved: a.allowReserved }, new_value: { style: b.style, explode: b.explode, allowReserved: b.allowReserved } });
    }
    if (JSON.stringify(a.contentKeys) !== JSON.stringify(b.contentKeys)) {
      emit({ category: "parameter", severity: "indeterminate", path: p, rule_id: "PARAMETER_CONTENT_CHANGED", description: `Content serialization of ${loc} parameter "${name}" changed.` });
    }
    if (!a.deprecated && b.deprecated) emit({ category: "parameter", severity: "non_breaking", path: p, rule_id: "PARAMETER_DEPRECATED", description: `${loc} parameter "${name}" is now deprecated.` });
    compareSchema(ctx, a.schema, b.schema, p + "/schema", "request", "parameter");
  }

  // Request body
  const orb = o.op.requestBody !== undefined ? deref(oldDoc, o.op.requestBody).value : undefined;
  const nrb = n.op.requestBody !== undefined ? deref(newDoc, n.op.requestBody).value : undefined;
  const rbPath = ptr(...base, "requestBody");
  if (orb === undefined && isObject(nrb)) {
    emit(nrb.required === true
      ? { category: "request_body", severity: "breaking", path: rbPath, rule_id: "REQUEST_BODY_ADDED_REQUIRED", description: `${opLabel} now requires a request body.` }
      : { category: "request_body", severity: "non_breaking", path: rbPath, rule_id: "REQUEST_BODY_ADDED_OPTIONAL", description: `${opLabel} now accepts an optional request body.` });
  } else if (isObject(orb) && nrb === undefined) {
    emit({ category: "request_body", severity: "indeterminate", path: rbPath, rule_id: "REQUEST_BODY_REMOVED", description: `Request body of ${opLabel} was removed; clients still sending one may be rejected.` });
  } else if (isObject(orb) && isObject(nrb)) {
    if (orb.required !== true && nrb.required === true) emit({ category: "request_body", severity: "breaking", path: rbPath, rule_id: "REQUEST_BODY_BECAME_REQUIRED", description: "Request body changed from optional to required." });
    if (orb.required === true && nrb.required !== true) emit({ category: "request_body", severity: "non_breaking", path: rbPath, rule_id: "REQUEST_BODY_BECAME_OPTIONAL", description: "Request body changed from required to optional." });
    compareContent(ctx, orb.content, nrb.content, rbPath + "/content", "request", "request_body");
  }

  // Responses
  const ors = responseCodes(oldDoc, o.op);
  const nrs = responseCodes(newDoc, n.op);
  for (const code of [...new Set([...ors.keys(), ...nrs.keys()])].sort()) {
    const p = ptr(...base, "responses", code);
    const a = ors.get(code);
    const b = nrs.get(code);
    if (a && !b) {
      emit(isSuccess(code)
        ? { category: "response", severity: "breaking", path: p, rule_id: "RESPONSE_SUCCESS_STATUS_REMOVED", description: `Success response status ${code} was removed from ${opLabel}.` }
        : { category: "response", severity: "indeterminate", path: p, rule_id: "RESPONSE_STATUS_REMOVED", description: `Response status ${code} is no longer documented for ${opLabel}.` });
      continue;
    }
    if (!a && b) {
      emit(isSuccess(code)
        ? { category: "response", severity: "indeterminate", path: p, rule_id: "RESPONSE_SUCCESS_STATUS_ADDED", description: `New success status ${code} may be returned by ${opLabel}; existing clients may not handle it.` }
        : { category: "response", severity: "non_breaking", path: p, rule_id: "RESPONSE_STATUS_ADDED", description: `Response status ${code} is now documented for ${opLabel}.` });
      continue;
    }
    if (!a || !b) continue;
    compareContent(ctx, a.content, b.content, p + "/content", "response", "response");
    const oh = isObject(a.headers) ? a.headers : {};
    const nh = isObject(b.headers) ? b.headers : {};
    const lower = (h: JsonObject) => new Map(Object.keys(h).map((k) => [k.toLowerCase(), h[k]!]));
    const ohm = lower(oh);
    const nhm = lower(nh);
    for (const h of [...new Set([...ohm.keys(), ...nhm.keys()])].sort()) {
      const hp = p + "/headers/" + escapePointer(h);
      if (ohm.has(h) && !nhm.has(h)) emit({ category: "response", severity: "breaking", path: hp, rule_id: "RESPONSE_HEADER_REMOVED", description: `Response header "${h}" was removed.` });
      else if (!ohm.has(h) && nhm.has(h)) emit({ category: "response", severity: "non_breaking", path: hp, rule_id: "RESPONSE_HEADER_ADDED", description: `Response header "${h}" was added.` });
      else {
        const ov = deref(oldDoc, ohm.get(h)).value;
        const nv = deref(newDoc, nhm.get(h)).value;
        compareSchema(ctx, isObject(ov) ? ov.schema : undefined, isObject(nv) ? nv.schema : undefined, hp + "/schema", "response", "response");
      }
    }
  }

  // Security (OR of alternatives; each alternative is an AND of schemes with scopes)
  const osec = securityAlternatives(oldDoc, o.op);
  const nsec = securityAlternatives(newDoc, n.op);
  const sp = ptr(...base, "security");
  const oldAnon = osec.includes("{}");
  const newAnon = nsec.includes("{}");
  if (oldAnon && !newAnon) {
    emit({ category: "security", severity: "breaking", path: sp, rule_id: "SECURITY_REQUIREMENT_ADDED", description: `${opLabel} now requires authentication: ${nsec.map(describeAlt).join(" OR ")}.` });
  }
  for (const alt of osec) {
    if (alt === "{}" || nsec.includes(alt)) continue;
    emit({ category: "security", severity: "breaking", path: sp, rule_id: "SECURITY_ALTERNATIVE_REMOVED", description: `Authentication option "${describeAlt(alt)}" is no longer accepted by ${opLabel}.` });
  }
  for (const alt of nsec) {
    if (alt === "{}" || osec.includes(alt) || oldAnon) continue;
    emit({ category: "security", severity: "non_breaking", path: sp, rule_id: "SECURITY_ALTERNATIVE_ADDED", description: `Authentication option "${describeAlt(alt)}" is now accepted by ${opLabel}.` });
  }
  if (!oldAnon && newAnon) {
    emit({ category: "security", severity: "non_breaking", path: sp, rule_id: "SECURITY_REQUIREMENT_RELAXED", description: `${opLabel} now allows anonymous access.` });
  }
}

function compareContent(ctx: CompareContext, oc: JsonValue | undefined, nc: JsonValue | undefined, path: string, dir: "request" | "response", category: ChangeCategory): void {
  const a = isObject(oc) ? oc : {};
  const b = isObject(nc) ? nc : {};
  for (const mt of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const p = path + "/" + escapePointer(mt);
    if (a[mt] !== undefined && b[mt] === undefined) {
      ctx.emit({ category, severity: "breaking", path: p, rule_id: dir === "request" ? "REQUEST_MEDIA_TYPE_REMOVED" : "RESPONSE_MEDIA_TYPE_REMOVED", description: `Media type ${mt} is no longer ${dir === "request" ? "accepted" : "returned"}.` });
    } else if (a[mt] === undefined && b[mt] !== undefined) {
      ctx.emit({ category, severity: dir === "request" ? "non_breaking" : "indeterminate", path: p, rule_id: dir === "request" ? "REQUEST_MEDIA_TYPE_ADDED" : "RESPONSE_MEDIA_TYPE_ADDED", description: dir === "request" ? `Media type ${mt} is now accepted.` : `Media type ${mt} may now be returned; content negotiation behaviour depends on clients.` });
    } else {
      const am = a[mt];
      const bm = b[mt];
      compareSchema(ctx, isObject(am) ? am.schema : undefined, isObject(bm) ? bm.schema : undefined, p + "/schema", dir, category);
    }
  }
}

function finalize(raw: RawChange[], baselineMissing: boolean): CompatibilityResult {
  const byKey = new Map<string, RawChange>();
  for (const c of raw) {
    const k = c.path + "\u0000" + c.rule_id + "\u0000" + c.description;
    if (!byKey.has(k)) byKey.set(k, c);
  }
  const sorted = [...byKey.values()].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : x.rule_id < y.rule_id ? -1 : x.rule_id > y.rule_id ? 1 : x.description < y.description ? -1 : x.description > y.description ? 1 : 0));
  const changes: DiffChange[] = sorted.map((c) => {
    const change: DiffChange = {
      change_id: deterministicUuid("cap-change|" + c.rule_id + "|" + c.path + "|" + c.description),
      category: c.category,
      severity: c.severity,
      path: c.path.length > 1024 ? c.path.slice(0, 1021) + "..." : c.path,
      description: c.description.length > 2000 ? c.description.slice(0, 1997) + "..." : c.description,
      rule_id: c.rule_id
    };
    if (c.old_value !== undefined) change.old_value_sha256 = sha256Canonical(c.old_value);
    if (c.new_value !== undefined) change.new_value_sha256 = sha256Canonical(c.new_value);
    return change;
  });
  const b = changes.filter((c) => c.severity === "breaking").length;
  const nb = changes.filter((c) => c.severity === "non_breaking").length;
  const ind = changes.filter((c) => c.severity === "indeterminate").length;
  const classification: DiffClassification = b > 0 ? "breaking" : baselineMissing || ind > 0 ? "indeterminate" : nb > 0 ? "non_breaking" : "no_change";
  return { classification, summary: { total_changes: changes.length, breaking_changes: b, non_breaking_changes: nb, indeterminate_changes: ind }, changes };
}
