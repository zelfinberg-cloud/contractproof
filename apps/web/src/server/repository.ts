import type { CompatibilityDiffReport, ConsumerAcceptanceReceipt, KeyDocument, ReleaseManifest } from "@contractproof/cap-spec";
import type { DatabaseSync } from "node:sqlite";

export type Plan = "free" | "team" | "growth" | "scale";

export interface Organization { id: string; org_slug: string; display_name: string; identity_uri: string; plan: Plan; status: string; created_at: string }
export interface User { id: string; email: string; name: string | null }
export interface Api { id: string; org_id: string; name: string; slug: string; base_url: string; description: string | null; created_at: string }
export interface SigningKey { id: string; org_id: string; key_id: string; algorithm: "Ed25519"; public_key: string; status: "active" | "retired" | "revoked"; valid_from: string; valid_until: string | null; revoked_at: string | null; created_at: string }
export interface Release {
  id: string; org_id: string; api_id: string; release_version: string; environment: string;
  manifest_sha256: string; diff_sha256: string; openapi_sha256: string;
  manifest: ReleaseManifest; diff: CompatibilityDiffReport; openapi_canonical: unknown;
  classification: string; status: "published" | "archived"; created_at: string;
}
export interface Invitation { id: string; provider_org_id: string; consumer_org_id: string; api_id: string; key_document: KeyDocument; status: "active" | "revoked"; created_at: string; consumer: Organization }
export interface StoredReceipt {
  id: string; provider_org_id: string; consumer_org_id: string; release_id: string; receipt_id: string; receipt_sha256: string;
  receipt: ConsumerAcceptanceReceipt; attestation_mode: "verified_replay" | "self_reported"; result: "accepted" | "rejected" | "inconclusive";
  signer_key_id: string; issued_at: string; expires_at: string | null; created_at: string;
}
export interface ShareLink { id: string; org_id: string; release_id: string; token_hash: string; permission: "acceptance"; expires_at: string; revoked_at: string | null; max_uses: number | null; use_count: number; created_at: string }
export interface ApiKey { id: string; org_id: string; key_prefix: string; key_hash: string; scopes: string[]; name: string; expires_at: string | null; last_used_at: string | null; revoked_at: string | null; created_at: string }
export interface Subscription { id: string; org_id: string; paddle_customer_id: string | null; paddle_subscription_id: string; paddle_price_id: string | null; status: string; billing_interval: string | null; current_period_start: string | null; current_period_end: string | null; cancel_at_period_end: boolean; last_event_occurred_at: string | null; updated_at: string }
export interface AuditEvent { id: string; seq: number; org_id: string; actor_type: string; event_type: string; resource_type: string; resource_id: string | null; metadata: Record<string, unknown>; previous_event_hash: string | null; event_hash: string; created_at: string }

/**
 * Persistence boundary. The SQLite implementation below is the local-first adapter; a Postgres adapter
 * implements the same interface against migrations/postgres (tenant scoping is explicit in every method).
 */
export interface CapRepository {
  insertOrganization(o: Organization): void;
  insertOwner(orgId: string, user: User, at: string): void;
  insertSigningKey(k: SigningKey): void;
  insertApi(a: Api): void;
  insertInvitation(i: Omit<Invitation, "consumer">): void;
  getOrganization(id: string): Organization | null;
  setOrganizationPlan(id: string, plan: Plan): void;
  getOwner(orgId: string): User | null;
  listApis(orgId: string): Api[];
  getApi(orgId: string, apiId: string): Api | null;
  listSigningKeys(orgId: string): SigningKey[];
  listReleases(orgId: string, apiId?: string): Release[];
  getRelease(orgId: string, releaseId: string): Release | null;
  getReleaseByManifest(apiId: string, manifestSha: string): Release | null;
  insertRelease(r: Release): void;
  archiveRelease(orgId: string, releaseId: string): boolean;
  listInvitations(apiId: string): Invitation[];
  getInvitation(apiId: string, consumerOrgId: string): Invitation | null;
  listReceipts(orgId: string, releaseId: string): StoredReceipt[];
  getReceiptByReceiptId(receiptId: string): StoredReceipt | null;
  insertReceipt(r: StoredReceipt): void;
  getShareLinkByHash(tokenHash: string): ShareLink | null;
  insertShareLink(s: ShareLink): void;
  incrementShareLinkUse(id: string): void;
  listShareLinks(orgId: string, releaseId: string): ShareLink[];
  listApiKeys(orgId: string): ApiKey[];
  getApiKeyByPrefix(prefix: string): ApiKey | null;
  insertApiKey(k: ApiKey): void;
  revokeApiKey(orgId: string, id: string, at: string): boolean;
  touchApiKey(id: string, at: string): void;
  getSubscription(orgId: string): Subscription | null;
  getSubscriptionByPaddleId(paddleId: string): Subscription | null;
  upsertSubscription(s: Subscription): void;
  insertWebhookEvent(e: { event_id: string; event_type: string; occurred_at: string; received_at: string }): boolean;
  completeWebhookEvent(eventId: string, status: string, result: string): void;
  lastAuditEvent(orgId: string): AuditEvent | null;
  insertAuditEvent(e: AuditEvent): void;
  listAuditEvents(orgId: string, limit: number): AuditEvent[];
  transaction<T>(fn: () => T): T;
}

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const p = <T>(v: unknown) => JSON.parse(String(v)) as T;

const toOrg = (r: Row): Organization => ({ id: String(r.id), org_slug: String(r.org_slug), display_name: String(r.display_name), identity_uri: String(r.identity_uri), plan: r.plan as Plan, status: String(r.status), created_at: String(r.created_at) });
const toRelease = (r: Row): Release => ({
  id: String(r.id), org_id: String(r.org_id), api_id: String(r.api_id), release_version: String(r.release_version), environment: String(r.environment),
  manifest_sha256: String(r.manifest_sha256), diff_sha256: String(r.diff_sha256), openapi_sha256: String(r.openapi_sha256),
  manifest: p(r.manifest_json), diff: p(r.diff_json), openapi_canonical: p(r.openapi_canonical_json),
  classification: String(r.classification), status: r.status as Release["status"], created_at: String(r.created_at)
});
const toReceipt = (r: Row): StoredReceipt => ({
  id: String(r.id), provider_org_id: String(r.provider_org_id), consumer_org_id: String(r.consumer_org_id), release_id: String(r.release_id),
  receipt_id: String(r.receipt_id), receipt_sha256: String(r.receipt_sha256), receipt: p(r.receipt_json), attestation_mode: r.attestation_mode as StoredReceipt["attestation_mode"],
  result: r.result as StoredReceipt["result"], signer_key_id: String(r.signer_key_id), issued_at: String(r.issued_at), expires_at: s(r.expires_at), created_at: String(r.created_at)
});
const toShare = (r: Row): ShareLink => ({ id: String(r.id), org_id: String(r.org_id), release_id: String(r.release_id), token_hash: String(r.token_hash), permission: "acceptance", expires_at: String(r.expires_at), revoked_at: s(r.revoked_at), max_uses: r.max_uses === null ? null : Number(r.max_uses), use_count: Number(r.use_count), created_at: String(r.created_at) });
const toApiKey = (r: Row): ApiKey => ({ id: String(r.id), org_id: String(r.org_id), key_prefix: String(r.key_prefix), key_hash: String(r.key_hash), scopes: p(r.scopes), name: String(r.name), expires_at: s(r.expires_at), last_used_at: s(r.last_used_at), revoked_at: s(r.revoked_at), created_at: String(r.created_at) });
const toSub = (r: Row): Subscription => ({ id: String(r.id), org_id: String(r.org_id), paddle_customer_id: s(r.paddle_customer_id), paddle_subscription_id: String(r.paddle_subscription_id), paddle_price_id: s(r.paddle_price_id), status: String(r.status), billing_interval: s(r.billing_interval), current_period_start: s(r.current_period_start), current_period_end: s(r.current_period_end), cancel_at_period_end: Number(r.cancel_at_period_end) === 1, last_event_occurred_at: s(r.last_event_occurred_at), updated_at: String(r.updated_at) });
const toAudit = (r: Row): AuditEvent => ({ id: String(r.id), seq: Number(r.seq), org_id: String(r.org_id), actor_type: String(r.actor_type), event_type: String(r.event_type), resource_type: String(r.resource_type), resource_id: s(r.resource_id), metadata: p(r.metadata_json), previous_event_hash: s(r.previous_event_hash), event_hash: String(r.event_hash), created_at: String(r.created_at) });

export class SqliteRepository implements CapRepository {
  constructor(private readonly db: DatabaseSync) {}

  private one(sql: string, ...args: (string | number | null)[]): Row | undefined {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }
  private all(sql: string, ...args: (string | number | null)[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[];
  }
  private run(sql: string, ...args: (string | number | null)[]): number {
    return Number(this.db.prepare(sql).run(...args).changes);
  }

  insertOrganization(o: Organization) {
    this.run("INSERT INTO organizations (id, org_slug, display_name, identity_uri, plan, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)", o.id, o.org_slug, o.display_name, o.identity_uri, o.plan, o.status, o.created_at, o.created_at);
  }
  insertOwner(orgId: string, u: User, at: string) {
    this.run("INSERT INTO users (id, email, name, auth_provider, auth_subject, created_at) VALUES (?,?,?,?,?,?)", u.id, u.email, u.name, "local", "local:" + u.id, at);
    this.run("INSERT INTO organization_members (id, org_id, user_id, role, status, created_at) VALUES (?,?,?,?,?,?)", crypto.randomUUID(), orgId, u.id, "owner", "active", at);
  }
  insertSigningKey(k: SigningKey) {
    this.run("INSERT INTO signing_keys (id, org_id, key_id, algorithm, public_key, status, valid_from, valid_until, revoked_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", k.id, k.org_id, k.key_id, k.algorithm, k.public_key, k.status, k.valid_from, k.valid_until, k.revoked_at, k.created_at);
  }
  insertApi(a: Api) {
    this.run("INSERT INTO apis (id, org_id, name, slug, base_url, description, created_at) VALUES (?,?,?,?,?,?,?)", a.id, a.org_id, a.name, a.slug, a.base_url, a.description, a.created_at);
  }
  insertInvitation(i: Omit<Invitation, "consumer">) {
    this.run("INSERT INTO consumer_invitations (id, provider_org_id, consumer_org_id, api_id, key_document_json, status, created_at) VALUES (?,?,?,?,?,?,?)", i.id, i.provider_org_id, i.consumer_org_id, i.api_id, JSON.stringify(i.key_document), i.status, i.created_at);
  }
  getOrganization(id: string) { const r = this.one("SELECT * FROM organizations WHERE id = ?", id); return r ? toOrg(r) : null; }
  setOrganizationPlan(id: string, plan: Plan) { this.run("UPDATE organizations SET plan = ?, updated_at = ? WHERE id = ?", plan, new Date().toISOString(), id); }
  getOwner(orgId: string) {
    const r = this.one("SELECT u.id, u.email, u.name FROM users u JOIN organization_members m ON m.user_id = u.id WHERE m.org_id = ? AND m.role = 'owner' AND m.status = 'active' ORDER BY m.created_at LIMIT 1", orgId);
    return r ? { id: String(r.id), email: String(r.email), name: s(r.name) } : null;
  }
  listApis(orgId: string) { return this.all("SELECT * FROM apis WHERE org_id = ? AND archived_at IS NULL ORDER BY created_at", orgId) as unknown as Api[]; }
  getApi(orgId: string, apiId: string) { return (this.one("SELECT * FROM apis WHERE org_id = ? AND id = ?", orgId, apiId) as unknown as Api) ?? null; }
  listSigningKeys(orgId: string) { return this.all("SELECT * FROM signing_keys WHERE org_id = ? ORDER BY valid_from", orgId) as unknown as SigningKey[]; }
  listReleases(orgId: string, apiId?: string) {
    const rows = apiId ? this.all("SELECT * FROM releases WHERE org_id = ? AND api_id = ? ORDER BY created_at DESC", orgId, apiId) : this.all("SELECT * FROM releases WHERE org_id = ? ORDER BY created_at DESC", orgId);
    return rows.map(toRelease);
  }
  getRelease(orgId: string, releaseId: string) { const r = this.one("SELECT * FROM releases WHERE org_id = ? AND id = ?", orgId, releaseId); return r ? toRelease(r) : null; }
  getReleaseByManifest(apiId: string, manifestSha: string) { const r = this.one("SELECT * FROM releases WHERE api_id = ? AND manifest_sha256 = ?", apiId, manifestSha); return r ? toRelease(r) : null; }
  insertRelease(r: Release) {
    this.run("INSERT INTO releases (id, org_id, api_id, release_version, environment, manifest_sha256, diff_sha256, openapi_sha256, manifest_json, diff_json, openapi_canonical_json, classification, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      r.id, r.org_id, r.api_id, r.release_version, r.environment, r.manifest_sha256, r.diff_sha256, r.openapi_sha256, JSON.stringify(r.manifest), JSON.stringify(r.diff), JSON.stringify(r.openapi_canonical), r.classification, r.status, r.created_at);
  }
  archiveRelease(orgId: string, releaseId: string) { return this.run("UPDATE releases SET status = 'archived' WHERE org_id = ? AND id = ? AND status = 'published'", orgId, releaseId) === 1; }
  listInvitations(apiId: string) {
    return this.all("SELECT i.*, o.id AS o_id, o.org_slug, o.display_name, o.identity_uri, o.plan, o.status AS o_status, o.created_at AS o_created FROM consumer_invitations i JOIN organizations o ON o.id = i.consumer_org_id WHERE i.api_id = ? AND i.status = 'active' ORDER BY o.display_name", apiId).map((r) => this.toInvitation(r));
  }
  getInvitation(apiId: string, consumerOrgId: string) {
    const r = this.one("SELECT i.*, o.id AS o_id, o.org_slug, o.display_name, o.identity_uri, o.plan, o.status AS o_status, o.created_at AS o_created FROM consumer_invitations i JOIN organizations o ON o.id = i.consumer_org_id WHERE i.api_id = ? AND i.consumer_org_id = ? AND i.status = 'active'", apiId, consumerOrgId);
    return r ? this.toInvitation(r) : null;
  }
  private toInvitation(r: Row): Invitation {
    return {
      id: String(r.id), provider_org_id: String(r.provider_org_id), consumer_org_id: String(r.consumer_org_id), api_id: String(r.api_id), key_document: p(r.key_document_json), status: r.status as Invitation["status"], created_at: String(r.created_at),
      consumer: toOrg({ id: r.o_id, org_slug: r.org_slug, display_name: r.display_name, identity_uri: r.identity_uri, plan: r.plan, status: r.o_status, created_at: r.o_created })
    };
  }
  listReceipts(orgId: string, releaseId: string) { return this.all("SELECT * FROM acceptance_receipts WHERE provider_org_id = ? AND release_id = ? ORDER BY issued_at", orgId, releaseId).map(toReceipt); }
  getReceiptByReceiptId(receiptId: string) { const r = this.one("SELECT * FROM acceptance_receipts WHERE receipt_id = ?", receiptId); return r ? toReceipt(r) : null; }
  insertReceipt(r: StoredReceipt) {
    this.run("INSERT INTO acceptance_receipts (id, provider_org_id, consumer_org_id, release_id, receipt_id, receipt_sha256, receipt_json, attestation_mode, result, signer_key_id, issued_at, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      r.id, r.provider_org_id, r.consumer_org_id, r.release_id, r.receipt_id, r.receipt_sha256, JSON.stringify(r.receipt), r.attestation_mode, r.result, r.signer_key_id, r.issued_at, r.expires_at, r.created_at);
  }
  getShareLinkByHash(tokenHash: string) { const r = this.one("SELECT * FROM share_links WHERE token_hash = ?", tokenHash); return r ? toShare(r) : null; }
  insertShareLink(x: ShareLink) {
    this.run("INSERT INTO share_links (id, org_id, release_id, token_hash, permission, expires_at, revoked_at, max_uses, use_count, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", x.id, x.org_id, x.release_id, x.token_hash, x.permission, x.expires_at, x.revoked_at, x.max_uses, x.use_count, x.created_at);
  }
  incrementShareLinkUse(id: string) { this.run("UPDATE share_links SET use_count = use_count + 1 WHERE id = ?", id); }
  listShareLinks(orgId: string, releaseId: string) { return this.all("SELECT * FROM share_links WHERE org_id = ? AND release_id = ? ORDER BY created_at DESC", orgId, releaseId).map(toShare); }
  listApiKeys(orgId: string) { return this.all("SELECT * FROM api_keys WHERE org_id = ? ORDER BY created_at DESC", orgId).map(toApiKey); }
  getApiKeyByPrefix(prefix: string) { const r = this.one("SELECT * FROM api_keys WHERE key_prefix = ?", prefix); return r ? toApiKey(r) : null; }
  insertApiKey(k: ApiKey) {
    this.run("INSERT INTO api_keys (id, org_id, key_prefix, key_hash, scopes, name, expires_at, last_used_at, revoked_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", k.id, k.org_id, k.key_prefix, k.key_hash, JSON.stringify(k.scopes), k.name, k.expires_at, k.last_used_at, k.revoked_at, k.created_at);
  }
  revokeApiKey(orgId: string, id: string, at: string) { return this.run("UPDATE api_keys SET revoked_at = ? WHERE org_id = ? AND id = ? AND revoked_at IS NULL", at, orgId, id) === 1; }
  touchApiKey(id: string, at: string) { this.run("UPDATE api_keys SET last_used_at = ? WHERE id = ?", at, id); }
  getSubscription(orgId: string) { const r = this.one("SELECT * FROM paddle_subscriptions WHERE org_id = ? ORDER BY updated_at DESC LIMIT 1", orgId); return r ? toSub(r) : null; }
  getSubscriptionByPaddleId(id: string) { const r = this.one("SELECT * FROM paddle_subscriptions WHERE paddle_subscription_id = ?", id); return r ? toSub(r) : null; }
  upsertSubscription(x: Subscription) {
    this.run(
      "INSERT INTO paddle_subscriptions (id, org_id, paddle_customer_id, paddle_subscription_id, paddle_price_id, status, billing_interval, current_period_start, current_period_end, cancel_at_period_end, last_event_occurred_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) " +
        "ON CONFLICT (paddle_subscription_id) DO UPDATE SET paddle_customer_id = excluded.paddle_customer_id, paddle_price_id = excluded.paddle_price_id, status = excluded.status, billing_interval = excluded.billing_interval, current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end, last_event_occurred_at = excluded.last_event_occurred_at, updated_at = excluded.updated_at",
      x.id, x.org_id, x.paddle_customer_id, x.paddle_subscription_id, x.paddle_price_id, x.status, x.billing_interval, x.current_period_start, x.current_period_end, x.cancel_at_period_end ? 1 : 0, x.last_event_occurred_at, x.updated_at
    );
  }
  insertWebhookEvent(e: { event_id: string; event_type: string; occurred_at: string; received_at: string }) {
    return this.run("INSERT INTO paddle_webhook_events (event_id, event_type, occurred_at, signature_verified, processing_status, received_at) VALUES (?,?,?,1,'received',?) ON CONFLICT (event_id) DO NOTHING", e.event_id, e.event_type, e.occurred_at, e.received_at) === 1;
  }
  completeWebhookEvent(eventId: string, status: string, result: string) { this.run("UPDATE paddle_webhook_events SET processing_status = ?, result = ? WHERE event_id = ?", status, result, eventId); }
  lastAuditEvent(orgId: string) { const r = this.one("SELECT * FROM audit_events WHERE org_id = ? ORDER BY seq DESC LIMIT 1", orgId); return r ? toAudit(r) : null; }
  insertAuditEvent(e: AuditEvent) {
    this.run("INSERT INTO audit_events (id, seq, org_id, actor_user_id, actor_type, event_type, resource_type, resource_id, metadata_json, previous_event_hash, event_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      e.id, e.seq, e.org_id, null, e.actor_type, e.event_type, e.resource_type, e.resource_id, JSON.stringify(e.metadata), e.previous_event_hash, e.event_hash, e.created_at);
  }
  listAuditEvents(orgId: string, limit: number) { return this.all("SELECT * FROM audit_events WHERE org_id = ? ORDER BY seq DESC LIMIT ?", orgId, limit).map(toAudit); }
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}
