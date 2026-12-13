-- ContractProof CAP-1 · PostgreSQL schema (production).
-- Logical constraints mirror migrations/sqlite/0001_init.sql.

CREATE TABLE organizations (
  id UUID PRIMARY KEY,
  org_slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  identity_uri TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'team', 'growth', 'scale')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'external')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX organizations_status_idx ON organizations (status);
CREATE INDEX organizations_created_idx ON organizations (created_at);

CREATE TABLE users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  auth_provider TEXT NOT NULL,
  auth_subject TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  last_login_at TIMESTAMPTZ
);

CREATE TABLE organization_members (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations (id),
  user_id UUID NOT NULL REFERENCES users (id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (org_id, user_id)
);

CREATE TABLE api_keys (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations (id),
  key_prefix TEXT NOT NULL UNIQUE,
  key_hash TEXT NOT NULL CHECK (length(key_hash) = 64),
  scopes JSONB NOT NULL,
  name TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX api_keys_org_idx ON api_keys (org_id);

CREATE TABLE signing_keys (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations (id),
  key_id TEXT NOT NULL,
  algorithm TEXT NOT NULL CHECK (algorithm = 'Ed25519'),
  public_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'retired', 'revoked')),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (org_id, key_id)
);

CREATE TABLE apis (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  base_url TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ,
  UNIQUE (org_id, slug)
);

CREATE TABLE releases (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations (id),
  api_id UUID NOT NULL REFERENCES apis (id),
  release_version TEXT NOT NULL,
  environment TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64),
  diff_sha256 TEXT NOT NULL CHECK (length(diff_sha256) = 64),
  openapi_sha256 TEXT NOT NULL CHECK (length(openapi_sha256) = 64),
  manifest_json JSONB NOT NULL,
  diff_json JSONB NOT NULL,
  openapi_canonical_json JSONB NOT NULL,
  classification TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('published', 'archived')),
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (api_id, manifest_sha256)
);
CREATE INDEX releases_org_idx ON releases (org_id, created_at);

CREATE TABLE consumer_invitations (
  id UUID PRIMARY KEY,
  provider_org_id UUID NOT NULL REFERENCES organizations (id),
  consumer_org_id UUID NOT NULL REFERENCES organizations (id),
  api_id UUID NOT NULL REFERENCES apis (id),
  key_document_json JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (api_id, consumer_org_id)
);

CREATE TABLE acceptance_receipts (
  id UUID PRIMARY KEY,
  provider_org_id UUID NOT NULL REFERENCES organizations (id),
  consumer_org_id UUID NOT NULL REFERENCES organizations (id),
  release_id UUID NOT NULL REFERENCES releases (id),
  receipt_id UUID NOT NULL UNIQUE,
  receipt_sha256 TEXT NOT NULL CHECK (length(receipt_sha256) = 64),
  receipt_json JSONB NOT NULL,
  attestation_mode TEXT NOT NULL CHECK (attestation_mode IN ('verified_replay', 'self_reported')),
  result TEXT NOT NULL CHECK (result IN ('accepted', 'rejected', 'inconclusive')),
  signer_key_id TEXT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (release_id, consumer_org_id, receipt_sha256)
);
CREATE INDEX acceptance_receipts_release_idx ON acceptance_receipts (release_id);
-- Receipt records are append-only.
CREATE FUNCTION cap_append_only() RETURNS trigger LANGUAGE plpgsql AS $ BEGIN RAISE EXCEPTION 'acceptance_receipts is append-only'; END; $;
CREATE TRIGGER acceptance_receipts_append_only BEFORE UPDATE OR DELETE ON acceptance_receipts FOR EACH ROW EXECUTE FUNCTION cap_append_only();

CREATE TABLE share_links (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations (id),
  release_id UUID NOT NULL REFERENCES releases (id),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  permission TEXT NOT NULL CHECK (permission = 'acceptance'),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  max_uses INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE paddle_subscriptions (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations (id),
  paddle_customer_id TEXT,
  paddle_subscription_id TEXT NOT NULL UNIQUE,
  paddle_price_id TEXT,
  status TEXT NOT NULL,
  billing_interval TEXT,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  last_event_occurred_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE paddle_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  signature_verified BOOLEAN NOT NULL,
  processing_status TEXT NOT NULL,
  result TEXT,
  received_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE idempotency_keys (
  key TEXT NOT NULL,
  scope TEXT NOT NULL,
  response_hash TEXT NOT NULL,
  response_json JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY,
  seq BIGINT NOT NULL,
  org_id UUID NOT NULL REFERENCES organizations (id),
  actor_user_id UUID,
  actor_type TEXT NOT NULL,
  event_type TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id UUID,
  metadata_json JSONB NOT NULL,
  previous_event_hash TEXT,
  event_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (org_id, seq)
);

-- Defence in depth: row-level security on tenant tables. The application role sets app.current_org.
ALTER TABLE releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE acceptance_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY releases_tenant ON releases USING (org_id = current_setting('app.current_org')::uuid);
CREATE POLICY receipts_tenant ON acceptance_receipts USING (provider_org_id = current_setting('app.current_org')::uuid);
CREATE POLICY share_links_tenant ON share_links USING (org_id = current_setting('app.current_org')::uuid);
CREATE POLICY api_keys_tenant ON api_keys USING (org_id = current_setting('app.current_org')::uuid);
CREATE POLICY audit_tenant ON audit_events USING (org_id = current_setting('app.current_org')::uuid);
