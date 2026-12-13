import type { KeyDocument, KeyEntry, OrgIdentity } from "../types.js";

export interface KeyResolution {
  found: boolean;
  key?: KeyEntry;
  /** True when the key document belongs to the claimed organisation identity. */
  identityBound: boolean;
  /** Key status assessment at the signing time. */
  validity: "valid" | "not_yet_valid" | "expired" | "revoked_before_signing" | "revoked_after_signing" | "unknown";
  detail: string;
}

function t(s: string | null | undefined): number | null {
  if (!s) return null;
  const n = Date.parse(s);
  return Number.isNaN(n) ? null : n;
}

/** Finds a key in a key document and assesses identity binding and validity at signing time. */
export function resolveKey(doc: KeyDocument | undefined, keyId: string, identity: Pick<OrgIdentity, "org_id" | "identity_uri"> | null, signedAt: string): KeyResolution {
  if (!doc) return { found: false, identityBound: false, validity: "unknown", detail: "No key document supplied." };
  const key = doc.keys.find((k) => k.key_id === keyId);
  if (!key) return { found: false, identityBound: false, validity: "unknown", detail: `Key "${keyId}" is not present in the supplied key document.` };
  const identityBound = identity === null || (doc.org_id === identity.org_id && normalizeUri(doc.identity_uri) === normalizeUri(identity.identity_uri));
  const at = t(signedAt);
  const from = t(key.valid_from);
  const until = t(key.valid_until);
  const revokedAt = t(key.revoked_at ?? null);
  let validity: KeyResolution["validity"] = "valid";
  let detail = `Key ${key.key_id} is ${key.status}.`;
  if (at === null || from === null) {
    validity = "unknown";
    detail = "Signing time or key validity start is not a valid timestamp.";
  } else if (key.status === "revoked") {
    if (revokedAt !== null && at < revokedAt) {
      validity = "revoked_after_signing";
      detail = `Key ${key.key_id} is currently revoked (effective ${key.revoked_at}); the signature claims to predate revocation, but no trusted timestamp anchors it.`;
    } else {
      validity = "revoked_before_signing";
      detail = `Key ${key.key_id} was revoked${key.revoked_at ? " at " + key.revoked_at : ""} before the claimed signing time.`;
    }
  } else if (at < from) {
    validity = "not_yet_valid";
    detail = `Key ${key.key_id} was not valid until ${key.valid_from}.`;
  } else if (until !== null && at > until) {
    validity = "expired";
    detail = `Key ${key.key_id} expired at ${key.valid_until}.`;
  } else if (key.status === "retired") {
    detail = `Key ${key.key_id} is retired; it remains valid for signatures made during its validity window.`;
  }
  return { found: true, key, identityBound, validity, detail };
}

export function normalizeUri(u: string): string {
  return u.trim().replace(/\/+$/, "").toLowerCase();
}
