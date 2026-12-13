import { assertToken, loadPortal } from "@/server/portal";
import { handler, json, rateLimit } from "@/server/security/http";

const NO_LEAK = { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" };

/** Zero-login portal data: release evidence, provider verification, attest instructions. */
export const GET = handler(async (req: Request, ctx: { params: Promise<{ token: string }> }) => {
  rateLimit(req, "portal", 120);
  const p = await loadPortal(assertToken((await ctx.params).token));
  return json({
    provider: { org_id: p.provider.id, display_name: p.provider.display_name, identity_uri: p.provider.identity_uri },
    provider_signatures: { verified: p.providerVerified, checks: p.providerChecks },
    release: { release_id: p.release.id, version: p.release.release_version, api: p.release.manifest.api_identity, manifest_sha256: p.release.manifest_sha256, diff_sha256: p.release.diff_sha256, classification: p.release.classification, summary: p.release.diff.summary },
    diff: p.release.diff,
    provider_keys: p.providerKeys,
    expires_at: p.link.expires_at
  }, 200, NO_LEAK);
});
