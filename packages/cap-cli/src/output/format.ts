const useColor = () => !process.env.NO_COLOR && process.env.FORCE_COLOR !== "0" && (process.stdout.isTTY === true || process.env.FORCE_COLOR === "1");

const wrap = (code: string) => (s: string) => (useColor() ? "\u001b[" + code + "m" + s + "\u001b[0m" : s);
export const c = {
  bold: wrap("1"),
  dim: wrap("2"),
  red: wrap("31"),
  green: wrap("32"),
  yellow: wrap("33"),
  blue: wrap("34"),
  cyan: wrap("36")
};

export function severityLabel(sev: string): string {
  if (sev === "breaking") return c.red("BREAKING");
  if (sev === "indeterminate") return c.yellow("INDETERMINATE");
  return c.green("NON-BREAKING");
}

export function statusLabel(status: string): string {
  if (status === "PASS" || status === "VALID") return c.green(status);
  if (status === "WARN" || status === "SKIP") return c.yellow(status);
  return c.red(status);
}

export function table(rows: string[][], headers?: string[]): string {
  const all = headers ? [headers, ...rows] : rows;
  // eslint-disable-next-line no-control-regex
  const visible = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, "").length;
  const widths = all[0]?.map((_, i) => Math.max(...all.map((r) => visible(r[i] ?? "")))) ?? [];
  const line = (r: string[]) => r.map((cell, i) => (i === r.length - 1 ? cell : cell + " ".repeat((widths[i] ?? 0) - visible(cell)))).join("  ");
  const out = all.map(line);
  if (headers) out.splice(1, 0, widths.map((w) => "-".repeat(w)).join("  "));
  return out.join("\n");
}

export function print(s = ""): void {
  process.stdout.write(s + "\n");
}

export function printErr(s: string): void {
  process.stderr.write(s + "\n");
}
