import { assertToken, loadPortal } from "@/server/portal";
import { handler, HttpError, json, rateLimit, readJsonBody, requireSameOrigin } from "@/server/security/http";
import { submitReceipt } from "@/server/services/receipts";

/**
 * Consumer receipt submission through a share token. The server re-verifies the signed receipt against the
 * invited consumer's registered key document; it never executes uploaded content.
 */
export const POST = handler(async (req: Request, ctx: { params: Promise<{ token: string }> }) => {
  rateLimit(req, "portal:submit", 20);
  requireSameOrigin(req);
  const p = await loadPortal(assertToken((await ctx.params).token));
  const body = await readJsonBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body) || body.receipt === undefined) throw new HttpError(400, "INVALID_BODY", "Expected { receipt, receipt_sha256? }.");
  const out = await submitReceipt(p.repo, p.provider, p.release, body.receipt, { actor: "share_link:" + p.link.id, declaredSha256: typeof body.receipt_sha256 === "string" ? body.receipt_sha256 : undefined });
  if (!out.duplicate) p.repo.incrementShareLinkUse(p.link.id);
  return json(out, out.duplicate ? 200 : 201, { "Referrer-Policy": "no-referrer" });
});
