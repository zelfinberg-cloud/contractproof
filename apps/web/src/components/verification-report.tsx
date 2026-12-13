import type { VerificationResult } from "@contractproof/cap-spec";
import { StatusPill, type Status } from "./status-pill";

const DOT: Record<string, string> = { PASS: "bg-proof", FAIL: "bg-danger", WARN: "bg-warning", SKIP: "bg-white/25" };

export function headlineStatus(r: VerificationResult): Status {
  if (r.labels.includes("SIGNATURE_INVALID")) return "SIGNATURE_INVALID";
  if (r.labels.includes("HASH_MISMATCH")) return "HASH_MISMATCH";
  if (r.labels.includes("EXPIRED")) return "EXPIRED";
  if (r.overall === "INVALID") return "INVALID";
  if (r.attestation_mode === "verified_replay") return "VERIFIED_REPLAY";
  if (r.attestation_mode === "self_reported") return "SELF_REPORTED";
  return "VALID";
}

export function VerificationReport({ result, dark = true, compact = false }: { result: VerificationResult; dark?: boolean; compact?: boolean }) {
  const head = headlineStatus(result);
  const extra = result.labels.filter((l) => l !== head && (["ACCEPTED", "REJECTED", "INCONCLUSIVE", "BREAKING_DETECTED", "INDETERMINATE", "VERIFIED_REPLAY", "SELF_REPORTED"] as string[]).includes(l)) as Status[];
  return (
    <div data-testid="verification-report" data-overall={result.overall}>
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="verify-status" data-status={head}>
          <StatusPill status={head} />
        </span>
        {extra.map((l) => <StatusPill key={l} status={l} />)}
        <span className={"ml-auto font-mono text-[11px] " + (dark ? "text-white/40" : "text-muted")}>engine: {result.crypto_engine ?? "n/a"}</span>
      </div>
      <p className={"mt-3 text-[13px] " + (dark ? "text-white/70" : "text-ink/80")} data-testid="verify-summary">
        {result.overall === "VALID"
          ? "All checks passed. The receipt is authentic, bound to this exact release and unexpired."
          : "Verification failed. " + (result.checks.find((c) => c.status === "FAIL")?.detail ?? "")}
      </p>
      <ul className={"mt-4 divide-y rounded-[12px] border " + (dark ? "divide-white/[0.06] border-white/[0.07] bg-white/[0.02]" : "divide-line border-line bg-surface")}>
        {result.checks.slice(0, compact ? 8 : undefined).map((c) => (
          <li key={c.id} className="flex items-start gap-3 px-4 py-2.5" data-check={c.id} data-check-status={c.status}>
            <span className={"mt-1.5 h-2 w-2 shrink-0 rounded-full " + DOT[c.status]} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3">
                <span className={"text-[13px] font-medium " + (dark ? "text-white/90" : "text-ink")}>{c.label}</span>
                <span className={"font-mono text-[11px] font-semibold " + (c.status === "PASS" ? (dark ? "text-proof" : "text-[#1f8a63]") : c.status === "FAIL" ? "text-danger" : c.status === "WARN" ? "text-warning" : "text-muted")}>{c.status}</span>
              </div>
              {!compact && <p className={"mt-0.5 break-words text-[12px] " + (dark ? "text-white/45" : "text-muted")}>{c.detail}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
