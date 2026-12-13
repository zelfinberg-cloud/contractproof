import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { publicKeyFromPrivate, sha256Hex, type KeyDocument, type OrgIdentity } from "@contractproof/cap-spec";
import { CliError } from "../errors.js";
import { readJson, writeJson } from "../io.js";

export interface PrivateKeyFile {
  schema_id: "cap.private-key.v1";
  key_id: string;
  algorithm: "Ed25519";
  public_key: string;
  created_at: string;
  /** Plain 32-byte seed (base64url) when unencrypted. */
  private_key?: string;
  /** scrypt + AES-256-GCM envelope when CAP_KEY_PASSPHRASE is set at generation time. */
  encrypted?: { kdf: "scrypt"; salt: string; iv: string; tag: string; ciphertext: string; n: number; r: number; p: number };
}

export interface LoadedKey {
  keyId: string;
  privateKey: string;
  publicKey: string;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url");

export function saveKeyFile(path: string, keyId: string, privateKey: string, publicKey: string, createdAt: string): PrivateKeyFile {
  const file: PrivateKeyFile = { schema_id: "cap.private-key.v1", key_id: keyId, algorithm: "Ed25519", public_key: publicKey, created_at: createdAt };
  const pass = process.env.CAP_KEY_PASSPHRASE;
  if (pass) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const params = { n: 1 << 15, r: 8, p: 1 };
    const key = scryptSync(pass, salt, 32, { N: params.n, r: params.r, p: params.p, maxmem: 64 * 1024 * 1024 });
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(keyId));
    const ct = Buffer.concat([cipher.update(unb64(privateKey)), cipher.final()]);
    file.encrypted = { kdf: "scrypt", salt: b64(salt), iv: b64(iv), tag: b64(cipher.getAuthTag()), ciphertext: b64(ct), ...params };
  } else {
    file.private_key = privateKey;
  }
  writeJson(path, file, 0o600);
  return file;
}

export function loadKeyFile(path: string): LoadedKey {
  if (!existsSync(path)) throw new CliError("Private key file not found: " + path);
  if (process.platform !== "win32" && (statSync(path).mode & 0o077) !== 0) {
    process.stderr.write("warning: private key file " + path + " is readable by other users; run chmod 600\n");
  }
  const f = readJson(path) as unknown as PrivateKeyFile;
  if (f.schema_id !== "cap.private-key.v1" || f.algorithm !== "Ed25519") throw new CliError("Unsupported private key file: " + path);
  let privateKey: string;
  if (f.encrypted) {
    const pass = process.env.CAP_KEY_PASSPHRASE;
    if (!pass) throw new CliError("Key " + f.key_id + " is encrypted; set CAP_KEY_PASSPHRASE.");
    const e = f.encrypted;
    try {
      const key = scryptSync(pass, unb64(e.salt), 32, { N: e.n, r: e.r, p: e.p, maxmem: 64 * 1024 * 1024 });
      const d = createDecipheriv("aes-256-gcm", key, unb64(e.iv));
      d.setAAD(Buffer.from(f.key_id));
      d.setAuthTag(unb64(e.tag));
      privateKey = b64(Buffer.concat([d.update(unb64(e.ciphertext)), d.final()]));
    } catch {
      throw new CliError("Unable to decrypt key " + f.key_id + ": wrong passphrase or corrupted file.");
    }
  } else if (f.private_key) {
    privateKey = f.private_key;
  } else {
    throw new CliError("Private key file has no key material: " + path);
  }
  const derived = publicKeyFromPrivate(privateKey);
  if (derived !== f.public_key) throw new CliError("Private key does not match its recorded public key: " + path);
  return { keyId: f.key_id, privateKey, publicKey: derived };
}

export function keyDocument(identity: OrgIdentity, keyId: string, publicKey: string, validFrom: string): KeyDocument {
  return {
    schema_id: "cap.keys.v1",
    org_id: identity.org_id,
    display_name: identity.display_name,
    identity_uri: identity.identity_uri,
    keys: [{ key_id: keyId, algorithm: "Ed25519", public_key: publicKey, status: "active", valid_from: validFrom, valid_until: null }]
  };
}

export function fingerprint(publicKey: string): string {
  return "SHA256:" + sha256Hex(unb64(publicKey)).slice(0, 32).match(/.{4}/g)!.join(":");
}
