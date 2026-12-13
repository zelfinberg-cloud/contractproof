import type { JsonValue } from "../canonicalization/jcs.js";
import { sha256Canonical } from "../canonicalization/hash.js";
import { CapError } from "../errors.js";
import type { ChangeCategory, ChangeSeverity } from "../types.js";
import { deref, isObject, type JsonObject } from "./resolver.js";

export type Direction = "request" | "response";

export interface RawChange {
  category: ChangeCategory;
  severity: ChangeSeverity;
  path: string;
  description: string;
  rule_id: string;
  old_value?: JsonValue | undefined;
  new_value?: JsonValue | undefined;
}

export interface CompareContext {
  oldDoc: JsonObject;
  newDoc: JsonObject;
  oldDialect: "3.0" | "3.1";
  newDialect: "3.0" | "3.1";
  emit: (c: RawChange) => void;
  seen: Set<string>;
}

/** Keywords that carry no compatibility semantics. */
const DOC_KEYWORDS = new Set(["description", "title", "example", "examples", "externalDocs", "xml", "$comment", "deprecated", "$id", "$schema", "contentMediaType", "contentEncoding"]);

/** Keywords the engine reasons about explicitly. Any other keyword change is indeterminate. */
const HANDLED_KEYWORDS = new Set([
  "type", "nullable", "enum", "const", "format", "properties", "required", "items", "additionalProperties",
  "maxLength", "minLength", "maximum", "minimum", "exclusiveMaximum", "exclusiveMinimum", "multipleOf",
  "maxItems", "minItems", "uniqueItems", "maxProperties", "minProperties", "pattern",
  "readOnly", "writeOnly", "default", "allOf", "oneOf", "anyOf", "not", "discriminator", "$ref"
]);

const COMPOSITION = ["oneOf", "anyOf", "not", "discriminator"] as const;
const UPPER_BOUNDS = ["maxLength", "maxItems", "maximum", "maxProperties"] as const;
const LOWER_BOUNDS = ["minLength", "minItems", "minimum", "minProperties"] as const;

function stripDocs(v: JsonValue): JsonValue {
  if (Array.isArray(v)) return v.map(stripDocs);
  if (isObject(v)) {
    const out: JsonObject = {};
    for (const k of Object.keys(v).sort()) {
      if (DOC_KEYWORDS.has(k) || k.startsWith("x-")) continue;
      out[k] = stripDocs(v[k]!);
    }
    return out;
  }
  return v;
}

export function semanticHash(v: JsonValue | undefined): string {
  return sha256Canonical(v === undefined ? null : stripDocs(v));
}

function resolveSchema(doc: JsonObject, s: JsonValue | undefined): { schema: JsonObject; refs: string[] } {
  if (s === undefined || s === true) return { schema: {}, refs: [] };
  const r = deref(doc, s);
  if (r.value === false) return { schema: { not: {} }, refs: r.refs };
  return { schema: isObject(r.value) ? r.value : {}, refs: r.refs };
}

/** Effective JSON type set; null means "any type". 3.0 "nullable" adds null; integer is a subset of number. */
function typeSet(s: JsonObject, dialect: "3.0" | "3.1"): Set<string> | null {
  const t = s.type;
  let set: Set<string> | null = null;
  if (typeof t === "string") set = new Set([t]);
  else if (Array.isArray(t)) set = new Set(t.filter((x): x is string => typeof x === "string"));
  if (set && dialect === "3.0" && s.nullable === true) set.add("null");
  return set;
}

function covers(set: Set<string>, t: string): boolean {
  return set.has(t) || (t === "integer" && set.has("number"));
}

function enumValues(s: JsonObject): string[] | null {
  if (Array.isArray(s.enum)) return s.enum.map((v) => sha256Canonical(v) + "\u0000" + JSON.stringify(v));
  if (s.const !== undefined) return [sha256Canonical(s.const) + "\u0000" + JSON.stringify(s.const)];
  return null;
}

/** Flattens allOf of plain object schemas into a single schema; returns null when not safely possible. */
function flattenAllOf(doc: JsonObject, s: JsonObject, depth = 0): JsonObject | null {
  if (!Array.isArray(s.allOf)) return s;
  if (depth > 16) return null;
  const { allOf, ...base } = s;
  let merged: JsonObject = { ...base };
  const props: JsonObject = isObject(base.properties) ? { ...base.properties } : {};
  const required = new Set<string>(Array.isArray(base.required) ? base.required.filter((x): x is string => typeof x === "string") : []);
  for (const part of allOf) {
    const { schema } = resolveSchema(doc, part);
    const flat = flattenAllOf(doc, schema, depth + 1);
    if (!flat || COMPOSITION.some((k) => flat[k] !== undefined)) return null;
    for (const [k, v] of Object.entries(flat)) {
      if (k === "properties" && isObject(v)) {
        for (const [pk, pv] of Object.entries(v)) {
          if (props[pk] !== undefined && semanticHash(props[pk]) !== semanticHash(pv)) return null;
          props[pk] = pv;
        }
      } else if (k === "required" && Array.isArray(v)) {
        v.forEach((r) => typeof r === "string" && required.add(r));
      } else if (!DOC_KEYWORDS.has(k)) {
        if (merged[k] !== undefined && semanticHash(merged[k]) !== semanticHash(v)) return null;
        merged[k] = v;
      }
    }
  }
  merged = { ...merged, properties: props };
  if (required.size) merged.required = [...required].sort();
  if (merged.type === undefined && Object.keys(props).length) merged.type = "object";
  return merged;
}

function propReadOnly(doc: JsonObject, p: JsonValue | undefined): boolean {
  return resolveSchema(doc, p).schema.readOnly === true;
}
function propWriteOnly(doc: JsonObject, p: JsonValue | undefined): boolean {
  return resolveSchema(doc, p).schema.writeOnly === true;
}

function sev(dir: Direction, request: ChangeSeverity, response: ChangeSeverity): ChangeSeverity {
  return dir === "request" ? request : response;
}

/**
 * Compares two schemas under the given direction.
 * request: every value a client could previously send must still be accepted.
 * response: every value the server may now return must be understood by existing clients.
 */
export function compareSchema(ctx: CompareContext, oldRaw: JsonValue | undefined, newRaw: JsonValue | undefined, path: string, dir: Direction, category: ChangeCategory = "schema"): void {
  let oldR: { schema: JsonObject; refs: string[] };
  let newR: { schema: JsonObject; refs: string[] };
  try {
    oldR = resolveSchema(ctx.oldDoc, oldRaw);
    newR = resolveSchema(ctx.newDoc, newRaw);
  } catch (e) {
    const code = e instanceof CapError ? e.code : "UNRESOLVED_REF";
    ctx.emit({ category, severity: "indeterminate", path, rule_id: "SCHEMA_REFERENCE_UNRESOLVABLE", description: `Schema reference could not be resolved offline (${code}); compatibility cannot be established.` });
    return;
  }
  // ctx.seen holds the reference pairs currently being compared on this branch; re-entering one is a cycle.
  const pairKey = dir + "|" + oldR.refs.join(">") + "|" + newR.refs.join(">");
  const tracked = oldR.refs.length > 0 || newR.refs.length > 0;
  if (tracked) {
    if (ctx.seen.has(pairKey)) return;
    ctx.seen.add(pairKey);
  }
  try {
    compareResolved(ctx, oldR, newR, path, dir, category);
  } finally {
    if (tracked) ctx.seen.delete(pairKey);
  }
}

function compareResolved(ctx: CompareContext, oldR: { schema: JsonObject; refs: string[] }, newR: { schema: JsonObject; refs: string[] }, path: string, dir: Direction, category: ChangeCategory): void {
  if (semanticHash(oldR.schema) === semanticHash(newR.schema) && ctx.oldDialect === ctx.newDialect && !hasRefs(oldR.schema) && !hasRefs(newR.schema)) return;

  let o: JsonObject | null = flattenAllOf(ctx.oldDoc, oldR.schema);
  let n: JsonObject | null = flattenAllOf(ctx.newDoc, newR.schema);
  if (!o || !n) {
    if (semanticHash(oldR.schema) !== semanticHash(newR.schema)) {
      ctx.emit({ category, severity: "indeterminate", path, rule_id: "SCHEMA_COMPOSITION_CHANGED", description: "allOf composition changed in a way the engine cannot flatten safely.", old_value: oldR.schema, new_value: newR.schema });
    }
    return;
  }

  if (COMPOSITION.some((k) => o![k] !== undefined || n![k] !== undefined)) {
    compareComposition(ctx, o, n, path, dir, category);
    return;
  }

  // Unknown keywords: anything outside the handled set that changed is indeterminate.
  const keys = new Set([...Object.keys(o), ...Object.keys(n)]);
  for (const k of [...keys].sort()) {
    if (HANDLED_KEYWORDS.has(k) || DOC_KEYWORDS.has(k) || k.startsWith("x-")) continue;
    if (semanticHash(o[k]) !== semanticHash(n[k])) {
      ctx.emit({ category, severity: "indeterminate", path, rule_id: "SCHEMA_KEYWORD_CHANGED", description: `Schema keyword "${k}" changed; the engine has no deterministic rule for it.`, old_value: o[k], new_value: n[k] });
    }
  }

  compareTypes(ctx, o, n, path, dir, category);
  compareEnum(o, n, path, dir, category, ctx);
  compareFormat(o, n, path, dir, category, ctx);
  compareConstraints(o, n, path, dir, category, ctx);

  if (semanticHash(o.default) !== semanticHash(n.default) && dir === "request") {
    ctx.emit({ category, severity: "indeterminate", path, rule_id: "REQUEST_DEFAULT_CHANGED", description: "Default value changed; omitted values will be interpreted differently by the server.", old_value: o.default, new_value: n.default });
  }
  if ((o.readOnly === true) !== (n.readOnly === true) || (o.writeOnly === true) !== (n.writeOnly === true)) {
    ctx.emit({ category, severity: "indeterminate", path, rule_id: "SCHEMA_ACCESS_MODE_CHANGED", description: "readOnly/writeOnly semantics changed." });
  }

  compareObject(ctx, o, n, path, dir, category);

  if (o.items !== undefined || n.items !== undefined) {
    if (Array.isArray(o.items) || Array.isArray(n.items)) {
      if (semanticHash(o.items) !== semanticHash(n.items)) {
        ctx.emit({ category, severity: "indeterminate", path: path + "/items", rule_id: "SCHEMA_TUPLE_CHANGED", description: "Tuple-style items changed." });
      }
    } else {
      compareSchema(ctx, o.items, n.items, path + "/items", dir, category);
    }
  }
}

function hasRefs(s: JsonValue): boolean {
  if (Array.isArray(s)) return s.some(hasRefs);
  if (isObject(s)) return typeof s.$ref === "string" || Object.values(s).some(hasRefs);
  return false;
}

function compareComposition(ctx: CompareContext, o: JsonObject, n: JsonObject, path: string, dir: Direction, category: ChangeCategory): void {
  if (semanticHash(o) === semanticHash(n)) return;
  const onlyAnyOf = (s: JsonObject) => s.oneOf === undefined && s.not === undefined && s.discriminator === undefined && Array.isArray(s.anyOf);
  if (onlyAnyOf(o) && onlyAnyOf(n)) {
    const { anyOf: oa, ...orest } = o;
    const { anyOf: na, ...nrest } = n;
    if (semanticHash(orest) === semanticHash(nrest)) {
      const hashVariant = (doc: JsonObject, v: JsonValue) => {
        try { return semanticHash(resolveSchema(doc, v).schema); } catch { return semanticHash(v); }
      };
      const oh = new Set((oa as JsonValue[]).map((v) => hashVariant(ctx.oldDoc, v)));
      const nh = new Set((na as JsonValue[]).map((v) => hashVariant(ctx.newDoc, v)));
      const removed = [...oh].filter((h) => !nh.has(h)).length;
      const added = [...nh].filter((h) => !oh.has(h)).length;
      if (removed && !added) {
        ctx.emit({ category, severity: sev(dir, "breaking", "non_breaking"), path, rule_id: dir === "request" ? "REQUEST_ANYOF_VARIANT_REMOVED" : "RESPONSE_ANYOF_VARIANT_REMOVED", description: `${removed} anyOf variant(s) removed.` });
        return;
      }
      if (added && !removed) {
        ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_ANYOF_VARIANT_ADDED" : "RESPONSE_ANYOF_VARIANT_ADDED", description: `${added} anyOf variant(s) added.` });
        return;
      }
    }
  }
  ctx.emit({ category, severity: "indeterminate", path, rule_id: "SCHEMA_COMPOSITION_CHANGED", description: "oneOf/anyOf/not/discriminator composition changed; schema-aware equivalence cannot be established deterministically.", old_value: o, new_value: n });
}

function compareTypes(ctx: CompareContext, o: JsonObject, n: JsonObject, path: string, dir: Direction, category: ChangeCategory): void {
  const ot = typeSet(o, ctx.oldDialect);
  const nt = typeSet(n, ctx.newDialect);
  if (ot === null && nt === null) return;
  if (ot === null) {
    ctx.emit({ category, severity: sev(dir, "breaking", "non_breaking"), path, rule_id: dir === "request" ? "REQUEST_TYPE_NARROWED" : "RESPONSE_TYPE_NARROWED", description: `Unconstrained type is now restricted to ${[...nt!].sort().join(" | ")}.`, new_value: [...nt!].sort() });
    return;
  }
  if (nt === null) {
    ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_TYPE_BROADENED" : "RESPONSE_TYPE_BROADENED", description: `Type restriction ${[...ot].sort().join(" | ")} was removed.`, old_value: [...ot].sort() });
    return;
  }
  const removed = [...ot].filter((t) => !covers(nt, t)).sort();
  const added = [...nt].filter((t) => !covers(ot, t)).sort();
  const rmNonNull = removed.filter((t) => t !== "null");
  const addNonNull = added.filter((t) => t !== "null");
  const ov = [...ot].sort();
  const nv = [...nt].sort();
  if (rmNonNull.length && addNonNull.length) {
    ctx.emit({ category, severity: "breaking", path, rule_id: "TYPE_CHANGED", description: `Type changed from ${ov.join(" | ")} to ${nv.join(" | ")}.`, old_value: ov, new_value: nv });
  } else {
    if (rmNonNull.length) ctx.emit({ category, severity: "breaking", path, rule_id: dir === "request" ? "REQUEST_TYPE_NARROWED" : "RESPONSE_TYPE_NARROWED", description: `Type narrowed from ${ov.join(" | ")} to ${nv.join(" | ")}.`, old_value: ov, new_value: nv });
    if (addNonNull.length) ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_TYPE_BROADENED" : "RESPONSE_TYPE_BROADENED", description: `Type broadened from ${ov.join(" | ")} to ${nv.join(" | ")}.`, old_value: ov, new_value: nv });
  }
  if (removed.includes("null")) {
    ctx.emit({ category, severity: sev(dir, "breaking", "non_breaking"), path, rule_id: dir === "request" ? "REQUEST_NULLABILITY_REMOVED" : "RESPONSE_NULLABILITY_REMOVED", description: dir === "request" ? "null is no longer an accepted value." : "Value is no longer nullable." });
  }
  if (added.includes("null")) {
    ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_BECAME_NULLABLE" : "RESPONSE_BECAME_NULLABLE", description: dir === "request" ? "null is now accepted." : "Value may now be null; existing clients may not handle null." });
  }
}

function compareEnum(o: JsonObject, n: JsonObject, path: string, dir: Direction, category: ChangeCategory, ctx: CompareContext): void {
  const oe = enumValues(o);
  const ne = enumValues(n);
  if (!oe && !ne) return;
  if (!oe) {
    ctx.emit({ category, severity: sev(dir, "breaking", "non_breaking"), path, rule_id: dir === "request" ? "REQUEST_ENUM_ADDED" : "RESPONSE_ENUM_ADDED", description: "Values are now restricted to an enumeration.", new_value: n.enum ?? n.const });
    return;
  }
  if (!ne) {
    ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_ENUM_REMOVED" : "RESPONSE_ENUM_REMOVED", description: "Enumeration restriction removed; any value of the type is now possible.", old_value: o.enum ?? o.const });
    return;
  }
  const label = (h: string) => h.split("\u0000")[1];
  const removed = oe.filter((v) => !ne.includes(v)).map(label).sort();
  const added = ne.filter((v) => !oe.includes(v)).map(label).sort();
  if (removed.length) {
    ctx.emit({ category, severity: "breaking", path, rule_id: dir === "request" ? "REQUEST_ENUM_VALUE_REMOVED" : "RESPONSE_ENUM_VALUE_REMOVED", description: dir === "request" ? `Accepted values narrowed: removed ${removed.join(", ")}.` : `Documented response values narrowed: removed ${removed.join(", ")}.`, old_value: o.enum ?? o.const, new_value: n.enum ?? n.const });
  }
  if (added.length) {
    ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_ENUM_VALUE_ADDED" : "RESPONSE_ENUM_VALUE_ADDED", description: dir === "request" ? `Accepted values broadened: added ${added.join(", ")}.` : `New response value(s) ${added.join(", ")} may be returned to clients that do not handle them.`, old_value: o.enum ?? o.const, new_value: n.enum ?? n.const });
  }
}

function compareFormat(o: JsonObject, n: JsonObject, path: string, dir: Direction, category: ChangeCategory, ctx: CompareContext): void {
  const of = typeof o.format === "string" ? o.format : null;
  const nf = typeof n.format === "string" ? n.format : null;
  if (of === nf) return;
  if (!of) {
    ctx.emit({ category, severity: sev(dir, "breaking", "non_breaking"), path, rule_id: dir === "request" ? "REQUEST_FORMAT_ADDED" : "RESPONSE_FORMAT_ADDED", description: `Format "${nf}" added.`, new_value: nf });
  } else if (!nf) {
    ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_FORMAT_REMOVED" : "RESPONSE_FORMAT_REMOVED", description: `Format "${of}" removed.`, old_value: of });
  } else {
    ctx.emit({ category, severity: "breaking", path, rule_id: "FORMAT_CHANGED", description: `Format changed from "${of}" to "${nf}".`, old_value: of, new_value: nf });
  }
}

function num(v: JsonValue | undefined): number | null {
  return typeof v === "number" ? v : null;
}

function compareConstraints(o: JsonObject, n: JsonObject, path: string, dir: Direction, category: ChangeCategory, ctx: CompareContext): void {
  const report = (keyword: string, tightened: boolean, ov: JsonValue | undefined, nv: JsonValue | undefined) => {
    if (tightened) {
      ctx.emit({ category, severity: sev(dir, "breaking", "non_breaking"), path, rule_id: dir === "request" ? "REQUEST_CONSTRAINT_TIGHTENED" : "RESPONSE_CONSTRAINT_TIGHTENED", description: `"${keyword}" tightened from ${ov ?? "unset"} to ${nv ?? "unset"}.`, old_value: ov ?? null, new_value: nv ?? null });
    } else {
      ctx.emit({ category, severity: sev(dir, "non_breaking", "breaking"), path, rule_id: dir === "request" ? "REQUEST_CONSTRAINT_LOOSENED" : "RESPONSE_CONSTRAINT_LOOSENED", description: `"${keyword}" loosened from ${ov ?? "unset"} to ${nv ?? "unset"}.`, old_value: ov ?? null, new_value: nv ?? null });
    }
  };
  for (const k of UPPER_BOUNDS) {
    const a = num(o[k]);
    const b = num(n[k]);
    if (a === b) continue;
    report(k, b !== null && (a === null || b < a), o[k], n[k]);
  }
  for (const k of LOWER_BOUNDS) {
    const a = num(o[k]);
    const b = num(n[k]);
    if (a === b) continue;
    report(k, b !== null && (a === null || b > a), o[k], n[k]);
  }
  for (const k of ["exclusiveMaximum", "exclusiveMinimum"] as const) {
    if (semanticHash(o[k]) === semanticHash(n[k])) continue;
    const a = o[k];
    const b = n[k];
    if ((a === undefined || typeof a === "number") && (b === undefined || typeof b === "number")) {
      const tight = k === "exclusiveMaximum" ? b !== undefined && (a === undefined || (b as number) < (a as number)) : b !== undefined && (a === undefined || (b as number) > (a as number));
      report(k, tight, a, b);
    } else if ((a === undefined || typeof a === "boolean") && (b === undefined || typeof b === "boolean")) {
      report(k, b === true, a, b);
    } else {
      ctx.emit({ category, severity: "indeterminate", path, rule_id: "CONSTRAINT_DIALECT_CHANGED", description: `"${k}" changed between boolean (3.0) and numeric (3.1) forms.` });
    }
  }
  if (semanticHash(o.multipleOf) !== semanticHash(n.multipleOf)) {
    if (n.multipleOf === undefined) report("multipleOf", false, o.multipleOf, undefined);
    else ctx.emit({ category, severity: "indeterminate", path, rule_id: "CONSTRAINT_MULTIPLE_OF_CHANGED", description: "multipleOf changed.", old_value: o.multipleOf ?? null, new_value: n.multipleOf });
  }
  if ((o.uniqueItems === true) !== (n.uniqueItems === true)) report("uniqueItems", n.uniqueItems === true, o.uniqueItems, n.uniqueItems);
  if (o.pattern !== n.pattern) {
    if (o.pattern === undefined) report("pattern", true, undefined, n.pattern);
    else if (n.pattern === undefined) report("pattern", false, o.pattern, undefined);
    else ctx.emit({ category, severity: "indeterminate", path, rule_id: "PATTERN_CHANGED", description: "Regular expression pattern changed; language inclusion cannot be decided deterministically.", old_value: o.pattern, new_value: n.pattern });
  }
}

type AdditionalProps = "open" | "closed" | JsonValue;

function additional(s: JsonObject): AdditionalProps {
  const a = s.additionalProperties;
  if (a === undefined || a === true) return "open";
  if (a === false) return "closed";
  return a;
}

function compareObject(ctx: CompareContext, o: JsonObject, n: JsonObject, path: string, dir: Direction, category: ChangeCategory): void {
  const op = isObject(o.properties) ? o.properties : {};
  const np = isObject(n.properties) ? n.properties : {};
  const oreq = new Set(Array.isArray(o.required) ? o.required.filter((x): x is string => typeof x === "string") : []);
  const nreq = new Set(Array.isArray(n.required) ? n.required.filter((x): x is string => typeof x === "string") : []);
  const names = [...new Set([...Object.keys(op), ...Object.keys(np), ...oreq, ...nreq])].sort();
  const oAdd = additional(o);
  for (const name of names) {
    const p = path + "/properties/" + name.replace(/~/g, "~0").replace(/\//g, "~1");
    const inOld = op[name] !== undefined;
    const inNew = np[name] !== undefined;
    const skip = (doc: JsonObject, v: JsonValue | undefined) => (dir === "request" ? propReadOnly(doc, v) : propWriteOnly(doc, v));
    if (inOld && !inNew) {
      if (skip(ctx.oldDoc, op[name])) continue;
      ctx.emit({ category, severity: "breaking", path: p, rule_id: dir === "request" ? "REQUEST_PROPERTY_REMOVED" : "RESPONSE_PROPERTY_REMOVED", description: dir === "request" ? `Request property "${name}" removed (conservative policy).` : `Response property "${name}" removed; clients reading it will break.` });
      continue;
    }
    if (!inOld && inNew) {
      if (skip(ctx.newDoc, np[name])) continue;
      if (dir === "request") {
        const req = nreq.has(name);
        ctx.emit({ category, severity: req ? "breaking" : "non_breaking", path: p, rule_id: req ? "REQUEST_REQUIRED_PROPERTY_ADDED" : "REQUEST_OPTIONAL_PROPERTY_ADDED", description: req ? `New required request property "${name}".` : `New optional request property "${name}".` });
      } else {
        const closed = oAdd === "closed";
        ctx.emit({ category, severity: closed ? "breaking" : "non_breaking", path: p, rule_id: closed ? "RESPONSE_PROPERTY_ADDED_CLOSED_SCHEMA" : "RESPONSE_PROPERTY_ADDED", description: closed ? `Response property "${name}" added to a schema that previously declared additionalProperties: false.` : `Response property "${name}" added (tolerant-reader policy).` });
      }
      continue;
    }
    if (!inOld && !inNew) {
      if (!oreq.has(name) && nreq.has(name) && dir === "request") {
        ctx.emit({ category, severity: "breaking", path: p, rule_id: "REQUEST_PROPERTY_BECAME_REQUIRED", description: `"${name}" is now required.` });
      }
      continue;
    }
    const wasReq = oreq.has(name);
    const isReq = nreq.has(name);
    if (wasReq !== isReq) {
      if (dir === "request") {
        ctx.emit({ category, severity: isReq ? "breaking" : "non_breaking", path: p, rule_id: isReq ? "REQUEST_PROPERTY_BECAME_REQUIRED" : "REQUEST_PROPERTY_BECAME_OPTIONAL", description: isReq ? `Request property "${name}" is now required.` : `Request property "${name}" is now optional.` });
      } else {
        ctx.emit({ category, severity: isReq ? "non_breaking" : "breaking", path: p, rule_id: isReq ? "RESPONSE_PROPERTY_BECAME_REQUIRED" : "RESPONSE_PROPERTY_BECAME_OPTIONAL", description: isReq ? `Response property "${name}" is now always present.` : `Response property "${name}" may now be absent.` });
      }
    }
    compareSchema(ctx, op[name], np[name], p, dir, category);
  }
  const nAdd = additional(n);
  if (semanticHash(oAdd as JsonValue) !== semanticHash(nAdd as JsonValue)) {
    if (oAdd === "open" && nAdd === "closed") {
      ctx.emit({ category, severity: sev(dir, "breaking", "non_breaking"), path, rule_id: dir === "request" ? "REQUEST_ADDITIONAL_PROPERTIES_RESTRICTED" : "RESPONSE_ADDITIONAL_PROPERTIES_RESTRICTED", description: "additionalProperties is now false." });
    } else if (oAdd === "closed" && nAdd === "open") {
      ctx.emit({ category, severity: sev(dir, "non_breaking", "indeterminate"), path, rule_id: dir === "request" ? "REQUEST_ADDITIONAL_PROPERTIES_ALLOWED" : "RESPONSE_ADDITIONAL_PROPERTIES_ALLOWED", description: "additionalProperties is no longer false." });
    } else if (oAdd !== "open" && oAdd !== "closed" && nAdd !== "open" && nAdd !== "closed") {
      compareSchema(ctx, oAdd, nAdd, path + "/additionalProperties", dir, category);
    } else {
      ctx.emit({ category, severity: "indeterminate", path, rule_id: "ADDITIONAL_PROPERTIES_CHANGED", description: "additionalProperties changed between a schema and a boolean." });
    }
  }
}
