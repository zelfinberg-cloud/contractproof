import type { CapRepository, Release, ShareLink } from "../repository";
import { HttpError } from "../security/http";
import { newId, nowIso, randomToken, sha256 } from "../security/crypto";
import { appendAudit } from "./audit";

const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

/** Creates a release-scoped acceptance link. The raw token is returned once and only its hash is stored. */
export function createShareLink(repo: CapRepository, release: Release, opts: { expiresInSeconds?: number; maxUses?: number | null; actor: string; token?: string; now?: string }): { token: string; link: ShareLink } {
  const now = opts.now ?? nowIso();
  const ttl = opts.expiresInSeconds ?? 7 * 24 * 3600;
  if (!Number.isSafeInteger(ttl) || ttl < 300 || ttl > 90 * 24 * 3600) throw new HttpError(422, "INVALID_EXPIRY", "expires_in_seconds must be between 300 and 7776000.");
  if (opts.maxUses !== undefined && opts.maxUses !== null && (!Number.isSafeInteger(opts.maxUses) || opts.maxUses < 1 || opts.maxUses > 10_000)) throw new HttpError(422, "INVALID_MAX_USES", "max_uses must be between 1 and 10000.");
  const token = opts.token ?? randomToken(32);
  const link: ShareLink = { id: newId(), org_id: release.org_id, release_id: release.id, token_hash: sha256(token), permission: "acceptance", expires_at: new Date(Date.parse(now) + ttl * 1000).toISOString(), revoked_at: null, max_uses: opts.maxUses ?? null, use_count: 0, created_at: now };
  repo.transaction(() => {
    repo.insertShareLink(link);
    appendAudit(repo, { orgId: release.org_id, actor: opts.actor, type: "share_link.created", resourceType: "release", resourceId: release.id, metadata: { share_link_id: link.id, expires_at: link.expires_at } }, now);
  });
  return { token, link };
}

/** Resolves a share token to its release. Uniform 404 for unknown, expired, revoked or exhausted tokens. */
export function resolveShareToken(repo: CapRepository, token: string, now = nowIso()): { link: ShareLink; release: Release } {
  const notFound = new HttpError(404, "SHARE_LINK_NOT_FOUND", "This acceptance link is invalid, expired or revoked.");
  if (!TOKEN_RE.test(token)) throw notFound;
  const link = repo.getShareLinkByHash(sha256(token));
  if (!link || link.revoked_at || Date.parse(link.expires_at) <= Date.parse(now) || (link.max_uses !== null && link.use_count >= link.max_uses)) throw notFound;
  const release = repo.getRelease(link.org_id, link.release_id);
  if (!release || release.status !== "published") throw notFound;
  return { link, release };
}
