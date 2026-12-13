import { HTTP_METHODS, sha256Canonical, type OpenApiDocument } from "@contractproof/cap-spec";
import { CliError } from "../errors.js";

/**
 * Consumer replay suite (cap.consumer-suite.v1): the exact request inputs a consumer sends and the
 * response fields and enum values its code depends on. The official runner replays every case
 * deterministically against the candidate release's canonical OpenAPI document, locally and offline.
 */
export interface ConsumerSuite {
  schema_id: "cap.consumer-suite.v1";
  name: string;
  cases: SuiteCase[];
}

export interface SuiteCase {
  id: string;
  operation: string;
  /** auth: security scheme names the consumer authenticates with (all applied together). */
  request?: { auth?: string[]; query?: string[]; headers?: string[]; cookies?: string[]; body?: string[] };
  response?: { status: string; reads?: string[]; enums?: Record<string, string[]> };
}

export interface CaseResult {
  id: string;
  operation: string;
  status: "passed" | "failed";
  failures: string[];
}

export interface ReplayReport {
  suite_sha256: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  cases: CaseResult[];
}

type Obj = Record<string, unknown>;
const RESERVED_HEADERS = new Set(["accept", "content-type", "authorization"]);
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export function validateSuite(value: unknown): ConsumerSuite {
  if (!isObj(value) || value.schema_id !== "cap.consumer-suite.v1" || typeof value.name !== "string" || !Array.isArray(value.cases)) {
    throw new CliError("Replay suite must be a cap.consumer-suite.v1 document with a name and cases.");
  }
  const ids = new Set<string>();
  for (const c of value.cases as unknown[]) {
    if (!isObj(c) || typeof c.id !== "string" || typeof c.operation !== "string" || !/^[A-Z]+ \/\S*$/.test(c.operation)) {
      throw new CliError("Each replay case needs an id and an operation like \"POST /payments\".");
    }
    if (ids.has(c.id)) throw new CliError("Duplicate replay case id: " + c.id);
    ids.add(c.id);
  }
  if (!value.cases.length) throw new CliError("Replay suite has no cases.");
  return value as unknown as ConsumerSuite;
}

function resolveRef(doc: OpenApiDocument, v: unknown, depth = 0): unknown {
  if (depth > 32) throw new CliError("Reference chain too deep in OpenAPI document.");
  if (isObj(v) && typeof v.$ref === "string") {
    if (!v.$ref.startsWith("#/")) return {};
    let cur: unknown = doc;
    for (const seg of v.$ref.slice(2).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"))) {
      cur = isObj(cur) ? cur[seg] : undefined;
    }
    return resolveRef(doc, cur, depth + 1);
  }
  return v;
}

function flatten(doc: OpenApiDocument, s: unknown): Obj {
  const r = resolveRef(doc, s);
  if (!isObj(r)) return {};
  if (!Array.isArray(r.allOf)) return r;
  const props: Obj = isObj(r.properties) ? { ...r.properties } : {};
  const required = new Set<string>(Array.isArray(r.required) ? (r.required as string[]) : []);
  for (const part of r.allOf) {
    const f = flatten(doc, part);
    if (isObj(f.properties)) Object.assign(props, f.properties);
    if (Array.isArray(f.required)) (f.required as string[]).forEach((x) => required.add(x));
  }
  return { ...r, properties: props, required: [...required] };
}

function findOperation(doc: OpenApiDocument, operation: string): { op: Obj; item: Obj } | null {
  const [method, path] = operation.split(" ") as [string, string];
  const m = method.toLowerCase();
  if (!(HTTP_METHODS as readonly string[]).includes(m)) return null;
  const norm = (p: string) => p.replace(/\{[^}]*\}/g, "{}");
  const paths = isObj(doc.paths) ? doc.paths : {};
  for (const [p, rawItem] of Object.entries(paths)) {
    if (norm(p) !== norm(path)) continue;
    const item = resolveRef(doc, rawItem);
    if (isObj(item) && isObj(item[m])) return { op: item[m] as Obj, item };
  }
  return null;
}

/** Resolves a dotted field path ("data[].id") inside a response schema. */
function fieldSchema(doc: OpenApiDocument, schema: unknown, path: string): Obj | null {
  let cur: Obj = flatten(doc, schema);
  for (const raw of path.split(".")) {
    const isArray = raw.endsWith("[]");
    const name = isArray ? raw.slice(0, -2) : raw;
    if (name) {
      const props = isObj(cur.properties) ? cur.properties : {};
      if (!(name in props)) return null;
      cur = flatten(doc, props[name]);
    }
    if (isArray) {
      if (cur.items === undefined) return null;
      cur = flatten(doc, cur.items);
    }
  }
  return cur;
}

export function runReplay(doc: OpenApiDocument, suite: ConsumerSuite): ReplayReport {
  const cases: CaseResult[] = suite.cases.map((tc) => {
    const failures: string[] = [];
    const found = findOperation(doc, tc.operation);
    if (!found) return { id: tc.id, operation: tc.operation, status: "failed", failures: ["Operation " + tc.operation + " is not present in the release."] };
    const { op, item } = found;

    // Authentication: some security alternative (OR) must be fully satisfied (AND) by the consumer's schemes.
    const security = Array.isArray(op.security) ? op.security : Array.isArray(doc.security) ? doc.security : [];
    const auth = new Set(tc.request?.auth ?? []);
    const alternatives = security.filter(isObj).map((alt) => Object.keys(alt));
    if (alternatives.length && !alternatives.some((alt) => alt.every((s) => auth.has(s)))) {
      failures.push("Consumer authentication (" + ([...auth].join(" + ") || "none") + ") satisfies none of: " + alternatives.map((a) => a.join(" + ") || "anonymous").join(" OR ") + ".");
    }

    // Parameters (Accept, Content-Type and Authorization headers are governed by OpenAPI content and security, not parameters)
    const params = [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])]
      .map((p) => resolveRef(doc, p))
      .filter(isObj);
    const sent: Record<string, Set<string>> = {
      query: new Set(tc.request?.query ?? []),
      header: new Set((tc.request?.headers ?? []).map((h) => h.toLowerCase())),
      cookie: new Set(tc.request?.cookies ?? [])
    };
    const documented: Record<string, Set<string>> = { query: new Set(), header: new Set(), cookie: new Set() };
    for (const p of params) {
      const loc = String(p.in);
      if (!(loc in documented)) continue;
      const name = loc === "header" ? String(p.name).toLowerCase() : String(p.name);
      documented[loc]!.add(name);
      if (p.required === true && !sent[loc]!.has(name)) failures.push("Required " + loc + " parameter \"" + p.name + "\" is not sent by the consumer.");
    }
    for (const loc of Object.keys(sent)) {
      for (const name of sent[loc]!) {
        if (loc === "header" && RESERVED_HEADERS.has(name)) continue;
        if (!documented[loc]!.has(name)) failures.push("Consumer sends undocumented " + loc + " parameter \"" + name + "\".");
      }
    }

    // Request body
    const rb = resolveRef(doc, op.requestBody);
    const body = tc.request?.body;
    if (isObj(rb)) {
      const content = isObj(rb.content) ? rb.content : {};
      const media = content["application/json"] ?? Object.values(content)[0];
      const schema = flatten(doc, isObj(media) ? media.schema : undefined);
      if (rb.required === true && body === undefined) failures.push("Request body is required but the consumer does not send one.");
      if (body !== undefined) {
        const props = isObj(schema.properties) ? schema.properties : {};
        for (const req of Array.isArray(schema.required) ? (schema.required as string[]) : []) {
          if (!body.includes(req)) failures.push("Required request field \"" + req + "\" is not sent by the consumer.");
        }
        for (const f of body) if (!(f in props)) failures.push("Consumer sends undocumented request field \"" + f + "\".");
      }
    } else if (body !== undefined && body.length) {
      failures.push("Consumer sends a request body but the operation no longer accepts one.");
    }

    // Response expectations
    if (tc.response) {
      const responses = isObj(op.responses) ? op.responses : {};
      const resp = resolveRef(doc, responses[tc.response.status]);
      if (!isObj(resp)) {
        failures.push("Expected response status " + tc.response.status + " is not documented.");
      } else {
        const content = isObj(resp.content) ? resp.content : {};
        const media = content["application/json"] ?? Object.values(content)[0];
        const schema = isObj(media) ? media.schema : undefined;
        for (const field of tc.response.reads ?? []) {
          if (!fieldSchema(doc, schema, field)) failures.push("Response field \"" + field + "\" read by the consumer is not present.");
        }
        for (const [field, handled] of Object.entries(tc.response.enums ?? {})) {
          const fs = fieldSchema(doc, schema, field);
          if (!fs) {
            failures.push("Enum field \"" + field + "\" is not present in the response.");
            continue;
          }
          const values = Array.isArray(fs.enum) ? (fs.enum as unknown[]).map(String) : null;
          if (!values) failures.push("Response field \"" + field + "\" is no longer an enumeration; consumer handles only " + handled.join(", ") + ".");
          else {
            const unknown = values.filter((v) => !handled.includes(v));
            if (unknown.length) failures.push("Response field \"" + field + "\" may return unhandled value(s): " + unknown.join(", ") + ".");
          }
        }
      }
    }
    return { id: tc.id, operation: tc.operation, status: failures.length ? "failed" : "passed", failures };
  });
  const passed = cases.filter((c) => c.status === "passed").length;
  return { suite_sha256: sha256Canonical(suite as unknown as Obj), total: cases.length, passed, failed: cases.length - passed, skipped: 0, cases };
}
