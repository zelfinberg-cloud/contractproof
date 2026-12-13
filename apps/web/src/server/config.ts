import { join, resolve } from "node:path";

/** Centralised server configuration. Secrets are read from the environment only. */
export const config = {
  get databasePath(): string {
    const url = process.env.DATABASE_URL ?? "file:./.data/contractproof.db";
    if (!url.startsWith("file:")) throw new Error("Only file: SQLite URLs are supported by the local adapter; set DATABASE_DIALECT=postgres with the Postgres adapter in production.");
    return resolve(url.slice("file:".length));
  },
  get migrationsDir(): string {
    return process.env.CAP_MIGRATIONS_DIR ?? join(process.cwd(), "migrations", "sqlite");
  },
  get demoDir(): string {
    return process.env.CAP_DEMO_DIR ?? resolve(process.cwd(), "..", "..", "examples", "payments-ledger");
  },
  get autoSeed(): boolean {
    return process.env.CAP_AUTO_SEED !== "false";
  },
  /** "local" binds the dashboard to the seeded owner for local-first development and demos. */
  get authMode(): "local" | "disabled" {
    if (process.env.CONTRACTPROOF_AUTH_MODE === "local") return "local";
    if (process.env.CONTRACTPROOF_AUTH_MODE === "disabled") return "disabled";
    return process.env.NODE_ENV === "production" && process.env.CONTRACTPROOF_DEPLOYMENT === "cloud" ? "disabled" : "local";
  },
  get appUrl(): string {
    return (process.env.APP_URL ?? "http://localhost:3100").replace(/\/$/, "");
  },
  /** Fixed demo share token for the seeded release (demo data only; production tokens are random and never stored). */
  get demoShareToken(): string {
    return process.env.CAP_DEMO_SHARE_TOKEN ?? "demo_cap1_payments_ledger_v2_7Qm4xR9tK2wZ8pL3nV6s";
  },
  paddle: {
    get apiKey() { return process.env.PADDLE_API_KEY ?? ""; },
    get webhookSecret() { return process.env.PADDLE_WEBHOOK_SECRET ?? ""; },
    get environment() { return process.env.PADDLE_ENVIRONMENT === "production" ? "production" : "sandbox"; },
    get apiBase() { return process.env.PADDLE_ENVIRONMENT === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com"; },
    get prices(): Record<"team" | "growth" | "scale", string> {
      return { team: process.env.PADDLE_PRICE_TEAM ?? "", growth: process.env.PADDLE_PRICE_GROWTH ?? "", scale: process.env.PADDLE_PRICE_SCALE ?? "" };
    },
    get webhookToleranceSeconds() { return Number(process.env.PADDLE_WEBHOOK_TOLERANCE_SECONDS ?? 300); }
  }
};
