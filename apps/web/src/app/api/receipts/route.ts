import { requireUuid, sessionOrToken } from "@/server/route-auth";
import { handler, HttpError, json, rateLimit, readJsonBody } from "@/server/security/http";
import { submitReceipt } from "@/server/services/receipts";

/** Provider-side receipt ingestion with a scoped API token (receipt:write), e.g. from CI. */
export const POST = handler(async (req: Request) => {
  rateLimit(req, "receipts:submit", 60);
  const { repo, org, actor } = await sessionOrToken(req, "receipt:write", true);
  const body = await readJsonBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.release_id !== "string") throw new HttpError(400, "INVALID_BODY", "Expected { release_id, receipt, receipt_sha256? }.");
  const release = repo.getRelease(org.id, requireUuid(body.release_id, "release"));
  if (!release) throw new HttpError(404, "NOT_FOUND", "Unknown release.");
  const out = await submitReceipt(repo, org, release, body.receipt, { actor, declaredSha256: typeof body.receipt_sha256 === "string" ? body.receipt_sha256 : undefined });
  return json(out, out.duplicate ? 200 : 201);
});
