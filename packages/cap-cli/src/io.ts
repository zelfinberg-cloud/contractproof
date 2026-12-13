import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseStrictJson, type JsonValue } from "@contractproof/cap-spec";
import { CliError } from "./errors.js";

export function readText(path: string): string {
  const p = resolve(path);
  if (!existsSync(p)) throw new CliError("File not found: " + path);
  return readFileSync(p, "utf8");
}

/** Reads untrusted JSON with the strict CAP-1 parser (duplicate keys, depth and size limits). */
export function readJson(path: string, maxBytes = 2 * 1024 * 1024): JsonValue {
  const p = resolve(path);
  if (!existsSync(p)) throw new CliError("File not found: " + path);
  try {
    return parseStrictJson(readFileSync(p), { maxBytes, maxDepth: 64 });
  } catch (e) {
    throw new CliError("Invalid JSON in " + path + ": " + (e as Error).message);
  }
}

export function writeJson(path: string, value: unknown, mode?: number): void {
  writeText(path, JSON.stringify(value, null, 2) + "\n", mode);
}

export function writeText(path: string, text: string, mode?: number): void {
  const p = resolve(path);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text, mode === undefined ? undefined : { mode });
}

/** Trusted clock: CAP_NOW pins time for reproducible CI and fixtures; otherwise the system clock. */
export function nowIso(): string {
  const fixed = process.env.CAP_NOW;
  if (fixed) {
    const t = Date.parse(fixed);
    if (Number.isNaN(t)) throw new CliError("CAP_NOW is not a valid RFC 3339 timestamp.");
    return new Date(t).toISOString();
  }
  return new Date().toISOString();
}
