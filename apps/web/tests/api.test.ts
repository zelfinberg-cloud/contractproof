import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { canonicalize, signReceipt, withoutSignature, type ConsumerAcceptanceReceipt } from "@contractproof/cap-spec";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const DEMO = resolve(process.cwd(), "../../examples/payments-ledger");
const TOKEN = "demo_cap1_payments_ledger_v2_7Qm4xR9tK2wZ8pL3nV6s";
const V2 = "c3e6a9b2-4d7f-4a0c-9e3b-5f8d1a4c7e02";
const V1 = "a1c4e7f0-2b5d-4e8a-9c1f-3d6b9e2a5c80";
const ORIGIN = "http://localhost:3100";
const SECRET = "pdl_ntfset_test_secret_0123456789";
const dir = mkdtempSync(join(tmpdir(), "cap-web-"));

const load = (p: string) => JSON.parse(readFileSync(join(DEMO, p), "utf8"));
const initechKey = load("keys/initech-billing.demo.key").private_key as string;
const initechReceipt = () => load("receipts/initech-billing.receipt.cap.json") as ConsumerAcceptanceReceipt;
const resign = (r: ConsumerAcceptanceReceipt, key = initechKey) => signReceipt(withoutSignature(r), key);

type H = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
async function call(h: unknown, method: string, path: string, opts: { body?: unknown; raw?: string; headers?: Record<string, string>; params?: Record<string, string>; sameOrigin?: boolean } = {}) {
  const headers: Record<string, string> = { host: "localhost:3100", ...(opts.sameOrigin === false ? {} : { origin: ORIGIN }), ...opts.headers };
  let body: string | undefined;
  if (opts.raw !== undefined) body = opts.raw;
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] ??= "application/json";
  }
  const res = await (h as H)(new Request(ORIGIN + path, { method, headers, body }), { params: Promise.resolve(opts.params ?? {}) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

let routes: Record<string, Record<string, unknown>>;
let repoMod: typeof import("../src/server/context");
let rate: typeof import("../src/server/security/http");

beforeAll(async () => {
  process.env.DATABASE_URL = "file:" + join(dir, "test.db");
  process.env.CONTRACTPROOF_AUTH_MODE = "local";
  process.env.APP_URL = ORIGIN;
  delete process.env.PADDLE_API_KEY;
  delete process.env.PADDLE_WEBHOOK_SECRET;
  repoMod = await import("../src/server/context");
  rate = await import("../src/server/security/http");
  routes = {
    health: await import("../src/app/api/health/route"),
    keys: await import("../src/app/api/well-known/cap-keys/route"),
    releases: await import("../src/app/api/releases/route"),
    release: await import("../src/app/api/releases/[releaseId]/route"),
    diff: await import("../src/app/api/releases/[releaseId]/diff/route"),
    releaseReceipts: await import("../src/app/api/releases/[releaseId]/receipts/route"),
    share: await import("../src/app/api/releases/[releaseId]/share-links/route"),
    verify: await import("../src/app/api/receipts/verify/route"),
    receipts: await import("../src/app/api/receipts/route"),
    portal: await import("../src/app/api/verify/[token]/route"),
    bundle: await import("../src/app/api/verify/[token]/bundle/route"),
    portalSubmit: await import("../src/app/api/verify/[token]/receipts/route"),
    webhook: await import("../src/app/api/webhooks/paddle/route"),
    checkout: await import("../src/app/api/billing/checkout/route"),
    apiKeys: await import("../src/app/api/organizations/current/api-keys/route"),
    apiKey: await import("../src/app/api/organizations/current/api-keys/[id]/route")
  };
});
beforeEach(() => rate.resetRateLimits());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("system", () => {
  it("health reports ok after migrating and seeding", async () => {
    const r = await call(routes.health!.GET, "GET", "/api/health");
    expect(r.status).toBe(200);
    expect(r.json.status).toBe("ok");
  });
  it("serves the provider cap.keys.v1 document", async () => {
    const r = await call(routes.keys!.GET, "GET", "/.well-known/cap-keys.json");
    expect(r.json).toEqual(load("keys/ledgerly.cap-keys.json"));
  });
});

describe("releases", () => {
  it("lists seeded releases with the consumer matrix and gate", async () => {
    const r = await call(routes.releases!.GET, "GET", "/api/releases");
    expect(r.status).toBe(200);
    const v2 = r.json.data.find((x: { release: { id: string } }) => x.release.id === V2);
    expect(v2.release.manifest_sha256).toMatch(/^1c90e754/);
    expect(v2.gate).toMatchObject({ state: "BLOCKED", required: 5, accepted: 3, verified_replay: 2, self_reported: 1, rejected: 1, pending: 1 });
    expect(v2.matrix.map((m: { status: string }) => m.status).sort()).toEqual(["PENDING", "REJECTED", "SELF_REPORTED", "VERIFIED_REPLAY", "VERIFIED_REPLAY"]);
  });
  it("returns the signed diff and 404s unknown or malformed ids", async () => {
    expect((await call(routes.diff!.GET, "GET", "/x", { params: { releaseId: V2 } })).json.schema_id).toBe("cap.diff.v1");
    expect((await call(routes.release!.GET, "GET", "/x", { params: { releaseId: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
    expect((await call(routes.release!.GET, "GET", "/x", { params: { releaseId: "../../etc" } })).status).toBe(404);
  });
  it("rejects cross-site and token-less writes", async () => {
    const body = { manifest: load("releases/v2/release.manifest.cap.json"), diff: load("releases/v2/compatibility.diff.cap.json"), openapi_canonical: load("releases/v2/openapi.canonical.json") };
    expect((await call(routes.releases!.POST, "POST", "/api/releases", { body, headers: { origin: "https://evil.example" } })).json.error.code).toBe("CSRF_REJECTED");
    expect((await call(routes.releases!.POST, "POST", "/api/releases", { body, sameOrigin: false })).json.error.code).toBe("CSRF_REJECTED");
    expect((await call(routes.releases!.POST, "POST", "/api/releases", { body, headers: { authorization: "Bearer cap_live_" + "A".repeat(32) } })).status).toBe(401);
  });
  it("registers provider-signed releases idempotently and rejects tampering", async () => {
    const created = await call(routes.apiKeys!.POST, "POST", "/x", { body: { name: "ci", scopes: ["release:write", "release:read"] } });
    expect(created.status).toBe(201);
    const auth = { authorization: "Bearer " + created.json.token };
    const body = { manifest: load("releases/v2/release.manifest.cap.json"), diff: load("releases/v2/compatibility.diff.cap.json"), openapi_canonical: load("releases/v2/openapi.canonical.json") };
    const again = await call(routes.releases!.POST, "POST", "/api/releases", { body, headers: auth, sameOrigin: false });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ release_id: V2, created: false });
    const tampered = structuredClone(body);
    tampered.manifest.release.version = "2.0.1";
    const bad = await call(routes.releases!.POST, "POST", "/api/releases", { body: tampered, headers: auth, sameOrigin: false });
    expect(bad.status).toBe(422);
    const wrongSpec = { ...body, openapi_canonical: load("releases/v1/openapi.canonical.json") };
    expect((await call(routes.releases!.POST, "POST", "/api/releases", { body: wrongSpec, headers: auth, sameOrigin: false })).json.error.code).toBe("HASH_MISMATCH");
  });
});

describe("public receipt verification", () => {
  const evidence = () => ({ receipt: load("receipts/northwind-treasury.receipt.cap.json"), manifest: load("releases/v2/release.manifest.cap.json"), diff: load("releases/v2/compatibility.diff.cap.json"), consumer_keys: load("keys/northwind-treasury.cap-keys.json"), provider_keys: load("keys/ledgerly.cap-keys.json") });
  it("verifies a real receipt", async () => {
    const r = await call(routes.verify!.POST, "POST", "/api/receipts/verify", { body: evidence() });
    expect(r.json.overall).toBe("VALID");
    expect(r.json.labels).toContain("VERIFIED_REPLAY");
  });
  it("flags a one-byte tamper as SIGNATURE_INVALID", async () => {
    const e = evidence();
    e.receipt.consumer_org_identity.display_name = "Northwind Treasurz";
    const r = await call(routes.verify!.POST, "POST", "/api/receipts/verify", { body: e });
    expect(r.json.overall).toBe("INVALID");
    expect(r.json.labels).toContain("SIGNATURE_INVALID");
  });
  it("enforces strict JSON intake", async () => {
    expect((await call(routes.verify!.POST, "POST", "/x", { raw: '{"receipt":{},"receipt":{}}', headers: { "content-type": "application/json" } })).json.error.code).toBe("MALFORMED_JSON");
    expect((await call(routes.verify!.POST, "POST", "/x", { raw: "{}", headers: { "content-type": "text/plain" } })).status).toBe(415);
    const deep = "[".repeat(40) + "]".repeat(40);
    expect((await call(routes.verify!.POST, "POST", "/x", { raw: '{"receipt":' + deep + "}", headers: { "content-type": "application/json" } })).status).toBe(400);
  });
  it("rate-limits the public endpoint", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 32; i++) statuses.push((await call(routes.verify!.POST, "POST", "/x", { raw: "{}", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" } })).status);
    expect(statuses).toContain(429);
  });
});

describe("zero-login portal", () => {
  it("exposes only the token's release evidence with no-referrer", async () => {
    const r = await call(routes.portal!.GET, "GET", "/x", { params: { token: TOKEN } });
    expect(r.status).toBe(200);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.json.provider_signatures.verified).toBe(true);
    expect(r.json.release.release_id).toBe(V2);
    expect(JSON.stringify(r.json)).not.toContain("consumer_invitations");
    const b = await call(routes.bundle!.GET, "GET", "/x", { params: { token: TOKEN } });
    expect(b.json.schema_id).toBe("cap.bundle.v1");
  });
  it("returns a uniform 404 for unknown, malformed and expired tokens", async () => {
    for (const token of ["x".repeat(43), "short", "../../../etc/passwd"]) {
      const r = await call(routes.portal!.GET, "GET", "/x", { params: { token } });
      expect(r.status).toBe(404);
      expect(r.json.error.code).toBe("SHARE_LINK_NOT_FOUND");
    }
    const repo = await repoMod.getRepository();
    const { createShareLink } = await import("../src/server/services/share-links");
    const v2 = repo.getRelease(repoMod.DEMO_PROVIDER_ORG_ID, V2)!;
    const { token } = createShareLink(repo, v2, { actor: "test", expiresInSeconds: 300, now: "2026-01-01T00:00:00.000Z" });
    expect((await call(routes.portal!.GET, "GET", "/x", { params: { token } })).status).toBe(404);
  });
  it("accepts a real signed receipt once, idempotently", async () => {
    const first = await call(routes.portalSubmit!.POST, "POST", "/x", { params: { token: TOKEN }, body: { receipt: initechReceipt() } });
    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({ accepted_for_storage: true, duplicate: false, cryptographic_verification: "valid", attestation_mode: "verified_replay", consumer_result: "accepted" });
    const dup = await call(routes.portalSubmit!.POST, "POST", "/x", { params: { token: TOKEN }, body: { receipt: initechReceipt() } });
    expect(dup.status).toBe(200);
    expect(dup.json.duplicate).toBe(true);
    const list = await call(routes.releaseReceipts!.GET, "GET", "/x", { params: { releaseId: V2 } });
    expect(list.json.data).toHaveLength(5);
  });
  it("rejects tampered, mismatched, expired, uninvited and replayed receipts", async () => {
    const submit = (receipt: unknown, extra: Record<string, unknown> = {}) => call(routes.portalSubmit!.POST, "POST", "/x", { params: { token: TOKEN }, body: { receipt, ...extra } });
    const tampered = initechReceipt();
    tampered.consumer_test_summary.runner.runtime_digest = "0".repeat(64);
    expect((await submit(tampered)).json.error.code).toBe("INVALID_RECEIPT_SIGNATURE");

    const v1 = load("releases/v1/release.manifest.cap.json");
    const { artifactSha256 } = await import("@contractproof/cap-spec");
    const wrongRelease = resign({ ...initechReceipt(), receipt_id: "11111111-1111-4111-8111-111111111111", provider_manifest_sha256: artifactSha256(v1) });
    expect((await submit(wrongRelease)).json.error.code).toBe("RECEIPT_RELEASE_MISMATCH");

    expect((await submit(load("receipts/expired.receipt.cap.json"))).json.error.code).toBe("RECEIPT_EXPIRED");

    const stranger = resign({ ...initechReceipt(), receipt_id: "22222222-2222-4222-8222-222222222222", consumer_org_identity: { org_id: "99999999-9999-4999-8999-999999999999", display_name: "Mallory", identity_uri: "https://mallory.example" } });
    const s = await submit(stranger);
    expect(s.status).toBe(403);
    expect(s.json.error.code).toBe("CONSUMER_NOT_INVITED");

    const impostor = resign({ ...initechReceipt(), receipt_id: "33333333-3333-4333-8333-333333333333", consumer_org_identity: load("receipts/acme-checkout.receipt.cap.json").consumer_org_identity });
    expect((await submit(impostor)).status).toBe(422);

    const replay = resign({ ...initechReceipt(), issued_at: "2026-12-11T11:21:00.000Z" });
    const rp = await submit(replay);
    expect(rp.status).toBe(409);
    expect(rp.json.error.code).toBe("RECEIPT_REPLAY");

    expect((await submit(initechReceipt(), { receipt_sha256: "0".repeat(64) })).json.error.code).toBe("HASH_MISMATCH");
    expect((await call(routes.portalSubmit!.POST, "POST", "/x", { params: { token: TOKEN }, body: { receipt: initechReceipt() }, headers: { origin: "https://evil.example" } })).status).toBe(403);
  });
  it("keeps receipts append-only at the database level", async () => {
    const repo = await repoMod.getRepository();
    const db = (repo as unknown as { db: { prepare(s: string): { run(): unknown } } }).db;
    expect(() => db.prepare("UPDATE acceptance_receipts SET result = 'accepted'").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM acceptance_receipts").run()).toThrow(/append-only/);
  });
});

describe("tenancy, tokens and share links", () => {
  it("creates show-once share links bound to one release", async () => {
    const r = await call(routes.share!.POST, "POST", "/x", { params: { releaseId: V2 }, body: { permission: "acceptance", expires_in_seconds: 604800, max_uses: 1 } });
    expect(r.status).toBe(201);
    const token = String(r.json.url).split("/verify/")[1]!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await call(routes.portal!.GET, "GET", "/x", { params: { token } })).status).toBe(200);
    expect((await call(routes.share!.POST, "POST", "/x", { params: { releaseId: V2 }, body: { expires_in_seconds: 5 } })).status).toBe(422);
  });
  it("scopes API tokens and isolates organisations", async () => {
    const repo = await repoMod.getRepository();
    const { createApiToken } = await import("../src/server/services/api-tokens");
    repo.insertOrganization({ id: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b", org_slug: "other", display_name: "Other Co", identity_uri: "https://other.example", plan: "free", status: "active", created_at: "2026-12-01T00:00:00.000Z" });
    const other = createApiToken(repo, "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b", { name: "other", scopes: ["release:read", "receipt:read"] }, "test");
    const auth = { authorization: "Bearer " + other.token };
    expect((await call(routes.release!.GET, "GET", "/x", { params: { releaseId: V2 }, headers: auth, sameOrigin: false })).status).toBe(404);
    expect((await call(routes.releaseReceipts!.GET, "GET", "/x", { params: { releaseId: V1 }, headers: auth, sameOrigin: false })).status).toBe(404);
    expect((await call(routes.releases!.GET, "GET", "/api/releases", { headers: auth, sameOrigin: false })).json.data).toEqual([]);
    expect((await call(routes.releases!.POST, "POST", "/api/releases", { body: {}, headers: auth, sameOrigin: false })).json.error.code).toBe("INSUFFICIENT_SCOPE");

    const mine = await call(routes.apiKeys!.POST, "POST", "/x", { body: { name: "reader", scopes: ["release:read"] } });
    const mineAuth = { authorization: "Bearer " + mine.json.token };
    expect((await call(routes.releases!.GET, "GET", "/api/releases", { headers: mineAuth, sameOrigin: false })).json.data).toHaveLength(2);
    expect((await call(routes.apiKey!.DELETE, "DELETE", "/x", { params: { id: mine.json.key.id } })).status).toBe(200);
    expect((await call(routes.releases!.GET, "GET", "/api/releases", { headers: mineAuth, sameOrigin: false })).status).toBe(401);
    const list = await call(routes.apiKeys!.GET, "GET", "/x");
    expect(JSON.stringify(list.json)).not.toContain(mine.json.token);
  });
});

describe("Paddle billing", () => {
  const sign = (body: string, ts = Math.floor(Date.now() / 1000), secret = SECRET) => "ts=" + ts + ";h1=" + createHmac("sha256", secret).update(ts + ":" + body).digest("hex");
  const event = (id: string, type: string, occurred: string, status: string, price = "pri_growth_test") =>
    JSON.stringify({ event_id: id, event_type: type, occurred_at: occurred, data: { id: "sub_01test", status, customer_id: "ctm_01test", items: [{ price: { id: price } }], custom_data: { org_id: repoMod.DEMO_PROVIDER_ORG_ID }, current_billing_period: { starts_at: "2026-12-13T00:00:00Z", ends_at: "2027-01-13T00:00:00Z" }, billing_cycle: { interval: "month", frequency: 1 } } });
  const post = (raw: string, sig: string | null) => call(routes.webhook!.POST, "POST", "/api/webhooks/paddle", { raw, headers: sig ? { "paddle-signature": sig, "content-type": "application/json" } : { "content-type": "application/json" }, sameOrigin: false });

  it("is unavailable until a webhook secret is configured", async () => {
    expect((await post("{}", null)).status).toBe(503);
    const r = await call(routes.checkout!.POST, "POST", "/x", { body: { plan: "team" } });
    expect(r.status).toBe(503);
    expect(r.json.error.code).toBe("BILLING_NOT_CONFIGURED");
  });
  it("verifies HMAC signatures, timestamps and idempotency, and reconciles the plan", async () => {
    process.env.PADDLE_WEBHOOK_SECRET = SECRET;
    process.env.PADDLE_PRICE_GROWTH = "pri_growth_test";
    const repo = await repoMod.getRepository();
    const body = event("evt_01", "subscription.created", "2026-12-13T10:00:00Z", "active");
    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, sign(body, undefined, "wrong-secret"))).status).toBe(401);
    expect((await post(body, sign(body, Math.floor(Date.now() / 1000) - 3600))).status).toBe(401);
    expect((await post(body + " ", sign(body))).status).toBe(401);
    const ok = await post(body, sign(body));
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ received: true, duplicate: false, status: "processed" });
    expect(repo.getOrganization(repoMod.DEMO_PROVIDER_ORG_ID)!.plan).toBe("growth");
    expect((await post(body, sign(body))).json.duplicate).toBe(true);

    const ts = Math.floor(Date.now() / 1000);
    const rotated = "ts=" + ts + ";h1=" + "0".repeat(64) + ";h1=" + createHmac("sha256", SECRET).update(ts + ":" + body).digest("hex");
    expect((await post(body, rotated)).status).toBe(200);

    const stale = event("evt_00", "subscription.updated", "2026-12-13T09:00:00Z", "canceled");
    expect((await post(stale, sign(stale))).json.status).toBe("ignored");
    expect(repo.getOrganization(repoMod.DEMO_PROVIDER_ORG_ID)!.plan).toBe("growth");

    const cancel = event("evt_02", "subscription.canceled", "2026-12-13T11:00:00Z", "canceled");
    expect((await post(cancel, sign(cancel))).status).toBe(200);
    expect(repo.getOrganization(repoMod.DEMO_PROVIDER_ORG_ID)!.plan).toBe("free");
    expect(repo.getSubscription(repoMod.DEMO_PROVIDER_ORG_ID)!.status).toBe("canceled");
  });
});

describe("audit trail", () => {
  it("is a valid hash chain", async () => {
    const { sha256 } = await import("../src/server/security/crypto");
    const repo = await repoMod.getRepository();
    const events = repo.listAuditEvents(repoMod.DEMO_PROVIDER_ORG_ID, 1000).reverse();
    expect(events.length).toBeGreaterThan(8);
    let prev: string | null = null;
    events.forEach((e, i) => {
      expect(e.seq).toBe(i + 1);
      expect(e.previous_event_hash).toBe(prev);
      const { id: _id, event_hash, ...body } = e;
      expect(event_hash).toBe(sha256(canonicalize(body)));
      prev = event_hash;
    });
  });
});
