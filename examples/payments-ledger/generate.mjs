#!/usr/bin/env node
// Regenerates the Payments Ledger v1 -> v2 demo evidence with the real CAP CLI.
// CAP_NOW pins every timestamp and explicit ids make the output reproducible.
// The demo keys under keys/ are PUBLIC TEST KEYS for this example only. Never reuse them.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "..", "..", "packages", "cap-cli", "dist", "index.js");
if (!existsSync(cli)) throw new Error("Build the CLI first: pnpm build");

export const PROVIDER = { slug: "ledgerly", org_id: "7d0c5e9a-1f3b-4c2a-9e51-0a6b2c4d8e10", display_name: "Ledgerly Inc.", identity_uri: "https://ledgerly.example", key_id: "ledgerly-cap-2026-001" };
export const CONSUMERS = [
  { slug: "northwind-treasury", org_id: "2b8e4f61-7a3c-4d5e-8f90-1a2b3c4d5e61", display_name: "Northwind Treasury", identity_uri: "https://northwind-treasury.example", key_id: "northwind-cap-2026-001" },
  { slug: "acme-checkout", org_id: "5c1d2e3f-4a5b-4c6d-9e7f-8a9b0c1d2e32", display_name: "Acme Checkout", identity_uri: "https://acme-checkout.example", key_id: "acme-cap-2026-001" },
  { slug: "globex-payroll", org_id: "8e2f3a4b-5c6d-4e7f-a081-92a3b4c5d6e3", display_name: "Globex Payroll", identity_uri: "https://globex-payroll.example", key_id: "globex-cap-2026-001" },
  { slug: "initech-billing", org_id: "1f3a4b5c-6d7e-4f80-9192-a3b4c5d6e7f4", display_name: "Initech Billing", identity_uri: "https://initech-billing.example", key_id: "initech-cap-2026-001" },
  { slug: "umbrella-marketplace", org_id: "4a5b6c7d-8e9f-4a01-b2c3-d4e5f6a7b8c5", display_name: "Umbrella Marketplace", identity_uri: "https://umbrella-marketplace.example", key_id: "umbrella-cap-2026-001" }
];

function cap(args, now, allowFail = false) {
  try {
    return execFileSync(process.execPath, [cli, ...args], { cwd: here, env: { ...process.env, CAP_NOW: now, NO_COLOR: "1" }, encoding: "utf8" });
  } catch (e) {
    if (allowFail && e.status === 1) return e.stdout;
    throw new Error("cap " + args.join(" ") + " failed:\n" + e.stdout + e.stderr);
  }
}

mkdirSync(join(here, "keys"), { recursive: true });
for (const org of [PROVIDER, ...CONSUMERS]) {
  const keyFile = join("keys", org.slug + ".demo.key");
  if (existsSync(join(here, keyFile))) continue;
  cap(["keygen", "--out", keyFile, "--keys-out", join("keys", org.slug + ".cap-keys.json"), "--key-id", org.key_id, "--org-id", org.org_id, "--org-name", org.display_name, "--identity-uri", org.identity_uri], "2026-11-01T00:00:00.000Z");
}

mkdirSync(join(here, ".cap"), { recursive: true });
writeFileSync(join(here, ".cap", "config.json"), JSON.stringify({
  schema_id: "cap.config.v1",
  organization: { org_id: PROVIDER.org_id, display_name: PROVIDER.display_name, identity_uri: PROVIDER.identity_uri },
  api: { api_id: "3f9a2b71-8c4d-4e5f-a6b7-c8d9e0f1a2b3", name: "Payments Ledger API", base_url: "https://api.payments-ledger.example/v1", description: "Move money between ledger accounts and read immutable ledger entries." },
  signing: { key_id: PROVIDER.key_id, private_key_path: "keys/ledgerly.demo.key" },
  environment: "production"
}, null, 2) + "\n");

cap(["release", "--spec", "openapi-v1.yaml", "--out", "releases/v1", "--release-id", "a1c4e7f0-2b5d-4e8a-9c1f-3d6b9e2a5c80", "--diff-id", "b2d5f8a1-3c6e-4f9b-8d2a-4e7c0f3b6d91", "--source-commit", "9f1c2ab"], "2026-11-02T09:00:00.000Z");
cap(["release", "--spec", "openapi-v2.yaml", "--previous", "openapi-v1.yaml", "--previous-manifest", "releases/v1/release.manifest.cap.json", "--out", "releases/v2", "--release-id", "c3e6a9b2-4d7f-4a0c-9e3b-5f8d1a4c7e02", "--diff-id", "d4f7b0c3-5e8a-4b1d-8f4c-6a9e2b5d8f13", "--source-commit", "4e8d7c1"], "2026-12-08T09:00:00.000Z");

mkdirSync(join(here, "receipts"), { recursive: true });
const common = ["--bundle", "releases/v2/release.bundle.cap.json", "--provider-keys", "keys/ledgerly.cap-keys.json"];
const who = (c) => ["--key", "keys/" + c.slug + ".demo.key", "--org-id", c.org_id, "--org-name", c.display_name, "--identity-uri", c.identity_uri];
const [northwind, acme, globex, initech, umbrella] = CONSUMERS;
cap(["attest", ...common, ...who(northwind), "--mode", "verified_replay", "--suite", "consumers/northwind-treasury.suite.json", "--receipt-id", "e5a8c1d4-6f9b-4c2e-9a5d-7b0f3c6e9a24", "--out", "receipts/northwind-treasury.receipt.cap.json"], "2026-12-09T14:12:00.000Z");
cap(["attest", ...common, ...who(acme), "--mode", "verified_replay", "--suite", "consumers/acme-checkout.suite.json", "--receipt-id", "f6b9d2e5-7a0c-4d3f-8b6e-8c1a4d7f0b35", "--out", "receipts/acme-checkout.receipt.cap.json"], "2026-12-10T08:30:00.000Z");
cap(["attest", ...common, ...who(globex), "--mode", "self_reported", "--suite", "consumers/globex-payroll.suite.json", "--result", "accepted", "--total", "42", "--passed", "42", "--failed", "0", "--skipped", "0", "--receipt-id", "a7c0e3f6-8b1d-4e4a-9c7f-9d2b5e8a1c46", "--out", "receipts/globex-payroll.receipt.cap.json"], "2026-12-10T16:05:00.000Z");
cap(["attest", ...common, ...who(initech), "--mode", "verified_replay", "--suite", "consumers/initech-billing.suite.json", "--receipt-id", "b8d1f4a7-9c2e-4f5b-8d0a-0e3c6f9b2d57", "--out", "receipts/initech-billing.receipt.cap.json"], "2026-12-11T11:20:00.000Z");
cap(["attest", ...common, ...who(umbrella), "--mode", "verified_replay", "--suite", "consumers/umbrella-marketplace.suite.json", "--receipt-id", "c9e2a5b8-0d3f-4a6c-9e1b-1f4d7a0c3e68", "--out", "receipts/umbrella-marketplace.rejected.receipt.cap.json"], "2026-12-11T13:00:00.000Z", true);
cap(["attest", ...common, ...who(northwind), "--mode", "self_reported", "--suite", "consumers/northwind-treasury.suite.json", "--result", "accepted", "--total", "5", "--passed", "5", "--failed", "0", "--expires-in-days", "1", "--receipt-id", "d0f3b6c9-1e4a-4b7d-8f2c-2a5e8b1d4f79", "--out", "receipts/expired.receipt.cap.json"], "2026-12-09T09:00:00.000Z");
process.stdout.write("Payments Ledger demo evidence regenerated in " + here + "\n");
