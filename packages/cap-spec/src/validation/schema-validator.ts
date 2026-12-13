import {
  validateDiffSchema,
  validateKeysSchema,
  validateReceiptSchema,
  validateReleaseSchema,
  type GeneratedValidator
} from "./generated/validators.js";
import type { CompatibilityDiffReport, ConsumerAcceptanceReceipt, KeyDocument, ReleaseManifest } from "../types.js";
import { semanticReceiptErrors, semanticDiffErrors, semanticReleaseErrors, semanticKeysErrors } from "./semantic-validator.js";

export interface ValidationIssue {
  path: string;
  message: string;
  kind: "schema" | "semantic";
}

export interface ValidationResult<T> {
  valid: boolean;
  value?: T;
  errors: ValidationIssue[];
}

function run<T>(validator: GeneratedValidator, data: unknown, semantic: (v: T) => ValidationIssue[]): ValidationResult<T> {
  const ok = validator(data);
  if (!ok) {
    const errors = (validator.errors ?? []).map((e) => ({
      path: e.instancePath || "/",
      message:
        e.keyword === "additionalProperties"
          ? `unexpected property "${String(e.params.additionalProperty)}"`
          : e.message ?? e.keyword,
      kind: "schema" as const
    }));
    return { valid: false, errors };
  }
  const sem = semantic(data as T);
  return sem.length ? { valid: false, errors: sem } : { valid: true, value: data as T, errors: [] };
}

export const validateRelease = (d: unknown) => run<ReleaseManifest>(validateReleaseSchema, d, semanticReleaseErrors);
export const validateDiff = (d: unknown) => run<CompatibilityDiffReport>(validateDiffSchema, d, semanticDiffErrors);
export const validateReceipt = (d: unknown) => run<ConsumerAcceptanceReceipt>(validateReceiptSchema, d, semanticReceiptErrors);
export const validateKeyDocument = (d: unknown) => run<KeyDocument>(validateKeysSchema, d, semanticKeysErrors);

/** Detects the CAP-1 artifact kind from its schema_id. */
export function detectArtifactKind(d: unknown): "release" | "diff" | "receipt" | "keys" | null {
  if (!d || typeof d !== "object") return null;
  switch ((d as { schema_id?: unknown }).schema_id) {
    case "cap.release.v1": return "release";
    case "cap.diff.v1": return "diff";
    case "cap.receipt.v1": return "receipt";
    case "cap.keys.v1": return "keys";
    default: return null;
  }
}
