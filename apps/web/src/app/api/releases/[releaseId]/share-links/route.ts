import { config } from "@/server/config";
import { requireSession } from "@/server/auth";
import { requireUuid } from "@/server/route-auth";
import { handler, HttpError, json, readJsonBody } from "@/server/security/http";
import { createShareLink } from "@/server/services/share-links";

/** Creates a release-scoped zero-login acceptance link. The raw token appears only in this response. */
export const POST = handler(async (req: Request, ctx: { params: Promise<{ releaseId: string }> }) => {
  const s = await requireSession(req, true);
  const release = s.repo.getRelease(s.org.id, requireUuid((await ctx.params).releaseId, "release"));
  if (!release || release.status !== "published") throw new HttpError(404, "NOT_FOUND", "Unknown or archived release.");
  const body = await readJsonBody(req, 4096);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "INVALID_BODY", "Expected a JSON object.");
  if (body.permission !== undefined && body.permission !== "acceptance") throw new HttpError(422, "INVALID_PERMISSION", "Only the acceptance permission is supported.");
  const ttl = body.expires_in_seconds;
  const maxUses = body.max_uses;
  if (ttl !== undefined && typeof ttl !== "number") throw new HttpError(422, "INVALID_EXPIRY", "expires_in_seconds must be a number.");
  if (maxUses !== undefined && maxUses !== null && typeof maxUses !== "number") throw new HttpError(422, "INVALID_MAX_USES", "max_uses must be a number.");
  const { token, link } = createShareLink(s.repo, release, { expiresInSeconds: ttl, maxUses: maxUses ?? null, actor: "user:" + s.user.id });
  return json({ url: config.appUrl + "/verify/" + token, expires_at: link.expires_at, max_uses: link.max_uses }, 201);
});
