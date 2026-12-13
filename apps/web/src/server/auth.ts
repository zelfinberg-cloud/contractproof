import { config } from "./config";
import { DEMO_PROVIDER_ORG_ID, getRepository } from "./context";
import type { CapRepository, Organization, User } from "./repository";
import { HttpError, requireSameOrigin } from "./security/http";

export interface Session { user: User; org: Organization; repo: CapRepository }

/**
 * Dashboard session. In local mode (local-first install and demos) the session is the seeded owner of the
 * local organisation. With CONTRACTPROOF_AUTH_MODE=disabled no session exists and session routes return 401.
 */
export async function getSession(): Promise<Session | null> {
  if (config.authMode !== "local") return null;
  const repo = await getRepository();
  const org = repo.getOrganization(process.env.CAP_LOCAL_ORG_ID ?? DEMO_PROVIDER_ORG_ID);
  const user = org ? repo.getOwner(org.id) : null;
  return org && user ? { user, org, repo } : null;
}

export async function requireSession(req: Request, mutation = false): Promise<Session> {
  if (mutation) requireSameOrigin(req);
  const s = await getSession();
  if (!s) throw new HttpError(401, "UNAUTHENTICATED", "Sign-in is required.");
  return s;
}
