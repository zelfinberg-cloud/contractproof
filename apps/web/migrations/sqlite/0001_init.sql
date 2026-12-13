-- ContractProof CAP-1 · SQLite schema (local-first / zero-config E2E).
-- Logical constraints mirror migrations/postgres/0001_init.sql.
PRAGMA foreign_keys = ON;

CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  org_slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  identity_uri TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'team', 'growth', 'scale')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'external')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX organizations_status_idx ON organizations (status);
CREATE INDEX organizations_created_idx ON organizations (created_at);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  auth_provider TEXT NOT NULL,
  auth_subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE organization_members (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  user_id TEXT NOT NULL REFERENCES users (id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  UNIQUE (org_id, user_id)
);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  key_prefix TEXT NOT NULL UNIQUE,
  key_hash TEXT NOT NULL CHECK (length(key_hash) = 64),
  scopes TEXT NOT NULL,
  name TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX api_keys_org_idx ON api_keys (org_id);

CREATE TABLE signing_keys (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  key_id TEXT NOT NULL,
  algorithm TEXT NOT NULL CHECK (algorithm = 'Ed25519'),
  public_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'retired', 'revoked')),
  valid_from TEXT NOT NULL,
  valid_until TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (org_id, key_id)
);

CREATE TABLE apis (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  base_url TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (org_id, slug)
);

CREATE TABLE releases (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  api_id TEXT NOT NULL REFERENCES apis (id),
  release_version TEXT NOT NULL,
  environment TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64),
  diff_sha256 TEXT NOT NULL CHECK (length(diff_sha256) = 64),
  openapi_sha256 TEXT NOT NULL CHECK (length(openapi_sha256) = 64),
  manifest_json TEXT NOT NULL,
  diff_json TEXT NOT NULL,
  openapi_canonical_json TEXT NOT NULL,
  classification TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('published', 'archived')),
  created_at TEXT NOT NULL,
  UNIQUE (api_id, manifest_sha256)
);
CREATE INDEX releases_org_idx ON releases (org_id, created_at);

CREATE TABLE consumer_invitations (
  id TEXT PRIMARY KEY,
  provider_org_id TEXT NOT NULL REFERENCES organizations (id),
  consumer_org_id TEXT NOT NULL REFERENCES organizations (id),
  api_id TEXT NOT NULL REFERENCES apis (id),
  key_document_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  created_at TEXT NOT NULL,
  UNIQUE (api_id, consumer_org_id)
);

CREATE TABLE acceptance_receipts (
  id TEXT PRIMARY KEY,
  provider_org_id TEXT NOT NULL REFERENCES organizations (id),
  consumer_org_id TEXT NOT NULL REFERENCES organizations (id),
  release_id TEXT NOT NULL REFERENCES releases (id),
  receipt_id TEXT NOT NULL UNIQUE,
  receipt_sha256 TEXT NOT NULL CHECK (length(receipt_sha256) = 64),
  receipt_json TEXT NOT NULL,
  attestation_mode TEXT NOT NULL CHECK (attestation_mode IN ('verified_replay', 'self_reported')),
  result TEXT NOT NULL CHECK (result IN ('accepted', 'rejected', 'inconclusive')),
  signer_key_id TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (release_id, consumer_org_id, receipt_sha256)
);
CREATE INDEX acceptance_receipts_release_idx ON acceptance_receipts (release_id);
-- Receipt records are append-only.
CREATE TRIGGER acceptance_receipts_no_update BEFORE UPDATE ON acceptance_receipts BEGIN SELECT RAISE(ABORT, 'acceptance_receipts is append-only'); END;
CREATE TRIGGER acceptance_receipts_no_delete BEFORE DELETE ON acceptance_receipts BEGIN SELECT RAISE(ABORT, 'acceptance_receipts is append-only'); END;

CREATE TABLE share_links (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  release_id TEXT NOT NULL REFERENCES releases (id),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  permission TEXT NOT NULL CHECK (permission = 'acceptance'),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  max_uses INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE paddle_subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  paddle_customer_id TEXT,
  paddle_subscription_id TEXT NOT NULL UNIQUE,
  paddle_price_id TEXT,
  status TEXT NOT NULL,
  billing_interval TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  last_event_occurred_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE paddle_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  signature_verified INTEGER NOT NULL,
  processing_status TEXT NOT NULL,
  result TEXT,
  received_at TEXT NOT NULL
);

CREATE TABLE idempotency_keys (
  key TEXT NOT NULL,
  scope TEXT NOT NULL,
  response_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  org_id TEXT NOT NULL REFERENCES organizations (id),
  actor_user_id TEXT,
  actor_type TEXT NOT NULL,
  event_type TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata_json TEXT NOT NULL,
  previous_event_hash TEXT,
  event_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (org_id, seq)
);
