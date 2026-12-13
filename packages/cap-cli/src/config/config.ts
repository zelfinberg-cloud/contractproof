import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { OrgIdentity } from "@contractproof/cap-spec";
import { readJson } from "../io.js";

export interface CapConfig {
  schema_id: "cap.config.v1";
  organization: OrgIdentity;
  api?: { api_id: string; name: string; base_url: string; description?: string };
  signing: { key_id: string; private_key_path: string };
  environment: "development" | "staging" | "production";
}

export const CONFIG_PATH = join(".cap", "config.json");

export function loadConfig(dir = process.cwd()): CapConfig | null {
  const p = resolve(dir, CONFIG_PATH);
  if (!existsSync(p)) return null;
  return readJson(p) as unknown as CapConfig;
}
