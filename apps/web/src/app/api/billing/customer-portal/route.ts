import { requireSession } from "@/server/auth";
import { handler, json, rateLimit } from "@/server/security/http";
import { createCustomerPortal } from "@/server/services/billing";

export const POST = handler(async (req: Request) => {
  rateLimit(req, "billing", 20);
  const s = await requireSession(req, true);
  return json(await createCustomerPortal(s.repo, s.org.id));
});
