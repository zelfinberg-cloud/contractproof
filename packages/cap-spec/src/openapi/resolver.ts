import type { JsonValue } from "../canonicalization/jcs.js";
import { CapError } from "../errors.js";

export type JsonObject = { [key: string]: JsonValue };

export function isObject(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function escapePointer(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function pointer(...segments: Array<string | number>): string {
  return "#/" + segments.map((s) => escapePointer(String(s))).join("/");
}

/** Resolves an internal JSON Pointer reference. External references are rejected (no network, no filesystem). */
export function resolvePointer(doc: JsonObject, ref: string): JsonValue {
  if (!ref.startsWith("#")) {
    throw new CapError("EXTERNAL_REF_UNSUPPORTED", `External reference "${ref}" is not resolved by the offline engine.`);
  }
  if (ref === "#") return doc;
  if (!ref.startsWith("#/")) throw new CapError("INVALID_REF", `Invalid reference "${ref}".`);
  let cur: JsonValue = doc;
  for (const raw of ref.slice(2).split("/")) {
    const seg = decodeURIComponent(raw).replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) throw new CapError("UNRESOLVED_REF", `Unresolvable reference "${ref}".`);
      cur = cur[idx]!;
    } else if (isObject(cur) && Object.prototype.hasOwnProperty.call(cur, seg)) {
      cur = cur[seg]!;
    } else {
      throw new CapError("UNRESOLVED_REF", `Unresolvable reference "${ref}".`);
    }
  }
  return cur;
}

export interface Resolved {
  value: JsonValue;
  /** Chain of references followed, used for cycle detection. */
  refs: string[];
}

/** Follows $ref chains (with sibling keywords merged on top, as permitted by OpenAPI 3.1) and detects cycles. */
export function deref(doc: JsonObject, value: JsonValue | undefined): Resolved {
  const refs: string[] = [];
  let cur: JsonValue | undefined = value;
  let siblings: JsonObject = {};
  while (isObject(cur) && typeof cur.$ref === "string") {
    const ref = cur.$ref;
    if (refs.includes(ref)) throw new CapError("CIRCULAR_REF", `Circular reference chain at "${ref}".`);
    refs.push(ref);
    const { $ref: _ignored, ...rest } = cur;
    siblings = { ...rest, ...siblings };
    cur = resolvePointer(doc, ref);
  }
  if (cur === undefined) return { value: null, refs };
  if (isObject(cur) && Object.keys(siblings).length) return { value: { ...cur, ...siblings }, refs };
  return { value: cur, refs };
}
