import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { generateKeyPair, type OrgIdentity } from "@contractproof/cap-spec";
import { loadConfig } from "../config/config.js";
import { CliError, EXIT } from "../errors.js";
import { nowIso, writeJson } from "../io.js";
import { fingerprint, keyDocument, saveKeyFile } from "../key-storage/keys.js";
import { c, print } from "../output/format.js";

export const help = `cap keygen [options]

Generate an Ed25519 signing key locally. The private key never leaves this machine.
Set CAP_KEY_PASSPHRASE to encrypt the key file (scrypt + AES-256-GCM).

Options:
  --out <path>             Private key file (default: from .cap/config.json or keys/provider.key)
  --key-id <id>            Key id (default: from config)
  --keys-out <path>        Public key document path (default: <out dir>/cap-keys.json)
  --org-id <uuid>          Organisation id for the key document (default: from config)
  --org-name <name>        Organisation display name (default: from config)
  --identity-uri <uri>     Organisation identity URI (default: from config)
  --force                  Overwrite an existing key file`;

export function run(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      out: { type: "string" },
      "key-id": { type: "string" },
      "keys-out": { type: "string" },
      "org-id": { type: "string" },
      "org-name": { type: "string" },
      "identity-uri": { type: "string" },
      force: { type: "boolean" }
    },
    strict: true
  });
  const cfg = loadConfig();
  const out = resolve(values.out ?? cfg?.signing.private_key_path ?? join("keys", "provider.key"));
  const keyId = values["key-id"] ?? cfg?.signing.key_id;
  if (!keyId) throw new CliError("--key-id is required when no .cap/config.json exists.");
  const identity: OrgIdentity | null = values["org-id"] && values["identity-uri"]
    ? { org_id: values["org-id"], display_name: values["org-name"] ?? values["identity-uri"], identity_uri: values["identity-uri"] }
    : cfg?.organization ?? null;
  if (!identity) throw new CliError("--org-id and --identity-uri are required when no .cap/config.json exists.");
  if (existsSync(out) && !values.force) throw new CliError("Key file " + out + " already exists (use --force to overwrite).");
  const kp = generateKeyPair();
  const createdAt = nowIso();
  const file = saveKeyFile(out, keyId, kp.privateKey, kp.publicKey, createdAt);
  const docPath = resolve(values["keys-out"] ?? join(dirname(out), "cap-keys.json"));
  writeJson(docPath, keyDocument(identity, keyId, kp.publicKey, createdAt));
  print(c.green("✔") + " Generated Ed25519 key " + c.bold(keyId) + (file.encrypted ? " (encrypted)" : ""));
  print("  Private key   " + out + " (mode 600, never upload)");
  print("  Public key    " + kp.publicKey);
  print("  Fingerprint   " + fingerprint(kp.publicKey));
  print("  Key document  " + docPath + " -> publish at " + identity.identity_uri.replace(/\/$/, "") + "/.well-known/cap-keys.json");
  return EXIT.OK;
}
