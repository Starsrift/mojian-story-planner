export const EXIT_CODES = Object.freeze({
  OK: 0,
  OPERATIONAL: 1,
  USAGE: 2,
  ENVIRONMENT: 3,
  HEALTH: 4,
  UPDATE_REJECTED: 5,
});

export class CliError extends Error {
  constructor(message, exitCode = EXIT_CODES.OPERATIONAL, details = undefined) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.details = details;
  }
}
