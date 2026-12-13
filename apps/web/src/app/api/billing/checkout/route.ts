import { requireSession } from "@/server/auth";
import { handler, HttpError, json, rateLimit, readJsonBody } from "@/server/security/http";
import { createCheckout } from "@/server/services/billing";

export const POST = handler(async (req: Request) => {
  rateLimit(req, "billing", 20);
  const s = await requireSession(req, true);
  const body = await readJsonBody(req, 1024);
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.plan !== "string") throw new HttpError(400, "INVALID_BODY", "Expected { plan }.");
  return json(await createCheckout(s.org.id, body.plan));
});
