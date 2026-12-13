"use client";
import { parseStrictJson, verifyBundle, type KeyDocument, type VerificationCheck } from "@contractproof/cap-spec";
import { useState } from "react";
import { StatusPill, type Status } from "./status-pill";

const MAX = 2 * 1024 * 1024;
const SERVER_ONLY = new Set(["consumer_signature", "key_identity", "key_validity"]);

interface ServerOk { accepted_for_storage: boolean; duplicate: boolean; attestation_mode: "verified_replay" | "self_reported"; consumer_result: "accepted" | "rejected" | "inconclusive"; receipt_id: string; receipt_sha256: string; verification: { checks: VerificationCheck[] } }
interface ServerErr { error: { code: string; message: string; details?: unknown } }

/**
 * Two-stage verification: the browser pre-checks schema, hash bindings, provider signatures and expiry with
 * the release evidence it already has; the server then re-verifies everything, including the consumer
 * signature against the invited organisation's registered key, before storing.
 */
export function PortalUpload({ token, manifest, diff, providerKeys }: { token: string; manifest: unknown; diff: unknown; providerKeys: KeyDocument }) {
  const [text, setText] = useState("");
  const [pre, setPre] = useState<VerificationCheck[] | null>(null);
  const [server, setServer] = useState<ServerOk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  const submit = async (raw: string) => {
    setError(null);
    setServer(null);
    setPre(null);
    setBusy(true);
    try {
      const bytes = new TextEncoder().encode(raw);
      if (bytes.length > MAX) throw new Error("Receipt exceeds the 2 MB limit.");
      let receipt: unknown;
      try {
        receipt = parseStrictJson(bytes, { maxBytes: MAX, maxDepth: 32, maxArrayLength: 10_000 });
      } catch (e) {
        throw new Error("Malformed receipt JSON: " + (e as Error).message);
      }
      const local = await verifyBundle({ receipt, manifest, diff, providerKeys, now: new Date().toISOString() });
      const checks = local.checks.filter((c) => !SERVER_ONLY.has(c.id));
      setPre(checks);
      const failed = checks.find((c) => c.status === "FAIL");
      if (failed) throw new Error("Browser verification failed — " + failed.label + ": " + failed.detail);
      const res = await fetch("/api/verify/" + token + "/receipts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ receipt, receipt_sha256: local.receipt_sha256 }), referrerPolicy: "no-referrer" });
      const data = (await res.json()) as ServerOk | ServerErr;
      if (!res.ok || "error" in data) throw new Error("error" in data ? data.error.message + " (" + data.error.code + ")" : "Submission failed.");
      setServer(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File) => {
    if (f.size > MAX) return setError("Receipt exceeds the 2 MB limit.");
    const t = await f.text();
    setText(t);
    await submit(t);
  };

  const mode: Status | null = server ? (server.consumer_result === "rejected" ? "REJECTED" : server.attestation_mode === "verified_replay" ? "VERIFIED_REPLAY" : "SELF_REPORTED") : null;

  return (
    <div data-testid="portal-upload">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) void onFile(f); }}
        className={"rounded-[14px] border-2 border-dashed p-6 text-center transition " + (drag ? "border-proof bg-proof/5" : "border-line bg-paper")}
      >
        <p className="text-[14.5px] font-semibold">Upload signed receipt</p>
        <p className="mt-1 text-[12px] text-muted">.cap.json · 2 MB maximum · JSON only</p>
        <label className="mt-3 inline-block cursor-pointer rounded-[10px] bg-ink px-4 py-2 text-[13px] font-semibold text-white hover:bg-ink/90">
          Choose receipt file
          <input type="file" accept=".json,application/json" className="sr-only" data-testid="portal-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }} />
        </label>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-[12.5px] font-medium text-ink/70">Or paste receipt JSON</summary>
        <textarea data-testid="portal-paste" value={text} onChange={(e) => setText(e.target.value)} rows={6} spellCheck={false} className="mt-2 w-full rounded-[10px] border border-line bg-paper px-3 py-2 font-mono text-[11.5px] outline-none focus:border-link" />
        <button type="button" disabled={busy || !text.trim()} onClick={() => void submit(text)} data-testid="portal-submit" className="mt-2 h-[42px] rounded-[10px] bg-ink px-4 text-[13px] font-semibold text-white disabled:opacity-50">Verify and submit</button>
      </details>

      {busy && <p className="mt-4 text-[13px] text-muted">Verifying in your browser, then on the server…</p>}
      {pre && (
        <ul className="mt-4 space-y-1.5 text-[12.5px]" data-testid="portal-precheck">
          {pre.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3"><span className="text-ink/80">Browser · {c.label}</span><span className={"font-mono text-[11px] font-semibold " + (c.status === "PASS" ? "text-[#1f8a63]" : c.status === "FAIL" ? "text-danger" : "text-[#9a6512]")}>{c.status}</span></li>
          ))}
          <li className="flex items-center justify-between gap-3"><span className="text-ink/80">Server · consumer signature &amp; identity binding</span><span className={"font-mono text-[11px] font-semibold " + (server ? "text-[#1f8a63]" : error ? "text-danger" : "text-muted")}>{server ? "PASS" : error ? "FAIL" : "…"}</span></li>
        </ul>
      )}
      {error && <p className="mt-4 rounded-[10px] bg-danger/10 px-3 py-2.5 text-[13px] text-[#b3343f]" data-testid="portal-error">{error}</p>}
      {server && mode && (
        <div className="mt-4 rounded-[12px] border border-proof/40 bg-proof/[0.07] p-4" data-testid="portal-success">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={mode} />
            <StatusPill status={server.consumer_result === "accepted" ? "ACCEPTED" : server.consumer_result === "rejected" ? "REJECTED" : "INCONCLUSIVE"} />
          </div>
          <p className="mt-2 text-[13px] text-ink/80">{server.duplicate ? "This exact receipt was already recorded — nothing changed." : "Receipt verified by the server and recorded. The provider's acceptance matrix is updated."}</p>
          <p className="mt-1 font-mono text-[11px] text-muted">receipt {server.receipt_id} · sha256 {server.receipt_sha256.slice(0, 16)}…</p>
        </div>
      )}
    </div>
  );
}
