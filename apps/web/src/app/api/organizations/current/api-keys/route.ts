import { requireSession } from "@/server/auth";
import { handler, HttpError, json, readJsonBody } from "@/server/security/http";
import { createApiToken } from "@/server/services/api-tokens";

const view = (k: { id: string; key_prefix: string; name: string; scopes: string[]; expires_at: string | null; last_used_at: string | null; revoked_at: string | null; created_at: string }) => ({ id: k.id, prefix: "cap_live_" + k.key_prefix, name: k.name, scopes: k.scopes, expires_at: k.expires_at, last_used_at: k.last_used_at, revoked_at: k.revoked_at, created_at: k.created_at });

export const GET = handler(async (req: Request) => {
  const s = await requireSession(req);
  return json({ data: s.repo.listApiKeys(s.org.id).map(view) });
});

/** Creates a scoped token. The secret is returned exactly once; only its SHA-256 is stored. */
export const POST = handler(async (req: Request) => {
  const s = await requireSession(req, true);
  const body = await readJsonBody(req, 4096);
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.name !== "string" || !Array.isArray(body.scopes)) throw new HttpError(400, "INVALID_BODY", "Expected { name, scopes[], expires_in_days? }.");
  const days = body.expires_in_days;
  if (days !== undefined && days !== null && typeof days !== "number") throw new HttpError(422, "INVALID_EXPIRY", "expires_in_days must be a number or null.");
  const { token, key } = createApiToken(s.repo, s.org.id, { name: body.name, scopes: body.scopes.map(String), expiresInDays: days }, "user:" + s.user.id);
  return json({ token, key: view(key) }, 201);
});
