"use client";
import { useState } from "react";

/** Starts Paddle checkout. Rendered disabled when this server has no Paddle credentials configured. */
export function UpgradeButton({ plan, label, primary, enabled }: { plan: string; label: string; primary: boolean; enabled: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <button
        type="button"
        disabled={busy || !enabled}
        title={enabled ? undefined : "Paddle billing is not configured on this server"}
        data-testid={"upgrade-" + plan}
        onClick={async () => {
          setBusy(true);
          setMsg(null);
          try {
            const res = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan }) });
            const data = (await res.json()) as { checkout_url?: string; error?: { message: string } };
            if (res.ok && data.checkout_url) window.location.assign(data.checkout_url);
            else setMsg(data.error?.message ?? "Checkout unavailable.");
          } finally {
            setBusy(false);
          }
        }}
        className={"h-[42px] w-full rounded-[10px] text-[13.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 " + (primary ? "bg-ink text-white hover:bg-ink/90" : "border border-line text-ink hover:bg-paper")}
      >
        {label}
      </button>
      {msg && <p className="mt-2 text-[12px] leading-snug text-[#9a6512]" role="status">{msg}</p>}
    </div>
  );
}
