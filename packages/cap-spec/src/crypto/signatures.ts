import { canonicalize } from "../canonicalization/jcs.js";
import { withoutSignature } from "../canonicalization/hash.js";
import { DOMAIN_SEPARATORS, type ArtifactKind } from "../constants.js";
import { utf8Encode } from "../encoding.js";
import { CapError } from "../errors.js";
import type {
  CompatibilityDiffReport,
  ConsumerAcceptanceReceipt,
  Ed25519Signature,
  ReleaseManifest,
  Unsigned
} from "../types.js";
import { signBytes, verifyBytes, type CryptoEngine } from "./ed25519.js";

/** Exact bytes that are signed: DOMAIN_SEPARATOR + 0x0A + JCS(artifact without signature). */
export function signingInput(kind: ArtifactKind, artifact: object): Uint8Array {
  return utf8Encode(DOMAIN_SEPARATORS[kind] + "\n" + canonicalize(withoutSignature(artifact)));
}

export function signArtifact<T extends { signature: Ed25519Signature }>(
  kind: ArtifactKind,
  artifact: Unsigned<T> | T,
  privateKey: string
): T {
  const unsigned = withoutSignature(artifact as object);
  const value = signBytes(signingInput(kind, unsigned), privateKey);
  return { ...unsigned, signature: { algorithm: "Ed25519", encoding: "base64url", value } } as unknown as T;
}

export const signRelease = (m: Unsigned<ReleaseManifest> | ReleaseManifest, privateKey: string) =>
  signArtifact<ReleaseManifest>("release", m, privateKey);
export const signDiff = (d: Unsigned<CompatibilityDiffReport> | CompatibilityDiffReport, privateKey: string) =>
  signArtifact<CompatibilityDiffReport>("diff", d, privateKey);
export const signReceipt = (r: Unsigned<ConsumerAcceptanceReceipt> | ConsumerAcceptanceReceipt, privateKey: string) =>
  signArtifact<ConsumerAcceptanceReceipt>("receipt", r, privateKey);

export interface SignatureCheck {
  valid: boolean;
  engine?: CryptoEngine;
  error?: { code: string; message: string };
}

/** Verifies only the Ed25519 envelope of an artifact with the given public key. */
export async function verifyArtifactSignature(kind: ArtifactKind, artifact: unknown, publicKey: string): Promise<SignatureCheck> {
  try {
    if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
      throw new CapError("INVALID_ARTIFACT", "Artifact must be a JSON object.");
    }
    const sig = (artifact as { signature?: unknown }).signature as Partial<Ed25519Signature> | undefined;
    if (!sig || typeof sig !== "object") throw new CapError("SIGNATURE_MISSING", "Artifact has no signature.");
    if (sig.algorithm !== "Ed25519") throw new CapError("UNSUPPORTED_ALGORITHM", "Only Ed25519 signatures are supported.");
    if (sig.encoding !== "base64url") throw new CapError("UNSUPPORTED_ENCODING", "Only base64url signature encoding is supported.");
    if (typeof sig.value !== "string") throw new CapError("SIGNATURE_MISSING", "Signature value is missing.");
    const res = await verifyBytes(signingInput(kind, artifact), sig.value, publicKey);
    return res.valid
      ? { valid: true, engine: res.engine }
      : { valid: false, engine: res.engine, error: { code: "SIGNATURE_INVALID", message: "Ed25519 signature does not match the canonical payload." } };
  } catch (e) {
    const err = e instanceof CapError ? e : new CapError("SIGNATURE_INVALID", String((e as Error)?.message ?? e));
    return { valid: false, error: { code: err.code, message: err.message } };
  }
}
