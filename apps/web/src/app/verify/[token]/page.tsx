import type { Metadata } from "next";
import { Logo } from "@/components/brand";
import { CopyButton } from "@/components/copy-button";
import { ChangeList, DiffSummary } from "@/components/diff-viewer";
import { PortalUpload } from "@/components/portal-upload";
import { loadPortal } from "@/server/portal";
import { HttpError } from "@/server/security/http";

export const metadata: Metadata = { title: "Review API release", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let p: Awaited<ReturnType<typeof loadPortal>>;
  try {
    p = await loadPortal(token);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-6">
        <div className="max-w-md rounded-[16px] border border-line bg-surface p-8 text-center" data-testid="portal-invalid">
          <p className="text-[18px] font-semibold">This acceptance link is invalid, expired or revoked</p>
          <p className="mt-2 text-[14px] text-muted">Ask the API provider for a new ContractProof acceptance link.</p>
        </div>
      </div>
    );
  }
  const { release, provider, providerKeys } = p;
  const m = release.manifest;
  const attest = [
    "npx @contractproof/cap attest \\",
    "  --bundle ./release.bundle.cap.json \\",
    "  --mode verified_replay \\",
    "  --suite ./consumer.suite.json \\",
    "  --key ./keys/consumer.key \\",
    "  --out ./acceptance.receipt.cap.json"
  ].join("\n");
  const short = (h: string) => h.slice(0, 16) + "…" + h.slice(-8);

  return (
    <div className="min-h-screen bg-paper">
      <header className="bg-midnight text-white">
        <div className="mx-auto flex max-w-[1180px] items-center justify-between px-6 py-4">
          <Logo />
          <p className="font-mono text-[11px] tracking-[0.16em] text-white/45">CONTRACTPROOF · EXTERNAL ACCEPTANCE</p>
        </div>
        <div className="mx-auto max-w-[1180px] px-6 pb-8 pt-4">
          <span data-testid="provider-verified" className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold " + (p.providerVerified ? "bg-proof/15 text-proof" : "bg-danger/15 text-danger")}>
            {p.providerVerified ? "✓ PROVIDER VERIFIED" : "✕ PROVIDER SIGNATURE INVALID"}
          </span>
          <h1 className="mt-3 text-[32px] font-bold tracking-tight">Review API release</h1>
          <p className="mt-1 text-[15px] text-white/60">{m.api_identity.name} · v{m.release.version} · from {provider.display_name} <span className="font-mono text-[12px] text-white/40">({provider.identity_uri})</span></p>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1180px] gap-6 px-6 py-8 lg:grid-cols-[1.25fr_1fr]">
        <div className="min-w-0 space-y-6">
          <section className="rounded-[16px] border border-line bg-surface p-5">
            <h2 className="text-[15px] font-semibold">Compatibility assessment</h2>
            <div className="mt-4"><DiffSummary diff={release.diff} /></div>
            <div className="mt-2"><ChangeList diff={release.diff} /></div>
          </section>
          <section className="rounded-[16px] border border-line bg-surface p-5">
            <h2 className="text-[15px] font-semibold">Provider evidence</h2>
            <dl className="mt-3 space-y-2.5 text-[12.5px]">
              {[["Manifest SHA-256", release.manifest_sha256], ["Diff SHA-256", release.diff_sha256], ["OpenAPI SHA-256 (RFC 8785)", release.openapi_sha256], ["Signing key", m.signer_key_id]].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4"><dt className="text-muted">{k}</dt><dd className="hash text-ink/80" title={v}>{v!.length === 64 ? short(v!) : v}</dd></div>
              ))}
            </dl>
            <ul className="mt-4 space-y-1 text-[12.5px]">
              {p.providerChecks.map((c) => (
                <li key={c.id} className="flex justify-between"><span className="text-ink/75">{c.id === "provider_signature" ? "Release manifest signature" : "Diff report signature"}</span><span className={"font-mono text-[11px] font-semibold " + (c.status === "PASS" ? "text-[#1f8a63]" : "text-danger")}>{c.status}</span></li>
              ))}
            </ul>
          </section>
        </div>

        <div className="min-w-0 space-y-6">
          <section className="rounded-[16px] border border-line bg-surface p-5">
            <h2 className="text-[15px] font-semibold">1 · Download the release bundle</h2>
            <p className="mt-1 text-[12.5px] text-muted">Manifest, diff, canonical OpenAPI and provider keys in one cap.bundle.v1 file.</p>
            <a href={"/api/verify/" + token + "/bundle"} rel="noreferrer" data-testid="bundle-download" className="mt-3 inline-flex h-[42px] items-center rounded-[10px] border border-line px-4 text-[13px] font-semibold text-ink hover:bg-paper">Download release.bundle.cap.json</a>
          </section>
          <section className="rounded-[16px] border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold">2 · Run acceptance locally</h2>
              <CopyButton value={attest} className="text-link hover:bg-link/10" />
            </div>
            <pre className="scroll-thin mt-3 overflow-x-auto rounded-[10px] bg-midnight p-4 font-mono text-[12px] leading-[20px] text-white/80" data-testid="attest-command">{attest}</pre>
            <p className="mt-3 text-[12px] leading-relaxed text-muted">Execution occurs on your computer, never on the ContractProof server. <strong className="font-semibold text-ink/80">verified_replay</strong>: the official CAP runner replays your suite against this exact release and you sign the result — a signed consumer assertion, not hardware or third-party attestation. <strong className="font-semibold text-ink/80">self_reported</strong>: you sign results from your own test run.</p>
          </section>
          <section className="rounded-[16px] border border-line bg-surface p-5">
            <h2 className="mb-3 text-[15px] font-semibold">3 · Submit acceptance receipt</h2>
            <PortalUpload token={token} manifest={release.manifest} diff={release.diff} providerKeys={providerKeys} />
          </section>
        </div>
      </div>
    </div>
  );
}
