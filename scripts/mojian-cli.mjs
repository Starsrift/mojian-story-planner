#!/usr/bin/env node

import { readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { HELP_TEXT, parseArgs } from "./mojian-cli/commands.mjs";
import { CliError, EXIT_CODES } from "./mojian-cli/errors.mjs";

async function readPackageVersion() {
  const packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  return packageJson.version;
}

export async function executeCli(argv, context) {
  try {
    const parsed = parseArgs(argv);
    const handler = context.handlers[parsed.command];

    if (handler) {
      const exitCode = await handler({
        options: parsed.options,
        stdout: context.stdout,
        stderr: context.stderr,
      });
      return exitCode === undefined ? EXIT_CODES.OK : exitCode;
    }

    if (parsed.command === "help") {
      context.stdout(HELP_TEXT);
      return EXIT_CODES.OK;
    }

    if (parsed.command === "version") {
      context.stdout(`${await readPackageVersion()}\n`);
      return EXIT_CODES.OK;
    }

    throw new CliError(`命令尚未实现：${parsed.command}`);
  } catch (error) {
    if (error instanceof CliError) {
      context.stderr(`${error.message}\n`);
      return error.exitCode;
    }

    const message = error instanceof Error ? error.message : String(error);
    context.stderr(`${message}\n`);
    return EXIT_CODES.OPERATIONAL;
  }
}

const defaultContext = {
  stdout: (message) => process.stdout.write(message),
  stderr: (message) => process.stderr.write(message),
  handlers: {},
};

async function isDirectExecution() {
  if (!process.argv[1]) return false;

  try {
    return (
      (await realpath(fileURLToPath(import.meta.url))) ===
      (await realpath(process.argv[1]))
    );
  } catch {
    return false;
  }
}

if (await isDirectExecution()) {
  process.exitCode = await executeCli(process.argv.slice(2), defaultContext);
}
