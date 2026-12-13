import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "dist", "validation", "generated"), { recursive: true });
for (const f of ["validators.js", "validators.d.ts"]) {
  cpSync(join(root, "src", "validation", "generated", f), join(root, "dist", "validation", "generated", f));
}
