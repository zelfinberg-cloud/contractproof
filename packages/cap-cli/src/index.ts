#!/usr/bin/env node
import { CAP_VERSION } from "@contractproof/cap-spec";
import * as attest from "./commands/attest.js";
import * as diff from "./commands/diff.js";
import * as gate from "./commands/gate.js";
import * as init from "./commands/init.js";
import * as inspect from "./commands/inspect.js";
import * as keygen from "./commands/keygen.js";
import * as release from "./commands/release.js";
import * as verify from "./commands/verify.js";
import { CliError, EXIT } from "./errors.js";
import { print, printErr } from "./output/format.js";

interface Command {
  help: string;
  run: (argv: string[]) => number | Promise<number>;
}

const commands: Record<string, Command> = { init, keygen, diff, release, attest, verify, inspect, gate };

const usage = `ContractProof CAP-1 CLI v${CAP_VERSION}
Ship the API. Prove it was accepted. All commands run offline.

Usage: cap <command> [options]

Commands:
  init       Create .cap/config.json
  keygen     Generate a local Ed25519 signing key
  diff       Deterministic OpenAPI 3.0/3.1 compatibility diff
  release    Sign a release manifest, diff report and bundle
  attest     Sign a consumer acceptance receipt (verified_replay | self_reported)
  verify     Verify a receipt offline (exit 0 VALID, 3 INVALID)
  inspect    Show any CAP-1 artifact and its content hash
  gate       Enforce a release policy on a diff report

Exit codes: 0 pass · 1 policy failure (breaking/indeterminate/rejected) · 2 invalid input · 3 unverified
Run "cap <command> --help" for command options.`;

export async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (!name || name === "--help" || name === "-h" || name === "help") {
    print(usage);
    return EXIT.OK;
  }
  if (name === "--version" || name === "-v") {
    print(CAP_VERSION);
    return EXIT.OK;
  }
  const cmd = commands[name];
  if (!cmd) {
    printErr("Unknown command: " + name + "\n");
    printErr(usage);
    return EXIT.INVALID;
  }
  if (rest.includes("--help") || rest.includes("-h")) {
    print(cmd.help);
    return EXIT.OK;
  }
  try {
    return await cmd.run(rest);
  } catch (e) {
    if (e instanceof CliError) {
      printErr("error: " + e.message);
      return e.exitCode;
    }
    const code = (e as { code?: string }).code;
    if (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS")) {
      printErr("error: " + (e as Error).message);
      return EXIT.INVALID;
    }
    printErr("error: " + ((e as Error).message ?? String(e)));
    return EXIT.INVALID;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    printErr("fatal: " + String(e));
    process.exitCode = EXIT.INVALID;
  }
);
