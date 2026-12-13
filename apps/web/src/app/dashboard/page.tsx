import type { Metadata } from "next";
import Link from "next/link";
import { AppShell, Card, NotConfigured, PageHeader } from "@/components/app-shell";
import { CopyButton } from "@/components/copy-button";
import { ChangeList, ClassificationPill, DiffSummary } from "@/components/diff-viewer";
import { ShareLinkPanel } from "@/components/share-link";
import { StatusPill } from "@/components/status-pill";
import { getSession } from "@/server/auth";
import { config } from "@/server/config";
import { sha256 } from "@/server/security/crypto";
import { keyDocument } from "@/server/services/keys";
import { buildReleaseView, verifyProviderArtifacts } from "@/server/services/releases";

export const metadata: Metadata = { title: "API Releases" };

const short = (h: string) => h.slice(0, 12) + "…" + h.slice(-6);
const date = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ release?: string }> }) {
  const session = await getSession();
  if (!session) return <NotConfigured />;
  const { repo, org } = session;
  const apis = repo.listApis(org.id);
  const releases = repo.listReleases(org.id);
  const wanted = (await searchParams).release;
  const current = releases.find((r) => r.id === wanted) ?? releases.find((r) => r.status === "published") ?? releases[0];
  const views = releases.map((r) => buildReleaseView(r, repo.listInvitations(r.api_id), repo.listReceipts(org.id, r.id)));
  const view = current ? views.find((v) => v.release.id === current.id)! : null;
  const provider = current ? await verifyProviderArtifacts(current.manifest, current.diff, keyDocument(repo, org)) : null;
  const demoLink = current && repo.getShareLinkByHash(sha256(config.demoShareToken))?.release_id === current.id ? config.appUrl + "/verify/" + config.demoShareToken : null;
  const acceptedOrgs = new Set(views.flatMap((v) => v.matrix.filter((m) => m.status === "VERIFIED_REPLAY" || m.status === "SELF_REPORTED").map((m) => m.consumer.org_id)));
  const gateCmd = "npx @contractproof/cap gate compatibility.diff.cap.json --fail-on breaking,indeterminate";

  return (
    <AppShell active="/dashboard" orgName={org.display_name} plan={org.plan === "free" ? "community · local" : org.plan}>
      <PageHeader eyebrow={org.display_name + " / API releases"} title="API Releases">
        {view && (
          <div className="flex items-center gap-3" data-testid="gate-state" data-state={view.gate.state}>
            <span className="text-[13px] text-muted">Release gate</span>
            <span className={"rounded-full px-3 py-1 font-mono text-[12px] font-semibold ring-1 ring-inset " + (view.gate.state === "PASS" ? "bg-proof/15 text-[#1f8a63] ring-proof/40" : view.gate.state === "BLOCKED" ? "bg-danger/12 text-[#c0404b] ring-danger/40" : "bg-warning/15 text-[#9a6512] ring-warning/45")}>
              {view.gate.state === "PASS" ? "✓ " : view.gate.state === "BLOCKED" ? "✕ " : "○ "}
              {view.gate.state}
            </span>
          </div>
        )}
      </PageHeader>

      <div className="space-y-6 px-10 py-8">
        <div className="grid grid-cols-5 gap-4">
          {[
            ["Published releases", String(releases.filter((r) => r.status === "published").length), "text-ink"],
            ["Accepted consumer orgs", String(acceptedOrgs.size), "text-[#1f8a63]"],
            ["Breaking changes", String(current?.diff.summary.breaking_changes ?? 0), "text-danger"],
            ["Indeterminate", String(current?.diff.summary.indeterminate_changes ?? 0), "text-[#9a6512]"],
            ["Receipts issued", String(view?.receipts_issued ?? 0), "text-ink"]
          ].map(([label, value, tone]) => (
            <div key={label} className="rounded-[16px] border border-line bg-surface px-5 py-4">
              <p className="text-[12px] font-medium text-muted">{label}</p>
              <p className={"tabular mt-1 text-[30px] font-bold tracking-tight " + tone} data-testid={"metric-" + label!.toLowerCase().replace(/\s+/g, "-")}>{value}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-[300px_1fr] gap-6">
          <div className="space-y-6">
            <Card title="API catalog">
              <ul className="space-y-3" data-testid="api-catalog">
                {apis.map((a) => (
                  <li key={a.id} className="rounded-[12px] border border-line p-3">
                    <p className="text-[14px] font-semibold">{a.name}</p>
                    <p className="mt-0.5 truncate font-mono text-[11.5px] text-muted">{a.base_url}</p>
                    <p className="mt-2 text-[12px] text-muted">{releases.filter((r) => r.api_id === a.id).length} releases · {repo.listInvitations(a.id).length} consumer orgs</p>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title="Release timeline">
              <ol className="relative space-y-4 border-l border-line pl-5" data-testid="release-timeline">
                {views.map((v) => (
                  <li key={v.release.id} className="relative">
                    <span className={"absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-surface " + (v.release.id === current?.id ? "bg-link" : "bg-line")} />
                    <Link href={"/dashboard?release=" + v.release.id} className="block">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold">v{v.release.release_version}</span>
                        <span className="text-[12px] text-muted">{date(v.release.created_at)}</span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted">{short(v.release.manifest_sha256)}</p>
                      <p className="mt-1 text-[12px] text-ink/70">
                        {v.release.classification.replace("_", "-")} · {v.release.diff_summary.total_changes} {v.release.diff_summary.total_changes === 1 ? "change" : "changes"} · {v.gate.accepted}/{v.gate.required} accepted
                      </p>
                    </Link>
                  </li>
                ))}
              </ol>
            </Card>
          </div>

          {current && view && (
            <div className="min-w-0 space-y-6">
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-[20px] font-bold tracking-tight">{current.manifest.api_identity.name}</h2>
                      <span className="rounded-md bg-paper px-2 py-0.5 text-[12px] font-medium text-ink/70 ring-1 ring-line">{current.status === "published" ? "Published" : "Archived"}</span>
                    </div>
                    <p className="mt-1 text-[13px] text-muted">v{current.release_version} · {current.environment} · released {date(current.created_at)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ClassificationPill diff={current.diff} />
                    <span data-testid="provider-signature" className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold ring-1 ring-inset " + (provider?.ok ? "bg-proof/15 text-[#1f8a63] ring-proof/40" : "bg-danger/12 text-[#c0404b] ring-danger/40")}>
                      {provider?.ok ? "✓ PROVIDER SIGNATURES VALID" : "✕ PROVIDER SIGNATURE INVALID"}
                    </span>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-4 border-t border-line pt-4 text-[12px]">
                  {[["Manifest SHA-256", current.manifest_sha256], ["Diff SHA-256", current.diff_sha256], ["OpenAPI SHA-256 (JCS)", current.openapi_sha256]].map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-muted">{k}</dt>
                      <dd className="mt-1 flex items-center gap-2"><code className="hash truncate text-ink/80" title={v}>{short(v!)}</code><CopyButton value={v!} className="text-link hover:bg-link/10" /></dd>
                    </div>
                  ))}
                </dl>
              </Card>

              <Card title={"Consumer acceptance · " + view.gate.accepted + " / " + view.gate.required} action={<span className="text-[12px] text-muted">{view.gate.verified_replay} verified replay · {view.gate.self_reported} self-reported · identity-bound keys</span>}>
                <table className="w-full text-left text-[13px]" data-testid="consumer-matrix">
                  <thead className="text-[11.5px] uppercase tracking-wider text-muted">
                    <tr><th className="pb-2 font-medium">Consumer organisation</th><th className="pb-2 font-medium">Status</th><th className="pb-2 font-medium">Tests</th><th className="pb-2 font-medium">Receipt</th><th className="pb-2 font-medium">Issued</th><th className="pb-2" /></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {view.matrix.map((m) => (
                      <tr key={m.consumer.org_id} data-consumer={m.consumer.display_name} data-status={m.status}>
                        <td className="py-3 pr-3">
                          <p className="font-medium text-ink">{m.consumer.display_name}</p>
                          <p className="font-mono text-[11px] text-muted">{m.consumer.identity_uri.replace("https://", "")}</p>
                        </td>
                        <td className="py-3 pr-3"><StatusPill status={m.status} /></td>
                        <td className="tabular py-3 pr-3 text-ink/80">{m.receipt ? m.receipt.passed + "/" + m.receipt.total_tests + (m.receipt.failed ? " · " + m.receipt.failed + " failed" : "") : "—"}</td>
                        <td className="py-3 pr-3 font-mono text-[11.5px] text-ink/70">{m.receipt ? short(m.receipt.receipt_sha256) : "awaiting receipt"}</td>
                        <td className="py-3 pr-3 text-ink/70">{m.receipt ? date(m.receipt.issued_at) : "—"}</td>
                        <td className="py-3 text-right">{m.receipt && <a className="text-[12.5px] font-medium text-link hover:underline" href={"/api/receipts/" + m.receipt.receipt_id + "/download"}>Download</a>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>

              <div className="grid grid-cols-2 gap-6">
                <Card title="Release gate">
                  <p className="text-[13.5px] text-ink/80" data-testid="gate-reason">{view.gate.reason}</p>
                  <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                    {[["Accepted", view.gate.accepted], ["Rejected", view.gate.rejected], ["Pending", view.gate.pending], ["Required", view.gate.required]].map(([k, v]) => (
                      <div key={k} className="rounded-[10px] bg-paper py-2"><p className="tabular text-[18px] font-semibold">{v}</p><p className="text-[11px] text-muted">{k}</p></div>
                    ))}
                  </div>
                  <div className="mt-4 flex items-center gap-2 rounded-[10px] bg-midnight px-3 py-2">
                    <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-white/80" title={gateCmd}>{gateCmd}</code>
                    <CopyButton value={gateCmd} className="bg-white/10 text-white/80 hover:bg-white/15" />
                  </div>
                </Card>
                <Card title="Zero-login acceptance link">
                  <ShareLinkPanel releaseId={current.id} demoUrl={demoLink} />
                </Card>
              </div>

              <Card title="Compatibility changes" action={<span className="font-mono text-[11.5px] text-muted">{current.diff.engine.name} {current.diff.engine.version} · {current.diff.engine.ruleset_version}</span>}>
                <DiffSummary diff={current.diff} />
                <div className="mt-2"><ChangeList diff={current.diff} /></div>
              </Card>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
