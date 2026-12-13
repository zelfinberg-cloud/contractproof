import type { Metadata } from "next";
import { AppShell, Card, NotConfigured, PageHeader } from "@/components/app-shell";
import { ApiTokens } from "@/components/api-tokens";
import { UpgradeButton } from "@/components/billing-actions";
import { CopyButton } from "@/components/copy-button";
import { getSession } from "@/server/auth";
import { config } from "@/server/config";
import { billingConfigured, PLANS } from "@/server/services/billing";
import { fingerprint, keyDocument } from "@/server/services/keys";

export const metadata: Metadata = { title: "Settings" };

const fmt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC" : "—");
const TABS = [["org", "Organisation"], ["keys", "Signing keys"], ["tokens", "API tokens"], ["members", "Members"], ["billing", "Billing"], ["audit", "Audit history"]];

export default async function SettingsPage() {
  const session = await getSession();
  if (!session) return <NotConfigured />;
  const { repo, org, user } = session;
  const doc = keyDocument(repo, org);
  const sub = repo.getSubscription(org.id);
  const audit = repo.listAuditEvents(org.id, 8);
  const tokens = repo.listApiKeys(org.id).map((k) => ({ id: k.id, prefix: "cap_live_" + k.key_prefix, name: k.name, scopes: k.scopes, expires_at: k.expires_at, last_used_at: k.last_used_at, revoked_at: k.revoked_at, created_at: k.created_at }));
  const configured = billingConfigured();

  return (
    <AppShell active="/settings" orgName={org.display_name} plan={org.plan === "free" ? "community · local" : org.plan}>
      <PageHeader eyebrow={org.display_name + " / settings"} title="Settings" />
      <nav className="sticky top-0 z-10 flex gap-1 border-b border-line bg-surface/95 px-10 backdrop-blur">
        {TABS.map(([id, label]) => <a key={id} href={"#" + id} className="border-b-2 border-transparent px-3 py-3 text-[13.5px] font-medium text-ink/65 hover:border-link hover:text-ink">{label}</a>)}
      </nav>
      <div className="space-y-6 px-10 py-8">
        <div className="grid grid-cols-[1fr_1.6fr] gap-6">
          <Card title="Organisation" id="org">
            <dl className="space-y-3 text-[13px]">
              {[["Display name", org.display_name], ["Identity URI", org.identity_uri], ["Organisation ID", org.id], ["Slug", org.org_slug]].map(([k, v]) => (
                <div key={k}><dt className="text-muted">{k}</dt><dd className="mt-0.5 font-mono text-[12.5px] text-ink">{v}</dd></div>
              ))}
            </dl>
          </Card>
          <Card title="Signing keys" id="keys" action={<a href="/.well-known/cap-keys.json" className="text-[12.5px] font-medium text-link hover:underline">Download cap-keys.json</a>}>
            <div className="space-y-3" data-testid="signing-keys">
              {doc.keys.map((k) => (
                <div key={k.key_id} className="rounded-[12px] border border-line p-4">
                  <div className="flex items-center justify-between">
                    <p className="font-mono text-[13px] font-semibold">{k.key_id}</p>
                    <span className={"rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase ring-1 ring-inset " + (k.status === "active" ? "bg-proof/15 text-[#1f8a63] ring-proof/40" : k.status === "revoked" ? "bg-danger/12 text-[#c0404b] ring-danger/40" : "bg-slate-500/10 text-slate-600 ring-slate-400/35")}>{k.status}</span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-[12px]">
                    <div><dt className="text-muted">Algorithm</dt><dd className="font-mono">Ed25519</dd></div>
                    <div className="col-span-2"><dt className="text-muted">Fingerprint</dt><dd className="hash">{fingerprint(k.public_key)}</dd></div>
                    <div><dt className="text-muted">Valid from</dt><dd>{fmt(k.valid_from)}</dd></div>
                    <div><dt className="text-muted">Valid until</dt><dd>{k.valid_until ? fmt(k.valid_until) : "No expiry"}</dd></div>
                    <div className="col-span-2"><dt className="text-muted">Public key (base64url)</dt><dd className="flex items-center gap-2"><code className="hash text-ink/80">{k.public_key}</code><CopyButton value={k.public_key} className="text-link hover:bg-link/10" /></dd></div>
                  </dl>
                </div>
              ))}
              <p className="text-[12px] leading-relaxed text-muted">Private keys are generated and retained locally with <code className="font-mono">cap keygen</code>; this server stores public keys only. Rotate by registering a new key and retiring the old one — receipts signed inside a key&apos;s validity window stay verifiable.</p>
            </div>
          </Card>
        </div>

        <Card title="API tokens" id="tokens"><ApiTokens initial={tokens} /></Card>

        <Card title="Members" id="members">
          <table className="w-full text-left text-[13px]"><tbody><tr><td className="py-1 font-medium">{user.name}</td><td className="py-1 font-mono text-[12px] text-ink/70">{user.email}</td><td className="py-1 text-right"><span className="rounded-md bg-paper px-2 py-0.5 text-[12px] ring-1 ring-line">Owner</span></td></tr></tbody></table>
        </Card>

        <Card title="Billing" id="billing" action={<span className="text-[12px] text-muted">Paddle · Merchant of Record · {config.paddle.environment}</span>}>
          <div className="mb-5 flex flex-wrap items-center gap-6 rounded-[12px] bg-paper px-4 py-3 text-[13px]" data-testid="billing-status">
            <div><span className="text-muted">Current plan</span><p className="font-semibold capitalize">{org.plan === "free" ? "Community" : org.plan}</p></div>
            <div><span className="text-muted">Subscription</span><p className="font-semibold">{sub ? sub.status : "none"}</p></div>
            <div><span className="text-muted">Current period</span><p className="font-semibold">{sub?.current_period_end ? fmt(sub.current_period_start) + " → " + fmt(sub.current_period_end) : "—"}</p></div>
            <div className="ml-auto text-[12px] text-muted">{configured ? "Billing configured · entitlement follows signed Paddle webhooks" : "Billing not configured on this server (PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET, PADDLE_PRICE_*)"}</div>
          </div>
          <div className="grid grid-cols-4 gap-4">
            {PLANS.map((p) => (
              <div key={p.id} className={"flex flex-col rounded-[14px] border p-4 " + (org.plan === p.id ? "border-proof/60 bg-proof/[0.05]" : "border-line")}>
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">{p.name}</p>
                <p className="tabular mt-2 text-[28px] font-bold tracking-tight">{"$" + p.price}<span className="text-[13px] font-medium text-muted">{p.price ? "/mo" : ""}</span></p>
                <p className="mt-1 flex-1 text-[12.5px] leading-snug text-ink/70">{p.blurb}</p>
                <div className="mt-4">
                  {org.plan === p.id ? <p className="flex h-[42px] items-center justify-center rounded-[10px] bg-paper text-[13px] font-semibold text-ink/60">Current plan</p> : p.price === 0 ? <p className="flex h-[42px] items-center justify-center text-[12.5px] text-muted">Always free</p> : <UpgradeButton plan={p.id} label={"Upgrade to " + p.name} primary={p.id === "growth"} enabled={configured} />}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Audit history" id="audit" action={<span className="text-[12px] text-muted">Hash-chained · append-only</span>}>
          <ul className="divide-y divide-line text-[13px]" data-testid="audit-log">
            {audit.map((e) => (
              <li key={e.id} className="flex items-center gap-4 py-2.5">
                <span className="tabular w-10 font-mono text-[11.5px] text-muted">#{e.seq}</span>
                <span className="w-48 font-mono text-[12px] text-ink">{e.event_type}</span>
                <span className="min-w-0 flex-1 truncate text-ink/65">{e.actor_type} · {e.resource_type} {e.resource_id ? e.resource_id.slice(0, 8) + "…" : ""}</span>
                <span className="font-mono text-[11px] text-muted" title={e.event_hash}>{e.event_hash.slice(0, 10)}…</span>
                <span className="w-44 text-right text-[12px] text-muted">{fmt(e.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </AppShell>
  );
}
