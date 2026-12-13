import { createHmac } from "node:crypto";
import { parseStrictJson } from "@contractproof/cap-spec";
import { config } from "../config";
import type { CapRepository, Plan, Subscription } from "../repository";
import { HttpError } from "../security/http";
import { newId, nowIso, timingSafeEqualHex } from "../security/crypto";
import { appendAudit } from "./audit";

export const PLANS: { id: Plan; name: string; price: number; blurb: string; features: string[] }[] = [
  { id: "free", name: "Community", price: 0, blurb: "Open-source CLI, spec, GitHub Action and offline inspector.", features: ["Local OpenAPI diff", "Local signing & verification", "Portable CAP-1 JSON", "GitHub Action", "Offline receipt inspector"] },
  { id: "team", name: "Team", price: 149, blurb: "5 seats, 5 APIs, hosted releases, consumer acceptance portal.", features: ["1,000 managed receipt records", "Consumer acceptance portal", "Managed release history", "12-month retention"] },
  { id: "growth", name: "Growth", price: 299, blurb: "15 seats, 25 APIs, advanced acceptance matrix and release gates.", features: ["10,000 managed receipt records", "Advanced acceptance matrix", "Release gates & API integrations", "24-month retention"] },
  { id: "scale", name: "Scale", price: 399, blurb: "40 seats, 100 APIs, hosted key management, advanced audit exports.", features: ["50,000 managed receipt records", "Hosted key management", "60-month retention", "Advanced audit exports"] }
];

/**
 * Verifies Paddle's Paddle-Signature header ("ts=<unix>;h1=<hex>[;h1=<hex>]") as HMAC-SHA256 over
 * "<ts>:<raw body>" with the endpoint secret, in constant time, within a timestamp tolerance.
 */
export function verifyPaddleSignature(rawBody: string, header: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = config.paddle.webhookToleranceSeconds): boolean {
  if (!header || !secret) return false;
  let ts: string | null = null;
  const h1: string[] = [];
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) return false;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "ts") ts = v;
    else if (k === "h1") h1.push(v.toLowerCase());
  }
  if (!ts || !/^\d{1,12}$/.test(ts) || !h1.length) return false;
  if (Math.abs(nowSeconds - Number(ts)) > toleranceSeconds) return false;
  const expected = createHmac("sha256", secret).update(ts + ":" + rawBody, "utf8").digest("hex");
  let ok = false;
  for (const sig of h1) ok = timingSafeEqualHex(expected, sig) || ok;
  return ok;
}

export function planForPrice(priceId: string | null | undefined): Plan | null {
  if (!priceId) return null;
  const prices = config.paddle.prices;
  return (Object.keys(prices) as (keyof typeof prices)[]).find((p) => prices[p] !== "" && prices[p] === priceId) ?? null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const ENTITLED = new Set(["active", "trialing", "past_due"]);

export interface WebhookOutcome { duplicate: boolean; status: "processed" | "ignored"; detail: string }

/** Stores the event durably (idempotent on event_id) and reconciles subscription entitlement. */
export function handlePaddleEvent(repo: CapRepository, rawBody: string): WebhookOutcome {
  let event: Obj;
  try {
    event = obj(parseStrictJson(rawBody, { maxBytes: 1024 * 1024, maxDepth: 32 }));
  } catch {
    throw new HttpError(400, "MALFORMED_JSON", "Webhook body is not valid JSON.");
  }
  const eventId = str(event.event_id);
  const eventType = str(event.event_type);
  const occurredAt = str(event.occurred_at);
  if (!eventId || !eventType || !occurredAt || Number.isNaN(Date.parse(occurredAt))) throw new HttpError(400, "INVALID_EVENT", "Webhook event is missing event_id, event_type or occurred_at.");
  return repo.transaction(() => {
    if (!repo.insertWebhookEvent({ event_id: eventId, event_type: eventType, occurred_at: occurredAt, received_at: nowIso() })) return { duplicate: true, status: "processed", detail: "Event already received." };
    const out = reconcile(repo, eventType, occurredAt, obj(event.data));
    repo.completeWebhookEvent(eventId, out.status, out.detail);
    return { duplicate: false, ...out };
  });
}

function reconcile(repo: CapRepository, type: string, occurredAt: string, data: Obj): Omit<WebhookOutcome, "duplicate"> {
  if (!type.startsWith("subscription.")) {
    return type === "transaction.completed" || type === "transaction.payment_failed" ? { status: "processed", detail: "Transaction event recorded; entitlement follows subscription events." } : { status: "ignored", detail: "Event type not used for entitlement." };
  }
  const subId = str(data.id);
  if (!subId) return { status: "ignored", detail: "Subscription id missing." };
  const existing = repo.getSubscriptionByPaddleId(subId);
  const orgId = str(obj(data.custom_data).org_id) ?? existing?.org_id ?? null;
  if (!orgId || !repo.getOrganization(orgId)) return { status: "ignored", detail: "Subscription is not linked to a known organisation." };
  if (existing?.last_event_occurred_at && Date.parse(existing.last_event_occurred_at) > Date.parse(occurredAt)) return { status: "ignored", detail: "Stale event (older than the last applied state)." };
  const items = Array.isArray(data.items) ? data.items : [];
  const priceId = str(obj(obj(items[0]).price).id);
  const status = str(data.status) ?? existing?.status ?? "unknown";
  const period = obj(data.current_billing_period);
  const billingCycle = obj(data.billing_cycle);
  const sub: Subscription = {
    id: existing?.id ?? newId(), org_id: orgId, paddle_customer_id: str(data.customer_id) ?? existing?.paddle_customer_id ?? null, paddle_subscription_id: subId,
    paddle_price_id: priceId ?? existing?.paddle_price_id ?? null, status, billing_interval: str(billingCycle.interval) ?? existing?.billing_interval ?? null,
    current_period_start: str(period.starts_at), current_period_end: str(period.ends_at), cancel_at_period_end: str(obj(data.scheduled_change).action) === "cancel",
    last_event_occurred_at: occurredAt, updated_at: nowIso()
  };
  repo.upsertSubscription(sub);
  const plan: Plan = ENTITLED.has(status) ? planForPrice(sub.paddle_price_id) ?? "free" : "free";
  repo.setOrganizationPlan(orgId, plan);
  appendAudit(repo, { orgId, actor: "paddle", type: "billing." + type, resourceType: "subscription", resourceId: subId, metadata: { status, plan } });
  return { status: "processed", detail: "Subscription " + status + "; plan " + plan + "." };
}

async function paddleRequest(path: string, body: unknown): Promise<Obj> {
  const res = await fetch(config.paddle.apiBase + path, { method: "POST", headers: { Authorization: "Bearer " + config.paddle.apiKey, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new HttpError(502, "BILLING_PROVIDER_ERROR", "Paddle returned HTTP " + res.status + ".");
  return obj(await res.json());
}

/** Creates a Paddle checkout transaction. Entitlement changes only through verified webhooks, never redirects. */
export async function createCheckout(orgId: string, plan: string): Promise<{ checkout_url: string }> {
  if (plan !== "team" && plan !== "growth" && plan !== "scale") throw new HttpError(422, "INVALID_PLAN", "Plan must be team, growth or scale.");
  const priceId = config.paddle.prices[plan];
  if (!config.paddle.apiKey || !priceId) throw new HttpError(503, "BILLING_NOT_CONFIGURED", "Paddle billing is not configured on this server (set PADDLE_API_KEY and PADDLE_PRICE_* ).");
  const data = obj((await paddleRequest("/transactions", { items: [{ price_id: priceId, quantity: 1 }], custom_data: { org_id: orgId } })).data);
  const url = str(obj(data.checkout).url);
  if (!url) throw new HttpError(502, "BILLING_PROVIDER_ERROR", "Paddle did not return a checkout URL.");
  return { checkout_url: url };
}

/** Opens Paddle's hosted customer portal for plan changes, cancellation and invoices. */
export async function createCustomerPortal(repo: CapRepository, orgId: string): Promise<{ portal_url: string }> {
  if (!config.paddle.apiKey) throw new HttpError(503, "BILLING_NOT_CONFIGURED", "Paddle billing is not configured on this server.");
  const sub = repo.getSubscription(orgId);
  if (!sub?.paddle_customer_id) throw new HttpError(404, "NO_SUBSCRIPTION", "This organisation has no Paddle subscription yet.");
  const data = obj((await paddleRequest("/customers/" + encodeURIComponent(sub.paddle_customer_id) + "/portal-sessions", { subscription_ids: [sub.paddle_subscription_id] })).data);
  const url = str(obj(obj(data.urls).general).overview);
  if (!url) throw new HttpError(502, "BILLING_PROVIDER_ERROR", "Paddle did not return a portal URL.");
  return { portal_url: url };
}

export const billingConfigured = () => Boolean(config.paddle.apiKey && config.paddle.webhookSecret);
