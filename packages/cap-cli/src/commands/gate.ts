import { parseArgs } from "node:util";
import { validateDiff, type DiffClassification } from "@contractproof/cap-spec";
import { CliError, EXIT } from "../errors.js";
import { readJson } from "../io.js";
import { c, print } from "../output/format.js";
import { parseFailOn } from "./diff.js";

export const help = `cap gate <diff.json> [--fail-on breaking,indeterminate]

Enforce a release policy on a cap.diff.v1 report or "cap diff --format json" output.`;

export function run(argv: string[]): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { "fail-on": { type: "string" } }, strict: true });
  if (positionals.length !== 1) throw new CliError("Usage: cap gate <diff.json>");
  const doc = readJson(positionals[0]!) as Record<string, unknown>;
  if (doc.schema_id === "cap.diff.v1") {
    const v = validateDiff(doc);
    if (!v.valid) throw new CliError("Invalid cap.diff.v1 report: " + v.errors.map((e) => e.path + " " + e.message).join("; "));
  }
  const cls = doc.classification as DiffClassification | undefined;
  if (!cls || !["breaking", "indeterminate", "non_breaking", "no_change"].includes(cls)) throw new CliError("Report has no valid classification.");
  const failOn = parseFailOn(values["fail-on"]);
  const failed = failOn.includes(cls);
  print("Release gate: " + (failed ? c.red("FAIL") : c.green("PASS")) + " (classification " + cls + "; fail-on " + (failOn.join(",") || "none") + ")");
  return failed ? EXIT.POLICY : EXIT.OK;
}
