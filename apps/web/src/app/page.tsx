import Link from "next/link";
import { SiteNav, Logo } from "@/components/brand";
import { CopyButton } from "@/components/copy-button";
import { ChangeList, DiffSummary, SideBySideDiff } from "@/components/diff-viewer";
import { EnvelopeViewer } from "@/components/envelope";
import { LiveVerifier } from "@/components/live-verifier";
import { StatusPill } from "@/components/status-pill";
import { loadDemoEvidence } from "@/server/demo";
import { PLANS } from "@/server/services/billing";

const INSTALL = "npx @contractproof/cap init";
const CLI_DEMO = [
  "$ npx @contractproof/cap keygen --key-id ledgerly-cap-2026-001",
  "$ npx @contractproof/cap release --spec openapi-v2.yaml \\",
  "    --previous openapi-v1.yaml --out releases/v2",
  "",
  "# consumer, on its own machine",
  "$ npx @contractproof/cap attest --bundle release.bundle.cap.json \\",
  "    --mode verified_replay --suite consumer.suite.json --key consumer.key",
  "",
  "$ npx @contractproof/cap verify acceptance.receipt.cap.json \\",
  "    --bundle release.bundle.cap.json --consumer-keys consumer.cap-keys.json"
].join("\n");

export default async function Landing() {
  const { release, evidence, diffRows } = await loadDemoEvidence();
  const diff = release.diff;
  const envelope = { ...diff, changes: "[" + diff.changes.length + " signed change records]" };
  const consumerName = String((evidence.receipt.consumer_org_identity as { display_name: string }).display_name);
  return (
    <div className="bg-midnight text-white">
      <SiteNav />
      <section className="relative overflow-hidden border-b border-white/[0.06]">
        <div className="pointer-events-none absolute inset-0 opacity-50 [background:radial-gradient(900px_420px_at_75%_-10%,rgba(92,142,255,0.16),transparent),radial-gradient(700px_380px_at_10%_0%,rgba(112,221,181,0.10),transparent)]" />
        <div className="relative mx-auto grid max-w-[1280px] gap-12 px-6 pb-20 pt-16 lg:grid-cols-[0.9fr_1.1fr]">
          <div className="pt-4">
            <p className="font-mono text-[12px] font-medium tracking-[0.18em] text-proof">OPEN PROTOCOL · CAP-1</p>
            <h1 className="mt-5 text-[54px] font-bold leading-[1.04] tracking-[-0.035em]">
              Ship the API.
              <br />
              <span className="text-proof">Prove it was accepted.</span>
            </h1>
            <p className="mt-6 max-w-[520px] text-[17.5px] leading-relaxed text-white/65">
              Portable, cryptographically verifiable API acceptance between independent organisations. Ed25519-signed release manifests, deterministic compatibility diffs and consumer acceptance receipts — verifiable offline, no shared broker required.
            </p>
            <div className="mt-8 max-w-[500px]">
              <p className="mb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-white/40">Get started in seconds</p>
              <div className="flex items-center gap-3 rounded-[12px] border border-white/10 bg-panel px-4 py-3" data-testid="install-command">
                <span className="font-mono text-proof">$</span>
                <code className="flex-1 font-mono text-[14px] text-white/90">{INSTALL}</code>
                <CopyButton value={INSTALL} className="bg-white/10 text-white/80 hover:bg-white/15" />
              </div>
            </div>
            <div className="mt-6 flex flex-wrap gap-2 font-mono text-[11.5px] text-white/55">
              {["Apache-2.0", "Offline verification", "Ed25519", "RFC 8785 JCS", "OpenAPI 3.0 / 3.1"].map((t) => (
                <span key={t} className="rounded-full border border-white/10 px-3 py-1">{t}</span>
              ))}
            </div>
          </div>
          <div className="min-w-0 rounded-[16px] border border-white/[0.08] bg-panel/80 p-5 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.6)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[15px] font-semibold">Verify a real CAP-1 receipt</p>
                <p className="mt-0.5 text-[12.5px] text-white/50">Signed by {consumerName} for {release.manifest.api_identity.name} {release.release_version}. Verified in your browser — nothing is uploaded.</p>
              </div>
              <span className="shrink-0 rounded-md bg-proof/10 px-2 py-1 font-mono text-[10.5px] font-semibold tracking-wider text-proof">BROWSER-SIDE</span>
            </div>
            <div className="mt-4">
              <LiveVerifier evidence={evidence} />
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 py-20" id="how">
        <p className="font-mono text-[12px] tracking-[0.16em] text-link">HOW ACCEPTANCE WORKS</p>
        <h2 className="mt-3 text-[34px] font-semibold tracking-tight">Three signed artifacts. Two independent organisations.</h2>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {[
            ["01", "Provider signs the release", "cap release hashes the canonical OpenAPI document, runs the deterministic diff and signs a ReleaseManifest and CompatibilityDiffReport with the provider's Ed25519 key."],
            ["02", "Consumer replays locally", "The consumer runs cap attest on its own machine. In verified_replay mode the official runner replays the consumer's suite against the exact release — nothing executes on ContractProof servers."],
            ["03", "Anyone verifies offline", "The signed ConsumerAcceptanceReceipt binds the manifest and diff hashes. CI gates, auditors and partners verify it with public keys only — in the browser, the CLI or the GitHub Action."]
          ].map(([n, t, d]) => (
            <div key={n} className="rounded-[16px] border border-white/[0.07] bg-panel p-6">
              <p className="font-mono text-[12px] text-proof">{n}</p>
              <p className="mt-3 text-[17px] font-semibold">{t}</p>
              <p className="mt-2 text-[14px] leading-relaxed text-white/55">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-white/[0.06] bg-[#0d1422]" id="diff">
        <div className="mx-auto max-w-[1280px] px-6 py-20">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[12px] tracking-[0.16em] text-link">DETERMINISTIC DIFF · SIGNED ENVELOPE</p>
              <h2 className="mt-3 text-[34px] font-semibold tracking-tight">Payments Ledger API v1.0.0 → v2.0.0</h2>
            </div>
            <div className="flex items-center gap-3">
              <StatusPill status="BREAKING_DETECTED" />
              <span className="font-mono text-[12px] text-white/45">ruleset {diff.engine.ruleset_version}</span>
            </div>
          </div>
          <div className="mt-8 grid gap-6 lg:grid-cols-[1.25fr_1fr]">
            <div className="min-w-0 space-y-5">
              <SideBySideDiff rows={diffRows} leftTitle="openapi-v1.yaml" rightTitle="openapi-v2.yaml" />
              <div className="rounded-[16px] border border-white/[0.07] bg-panel p-5">
                <DiffSummary diff={diff} dark />
                <div className="mt-3">
                  <ChangeList diff={diff} dark limit={7} />
                </div>
              </div>
            </div>
            <div className="min-w-0">
              <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-white/40">compatibility.diff.cap.json · signed envelope</p>
              <EnvelopeViewer value={envelope} maxHeight={700} />
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 py-20" id="protocol">
        <p className="font-mono text-[12px] tracking-[0.16em] text-link">CAP-1 PROTOCOL</p>
        <h2 className="mt-3 text-[34px] font-semibold tracking-tight">Open, portable, boring cryptography.</h2>
        <div className="mt-10 grid gap-5 lg:grid-cols-4">
          {[
            ["cap.release.v1", "ReleaseManifest", "Provider identity, API identity, version and the SHA-256 of the RFC 8785 canonical OpenAPI document."],
            ["cap.diff.v1", "CompatibilityDiffReport", "Rule-identified breaking, non-breaking and indeterminate changes bound to the manifest hash."],
            ["cap.receipt.v1", "ConsumerAcceptanceReceipt", "Consumer identity, attestation mode, test summary and expiry, bound to manifest and diff hashes."],
            ["cap.keys.v1", "Key identity document", "Published at /.well-known/cap-keys.json with rotation, validity windows and revocation."]
          ].map(([id, t, d]) => (
            <div key={id} className="rounded-[16px] border border-white/[0.07] bg-panel p-5">
              <p className="font-mono text-[12px] text-proof">{id}</p>
              <p className="mt-2 text-[15px] font-semibold">{t}</p>
              <p className="mt-2 text-[13.5px] leading-relaxed text-white/55">{d}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 rounded-[16px] border border-white/[0.07] bg-panel p-5 font-mono text-[12.5px] leading-[22px] text-white/65">
          <p><span className="text-white/35">signature =</span> Ed25519.sign(<span className="text-link">&quot;CAP-1-RECEIPT-ED25519-V1\n&quot;</span> ‖ JCS(artifact − signature))</p>
          <p><span className="text-white/35">content_hash =</span> SHA-256(JCS(artifact − signature))</p>
          <p className="text-white/35">Domain separators: CAP-1-RELEASE-ED25519-V1 · CAP-1-DIFF-ED25519-V1 · CAP-1-RECEIPT-ED25519-V1</p>
        </div>
      </section>

      <section className="border-y border-white/[0.06] bg-[#0d1422]" id="docs">
        <div className="mx-auto grid max-w-[1280px] gap-10 px-6 py-20 lg:grid-cols-2">
          <div>
            <p className="font-mono text-[12px] tracking-[0.16em] text-link">CLI · GITHUB ACTION</p>
            <h2 className="mt-3 text-[34px] font-semibold tracking-tight">Runs entirely offline.</h2>
            <p className="mt-4 max-w-[480px] text-[15px] leading-relaxed text-white/55">Exit codes are part of the contract: 0 pass, 1 policy failure, 2 invalid input, 3 unverified. The same verifier runs in the CLI, the GitHub Action and this browser.</p>
            <ul className="mt-6 space-y-2 text-[14px] text-white/70">
              <li>· <Link className="text-link hover:underline" href="/inspect">Offline receipt inspector</Link></li>
              <li>· <a className="text-link hover:underline" href="/.well-known/cap-keys.json">Provider key document (/.well-known/cap-keys.json)</a></li>
              <li>· <Link className="text-link hover:underline" href="/dashboard">Provider release dashboard</Link></li>
            </ul>
          </div>
          <pre className="scroll-thin overflow-x-auto rounded-[16px] border border-white/[0.07] bg-[#0b1220] p-5 font-mono text-[12.5px] leading-[22px] text-white/75">{CLI_DEMO}</pre>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 py-20" id="compare">
        <p className="font-mono text-[12px] tracking-[0.16em] text-link">WHERE IT FITS</p>
        <h2 className="mt-3 text-[34px] font-semibold tracking-tight">Complements the tools you already use.</h2>
        <div className="mt-8 overflow-hidden rounded-[16px] border border-white/[0.07]">
          <table className="w-full text-left text-[14px]">
            <thead className="bg-panel text-white/50">
              <tr><th className="px-5 py-3 font-medium">Tool</th><th className="px-5 py-3 font-medium">Primary job</th><th className="px-5 py-3 font-medium">How CAP-1 relates</th></tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-white/75">
              <tr><td className="px-5 py-3 font-medium text-white">oasdiff</td><td className="px-5 py-3">Open-source OpenAPI diff and breaking-change detection.</td><td className="px-5 py-3">CAP-1 signs a diff result and binds it to a release so third parties can verify exactly which comparison was made.</td></tr>
              <tr><td className="px-5 py-3 font-medium text-white">PactFlow / Pact</td><td className="px-5 py-3">Consumer-driven contract testing with a broker.</td><td className="px-5 py-3">CAP-1 adds a portable, signed acceptance receipt that verifies offline across organisations and can summarise results from existing suites.</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="border-t border-white/[0.06] bg-[#0d1422]" id="pricing">
        <div className="mx-auto max-w-[1280px] px-6 py-20">
          <p className="font-mono text-[12px] tracking-[0.16em] text-link">PRICING</p>
          <h2 className="mt-3 text-[34px] font-semibold tracking-tight">Open-core. Hosted when you need it.</h2>
          <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4" data-testid="pricing">
            {PLANS.map((p) => (
              <div key={p.id} className={"flex flex-col rounded-[16px] border p-6 " + (p.id === "growth" ? "border-proof/50 bg-panel-raised" : "border-white/[0.07] bg-panel")}>
                <p className="font-mono text-[12px] uppercase tracking-[0.16em] text-white/50">{p.name}</p>
                <p className="tabular mt-4 text-[44px] font-bold tracking-tight">{"$" + p.price}<span className="text-[15px] font-medium text-white/45">{p.price ? " /month" : ""}</span></p>
                <p className="mt-2 text-[13.5px] leading-relaxed text-white/60">{p.blurb}</p>
                <ul className="mt-5 flex-1 space-y-2 text-[13.5px] text-white/75">
                  {p.features.map((f) => <li key={f}><span className="text-proof">✓</span> {f}</li>)}
                </ul>
                <Link href={p.price ? "/settings#billing" : "#docs"} className={"mt-6 flex h-[42px] items-center justify-center rounded-[10px] text-[14px] font-semibold " + (p.id === "growth" ? "bg-proof text-midnight" : "bg-white/[0.08] text-white hover:bg-white/[0.12]")}>
                  {p.price ? "Choose " + p.name : "Install the CLI"}
                </Link>
              </div>
            ))}
          </div>
          <p className="mt-6 text-[12.5px] text-white/40">USD, before applicable taxes. Checkout and invoicing via Paddle as Merchant of Record. Limits are launch entitlements.</p>
        </div>
      </section>

      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-6 py-10 text-[13px] text-white/45">
          <Logo />
          <p>CAP-1 · RFC 8785 JCS · Ed25519 (RFC 8032) · SHA-256 · OpenAPI 3.0/3.1</p>
          <p>Proof is portable. Acceptance is verifiable.</p>
        </div>
      </footer>
    </div>
  );
}
