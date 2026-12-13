import type { CompatibilityDiffReport } from "@contractproof/cap-spec";
import type { SideRow } from "@/lib/line-diff";
import { StatusPill } from "./status-pill";

const decodePointer = (p: string) => p.replace(/^#\/paths\//, "").split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")).join(" › ");

export function ChangeList({ diff, dark = false, limit }: { diff: CompatibilityDiffReport; dark?: boolean; limit?: number }) {
  const order = { breaking: 0, indeterminate: 1, non_breaking: 2 } as const;
  const changes = [...diff.changes].sort((x, y) => order[x.severity] - order[y.severity] || x.path.localeCompare(y.path)).slice(0, limit ?? diff.changes.length);
  return (
    <ul className={"divide-y " + (dark ? "divide-white/[0.06]" : "divide-line")} data-testid="change-list">
      {changes.map((c) => (
        <li key={c.change_id} className="flex items-start gap-3 py-3">
          <span
            className={"mt-0.5 inline-flex h-5 min-w-[92px] items-center justify-center rounded-md font-mono text-[10.5px] font-semibold uppercase tracking-wider " + (c.severity === "breaking" ? "bg-danger/15 text-danger" : c.severity === "indeterminate" ? "bg-warning/15 text-warning" : dark ? "bg-proof/12 text-proof" : "bg-proof/15 text-[#1f8a63]")}
          >
            {c.severity === "non_breaking" ? "non-breaking" : c.severity}
          </span>
          <div className="min-w-0 flex-1">
            <p className={"text-[13.5px] leading-snug " + (dark ? "text-white/90" : "text-ink")}>{c.description}</p>
            <p className={"mt-1 truncate font-mono text-[11.5px] " + (dark ? "text-white/40" : "text-muted")} title={c.path}>
              {c.rule_id} · {decodePointer(c.path)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function DiffSummary({ diff, dark = false }: { diff: CompatibilityDiffReport; dark?: boolean }) {
  const s = diff.summary;
  const cell = (label: string, value: number, tone: string) => (
    <div className={"rounded-[10px] px-4 py-3 " + (dark ? "bg-white/[0.04]" : "bg-paper")}>
      <p className={"text-[11px] font-medium uppercase tracking-wider " + (dark ? "text-white/45" : "text-muted")}>{label}</p>
      <p className={"tabular mt-1 text-[22px] font-semibold " + tone}>{value}</p>
    </div>
  );
  return (
    <div className="grid grid-cols-3 gap-3">
      {cell("Breaking", s.breaking_changes, "text-danger")}
      {cell("Non-breaking", s.non_breaking_changes, dark ? "text-proof" : "text-[#1f8a63]")}
      {cell("Indeterminate", s.indeterminate_changes, "text-warning")}
    </div>
  );
}

export function SideBySideDiff({ rows, leftTitle, rightTitle }: { rows: SideRow[]; leftTitle: string; rightTitle: string }) {
  const cell = (c: SideRow["left"], side: "l" | "r") => {
    const bg = !c ? "bg-white/[0.015]" : c.kind === "del" ? "bg-danger/[0.13]" : c.kind === "add" ? "bg-proof/[0.12]" : "";
    const mark = !c ? "" : c.kind === "del" ? "−" : c.kind === "add" ? "+" : " ";
    return (
      <div className={"flex min-w-0 " + bg}>
        <span className="w-9 shrink-0 select-none pr-2 text-right text-white/25">{c?.n ?? ""}</span>
        <span className={"w-4 shrink-0 select-none " + (c?.kind === "del" ? "text-danger" : "text-proof")}>{mark}</span>
        <span className={"whitespace-pre " + (c?.kind === "del" ? "text-[#ffb3ba]" : c?.kind === "add" ? "text-[#b9f3dc]" : "text-white/60")}>{c?.text ?? ""}</span>
        <span className="sr-only">{side}</span>
      </div>
    );
  };
  return (
    <div className="overflow-hidden rounded-[12px] border border-white/[0.07] bg-[#0b1220]" data-testid="side-by-side-diff">
      <div className="grid grid-cols-2 border-b border-white/[0.07] font-mono text-[11.5px] text-white/50">
        <div className="px-4 py-2.5">{leftTitle}</div>
        <div className="border-l border-white/[0.07] px-4 py-2.5">{rightTitle}</div>
      </div>
      <div className="scroll-thin grid grid-cols-2 overflow-x-auto py-2 font-mono text-[11.5px] leading-[19px]">
        <div className="min-w-0 overflow-hidden">{rows.map((r, i) => <div key={i}>{cell(r.left, "l")}</div>)}</div>
        <div className="min-w-0 overflow-hidden border-l border-white/[0.07]">{rows.map((r, i) => <div key={i}>{cell(r.right, "r")}</div>)}</div>
      </div>
    </div>
  );
}

export function ClassificationPill({ diff }: { diff: CompatibilityDiffReport }) {
  if (diff.classification === "breaking") return <StatusPill status="BREAKING_DETECTED" />;
  if (diff.classification === "indeterminate") return <StatusPill status="INDETERMINATE" />;
  return <StatusPill status="ACCEPTED" />;
}
