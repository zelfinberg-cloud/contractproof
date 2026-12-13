"use client";
import { canonicalize, parseStrictJson, verifyBundle, withoutSignature, type KeyInput, type VerificationResult } from "@contractproof/cap-spec";
import { useState } from "react";
import type { DemoEvidence } from "./live-verifier";
import { VerificationReport } from "./verification-report";

const MAX = 2 * 1024 * 1024;

function parse(text: string, what: string): unknown {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX) throw new Error(what + " exceeds the 2 MB limit.");
  try {
    return parseStrictJson(bytes, { maxBytes: MAX, maxDepth: 32, maxArrayLength: 10_000 });
  } catch (e) {
    throw new Error(what + ": " + (e as Error).message);
  }
}

/** Accepts a cap.keys.v1 document or a bare 43-character base64url Ed25519 public key. */
function parseKey(text: string, what: string): KeyInput | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (/^[A-Za-z0-9_-]{43}$/.test(t)) return { public_key: t };
  return parse(t, what) as KeyInput;
}

function Field({ label, hint, value, onChange, rows = 4, testId }: { label: string; hint: string; value: string; onChange: (v: string) => void; rows?: number; testId: string }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between"><span className="text-[13px] font-medium text-white/85">{label}</span><span className="text-[11.5px] text-white/35">{hint}</span></span>
      <textarea data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} rows={rows} spellCheck={false} className="scroll-thin mt-1.5 w-full resize-y rounded-[10px] border border-white/10 bg-[#0b1220] px-3 py-2 font-mono text-[11.5px] leading-[18px] text-white/80 outline-none placeholder:text-white/25 focus:border-link/60" placeholder="{ … }" />
    </label>
  );
}

export function Inspector({ demo }: { demo: DemoEvidence }) {
  const [receipt, setReceipt] = useState("");
  const [consumerKeys, setConsumerKeys] = useState("");
  const [manifest, setManifest] = useState("");
  const [diff, setDiff] = useState("");
  const [providerKeys, setProviderKeys] = useState("");
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  const run = async () => {
    setError(null);
    setResult(null);
    try {
      if (!receipt.trim()) throw new Error("Paste or drop a receipt first.");
      const input: Parameters<typeof verifyBundle>[0] = { receipt: parse(receipt, "Receipt"), now: new Date().toISOString(), requireArtifacts: false };
      if (manifest.trim()) input.manifest = parse(manifest, "Manifest");
      if (diff.trim()) input.diff = parse(diff, "Diff");
      const ck = parseKey(consumerKeys, "Consumer keys");
      const pk = parseKey(providerKeys, "Provider keys");
      if (ck) input.consumerKeys = ck;
      if (pk) input.providerKeys = pk;
      setResult(await verifyBundle(input));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const loadFile = async (file: File) => {
    if (file.size > MAX) return setError("File exceeds the 2 MB limit.");
    const text = await file.text();
    try {
      const v = parse(text, file.name) as { schema_id?: string };
      if (v.schema_id === "cap.bundle.v1") {
        const b = v as unknown as { manifest: unknown; diff: unknown; provider_keys: unknown };
        setManifest(JSON.stringify(b.manifest, null, 2));
        setDiff(JSON.stringify(b.diff, null, 2));
        setProviderKeys(JSON.stringify(b.provider_keys, null, 2));
      } else if (v.schema_id === "cap.keys.v1") setConsumerKeys(text);
      else if (v.schema_id === "cap.release.v1") setManifest(text);
      else if (v.schema_id === "cap.diff.v1") setDiff(text);
      else setReceipt(text);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const loadDemo = () => {
    setReceipt(JSON.stringify(demo.receipt, null, 2));
    setConsumerKeys(JSON.stringify(demo.consumerKeys, null, 2));
    setManifest(JSON.stringify(demo.manifest, null, 2));
    setDiff(JSON.stringify(demo.diff, null, 2));
    setProviderKeys(JSON.stringify(demo.providerKeys, null, 2));
    setResult(null);
    setError(null);
  };

  let jcs: string | null = null;
  try {
    jcs = result?.canonical_receipt ?? (receipt.trim() ? canonicalize(withoutSignature(parse(receipt, "Receipt") as object)) : null);
  } catch {
    jcs = null;
  }

  const report = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify({ tool: "ContractProof CAP-1 Receipt Inspector", ...result }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "cap-verification-report.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-4">
        <div
          data-testid="dropzone"
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); for (const f of Array.from(e.dataTransfer.files)) void loadFile(f); }}
          className={"flex flex-col items-center justify-center rounded-[16px] border-2 border-dashed px-6 py-8 text-center transition " + (drag ? "border-proof bg-proof/5" : "border-white/12 bg-panel")}
        >
          <p className="text-[15px] font-semibold">Drop receipt JSON here</p>
          <p className="mt-1 text-[12.5px] text-white/45">.cap.json · receipts, bundles, manifests, diffs or key documents · 2 MB max</p>
          <div className="mt-4 flex gap-2.5">
            <label className="cursor-pointer rounded-[10px] bg-white/10 px-3.5 py-2 text-[13px] font-medium hover:bg-white/15">
              Choose files
              <input type="file" accept=".json,application/json" multiple className="sr-only" data-testid="file-input" onChange={(e) => { for (const f of Array.from(e.target.files ?? [])) void loadFile(f); }} />
            </label>
            <button type="button" onClick={loadDemo} data-testid="load-demo" className="rounded-[10px] border border-white/12 px-3.5 py-2 text-[13px] font-medium text-white/85 hover:bg-white/5">Load Payments Ledger demo</button>
          </div>
        </div>
        <Field label="Receipt" hint="cap.receipt.v1" value={receipt} onChange={setReceipt} rows={8} testId="receipt-input" />
        <Field label="Consumer public key" hint="cap.keys.v1 document or raw base64url key — you choose what to trust" value={consumerKeys} onChange={setConsumerKeys} rows={3} testId="consumer-keys-input" />
        <details className="rounded-[12px] border border-white/[0.07] bg-panel px-4 py-3">
          <summary className="cursor-pointer text-[13px] font-medium text-white/80">Release evidence (optional: manifest, diff, provider keys)</summary>
          <div className="mt-3 space-y-3">
            <Field label="Release manifest" hint="cap.release.v1" value={manifest} onChange={setManifest} rows={3} testId="manifest-input" />
            <Field label="Compatibility diff" hint="cap.diff.v1" value={diff} onChange={setDiff} rows={3} testId="diff-input" />
            <Field label="Provider keys" hint="cap.keys.v1" value={providerKeys} onChange={setProviderKeys} rows={3} testId="provider-keys-input" />
          </div>
        </details>
        <div className="flex gap-2.5">
          <button type="button" onClick={() => void run()} data-testid="inspect-verify" className="h-[42px] rounded-[10px] bg-proof px-5 text-[14px] font-semibold text-midnight hover:brightness-105">Verify locally</button>
          {result && <button type="button" onClick={report} className="h-[42px] rounded-[10px] border border-white/12 px-4 text-[14px] font-medium text-white/85 hover:bg-white/5">Download report</button>}
        </div>
        <p className="text-[12px] leading-relaxed text-white/40">The inspector never fetches identity documents. Signature validity proves the receipt was signed by the key you supplied; key authenticity depends on where you obtained that key.</p>
      </div>
      <div className="space-y-4">
        <div className="rounded-[16px] border border-white/[0.07] bg-panel p-5">
          <p className="text-[15px] font-semibold">Verification results</p>
          <div className="mt-4">
            {error && <p className="rounded-[10px] bg-danger/10 px-3 py-2 text-[13px] text-danger" data-testid="inspect-error">{error}</p>}
            {result ? <VerificationReport result={result} /> : !error && <p className="text-[13px] text-white/45">No receipt verified yet. Results appear here — nothing is pre-filled.</p>}
          </div>
        </div>
        {result && (
          <div className="rounded-[16px] border border-white/[0.07] bg-panel p-5">
            <p className="text-[13px] font-semibold">Hashes</p>
            <dl className="mt-3 space-y-2 text-[12px]">
              {[["Receipt SHA-256", result.receipt_sha256], ["Manifest SHA-256", result.manifest_sha256], ["Diff SHA-256", result.diff_sha256]].map(([k, v]) => (
                <div key={k}><dt className="text-white/40">{k}</dt><dd className="hash text-white/80" data-testid={"hash-" + k!.split(" ")[0]!.toLowerCase()}>{v ?? "not supplied"}</dd></div>
              ))}
            </dl>
          </div>
        )}
        {jcs && (
          <div className="rounded-[16px] border border-white/[0.07] bg-panel p-5">
            <p className="text-[13px] font-semibold">JCS payload (RFC 8785, signature removed)</p>
            <pre className="scroll-thin mt-3 max-h-[220px] overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-[17px] text-white/60" data-testid="inspect-jcs">{jcs}</pre>
          </div>
        )}
      </div>
    </div>
  );
}
