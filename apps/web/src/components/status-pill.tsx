export type Status = "VERIFIED_REPLAY" | "SELF_REPORTED" | "BREAKING_DETECTED" | "INDETERMINATE" | "SIGNATURE_INVALID" | "HASH_MISMATCH" | "ACCEPTED" | "REJECTED" | "INCONCLUSIVE" | "EXPIRED" | "PENDING" | "VALID" | "INVALID";

const STYLES: Record<Status, { cls: string; text: string; title: string }> = {
  VERIFIED_REPLAY: { cls: "bg-proof/15 text-[#1f8a63] ring-proof/40", text: "Verified replay", title: "The official CAP runner executed the consumer's replay suite locally and the consumer signed the result." },
  SELF_REPORTED: { cls: "bg-link/12 text-[#2f5fd0] ring-link/35", text: "Self-reported", title: "The consumer signed its own reported test results; the official runner did not execute them." },
  BREAKING_DETECTED: { cls: "bg-danger/12 text-[#c0404b] ring-danger/40", text: "Breaking detected", title: "The deterministic diff engine detected at least one breaking change." },
  INDETERMINATE: { cls: "bg-warning/15 text-[#9a6512] ring-warning/45", text: "Indeterminate", title: "The engine cannot establish compatibility for at least one change." },
  SIGNATURE_INVALID: { cls: "bg-danger/12 text-[#c0404b] ring-danger/40", text: "Signature invalid", title: "Ed25519 signature verification failed: the content or signature was altered or the key is wrong." },
  HASH_MISMATCH: { cls: "bg-danger/12 text-[#c0404b] ring-danger/40", text: "Hash mismatch", title: "Artifact content does not match the declared SHA-256 hash." },
  ACCEPTED: { cls: "bg-proof/15 text-[#1f8a63] ring-proof/40", text: "Accepted", title: "Consumer acceptance outcome: accepted." },
  REJECTED: { cls: "bg-danger/12 text-[#c0404b] ring-danger/40", text: "Rejected", title: "Consumer acceptance outcome: rejected." },
  INCONCLUSIVE: { cls: "bg-warning/15 text-[#9a6512] ring-warning/45", text: "Inconclusive", title: "Consumer acceptance outcome: inconclusive." },
  EXPIRED: { cls: "bg-warning/15 text-[#9a6512] ring-warning/45", text: "Expired", title: "The receipt has passed its expiry time." },
  PENDING: { cls: "bg-slate-500/10 text-slate-600 ring-slate-400/35", text: "Pending", title: "No acceptance receipt has been recorded yet." },
  VALID: { cls: "bg-proof/15 text-[#1f8a63] ring-proof/40", text: "Valid", title: "Every verification check passed." },
  INVALID: { cls: "bg-danger/12 text-[#c0404b] ring-danger/40", text: "Invalid", title: "At least one verification check failed." }
};

const ICON: Partial<Record<Status, string>> = { VERIFIED_REPLAY: "✓", ACCEPTED: "✓", VALID: "✓", SIGNATURE_INVALID: "✕", HASH_MISMATCH: "✕", REJECTED: "✕", INVALID: "✕", BREAKING_DETECTED: "!", INDETERMINATE: "?", EXPIRED: "⌛", SELF_REPORTED: "◐", PENDING: "○", INCONCLUSIVE: "?" };

/** Status pill: colour plus icon plus the canonical status code, never colour alone. */
export function StatusPill({ status, dark = false }: { status: Status; dark?: boolean }) {
  const s = STYLES[status];
  return (
    <span title={s.title} data-status={status} className={"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wide ring-1 ring-inset " + s.cls + (dark ? " brightness-125" : "")}>
      <span aria-hidden="true">{ICON[status]}</span>
      {status}
    </span>
  );
}

