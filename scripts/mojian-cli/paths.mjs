import { homedir } from "node:os";
import { join, resolve } from "node:path";

const LABEL = "com.starsrift.mojian-story-planner.cli";

export function createManagedPaths({ homeDir = homedir(), sourceRoot } = {}) {
  const resolvedHome = resolve(homeDir);
  const resolvedSourceRoot = resolve(sourceRoot);
  const logDirectory = join(
    resolvedHome,
    "Library",
    "Logs",
    "mojian-story-planner",
  );

  return {
    configPath: join(
      resolvedHome,
      "Library",
      "Application Support",
      "Mojian",
      "cli-config.json",
    ),
    plistPath: join(resolvedHome, "Library", "LaunchAgents", `${LABEL}.plist`),
    logDirectory,
    stdoutLog: join(logDirectory, "cli.stdout.log"),
    stderrLog: join(logDirectory, "cli.stderr.log"),
    activeRuntime: join(resolvedSourceRoot, ".worktrees", "cli-runtime"),
    candidateRuntime: join(resolvedSourceRoot, ".worktrees", "cli-candidate"),
  };
}
