import { parseArgs } from "node:util";
import { compareOpenApi, parseOpenApi, type CompatibilityResult, type DiffClassification } from "@contractproof/cap-spec";
import { CliError, EXIT } from "../errors.js";
import { readText, writeText } from "../io.js";
import { c, print, severityLabel, table } from "../output/format.js";

export const help = `cap diff <old-spec> <new-spec> [options]

Deterministic OpenAPI 3.0/3.1 compatibility analysis. Fully offline.

Options:
  --format <text|json|markdown>   Output format (default: text)
  --output <path>                 Write the report to a file instead of stdout
  --fail-on <list>                Comma-separated classifications that exit 1
                                  (default: breaking,indeterminate; use "none" to always exit 0)`;

export function parseFailOn(v: string | undefined): DiffClassification[] {
  if (!v) return ["breaking", "indeterminate"];
  if (v === "none") return [];
  const list = v.split(",").map((s) => s.trim()).filter(Boolean);
  for (const x of list) if (!["breaking", "indeterminate", "non_breaking", "no_change"].includes(x)) throw new CliError("Unknown --fail-on value: " + x);
  return list as DiffClassification[];
}

export function renderText(r: CompatibilityResult, title: string): string {
  const lines = [c.bold(title), ""];
  const cls = r.classification === "breaking" ? c.red("BREAKING") : r.classification === "indeterminate" ? c.yellow("INDETERMINATE") : r.classification === "non_breaking" ? c.green("NON-BREAKING") : c.green("NO CHANGE");
  lines.push("Classification  " + cls);
  lines.push("Changes         " + r.summary.total_changes + " total · " + r.summary.breaking_changes + " breaking · " + r.summary.non_breaking_changes + " non-breaking · " + r.summary.indeterminate_changes + " indeterminate");
  if (r.changes.length) {
    lines.push("");
    lines.push(table(r.changes.map((ch) => [severityLabel(ch.severity), ch.rule_id, ch.description]), ["SEVERITY", "RULE", "DESCRIPTION"]));
  }
  return lines.join("\n");
}

export function renderMarkdown(r: CompatibilityResult): string {
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/</g, "&lt;");
  const lines = ["| Severity | Rule | Location | Description |", "| --- | --- | --- | --- |"];
  for (const ch of r.changes) lines.push("| " + ch.severity + " | `" + ch.rule_id + "` | `" + esc(ch.path) + "` | " + esc(ch.description) + " |");
  return lines.join("\n");
}

export function run(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { format: { type: "string" }, output: { type: "string" }, "fail-on": { type: "string" } },
    strict: true
  });
  if (positionals.length !== 2) throw new CliError("Usage: cap diff <old-spec> <new-spec>");
  const failOn = parseFailOn(values["fail-on"]);
  const parse = (p: string) => {
    try {
      return parseOpenApi(readText(p));
    } catch (e) {
      if (e instanceof CliError) throw e;
      throw new CliError("Cannot parse " + p + ": " + (e as Error).message);
    }
  };
  const oldSpec = parse(positionals[0]!);
  const newSpec = parse(positionals[1]!);
  const result = compareOpenApi(oldSpec, newSpec);
  const format = values.format ?? "text";
  let out: string;
  if (format === "json") out = JSON.stringify({ old_spec_sha256: oldSpec.documentSha256, new_spec_sha256: newSpec.documentSha256, ...result }, null, 2);
  else if (format === "markdown") out = renderMarkdown(result);
  else if (format === "text") out = renderText(result, "CAP-1 COMPATIBILITY DIFF");
  else throw new CliError("--format must be text, json or markdown.");
  if (values.output) {
    writeText(values.output, out + "\n");
    print("Wrote " + values.output + " (" + result.classification + ")");
  } else {
    print(out);
  }
  return failOn.includes(result.classification) ? EXIT.POLICY : EXIT.OK;
}
