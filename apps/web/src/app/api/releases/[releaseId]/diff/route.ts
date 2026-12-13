import { requireUuid, sessionOrToken } from "@/server/route-auth";
import { handler, HttpError, json } from "@/server/security/http";

export const GET = handler(async (req: Request, ctx: { params: Promise<{ releaseId: string }> }) => {
  const { repo, org } = await sessionOrToken(req, "release:read", false);
  const release = repo.getRelease(org.id, requireUuid((await ctx.params).releaseId, "release"));
  if (!release) throw new HttpError(404, "NOT_FOUND", "Unknown release.");
  return json(release.diff, 200, { "Content-Disposition": 'inline; filename="compatibility.diff.cap.json"' });
});
