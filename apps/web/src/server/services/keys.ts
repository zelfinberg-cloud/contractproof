import { base64urlDecodeStrict, sha256Hex, type KeyDocument } from "@contractproof/cap-spec";
import type { CapRepository, Organization } from "../repository";

/** The organisation's public cap.keys.v1 identity document, built from registered public keys. */
export function keyDocument(repo: CapRepository, org: Organization): KeyDocument {
  return {
    schema_id: "cap.keys.v1",
    org_id: org.id,
    display_name: org.display_name,
    identity_uri: org.identity_uri,
    keys: repo.listSigningKeys(org.id).map((k) => {
      const entry: KeyDocument["keys"][number] = { key_id: k.key_id, algorithm: "Ed25519", public_key: k.public_key, status: k.status, valid_from: k.valid_from, valid_until: k.valid_until };
      if (k.revoked_at) entry.revoked_at = k.revoked_at;
      return entry;
    })
  };
}

/** SHA-256 fingerprint of the raw 32-byte public key, grouped for human comparison. */
export function fingerprint(publicKey: string): string {
  const hex = sha256Hex(base64urlDecodeStrict(publicKey, 32));
  return "SHA256:" + (hex.slice(0, 32).match(/.{4}/g) ?? []).join(":");
}
