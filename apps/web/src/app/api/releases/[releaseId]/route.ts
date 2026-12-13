import { buildReleaseView } from "@/server/services/releases";
import { appendAudit } from "@/server/services/audit";
import { requireUuid, sessionOrToken } from "@/server/route-auth";
import { handler, HttpError, json } from "@/server/security/http";

type Ctx = { params: Promise<{ releaseId: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  const { repo, org } = await sessionOrToken(req, "release:read", false);
  const release = repo.getRelease(org.id, requireUuid((await ctx.params).releaseId, "release"));
  if (!release) throw new HttpError(404, "NOT_FOUND", "Unknown release.");
  return json({ ...buildReleaseView(release, repo.listInvitations(release.api_id), repo.listReceipts(org.id, release.id)), manifest: release.manifest });
});

/** Releases are immutable evidence: DELETE archives (stops new acceptances) and never erases artifacts. */
export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  const { repo, org, actor } = await sessionOrToken(req, "release:write", true);
  const id = requireUuid((await ctx.params).releaseId, "release");
  const ok = repo.transaction(() => {
    const changed = repo.archiveRelease(org.id, id);
    if (changed) appendAudit(repo, { orgId: org.id, actor, type: "release.archived", resourceType: "release", resourceId: id });
    return changed;
  });
  if (!ok && !repo.getRelease(org.id, id)) throw new HttpError(404, "NOT_FOUND", "Unknown release.");
  return json({ release_id: id, status: "archived" });
});
