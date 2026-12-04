import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

import { CliError, EXIT_CODES } from "./errors.mjs";

const isString = (value) => typeof value === "string";
const isInteger = (value) => Number.isInteger(value);
const isSchemaVersion = (value) => isInteger(value) && value === 1;

const REQUIRED_CONFIG = Object.freeze({
  schemaVersion: isSchemaVersion,
  configPath: isString,
  sourceRoot: isString,
  remoteName: isString,
  remoteUrl: isString,
  branch: isString,
  activeCommit: isString,
  activeRuntime: isString,
  candidateRuntime: isString,
  nodePath: isString,
  npmPath: isString,
  label: isString,
  plistPath: isString,
  host: isString,
  port: isInteger,
  stdoutLog: isString,
  stderrLog: isString,
});

function invalidConfig(message) {
  return new CliError(message, EXIT_CODES.ENVIRONMENT);
}

export function validateConfig(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw invalidConfig("CLI configuration must be an object");
  }

  const config = {};
  for (const [key, accepts] of Object.entries(REQUIRED_CONFIG)) {
    const value = raw[key];
    if (!accepts(value)) {
      throw invalidConfig(`CLI configuration has an invalid ${key}`);
    }
    config[key] = value;
  }
  return config;
}

export async function readConfig(path) {
  try {
    const contents = await readFile(path, "utf8");
    return validateConfig(JSON.parse(contents));
  } catch (error) {
    if (
      error instanceof CliError &&
      error.exitCode === EXIT_CODES.ENVIRONMENT
    ) {
      throw error;
    }
    throw invalidConfig(`Unable to read CLI configuration at ${path}`);
  }
}

export async function writeConfig(path, rawConfig) {
  const config = validateConfig(rawConfig);
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let temporaryFile;
  let ownsTemporaryFile = false;

  try {
    await mkdir(dirname(path), { recursive: true });
    temporaryFile = await open(temporaryPath, "wx", 0o600);
    ownsTemporaryFile = true;
    await temporaryFile.writeFile(`${JSON.stringify(config, null, 2)}\n`, "utf8");
    await temporaryFile.close();
    temporaryFile = undefined;
    await rename(temporaryPath, path);
  } catch (error) {
    await temporaryFile?.close().catch(() => {});
    if (ownsTemporaryFile) {
      await rm(temporaryPath, { force: true }).catch(() => {});
    }
    throw error;
  }
}
