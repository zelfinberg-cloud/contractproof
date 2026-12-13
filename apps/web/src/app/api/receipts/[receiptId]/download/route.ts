import { requireSession } from "@/server/auth";
import { requireUuid } from "@/server/route-auth";
import { handler, HttpError, json } from "@/server/security/http";

export const GET = handler(async (req: Request, ctx: { params: Promise<{ receiptId: string }> }) => {
  const s = await requireSession(req);
  const r = s.repo.getReceiptByReceiptId(requireUuid((await ctx.params).receiptId, "receipt"));
  if (!r || r.provider_org_id !== s.org.id) throw new HttpError(404, "NOT_FOUND", "Unknown receipt.");
  return json(r.receipt, 200, { "Content-Disposition": 'attachment; filename="' + r.receipt_id + '.receipt.cap.json"' });
});
