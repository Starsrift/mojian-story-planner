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
});
