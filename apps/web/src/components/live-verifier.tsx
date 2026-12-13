"use client";
import { canonicalize, verifyBundle, withoutSignature, type KeyDocument, type VerificationResult } from "@contractproof/cap-spec";
import { useCallback, useEffect, useMemo, useState } from "react";
import { VerificationReport } from "./verification-report";

export interface DemoEvidence { receipt: Record<string, unknown>; manifest: unknown; diff: unknown; consumerKeys: KeyDocument; providerKeys: KeyDocument }

/** Flips exactly one byte of the receipt's signed content (last character of the consumer display name). */
function tamperOneByte(receipt: Record<string, unknown>): { tampered: Record<string, unknown>; before: string; after: string } {
  const copy = structuredClone(receipt) as { consumer_org_identity: { display_name: string } } & Record<string, unknown>;
  const name = copy.consumer_org_identity.display_name;
  const last = name.charCodeAt(name.length - 1);
  const flipped = name.slice(0, -1) + String.fromCharCode(last === 0x7a ? 0x79 : last + 1);
  copy.consumer_org_identity.display_name = flipped;
  return { tampered: copy, before: name, after: flipped };
}

export function LiveVerifier({ evidence }: { evidence: DemoEvidence }) {
  const [tampered, setTampered] = useState<null | { before: string; after: string; receipt: Record<string, unknown> }>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const receipt = tampered?.receipt ?? evidence.receipt;

  const run = useCallback(async (r: Record<string, unknown>) => {
    setBusy(true);
    try {
      setResult(await verifyBundle({ receipt: r, manifest: evidence.manifest, diff: evidence.diff, consumerKeys: evidence.consumerKeys, providerKeys: evidence.providerKeys, now: new Date().toISOString() }));
    } finally {
      setBusy(false);
    }
  }, [evidence]);

  useEffect(() => {
    void run(receipt);
  }, [receipt, run]);

  const jcs = useMemo(() => canonicalize(withoutSignature(receipt)), [receipt]);

  return (
    <div className="grid gap-5 lg:grid-cols-[1.05fr_1fr]" data-testid="live-verifier">
      <div className="min-w-0">
        <div className="mb-2 flex items-center justify-between">
          <p className="font-mono text-[11px] uppercase tracking-wider text-white/40">{String((evidence.receipt.consumer_org_identity as { display_name?: string } | undefined)?.display_name ?? "receipt")} · signed JCS payload</p>
          {tampered ? <span className="font-mono text-[11px] text-danger" data-testid="tamper-note">byte flipped: “{tampered.before.slice(-1)}” → “{tampered.after.slice(-1)}”</span> : <span className="font-mono text-[11px] text-proof/80">untouched</span>}
        </div>
        <pre className="scroll-thin h-[300px] overflow-auto whitespace-pre-wrap break-all rounded-[12px] border border-white/[0.07] bg-[#0b1220] p-4 font-mono text-[11.5px] leading-[19px] text-white/65" data-testid="jcs-payload">
          {tampered ? highlight(jcs, tampered.after) : jcs}
        </pre>
        <div className="mt-3 flex flex-wrap gap-2.5">
          <button type="button" data-testid="verify-button" onClick={() => void run(receipt)} disabled={busy} className="h-[42px] rounded-[10px] bg-proof px-4 text-[14px] font-semibold text-midnight transition hover:brightness-105 disabled:opacity-60">
            {busy ? "Verifying…" : "Verify in browser"}
          </button>
          <button
            type="button"
            data-testid="tamper-button"
            onClick={() => {
              const t = tamperOneByte(evidence.receipt);
              setTampered({ before: t.before, after: t.after, receipt: t.tampered });
            }}
            className="h-[42px] rounded-[10px] border border-danger/50 px-4 text-[14px] font-semibold text-danger transition hover:bg-danger/10"
          >
            Tamper 1 byte
          </button>
          {tampered && (
            <button type="button" data-testid="reset-button" onClick={() => setTampered(null)} className="h-[42px] rounded-[10px] border border-white/15 px-4 text-[14px] font-medium text-white/80 hover:bg-white/5">
              Restore original
            </button>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-white/40">Receipt verification · browser-side · {result?.crypto_engine === "webcrypto" ? "WebCrypto Ed25519" : "noble-ed25519"}</p>
        {result ? <VerificationReport result={result} compact /> : <p className="text-[13px] text-white/50">Verifying…</p>}
        {result?.receipt_sha256 && (
          <p className="mt-3 font-mono text-[11px] text-white/40">
            receipt sha256 <span className="hash text-white/70" data-testid="receipt-sha">{result.receipt_sha256}</span>
          </p>
        )}
      </div>
    </div>
  );
}

function highlight(text: string, needle: string) {
  const i = text.indexOf(needle);
  if (i < 0) return text;
  const at = i + needle.length - 1;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-danger px-0.5 text-white">{text[at]}</mark>
      {text.slice(at + 1)}
    </>
  );
}
