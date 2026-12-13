import { requireUuid, sessionOrToken } from "@/server/route-auth";
import { handler, HttpError, json } from "@/server/security/http";

export const GET = handler(async (req: Request, ctx: { params: Promise<{ releaseId: string }> }) => {
  const { repo, org } = await sessionOrToken(req, "receipt:read", false);
  const release = repo.getRelease(org.id, requireUuid((await ctx.params).releaseId, "release"));
  if (!release) throw new HttpError(404, "NOT_FOUND", "Unknown release.");
  return json({ data: repo.listReceipts(org.id, release.id).map((r) => ({ receipt_id: r.receipt_id, receipt_sha256: r.receipt_sha256, consumer_org_id: r.consumer_org_id, attestation_mode: r.attestation_mode, result: r.result, issued_at: r.issued_at, expires_at: r.expires_at, receipt: r.receipt })) });
});
