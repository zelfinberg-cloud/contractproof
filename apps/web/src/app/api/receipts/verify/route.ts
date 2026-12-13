import { verifyBundle, type KeyInput } from "@contractproof/cap-spec";
import { handler, HttpError, json, rateLimit, readJsonBody } from "@/server/security/http";

/**
 * Public, rate-limited, stateless verification. Uses only caller-supplied artifacts and keys; it never
 * fetches identity documents and never stores anything.
 */
export const POST = handler(async (req: Request) => {
  rateLimit(req, "receipts:verify", 30);
  const body = await readJsonBody(req, 6 * 1024 * 1024);
  if (!body || typeof body !== "object" || Array.isArray(body) || body.receipt === undefined) throw new HttpError(400, "INVALID_BODY", "Expected { receipt, manifest?, diff?, consumer_keys?, provider_keys? }.");
  const keys = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as unknown as KeyInput) : undefined);
  const input: Parameters<typeof verifyBundle>[0] = { receipt: body.receipt, now: new Date().toISOString(), requireArtifacts: body.manifest !== undefined || body.diff !== undefined };
  if (body.manifest !== undefined) input.manifest = body.manifest;
  if (body.diff !== undefined) input.diff = body.diff;
  const ck = keys(body.consumer_keys);
  const pk = keys(body.provider_keys);
  if (ck) input.consumerKeys = ck;
  if (pk) input.providerKeys = pk;
  return json(await verifyBundle(input));
});
