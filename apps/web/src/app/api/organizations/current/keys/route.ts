import { requireSession } from "@/server/auth";
import { handler, json } from "@/server/security/http";
import { fingerprint, keyDocument } from "@/server/services/keys";

export const GET = handler(async (req: Request) => {
  const s = await requireSession(req);
  const doc = keyDocument(s.repo, s.org);
  return json({ document: doc, keys: doc.keys.map((k) => ({ ...k, fingerprint: fingerprint(k.public_key) })) });
});
