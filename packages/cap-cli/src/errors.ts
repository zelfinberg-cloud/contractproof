/** Deterministic CI exit codes. */
export const EXIT = {
  OK: 0,
  /** Policy failure: breaking or indeterminate changes, rejected/inconclusive outcome. */
  POLICY: 1,
  /** Invalid usage or malformed input. */
  INVALID: 2,
  /** Cryptographic verification failed. */
  UNVERIFIED: 3
} as const;

export class CliError extends Error {
  readonly exitCode: number;
  constructor(message: string, exitCode: number = EXIT.INVALID) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}
