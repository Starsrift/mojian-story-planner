import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it, vi } from "vitest";
import { parseArgs, HELP_TEXT } from "../../scripts/mojian-cli/commands.mjs";
import { executeCli } from "../../scripts/mojian-cli.mjs";

describe("parseArgs", () => {
  it("defaults to help", () => {
    expect(parseArgs([])).toEqual({
      command: "help",
      options: { json: false, follow: false, stderr: false, purge: false },
    });
  });

  it("parses status json and log flags", () => {
    expect(parseArgs(["status", "--json"]).options.json).toBe(true);
    expect(parseArgs(["logs", "--follow", "--stderr"]).options).toMatchObject({
      follow: true,
      stderr: true,
    });
  });

  it("rejects an unknown command with usage exit code 2", () => {
    expect(() => parseArgs(["destroy"])).toThrowError(
      expect.objectContaining({ exitCode: 2 }),
    );
  });

  it("rejects object prototype keys as unknown commands", () => {
    expect(() => parseArgs(["toString"])).toThrowError(
      expect.objectContaining({ exitCode: 2 }),
    );
  });

  it.each([
    ["status", "--follow"],
    ["install", "--json"],
  ])("rejects %s %s with usage exit code 2", (command, flag) => {
    expect(() => parseArgs([command, flag])).toThrowError(
      expect.objectContaining({ exitCode: 2 }),
    );
  });

  it("documents every public command", () => {
    for (const command of [
      "install",
      "start",
      "stop",
      "restart",
      "status",
      "logs",
      "update",
      "uninstall",
      "help",
      "version",
    ]) {
      expect(HELP_TEXT).toContain(`mojian ${command}`);
    }
  });
});

describe("executeCli", () => {
  it("writes usage failures to stderr without exiting the process", async () => {
    const stdout = vi.fn();
    const stderr = vi.fn();
    const code = await executeCli(["destroy"], {
      stdout,
      stderr,
      handlers: {},
    });
    expect(code).toBe(2);
    expect(stdout).not.toHaveBeenCalled();
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("未知命令"));
  });

  it("normalizes an undefined handler result to exit code 0", async () => {
    const code = await executeCli(["status"], {
      stdout: vi.fn(),
      stderr: vi.fn(),
      handlers: { status: () => undefined },
    });

    expect(code).toBe(0);
  });
});

describe("executable entry point", () => {
  it("imports without executing when argv entry is not a file", () => {
    const executableUrl = pathToFileURL(
      join(process.cwd(), "scripts/mojian-cli.mjs"),
    ).href;
    const source = `
      process.argv[1] = "-";
      await import(${JSON.stringify(executableUrl)});
      process.stdout.write("imported\\n");
    `;
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", source],
      { encoding: "utf8" },
    );

    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("imported\n");
  });

  it("runs when invoked through a symbolic link", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mojian-cli-"));
    const executable = join(process.cwd(), "scripts/mojian-cli.mjs");
    const linkedExecutable = join(directory, "mojian");

    try {
      await symlink(executable, linkedExecutable);
      const result = spawnSync(
        process.execPath,
        [linkedExecutable, "version"],
        {
          encoding: "utf8",
        },
      );
      const packageJson = JSON.parse(
        await readFile(join(process.cwd(), "package.json"), "utf8"),
      );

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toBe(`${packageJson.version}\n`);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
