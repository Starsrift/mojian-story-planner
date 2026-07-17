import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  readConfig,
  validateConfig,
  writeConfig,
} from "../../scripts/mojian-cli/config.mjs";
import { createManagedPaths } from "../../scripts/mojian-cli/paths.mjs";

import { createValidConfig } from "./helpers";

const validConfig = createValidConfig();

describe("managed paths", () => {
  it("keeps service state under the macOS user Library and runtimes under the source worktrees", () => {
    expect(
      createManagedPaths({ homeDir: "/Users/test", sourceRoot: "/repo" }),
    ).toEqual({
      configPath:
        "/Users/test/Library/Application Support/Mojian/cli-config.json",
      plistPath:
        "/Users/test/Library/LaunchAgents/com.starsrift.mojian-story-planner.cli.plist",
      logDirectory: "/Users/test/Library/Logs/mojian-story-planner",
      stdoutLog: "/Users/test/Library/Logs/mojian-story-planner/cli.stdout.log",
      stderrLog: "/Users/test/Library/Logs/mojian-story-planner/cli.stderr.log",
      activeRuntime: "/repo/.worktrees/cli-runtime",
      candidateRuntime: "/repo/.worktrees/cli-candidate",
    });
  });

  it("uses the operating-system home directory when homeDir is omitted", () => {
    expect(createManagedPaths({ sourceRoot: "/repo" }).configPath).toBe(
      join(
        homedir(),
        "Library",
        "Application Support",
        "Mojian",
        "cli-config.json",
      ),
    );
  });
});

describe("configuration", () => {
  it("rejects a missing required key with environment exit code 3", () => {
    expect(() => validateConfig({ schemaVersion: 1 })).toThrowError(
      expect.objectContaining({ exitCode: 3 }),
    );
  });

  it("ignores unknown keys and preserves required values", () => {
    expect(validateConfig({ ...validConfig, futureKey: true })).toEqual(
      validConfig,
    );
  });

  it.each([
    ["schemaVersion", 2],
    ["schemaVersion", 1.5],
    ["configPath", 42],
    ["sourceRoot", false],
    ["remoteName", null],
    ["remoteUrl", {}],
    ["branch", []],
    ["activeCommit", 42],
    ["activeRuntime", false],
    ["candidateRuntime", null],
    ["nodePath", {}],
    ["npmPath", []],
    ["label", 42],
    ["plistPath", false],
    ["host", null],
    ["port", "43127"],
    ["port", 43127.5],
    ["stdoutLog", {}],
    ["stderrLog", []],
  ])("rejects invalid %s values", (key, value) => {
    expect(() =>
      validateConfig(createValidConfig({ [key]: value })),
    ).toThrowError(expect.objectContaining({ exitCode: 3 }));
  });

  it.each([null, undefined, [], "config"])(
    "rejects a non-object configuration: %j",
    (value) => {
      expect(() => validateConfig(value)).toThrowError(
        expect.objectContaining({ exitCode: 3 }),
      );
    },
  );

  it("writes and reads a validated config atomically", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mojian-config-"));
    const path = join(directory, "state", "cli-config.json");
    await writeConfig(path, validConfig);
    const contents = await readFile(path, "utf8");
    expect(contents.endsWith("\n")).toBe(true);
    expect(JSON.parse(contents)).toEqual(validConfig);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readConfig(path)).toEqual(validConfig);
  });

  it("uses unique sibling temporary files for concurrent writes", async () => {
    const directory = await mkdtemp(
      join(tmpdir(), "mojian-config-concurrent-"),
    );
    const path = join(directory, "cli-config.json");
    const first = createValidConfig({ branch: "first" });
    const second = createValidConfig({ branch: "second" });

    await Promise.all([writeConfig(path, first), writeConfig(path, second)]);

    expect([first, second]).toContainEqual(await readConfig(path));
    expect(await readdir(directory)).toEqual(["cli-config.json"]);
  });

  it("cleans up only its own temporary file when rename fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mojian-config-failure-"));
    const path = join(directory, "cli-config.json");
    const foreignTemp = join(directory, "cli-config.json.foreign.tmp");
    await mkdir(path);
    await writeFile(foreignTemp, "keep", "utf8");

    await expect(writeConfig(path, validConfig)).rejects.toBeDefined();

    expect(await readFile(foreignTemp, "utf8")).toBe("keep");
    expect((await readdir(directory)).sort()).toEqual([
      "cli-config.json",
      "cli-config.json.foreign.tmp",
    ]);
  });

  it("rejects invalid configuration before writing it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mojian-config-invalid-"));
    const path = join(directory, "cli-config.json");

    await expect(writeConfig(path, { schemaVersion: 1 })).rejects.toMatchObject(
      {
        exitCode: 3,
      },
    );
  });

  it("reports corrupt json as an environment error", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mojian-config-corrupt-"));
    const path = join(directory, "cli-config.json");
    await writeFile(path, "{broken", "utf8");
    await expect(readConfig(path)).rejects.toMatchObject({ exitCode: 3 });
  });

  it("reports a missing file as an environment error", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mojian-config-missing-"));
    await expect(
      readConfig(join(directory, "missing.json")),
    ).rejects.toMatchObject({
      exitCode: 3,
    });
  });

  it("reports a schema-invalid file as an environment error", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mojian-config-schema-"));
    const path = join(directory, "cli-config.json");
    await writeFile(path, '{"schemaVersion":1}\n', "utf8");
    await expect(readConfig(path)).rejects.toMatchObject({ exitCode: 3 });
  });
});
