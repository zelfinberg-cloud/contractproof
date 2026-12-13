import { DEMO_PROVIDER_ORG_ID, getRepository } from "@/server/context";
import { handler, HttpError, json } from "@/server/security/http";
import { keyDocument } from "@/server/services/keys";

/** Served at /.well-known/cap-keys.json: this deployment's provider cap.keys.v1 identity document. */
export const GET = handler(async () => {
  const repo = await getRepository();
  const org = repo.getOrganization(process.env.CAP_LOCAL_ORG_ID ?? DEMO_PROVIDER_ORG_ID);
  if (!org) throw new HttpError(404, "NOT_FOUND", "No organisation key document is published.");
  return json(keyDocument(repo, org), 200, { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" });
});
