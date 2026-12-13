# ContractProof Runtime · CAP-1

**Ship the API. Prove it was accepted.**

[![CI](https://github.com/zelfinberg-cloud/contractproof/actions/workflows/ci.yml/badge.svg)](https://github.com/zelfinberg-cloud/contractproof/actions/workflows/ci.yml) [![Security](https://github.com/zelfinberg-cloud/contractproof/actions/workflows/security.yml/badge.svg)](https://github.com/zelfinberg-cloud/contractproof/actions/workflows/security.yml) [![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

![ContractProof landing verifier](artifacts/landing.png)

CAP-1 is an open protocol for portable, cryptographically verifiable API acceptance between independent organisations. A provider signs a **ReleaseManifest** and a deterministic **CompatibilityDiffReport**; each consumer replays its own suite locally and signs a **ConsumerAcceptanceReceipt** bound to both hashes. Anyone can verify the evidence offline with public keys only.

| Workspace | Package | Purpose |
| --- | --- | --- |
| `packages/cap-spec` | `@contractproof/cap-spec` | JSON Schemas, RFC 8785 JCS, SHA-256, Ed25519 (WebCrypto + noble), OpenAPI 3.0/3.1 diff engine, offline verifier |
| `packages/cap-cli` | `@contractproof/cap` (bin `cap`) | `init · keygen · diff · release · attest · verify · inspect · gate`, fully offline |
| `packages/cap-action` | `zelfinberg-cloud/contractproof/packages/cap-action@v0.1.0` | GitHub Action: diff, policy gate, receipt verification, PR comment |
| `apps/web` | `@contractproof/web` | Next.js App Router + Tailwind, SQLite local-first: landing verifier, inspector, dashboard, zero-login portal, settings/billing |

## Quick start

```bash
pnpm install
pnpm build            # all four workspaces
pnpm test             # unit + CLI E2E + action + API tests
pnpm test:e2e         # Playwright against next start with a fresh SQLite DB
pnpm start            # http://localhost:3100 (auto-seeds the Payments/Ledger demo)
pnpm demo:cli         # scripted offline CLI walkthrough
```

Zero-login portal for the seeded demo: `http://localhost:3100/verify/demo_cap1_payments_ledger_v2_7Qm4xR9tK2wZ8pL3nV6s`
(upload `examples/payments-ledger/receipts/initech-billing.receipt.cap.json` to watch the dashboard update).

## CLI

```bash
npx @contractproof/cap init
npx @contractproof/cap keygen --key-id acme-cap-2026-001
npx @contractproof/cap release --spec openapi-v2.yaml --previous openapi-v1.yaml --out releases/v2
npx @contractproof/cap attest --bundle release.bundle.cap.json --mode verified_replay --suite consumer.suite.json --key consumer.key
npx @contractproof/cap verify acceptance.receipt.cap.json --bundle release.bundle.cap.json --consumer-keys consumer.cap-keys.json
```

Exit codes: `0` pass · `1` policy failure · `2` invalid input · `3` unverified.

## GitHub Action

```yaml
- uses: zelfinberg-cloud/contractproof/packages/cap-action@v0.1.0
  with:
    old-spec: openapi-v1.yaml
    new-spec: openapi-v2.yaml
    fail-on: breaking,indeterminate
```

See [packages/cap-action](packages/cap-action/README.md) for all inputs.

## Screenshots

| Provider release dashboard | Zero-login consumer acceptance portal |
| --- | --- |
| ![Dashboard](artifacts/dashboard.png) | ![Portal](artifacts/portal.png) |

## Attestation modes

* `verified_replay` — the official CAP runner replayed the consumer's `cap.consumer-suite.v1` suite offline against the exact canonical OpenAPI document and the consumer signed the result. It is a signed consumer assertion, not hardware-backed or third-party attestation.
* `self_reported` — the consumer signed results from its own test run.

## Web configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `file:./.data/contractproof.db` | SQLite file (local-first). `migrations/postgres` holds the production Postgres schema with RLS |
| `CONTRACTPROOF_AUTH_MODE` | `local` | `local` binds the dashboard to the seeded owner; `disabled` turns session routes off |
| `APP_URL` | `http://localhost:3100` | Origin used in share links |
| `CAP_AUTO_SEED` | `true` | Seed the Payments/Ledger demo into an empty database |
| `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_ENVIRONMENT` | unset | Paddle Billing; checkout returns 503 `BILLING_NOT_CONFIGURED` until set |
| `PADDLE_PRICE_TEAM`, `PADDLE_PRICE_GROWTH`, `PADDLE_PRICE_SCALE` | unset | Paddle price IDs mapped to plans by the webhook reconciler |

## Security model

* Releases are registered only when provider signatures verify against the organisation's registered keys; the server never signs for anyone.
* Receipts are re-verified server-side against the invited consumer's registered key document, bound to the stored manifest and diff hashes, replay-protected on `receipt_id` and stored append-only (database triggers).
* The portal never executes uploaded content. Share tokens are 256-bit, stored as SHA-256, release-scoped, expiring and revocable; portal responses are `no-store` and `no-referrer`.
* Per-request CSP nonce without `unsafe-eval`, strict security headers, CSRF origin checks on session mutations, rate limiting, strict JSON intake (duplicate keys, depth 32, 10k arrays, 2 MB).
* Paddle webhooks: raw-body HMAC-SHA256 over `ts:body`, constant-time comparison, timestamp tolerance, idempotent event store, out-of-order protection.
* Audit events form a per-organisation SHA-256 hash chain.

## License

Apache-2.0
