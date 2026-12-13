import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CapError, compareOpenApi, openApiFromValue, parseOpenApi, type ChangeSeverity } from "../src/index.js";

type Doc = Record<string, unknown>;
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function doc(paths: Doc, extra: Doc = {}, version = "3.1.0"): Doc {
  return { openapi: version, info: { title: "T", version: "1" }, paths, ...extra };
}
function run(oldDoc: Doc, newDoc: Doc) {
  return compareOpenApi(openApiFromValue(oldDoc), openApiFromValue(newDoc));
}
function rules(oldDoc: Doc, newDoc: Doc): Array<[ChangeSeverity, string]> {
  return run(oldDoc, newDoc).changes.map((c) => [c.severity, c.rule_id]);
}
const ok = { "200": { description: "ok" } };
const op = (extra: Doc = {}) => ({ responses: ok, ...extra });
const jsonBody = (schema: Doc, required = true) => ({ required, content: { "application/json": { schema } } });
const jsonResp = (schema: Doc, code = "200") => ({ [code]: { description: "ok", content: { "application/json": { schema } } } });
const reqOp = (schema: Doc) => doc({ "/p": { post: { requestBody: jsonBody(schema), responses: ok } } });
const resOp = (schema: Doc) => doc({ "/p": { get: { responses: jsonResp(schema) } } });
const param = (p: Doc) => doc({ "/p": { get: op({ parameters: [p] }) } });

describe("endpoints and methods", () => {
  it("no change", () => {
    const d = doc({ "/a": { get: op() } });
    expect(run(d, d).classification).toBe("no_change");
  });
  it("endpoint removed is breaking", () => expect(rules(doc({ "/a": { get: op() }, "/b": { get: op() } }), doc({ "/a": { get: op() } }))).toEqual([["breaking", "ENDPOINT_REMOVED"]]));
  it("endpoint added is non-breaking", () => expect(rules(doc({ "/a": { get: op() } }), doc({ "/a": { get: op() }, "/b": { post: op() } }))).toEqual([["non_breaking", "ENDPOINT_ADDED"]]));
  it("method removed is breaking", () => expect(rules(doc({ "/a": { get: op(), delete: op() } }), doc({ "/a": { get: op() } }))).toEqual([["breaking", "METHOD_REMOVED"]]));
  it("method added is non-breaking", () => expect(rules(doc({ "/a": { get: op() } }), doc({ "/a": { get: op(), put: op() } }))).toEqual([["non_breaking", "METHOD_ADDED"]]));
  it("renamed path template parameters are the same endpoint", () => {
    const p = (n: string) => doc({ ["/a/{" + n + "}"]: { get: op({ parameters: [{ name: n, in: "path", required: true, schema: { type: "string" } }] }) } });
    expect(run(p("id"), p("accountId")).classification).toBe("no_change");
  });
  it("deprecation is non-breaking", () => expect(rules(doc({ "/a": { get: op() } }), doc({ "/a": { get: op({ deprecated: true }) } }))).toEqual([["non_breaking", "OPERATION_DEPRECATED"]]));
  it("operationId change is indeterminate", () => expect(rules(doc({ "/a": { get: op({ operationId: "x" }) } }), doc({ "/a": { get: op({ operationId: "y" }) } }))).toEqual([["indeterminate", "OPERATION_ID_CHANGED"]]));
  it("description-only change is non-breaking", () => {
    const r = run(doc({ "/a": { get: op({ summary: "A" }) } }), doc({ "/a": { get: op({ summary: "B" }) } }));
    expect(r.classification).toBe("non_breaking");
    expect(r.changes[0]!.rule_id).toBe("DOCUMENTATION_CHANGED");
  });
  it("example-only schema change produces no compatibility change", () => {
    expect(run(resOp({ type: "string", example: "a" }), resOp({ type: "string", example: "b" })).classification).toBe("no_change");
  });
});

describe("parameters", () => {
  const q = (p: Doc = {}) => ({ name: "limit", in: "query", schema: { type: "integer" }, ...p });
  it("required parameter added is breaking", () => expect(rules(doc({ "/p": { get: op() } }), param(q({ required: true })))).toEqual([["breaking", "REQUIRED_PARAMETER_ADDED"]]));
  it("optional parameter added is non-breaking", () => expect(rules(doc({ "/p": { get: op() } }), param(q()))).toEqual([["non_breaking", "OPTIONAL_PARAMETER_ADDED"]]));
  it("optional parameter removed is non-breaking", () => expect(rules(param(q()), doc({ "/p": { get: op() } }))).toEqual([["non_breaking", "OPTIONAL_PARAMETER_REMOVED"]]));
  it("required parameter removed is indeterminate", () => expect(rules(param(q({ required: true })), doc({ "/p": { get: op() } }))).toEqual([["indeterminate", "REQUIRED_PARAMETER_REMOVED"]]));
  it("optional to required is breaking", () => expect(rules(param(q()), param(q({ required: true })))).toEqual([["breaking", "PARAMETER_BECAME_REQUIRED"]]));
  it("required to optional is non-breaking", () => expect(rules(param(q({ required: true })), param(q()))).toEqual([["non_breaking", "PARAMETER_BECAME_OPTIONAL"]]));
  it("incompatible type change is breaking", () => expect(rules(param(q()), param(q({ schema: { type: "string" } })))).toEqual([["breaking", "TYPE_CHANGED"]]));
  it("integer to number broadens accepted values", () => expect(rules(param(q()), param(q({ schema: { type: "number" } })))).toEqual([["non_breaking", "REQUEST_TYPE_BROADENED"]]));
  it("enum narrowing is breaking", () => expect(rules(param(q({ schema: { type: "string", enum: ["a", "b"] } })), param(q({ schema: { type: "string", enum: ["a"] } })))).toEqual([["breaking", "REQUEST_ENUM_VALUE_REMOVED"]]));
  it("enum broadening is non-breaking", () => expect(rules(param(q({ schema: { type: "string", enum: ["a"] } })), param(q({ schema: { type: "string", enum: ["a", "b"] } })))).toEqual([["non_breaking", "REQUEST_ENUM_VALUE_ADDED"]]));
  it("tightened maximum is breaking", () => expect(rules(param(q({ schema: { type: "integer", maximum: 500 } })), param(q({ schema: { type: "integer", maximum: 100 } })))).toEqual([["breaking", "REQUEST_CONSTRAINT_TIGHTENED"]]));
  it("loosened maxLength is non-breaking", () => expect(rules(param(q({ schema: { type: "string", maxLength: 5 } })), param(q({ schema: { type: "string", maxLength: 50 } })))).toEqual([["non_breaking", "REQUEST_CONSTRAINT_LOOSENED"]]));
  it("serialization style change is breaking", () => expect(rules(param(q({ schema: { type: "array", items: { type: "string" } } })), param(q({ style: "pipeDelimited", schema: { type: "array", items: { type: "string" } } })))).toEqual([["breaking", "PARAMETER_SERIALIZATION_CHANGED"]]));
  it("explode change is breaking", () => expect(rules(param(q()), param(q({ explode: false })))).toEqual([["breaking", "PARAMETER_SERIALIZATION_CHANGED"]]));
  it("allowReserved change is breaking", () => expect(rules(param(q()), param(q({ allowReserved: true })))).toEqual([["breaking", "PARAMETER_SERIALIZATION_CHANGED"]]));
  it("header names compare case-insensitively", () => {
    const h = (n: string) => param({ name: n, in: "header", schema: { type: "string" } });
    expect(run(h("X-Trace"), h("x-trace")).classification).toBe("no_change");
  });
  it("pattern added on request is breaking, changed is indeterminate", () => {
    expect(rules(param(q({ schema: { type: "string" } })), param(q({ schema: { type: "string", pattern: "^a" } })))).toEqual([["breaking", "REQUEST_CONSTRAINT_TIGHTENED"]]);
    expect(rules(param(q({ schema: { type: "string", pattern: "^a" } })), param(q({ schema: { type: "string", pattern: "^b" } })))).toEqual([["indeterminate", "PATTERN_CHANGED"]]);
  });
  it("default change is indeterminate", () => expect(rules(param(q({ schema: { type: "integer", default: 10 } })), param(q({ schema: { type: "integer", default: 20 } })))).toEqual([["indeterminate", "REQUEST_DEFAULT_CHANGED"]]));
});

describe("request bodies", () => {
  const base = { type: "object", required: ["a"], properties: { a: { type: "string" }, b: { type: "integer" } } };
  it("required property added is breaking", () => expect(rules(reqOp(base), reqOp({ ...base, required: ["a", "c"], properties: { ...base.properties, c: { type: "string" } } }))).toEqual([["breaking", "REQUEST_REQUIRED_PROPERTY_ADDED"]]));
  it("optional property added is non-breaking", () => expect(rules(reqOp(base), reqOp({ ...base, properties: { ...base.properties, c: { type: "string" } } }))).toEqual([["non_breaking", "REQUEST_OPTIONAL_PROPERTY_ADDED"]]));
  it("property removed is breaking (conservative)", () => expect(rules(reqOp(base), reqOp({ ...base, properties: { a: { type: "string" } } }))).toEqual([["breaking", "REQUEST_PROPERTY_REMOVED"]]));
  it("property becoming required is breaking", () => expect(rules(reqOp(base), reqOp({ ...base, required: ["a", "b"] }))).toEqual([["breaking", "REQUEST_PROPERTY_BECAME_REQUIRED"]]));
  it("body becoming required is breaking", () => {
    const o = doc({ "/p": { post: { requestBody: jsonBody(base, false), responses: ok } } });
    expect(rules(o, reqOp(base))).toEqual([["breaking", "REQUEST_BODY_BECAME_REQUIRED"]]);
  });
  it("required body added is breaking", () => expect(rules(doc({ "/p": { post: op() } }), reqOp(base))).toEqual([["breaking", "REQUEST_BODY_ADDED_REQUIRED"]]));
  it("media type removed is breaking", () => {
    const two = doc({ "/p": { post: { requestBody: { required: true, content: { "application/json": { schema: base }, "application/xml": { schema: base } } }, responses: ok } } });
    expect(rules(two, reqOp(base))).toEqual([["breaking", "REQUEST_MEDIA_TYPE_REMOVED"]]);
  });
  it("additionalProperties false on request is breaking", () => expect(rules(reqOp(base), reqOp({ ...base, additionalProperties: false }))).toEqual([["breaking", "REQUEST_ADDITIONAL_PROPERTIES_RESTRICTED"]]));
  it("readOnly properties are ignored in requests", () => expect(run(reqOp({ ...base, properties: { ...base.properties, id: { type: "string", readOnly: true } } }), reqOp(base)).classification).toBe("no_change"));
  it("nested property removal is detected through $ref", () => {
    const mk = (props: Doc) => doc({ "/p": { post: { requestBody: jsonBody({ $ref: "#/components/schemas/P" }), responses: ok } } }, { components: { schemas: { P: { type: "object", properties: { inner: { type: "object", properties: props } } } } } });
    expect(rules(mk({ x: { type: "string" }, y: { type: "string" } }), mk({ x: { type: "string" } }))).toEqual([["breaking", "REQUEST_PROPERTY_REMOVED"]]);
  });
});

describe("responses", () => {
  const base = { type: "object", required: ["id", "status"], properties: { id: { type: "string" }, status: { type: "string", enum: ["pending", "settled"] }, fee: { type: "integer" } } };
  it("response field removed is breaking", () => expect(rules(resOp(base), resOp({ ...base, properties: { id: base.properties.id, status: base.properties.status } }))).toEqual([["breaking", "RESPONSE_PROPERTY_REMOVED"]]));
  it("response field added is non-breaking (tolerant reader)", () => expect(rules(resOp(base), resOp({ ...base, properties: { ...base.properties, extra: { type: "string" } } }))).toEqual([["non_breaking", "RESPONSE_PROPERTY_ADDED"]]));
  it("response field added to a closed schema is breaking", () => {
    const closed = { ...base, additionalProperties: false };
    expect(rules(resOp(closed), resOp({ ...closed, properties: { ...base.properties, extra: { type: "string" } } }))).toEqual([["breaking", "RESPONSE_PROPERTY_ADDED_CLOSED_SCHEMA"]]);
  });
  it("required response field becoming optional is breaking", () => expect(rules(resOp(base), resOp({ ...base, required: ["id"] }))).toEqual([["breaking", "RESPONSE_PROPERTY_BECAME_OPTIONAL"]]));
  it("response enum value added is breaking", () => expect(rules(resOp(base), resOp({ ...base, properties: { ...base.properties, status: { type: "string", enum: ["pending", "settled", "reversed"] } } }))).toEqual([["breaking", "RESPONSE_ENUM_VALUE_ADDED"]]));
  it("narrowing documented response values is breaking", () => expect(rules(resOp(base), resOp({ ...base, properties: { ...base.properties, status: { type: "string", enum: ["settled"] } } }))).toEqual([["breaking", "RESPONSE_ENUM_VALUE_REMOVED"]]));
  it("response type broadened is breaking", () => expect(rules(resOp(base), resOp({ ...base, properties: { ...base.properties, fee: { type: ["integer", "string"] } } }))).toEqual([["breaking", "RESPONSE_TYPE_BROADENED"]]));
  it("success status removed is breaking", () => expect(rules(doc({ "/p": { get: { responses: { "200": { description: "ok" }, "202": { description: "accepted" } } } } }), doc({ "/p": { get: op() } }))).toEqual([["breaking", "RESPONSE_SUCCESS_STATUS_REMOVED"]]));
  it("error status removal is indeterminate", () => expect(rules(doc({ "/p": { get: { responses: { "200": { description: "ok" }, "404": { description: "nf" } } } } }), doc({ "/p": { get: op() } }))).toEqual([["indeterminate", "RESPONSE_STATUS_REMOVED"]]));
  it("new error status is non-breaking", () => expect(rules(doc({ "/p": { get: op() } }), doc({ "/p": { get: { responses: { ...ok, "429": { description: "rl" } } } } }))).toEqual([["non_breaking", "RESPONSE_STATUS_ADDED"]]));
  it("new success status is indeterminate", () => expect(rules(doc({ "/p": { get: op() } }), doc({ "/p": { get: { responses: { ...ok, "202": { description: "a" } } } } }))).toEqual([["indeterminate", "RESPONSE_SUCCESS_STATUS_ADDED"]]));
  it("response header removed is breaking", () => {
    const h = (headers: Doc) => doc({ "/p": { get: { responses: { "200": { description: "ok", headers } } } } });
    expect(rules(h({ "X-Rate": { schema: { type: "integer" } } }), h({}))).toEqual([["breaking", "RESPONSE_HEADER_REMOVED"]]);
  });
  it("response format change is breaking", () => expect(rules(resOp({ type: "string", format: "date" }), resOp({ type: "string", format: "date-time" }))).toEqual([["breaking", "FORMAT_CHANGED"]]));
  it("array item change is detected", () => expect(rules(resOp({ type: "array", items: base }), resOp({ type: "array", items: { ...base, required: ["id"] } }))).toEqual([["breaking", "RESPONSE_PROPERTY_BECAME_OPTIONAL"]]));
});

describe("authentication", () => {
  const schemes = { components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" }, key: { type: "apiKey", in: "header", name: "X-Key" }, oauth: { type: "oauth2", flows: { clientCredentials: { tokenUrl: "https://t", scopes: { read: "r", write: "w" } } } } } } };
  const sec = (security: unknown) => doc({ "/p": { get: op() } }, { ...schemes, security });
  it("adding mandatory authentication is breaking", () => expect(rules(doc({ "/p": { get: op() } }, schemes), sec([{ bearer: [] }]))).toEqual([["breaking", "SECURITY_REQUIREMENT_ADDED"]]));
  it("removing an OR alternative is breaking", () => expect(rules(sec([{ bearer: [] }, { key: [] }]), sec([{ bearer: [] }]))).toEqual([["breaking", "SECURITY_ALTERNATIVE_REMOVED"]]));
  it("adding an OR alternative is non-breaking", () => expect(rules(sec([{ bearer: [] }]), sec([{ bearer: [] }, { key: [] }]))).toEqual([["non_breaking", "SECURITY_ALTERNATIVE_ADDED"]]));
  it("turning OR into AND is breaking", () => {
    const r = rules(sec([{ bearer: [] }, { key: [] }]), sec([{ bearer: [], key: [] }]));
    expect(r.filter(([s]) => s === "breaking")).toHaveLength(2);
  });
  it("adding a required scope is breaking", () => expect(rules(sec([{ oauth: ["read"] }]), sec([{ oauth: ["read", "write"] }])).map((x) => x[0])).toContain("breaking"));
  it("allowing anonymous access is non-breaking", () => expect(rules(sec([{ bearer: [] }]), sec([{ bearer: [] }, {}]))).toEqual([["non_breaking", "SECURITY_REQUIREMENT_RELAXED"]]));
  it("operation-level security overrides global security", () => {
    const o = doc({ "/p": { get: op({ security: [] }) } }, { ...schemes, security: [{ bearer: [] }] });
    const n = doc({ "/p": { get: op() } }, { ...schemes, security: [{ bearer: [] }] });
    expect(rules(o, n)).toEqual([["breaking", "SECURITY_REQUIREMENT_ADDED"]]);
  });
  it("removing a security scheme is breaking", () => {
    const n = { ...schemes, components: { securitySchemes: { bearer: schemes.components.securitySchemes.bearer, oauth: schemes.components.securitySchemes.oauth } } };
    expect(rules(doc({ "/p": { get: op() } }, schemes), doc({ "/p": { get: op() } }, n))).toEqual([["breaking", "SECURITY_SCHEME_REMOVED"]]);
  });
});

describe("servers", () => {
  const s = (urls: string[]) => doc({ "/p": { get: op() } }, { servers: urls.map((url) => ({ url })) });
  it("server removal is indeterminate", () => expect(rules(s(["https://a", "https://b"]), s(["https://a"]))).toEqual([["indeterminate", "SERVER_REMOVED"]]));
  it("server addition is non-breaking", () => expect(rules(s(["https://a"]), s(["https://a", "https://b"]))).toEqual([["non_breaking", "SERVER_ADDED"]]));
});

describe("OpenAPI 3.0 nullability and 3.1 JSON Schema", () => {
  const r30 = (schema: Doc) => doc({ "/p": { get: { responses: jsonResp(schema) } } }, {}, "3.0.3");
  const q30 = (schema: Doc) => doc({ "/p": { post: { requestBody: jsonBody(schema), responses: ok } } }, {}, "3.0.3");
  it("3.0 nullable added on a response is breaking", () => expect(rules(r30({ type: "string" }), r30({ type: "string", nullable: true }))).toEqual([["breaking", "RESPONSE_BECAME_NULLABLE"]]));
  it("3.0 nullable removed on a request is breaking", () => expect(rules(q30({ type: "string", nullable: true }), q30({ type: "string" }))).toEqual([["breaking", "REQUEST_NULLABILITY_REMOVED"]]));
  it("3.0 nullable removed on a response is non-breaking", () => expect(rules(r30({ type: "string", nullable: true }), r30({ type: "string" }))).toEqual([["non_breaking", "RESPONSE_NULLABILITY_REMOVED"]]));
  it("3.1 null union added on a response is breaking", () => expect(rules(resOp({ type: "string" }), resOp({ type: ["string", "null"] }))).toEqual([["breaking", "RESPONSE_BECAME_NULLABLE"]]));
  it("3.1 null union added on a request is non-breaking", () => expect(rules(reqOp({ type: "string" }), reqOp({ type: ["string", "null"] }))).toEqual([["non_breaking", "REQUEST_BECAME_NULLABLE"]]));
  it("3.0 to 3.1 migration is indeterminate, never silently equivalent", () => {
    const r = run(r30({ type: "string", nullable: true }), resOp({ type: ["string", "null"] }));
    expect(r.classification).toBe("indeterminate");
    expect(r.changes.map((c) => c.rule_id)).toContain("OPENAPI_DIALECT_CHANGED");
  });
  it("3.0 boolean exclusiveMaximum tightening is breaking on requests", () => expect(rules(q30({ type: "integer", maximum: 10 }), q30({ type: "integer", maximum: 10, exclusiveMaximum: true }))).toEqual([["breaking", "REQUEST_CONSTRAINT_TIGHTENED"]]));
  it("3.1 const narrowing is detected", () => expect(rules(reqOp({ type: "string", enum: ["a", "b"] }), reqOp({ type: "string", const: "a" }))).toEqual([["breaking", "REQUEST_ENUM_VALUE_REMOVED"]]));
  it("unknown JSON Schema keyword changes are indeterminate", () => expect(rules(reqOp({ type: "object", dependentRequired: { a: ["b"] } }), reqOp({ type: "object", dependentRequired: { a: ["c"] } }))).toEqual([["indeterminate", "SCHEMA_KEYWORD_CHANGED"]]));
});

describe("composition", () => {
  it("oneOf changes are indeterminate", () => expect(rules(resOp({ oneOf: [{ type: "string" }, { type: "integer" }] }), resOp({ oneOf: [{ type: "string" }, { type: "boolean" }] }))).toEqual([["indeterminate", "SCHEMA_COMPOSITION_CHANGED"]]));
  it("anyOf variant added on a request is non-breaking, on a response breaking", () => {
    expect(rules(reqOp({ anyOf: [{ type: "string" }] }), reqOp({ anyOf: [{ type: "string" }, { type: "integer" }] }))).toEqual([["non_breaking", "REQUEST_ANYOF_VARIANT_ADDED"]]);
    expect(rules(resOp({ anyOf: [{ type: "string" }] }), resOp({ anyOf: [{ type: "string" }, { type: "integer" }] }))).toEqual([["breaking", "RESPONSE_ANYOF_VARIANT_ADDED"]]);
  });
  it("allOf of object schemas is flattened and compared", () => {
    const o = resOp({ allOf: [{ type: "object", required: ["a"], properties: { a: { type: "string" } } }, { type: "object", properties: { b: { type: "string" } } }] });
    const n = resOp({ allOf: [{ type: "object", required: ["a"], properties: { a: { type: "string" } } }] });
    expect(rules(o, n)).toEqual([["breaking", "RESPONSE_PROPERTY_REMOVED"]]);
  });
  it("discriminator changes are indeterminate", () => {
    const d = (prop: string) => resOp({ oneOf: [{ type: "object" }], discriminator: { propertyName: prop } });
    expect(rules(d("kind"), d("type"))).toEqual([["indeterminate", "SCHEMA_COMPOSITION_CHANGED"]]);
  });
});

describe("references", () => {
  const withSchemas = (schemas: Doc, root: Doc) => doc({ "/p": { get: { responses: jsonResp(root) } } }, { components: { schemas } });
  it("handles circular references without looping", () => {
    const node = (props: Doc) => withSchemas({ Node: { type: "object", properties: { value: { type: "string" }, next: { $ref: "#/components/schemas/Node" }, ...props } } }, { $ref: "#/components/schemas/Node" });
    const r = run(node({}), node({ extra: { type: "string" } }));
    expect(r.changes.map((c) => c.rule_id)).toEqual(["RESPONSE_PROPERTY_ADDED"]);
  });
  it("mutually recursive references terminate", () => {
    const s = { A: { type: "object", properties: { b: { $ref: "#/components/schemas/B" } } }, B: { type: "object", properties: { a: { $ref: "#/components/schemas/A" } } } };
    expect(run(withSchemas(s, { $ref: "#/components/schemas/A" }), withSchemas(s, { $ref: "#/components/schemas/A" })).classification).toBe("no_change");
  });
  it("reports changes at every usage site of a shared component", () => {
    const mk = (props: Doc) => doc({ "/a": { get: { responses: jsonResp({ $ref: "#/components/schemas/X" }) } }, "/b": { get: { responses: jsonResp({ $ref: "#/components/schemas/X" }) } } }, { components: { schemas: { X: { type: "object", properties: props } } } });
    expect(run(mk({ a: { type: "string" }, b: { type: "string" } }), mk({ a: { type: "string" } })).summary.breaking_changes).toBe(2);
  });
  it("external references are never fetched and yield indeterminate", () => {
    const r = run(resOp({ type: "object" }), resOp({ $ref: "https://evil.example/schema.json" }));
    expect(r.classification).toBe("indeterminate");
    expect(r.changes[0]!.rule_id).toBe("SCHEMA_REFERENCE_UNRESOLVABLE");
  });
  it("resolves component parameters, request bodies and responses", () => {
    const mk = (max: number) => doc({ "/p": { get: { parameters: [{ $ref: "#/components/parameters/L" }], responses: { "200": { $ref: "#/components/responses/R" } } } } }, { components: { parameters: { L: { name: "l", in: "query", schema: { type: "integer", maximum: max } } }, responses: { R: { description: "ok" } } } });
    expect(rules(mk(10), mk(5))).toEqual([["breaking", "REQUEST_CONSTRAINT_TIGHTENED"]]);
  });
});

describe("baseline and determinism", () => {
  it("a first release without baseline is indeterminate", () => {
    const r = compareOpenApi(null, openApiFromValue(doc({ "/a": { get: op() } })));
    expect(r.classification).toBe("indeterminate");
    expect(r.changes[0]!.rule_id).toBe("BASELINE_MISSING");
  });

  const v1 = readFileSync(join(root, "examples/payments-ledger/openapi-v1.yaml"), "utf8");
  const v2 = readFileSync(join(root, "examples/payments-ledger/openapi-v2.yaml"), "utf8");

  it("classifies the Payments Ledger v1 -> v2 release exactly", () => {
    const r = compareOpenApi(parseOpenApi(v1), parseOpenApi(v2));
    expect(r.classification).toBe("breaking");
    expect(r.summary).toEqual({ total_changes: 13, breaking_changes: 7, non_breaking_changes: 6, indeterminate_changes: 0 });
    expect(r.changes.map((c) => [c.severity, c.rule_id, c.path])).toEqual([
      ["non_breaking", "OPTIONAL_PARAMETER_ADDED", "#/paths/~1accounts/get/parameters/query/status"],
      ["breaking", "REQUEST_CONSTRAINT_TIGHTENED", "#/paths/~1ledger~1entries/get/parameters/query/limit/schema"],
      ["non_breaking", "REQUEST_OPTIONAL_PROPERTY_ADDED", "#/paths/~1payments/post/requestBody/content/application~1json/schema/properties/description"],
      ["breaking", "REQUEST_REQUIRED_PROPERTY_ADDED", "#/paths/~1payments/post/requestBody/content/application~1json/schema/properties/idempotency_key"],
      ["breaking", "RESPONSE_PROPERTY_REMOVED", "#/paths/~1payments/post/responses/201/content/application~1json/schema/properties/fee_amount"],
      ["non_breaking", "RESPONSE_PROPERTY_ADDED", "#/paths/~1payments/post/responses/201/content/application~1json/schema/properties/settled_at"],
      ["breaking", "RESPONSE_ENUM_VALUE_ADDED", "#/paths/~1payments/post/responses/201/content/application~1json/schema/properties/status"],
      ["non_breaking", "RESPONSE_STATUS_ADDED", "#/paths/~1payments/post/responses/429"],
      ["breaking", "RESPONSE_PROPERTY_REMOVED", "#/paths/~1payments~1{paymentId}/get/responses/200/content/application~1json/schema/properties/fee_amount"],
      ["non_breaking", "RESPONSE_PROPERTY_ADDED", "#/paths/~1payments~1{paymentId}/get/responses/200/content/application~1json/schema/properties/settled_at"],
      ["breaking", "RESPONSE_ENUM_VALUE_ADDED", "#/paths/~1payments~1{paymentId}/get/responses/200/content/application~1json/schema/properties/status"],
      ["non_breaking", "ENDPOINT_ADDED", "#/paths/~1payments~1{paymentId}~1events/get"],
      ["breaking", "ENDPOINT_REMOVED", "#/paths/~1payments~1{paymentId}~1hold/delete"]
    ]);
  });

  it("produces byte-identical output across runs and input key order", () => {
    const a = JSON.stringify(compareOpenApi(parseOpenApi(v1), parseOpenApi(v2)));
    const b = JSON.stringify(compareOpenApi(parseOpenApi(v1), parseOpenApi(v2)));
    expect(a).toBe(b);
    const reordered = parseOpenApi(JSON.stringify(Object.fromEntries(Object.entries(parseOpenApi(v2).document).reverse())));
    expect(JSON.stringify(compareOpenApi(parseOpenApi(v1), reordered))).toBe(a);
  });

  it("hashes YAML and equivalent JSON identically", () => {
    expect(parseOpenApi(JSON.stringify(parseOpenApi(v1).document)).documentSha256).toBe(parseOpenApi(v1).documentSha256);
  });
});

describe("strict parsing policy", () => {
  const code = (fn: () => unknown) => {
    try { fn(); } catch (e) { return (e as CapError).code; }
    return null;
  };
  it("rejects YAML aliases", () => expect(code(() => parseOpenApi("openapi: 3.1.0\ninfo: &i {title: t, version: '1'}\nx: *i\npaths: {}\n"))).toBe("YAML_ALIAS_REJECTED"));
  it("rejects YAML duplicate keys", () => expect(code(() => parseOpenApi("openapi: 3.1.0\nopenapi: 3.0.0\ninfo: {title: t, version: '1'}\npaths: {}\n"))).toBe("MALFORMED_YAML"));
  it("rejects custom YAML tags", () => expect(code(() => parseOpenApi("openapi: 3.1.0\ninfo: {title: !!binary aGk=, version: '1'}\npaths: {}\n"))).toBe("YAML_TAG_REJECTED"));
  it("rejects JSON duplicate keys", () => expect(code(() => parseOpenApi('{"openapi":"3.1.0","openapi":"3.1.0","info":{},"paths":{}}'))).toBe("DUPLICATE_KEY"));
  it("rejects Swagger 2.0 and unknown versions", () => {
    expect(code(() => parseOpenApi('{"swagger":"2.0","info":{},"paths":{}}'))).toBe("INVALID_OPENAPI");
    expect(code(() => parseOpenApi('{"openapi":"4.0.0","info":{},"paths":{}}'))).toBe("UNSUPPORTED_OPENAPI_VERSION");
  });
  it("parses unquoted numeric YAML response codes as string keys", () => {
    const p = parseOpenApi("openapi: 3.0.3\ninfo: {title: t, version: '1'}\npaths:\n  /a:\n    get:\n      responses:\n        200: {description: ok}\n");
    expect(Object.keys(((p.document.paths as Doc)["/a"] as { get: { responses: Doc } }).get.responses)).toEqual(["200"]);
  });
});
