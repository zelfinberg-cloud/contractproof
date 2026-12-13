import { CAP_VERSION, DIFF_RULESET_VERSION, KNOWN_RUNNER_VERSIONS, PROTOCOL_VERSION } from "@contractproof/cap-spec";
import { json } from "@/server/security/http";

export function GET() {
  return json({ service: "contractproof-web", version: "1.0.0", cap_version: CAP_VERSION, protocol_versions: [PROTOCOL_VERSION], diff_ruleset_version: DIFF_RULESET_VERSION, runner_versions: KNOWN_RUNNER_VERSIONS });
}
