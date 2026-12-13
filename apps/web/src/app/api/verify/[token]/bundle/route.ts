import { assertToken, bundleFor, loadPortal } from "@/server/portal";
import { handler, json, rateLimit } from "@/server/security/http";

export const GET = handler(async (req: Request, ctx: { params: Promise<{ token: string }> }) => {
  rateLimit(req, "portal", 120);
  const p = await loadPortal(assertToken((await ctx.params).token));
  return json(bundleFor(p.release, p.providerKeys), 200, { "Referrer-Policy": "no-referrer", "Content-Disposition": 'attachment; filename="release.bundle.cap.json"' });
});
