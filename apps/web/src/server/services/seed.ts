import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseStrictJson, type KeyDocument } from "@contractproof/cap-spec";
import { config } from "../config";
import type { CapRepository, Organization } from "../repository";
import { newId, nowIso, randomToken, sha256 } from "../security/crypto";
import { appendAudit } from "./audit";
import { createRelease } from "./releases";
import { submitReceipt } from "./receipts";
import { createShareLink } from "./share-links";

const CONSUMERS = ["northwind-treasury", "acme-checkout", "globex-payroll", "initech-billing", "umbrella-marketplace"] as const;
/** Receipts recorded at seed time. Initech Billing stays pending so the portal upload can be demonstrated live. */
const SEEDED_RECEIPTS = ["northwind-treasury.receipt.cap.json", "acme-checkout.receipt.cap.json", "globex-payroll.receipt.cap.json", "umbrella-marketplace.rejected.receipt.cap.json"];

/**
 * Seeds the Payments/Ledger v1 -> v2 demo from examples/payments-ledger: real CLI-generated, Ed25519-signed
 * artifacts. Releases and receipts go through the same verification services as production traffic.
 */
export async function seedDemo(repo: CapRepository): Promise<void> {
  const dir = config.demoDir;
  const load = (p: string) => parseStrictJson(readFileSync(join(dir, p), "utf8"), { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxArrayLength: 100_000 });
  const providerKeys = load("keys/ledgerly.cap-keys.json") as unknown as KeyDocument;
  const cfg = load(".cap/config.json") as unknown as { api: { api_id: string; name: string; base_url: string; description: string } };
  const now = nowIso();
  const created = "2026-11-01T08:00:00.000Z";

  const org = (id: string, slug: string, name: string, uri: string, status: string): Organization => ({ id, org_slug: slug, display_name: name, identity_uri: uri, plan: "free", status, created_at: created });

  const provider = org(providerKeys.org_id, "ledgerly", providerKeys.display_name ?? "Ledgerly Inc.", providerKeys.identity_uri, "active");
  repo.transaction(() => {
    repo.insertOrganization(provider);
    repo.insertOwner(provider.id, { id: newId(), email: "owner@ledgerly.example", name: "Ledgerly Owner" }, created);
    for (const k of providerKeys.keys) {
      repo.insertSigningKey({ id: newId(), org_id: provider.id, key_id: k.key_id, algorithm: "Ed25519", public_key: k.public_key, status: k.status, valid_from: k.valid_from, valid_until: k.valid_until, revoked_at: k.revoked_at ?? null, created_at: created });
    }
    repo.insertApi({ id: cfg.api.api_id, org_id: provider.id, name: cfg.api.name, slug: "payments-ledger", base_url: cfg.api.base_url, description: cfg.api.description, created_at: created });
    for (const slug of CONSUMERS) {
      const doc = load("keys/" + slug + ".cap-keys.json") as unknown as KeyDocument;
      repo.insertOrganization(org(doc.org_id, slug, doc.display_name ?? slug, doc.identity_uri, "external"));
      repo.insertInvitation({ id: newId(), provider_org_id: provider.id, consumer_org_id: doc.org_id, api_id: cfg.api.api_id, key_document: doc, status: "active", created_at: created });
    }
    // A CI publishing token whose secret was never displayed; real tokens are created and shown once in Settings.
    repo.insertApiKey({ id: newId(), org_id: provider.id, key_prefix: randomToken(6).slice(0, 8), key_hash: sha256(randomToken()), scopes: ["receipt:read", "release:read", "release:write"], name: "GitHub Actions release publisher", expires_at: null, last_used_at: "2026-12-08T09:00:41.000Z", revoked_at: null, created_at: created });
    appendAudit(repo, { orgId: provider.id, actor: "system", type: "organization.created", resourceType: "organization", resourceId: provider.id, metadata: { source: "payments-ledger demo" } }, created);
  });

  const orgRow = repo.getOrganization(provider.id) as Organization;
  for (const v of ["v1", "v2"]) {
    await createRelease(repo, orgRow, { manifest: load("releases/" + v + "/release.manifest.cap.json"), diff: load("releases/" + v + "/compatibility.diff.cap.json"), openapi_canonical: load("releases/" + v + "/openapi.canonical.json") }, "seed", now);
  }
  const v2 = repo.listReleases(orgRow.id)[0]!;
  for (const file of SEEDED_RECEIPTS) await submitReceipt(repo, orgRow, v2, load("receipts/" + file), { actor: "seed", now });
  createShareLink(repo, v2, { actor: "seed", token: config.demoShareToken, expiresInSeconds: 90 * 24 * 3600, now });
}
