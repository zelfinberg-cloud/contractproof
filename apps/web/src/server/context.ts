import { config } from "./config";
import { openDatabase } from "./database/db";
import { SqliteRepository, type CapRepository } from "./repository";
import { seedDemo } from "./services/seed";

const g = globalThis as unknown as { __capRepo?: { path: string; ready: Promise<CapRepository> } };

/** Process-wide repository. First use migrates the database and seeds the Payments/Ledger demo when empty. */
export function getRepository(): Promise<CapRepository> {
  const path = config.databasePath;
  if (g.__capRepo && g.__capRepo.path === path) return g.__capRepo.ready;
  const ready = (async () => {
    const repo = new SqliteRepository(openDatabase(path));
    if (config.autoSeed && !repo.getOrganization(DEMO_PROVIDER_ORG_ID)) await seedDemo(repo);
    return repo as CapRepository;
  })();
  ready.catch(() => {
    if (g.__capRepo?.ready === ready) delete g.__capRepo;
  });
  g.__capRepo = { path, ready };
  return ready;
}

export const DEMO_PROVIDER_ORG_ID = "7d0c5e9a-1f3b-4c2a-9e51-0a6b2c4d8e10";
