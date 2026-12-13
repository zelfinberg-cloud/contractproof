"use client";
import { useState } from "react";
import { CopyButton } from "./copy-button";

export interface TokenView { id: string; prefix: string; name: string; scopes: string[]; expires_at: string | null; last_used_at: string | null; revoked_at: string | null; created_at: string }
const SCOPES = ["release:read", "release:write", "receipt:read", "receipt:write", "api:read", "key:read", "billing:read"];
const fmt = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

export function ApiTokens({ initial }: { initial: TokenView[] }) {
  const [tokens, setTokens] = useState(initial);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["release:read", "release:write"]);
  const [days, setDays] = useState(90);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setError(null);
    const res = await fetch("/api/organizations/current/api-keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, scopes, expires_in_days: days }) });
    const data = (await res.json()) as { token?: string; key?: TokenView; error?: { message: string } };
    if (!res.ok || !data.token || !data.key) return setError(data.error?.message ?? "Could not create token.");
    setSecret(data.token);
    setTokens([data.key, ...tokens]);
    setName("");
  };
  const revoke = async (id: string) => {
    const res = await fetch("/api/organizations/current/api-keys/" + id, { method: "DELETE" });
    if (res.ok) setTokens(tokens.map((t) => (t.id === id ? { ...t, revoked_at: new Date().toISOString() } : t)));
  };

  return (
    <div data-testid="api-tokens">
      <div className="grid grid-cols-[1fr_auto_auto] items-end gap-3">
        <label className="block">
          <span className="text-[12px] font-medium text-muted">Token name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GitHub Actions — payments-ledger" className="mt-1 h-[42px] w-full rounded-[10px] border border-line bg-surface px-3 text-[13.5px] outline-none focus:border-link" data-testid="token-name" />
        </label>
        <label className="block">
          <span className="block text-[12px] font-medium text-muted">Expires</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 h-[42px] rounded-[10px] border border-line bg-surface px-3 text-[13.5px]">
            {[30, 90, 180, 365].map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </label>
        <button type="button" onClick={() => void create()} disabled={!name.trim() || !scopes.length} className="h-[42px] rounded-[10px] bg-ink px-4 text-[13.5px] font-semibold text-white disabled:opacity-40" data-testid="token-create">Create token</button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {SCOPES.map((s) => (
          <label key={s} className={"cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px] " + (scopes.includes(s) ? "border-link/50 bg-link/10 text-[#2f5fd0]" : "border-line text-muted")}>
            <input type="checkbox" className="sr-only" checked={scopes.includes(s)} onChange={() => setScopes(scopes.includes(s) ? scopes.filter((x) => x !== s) : [...scopes, s])} />
            {s}
          </label>
        ))}
      </div>
      {error && <p className="mt-3 text-[12.5px] text-danger">{error}</p>}
      {secret && (
        <div className="mt-4 rounded-[12px] border border-warning/50 bg-warning/10 p-3" data-testid="token-secret">
          <p className="text-[12.5px] font-medium text-[#8a5a10]">Copy this token now — it will not be shown again. Only its SHA-256 hash is stored.</p>
          <div className="mt-2 flex items-center gap-2"><code className="hash min-w-0 flex-1 truncate text-ink">{secret}</code><CopyButton value={secret} className="bg-ink text-white" /></div>
        </div>
      )}
      <table className="mt-5 w-full text-left text-[13px]">
        <thead className="text-[11.5px] uppercase tracking-wider text-muted">
          <tr><th className="pb-2 font-medium">Name</th><th className="pb-2 font-medium">Prefix</th><th className="pb-2 font-medium">Scopes</th><th className="pb-2 font-medium">Last used</th><th className="pb-2 font-medium">Expires</th><th /></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {tokens.map((t) => (
            <tr key={t.id} className={t.revoked_at ? "opacity-50" : ""}>
              <td className="py-2.5 pr-3 font-medium">{t.name}</td>
              <td className="py-2.5 pr-3 font-mono text-[11.5px] text-ink/70">{t.prefix}…</td>
              <td className="py-2.5 pr-3 font-mono text-[11px] text-ink/60">{t.scopes.join(" ")}</td>
              <td className="py-2.5 pr-3 text-ink/70">{fmt(t.last_used_at)}</td>
              <td className="py-2.5 pr-3 text-ink/70">{t.expires_at ? fmt(t.expires_at) : "never"}</td>
              <td className="py-2.5 text-right">{t.revoked_at ? <span className="text-[12px] text-muted">Revoked</span> : <button type="button" onClick={() => void revoke(t.id)} className="text-[12.5px] font-medium text-danger hover:underline">Revoke</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
