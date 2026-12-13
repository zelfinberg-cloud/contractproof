import { requireSession } from "@/server/auth";
import { handler, json } from "@/server/security/http";
import { billingConfigured } from "@/server/services/billing";

export const GET = handler(async (req: Request) => {
  const s = await requireSession(req);
  return json({ plan: s.org.plan, billing_configured: billingConfigured(), subscription: s.repo.getSubscription(s.org.id) });
});
