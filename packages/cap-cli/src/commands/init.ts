import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CONFIG_PATH, type CapConfig } from "../config/config.js";
import { CliError, EXIT } from "../errors.js";
import { writeJson, writeText } from "../io.js";
import { c, print } from "../output/format.js";

export const help = `cap init [options]

Create .cap/config.json describing your organisation, API and signing key.

Options:
  --org-name <name>        Organisation display name (default: "My Organisation")
  --identity-uri <uri>     Organisation identity URI hosting /.well-known/cap-keys.json
  --org-id <uuid>          Organisation id (default: random UUID)
  --api-name <name>        API name (default: "My API")
  --base-url <url>         API base URL
  --environment <env>      development | staging | production (default: production)
  --key-id <id>            Signing key id (default: <slug>-cap-<year>-001)
  --force                  Overwrite an existing configuration`;

export function run(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      "org-name": { type: "string" },
      "identity-uri": { type: "string" },
      "org-id": { type: "string" },
      "api-name": { type: "string" },
      "base-url": { type: "string" },
      environment: { type: "string" },
      "key-id": { type: "string" },
      force: { type: "boolean" }
    },
    strict: true
  });
  const path = resolve(CONFIG_PATH);
  if (existsSync(path) && !values.force) throw new CliError(CONFIG_PATH + " already exists (use --force to overwrite).");
  const name = values["org-name"] ?? "My Organisation";
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "org";
  const env = values.environment ?? "production";
  if (!["development", "staging", "production"].includes(env)) throw new CliError("--environment must be development, staging or production.");
  const identityUri = values["identity-uri"] ?? "https://" + slug + ".example";
  try {
    new URL(identityUri);
  } catch {
    throw new CliError("--identity-uri must be an absolute URI.");
  }
  const config: CapConfig = {
    schema_id: "cap.config.v1",
    organization: { org_id: values["org-id"] ?? randomUUID(), display_name: name, identity_uri: identityUri },
    api: { api_id: randomUUID(), name: values["api-name"] ?? "My API", base_url: values["base-url"] ?? identityUri.replace(/\/$/, "") + "/api" },
    signing: { key_id: values["key-id"] ?? slug + "-cap-" + new Date().getUTCFullYear() + "-001", private_key_path: join("keys", "provider.key") },
    environment: env as CapConfig["environment"]
  };
  writeJson(path, config);
  writeText(resolve(".cap", ".gitignore"), "# Never commit private keys\n*.key\n");
  writeText(resolve("keys", ".gitignore"), "*.key\n");
  print(c.green("✔") + " Created " + CONFIG_PATH);
  print("  Organisation  " + config.organization.display_name + " (" + config.organization.org_id + ")");
  print("  Identity      " + config.organization.identity_uri);
  print("  Signing key   " + config.signing.key_id + " -> " + config.signing.private_key_path);
  print("");
  print("Next: " + c.cyan("cap keygen"));
  return EXIT.OK;
}
