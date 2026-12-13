import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { DEMO_PROVIDER_ORG_ID, getRepository } from "./context";
import { keyDocument } from "./services/keys";
import { hunkAround, sideBySide } from "@/lib/line-diff";

/** Real, CLI-signed demo evidence for the landing verifier and the inspector (no fabricated badges). */
export async function loadDemoEvidence() {
  const repo = await getRepository();
  const org = repo.getOrganization(DEMO_PROVIDER_ORG_ID);
  if (!org) throw new Error("Demo organisation is not seeded.");
  const release = repo.listReleases(org.id).find((r) => r.status === "published");
  if (!release) throw new Error("Demo release is not seeded.");
  const receipts = repo.listReceipts(org.id, release.id);
  const stored = receipts.find((r) => r.attestation_mode === "verified_replay" && r.result === "accepted") ?? receipts[0];
  if (!stored) throw new Error("Demo receipt is not seeded.");
  const invitation = repo.getInvitation(release.api_id, stored.consumer_org_id);
  if (!invitation) throw new Error("Demo consumer is not invited.");
  const read = (f: string) => readFileSync(join(config.demoDir, f), "utf8");
  const rows = sideBySide(read("openapi-v1.yaml"), read("openapi-v2.yaml"));
  return {
    release,
    evidence: { receipt: stored.receipt as unknown as Record<string, unknown>, manifest: release.manifest, diff: release.diff, consumerKeys: invitation.key_document, providerKeys: keyDocument(repo, org) },
    diffRows: hunkAround(rows, /PaymentCreate:/, 2, 30)
  };
}
