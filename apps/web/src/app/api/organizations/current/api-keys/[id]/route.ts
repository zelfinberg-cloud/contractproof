import { requireSession } from "@/server/auth";
import { requireUuid } from "@/server/route-auth";
import { handler, HttpError, json } from "@/server/security/http";
import { appendAudit } from "@/server/services/audit";

export const DELETE = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const s = await requireSession(req, true);
  const id = requireUuid((await ctx.params).id, "API token");
  const ok = s.repo.transaction(() => {
    const revoked = s.repo.revokeApiKey(s.org.id, id, new Date().toISOString());
    if (revoked) appendAudit(s.repo, { orgId: s.org.id, actor: "user:" + s.user.id, type: "api_token.revoked", resourceType: "api_key", resourceId: id });
    return revoked;
  });
  if (!ok) throw new HttpError(404, "NOT_FOUND", "Unknown or already revoked API token.");
  return json({ id, revoked: true });
});
