import { getRepository } from "./context";
import type { Organization, Release } from "./repository";
import { HttpError } from "./security/http";
import { keyDocument } from "./services/keys";
import { verifyProviderArtifacts } from "./services/releases";
import { resolveShareToken } from "./services/share-links";

/** Everything the zero-login portal may disclose for one token: this release's evidence, nothing else. */
export async function loadPortal(token: string) {
  const repo = await getRepository();
  const { link, release } = resolveShareToken(repo, token);
  const provider = repo.getOrganization(release.org_id) as Organization;
  const providerKeys = keyDocument(repo, provider);
  const providerCheck = await verifyProviderArtifacts(release.manifest, release.diff, providerKeys);
  return { repo, link, release, provider, providerKeys, providerVerified: providerCheck.ok, providerChecks: providerCheck.checks };
}

export function bundleFor(release: Release, providerKeys: ReturnType<typeof keyDocument>) {
  return { schema_id: "cap.bundle.v1", manifest: release.manifest, diff: release.diff, openapi_canonical: release.openapi_canonical, provider_keys: providerKeys };
}

export function assertToken(token: string): string {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw new HttpError(404, "SHARE_LINK_NOT_FOUND", "This acceptance link is invalid, expired or revoked.");
  return token;
}
