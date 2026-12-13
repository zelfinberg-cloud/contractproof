"use client";
import { useState } from "react";
import { CopyButton } from "./copy-button";

export function ShareLinkPanel({ releaseId, demoUrl }: { releaseId: string; demoUrl: string | null }) {
  const [url, setUrl] = useState<string | null>(demoUrl);
  const [expires, setExpires] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div data-testid="share-link-panel">
      {url ? (
        <div className="flex items-center gap-2 rounded-[10px] border border-line bg-paper px-3 py-2">
          <code className="hash min-w-0 flex-1 truncate text-ink/80" data-testid="share-url" title={url}>{url}</code>
          <CopyButton value={url} className="bg-ink text-white hover:bg-ink/90" />
        </div>
      ) : (
        <p className="text-[13px] text-muted">No acceptance link yet.</p>
      )}
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-[12px] text-muted">{expires ? "New link expires " + new Date(expires).toUTCString() + ". Shown once — copy it now." : "Token-scoped to this release · 256-bit · stored hashed · no-referrer."}</p>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const res = await fetch("/api/releases/" + releaseId + "/share-links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ permission: "acceptance", expires_in_seconds: 604800 }) });
              const data = (await res.json()) as { url?: string; expires_at?: string; error?: { message: string } };
              if (!res.ok || !data.url) throw new Error(data.error?.message ?? "Could not create link.");
              setUrl(data.url);
              setExpires(data.expires_at ?? null);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
          className="h-9 shrink-0 rounded-[10px] border border-line px-3 text-[13px] font-medium text-ink hover:bg-paper disabled:opacity-60"
        >
          New 7-day link
        </button>
      </div>
      {error && <p className="mt-2 text-[12.5px] text-danger">{error}</p>}
    </div>
  );
}
