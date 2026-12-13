import { buildReleaseView, createRelease } from "@/server/services/releases";
import { sessionOrToken } from "@/server/route-auth";
import { handler, HttpError, json, rateLimit, readJsonBody } from "@/server/security/http";

export const GET = handler(async (req: Request) => {
  const { repo, org } = await sessionOrToken(req, "release:read", false);
  const apiId = new URL(req.url).searchParams.get("api_id") ?? undefined;
  const releases = repo.listReleases(org.id, apiId);
  return json({ data: releases.map((r) => buildReleaseView(r, repo.listInvitations(r.api_id), repo.listReceipts(org.id, r.id))) });
});

/** Registers a provider-signed release (manifest + diff + canonical OpenAPI). Idempotent on manifest hash. */
export const POST = handler(async (req: Request) => {
  rateLimit(req, "releases:write", 60);
  const { repo, org, actor } = await sessionOrToken(req, "release:write", true);
  const body = await readJsonBody(req, 8 * 1024 * 1024);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "INVALID_BODY", "Expected a JSON object.");
  const { release, created } = await createRelease(repo, org, { manifest: body.manifest, diff: body.diff, openapi_canonical: body.openapi_canonical }, actor);
  return json({ release_id: release.id, manifest_sha256: release.manifest_sha256, diff_sha256: release.diff_sha256, status: release.status, created_at: release.created_at, created }, created ? 201 : 200);
});
