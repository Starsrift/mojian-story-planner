export function createValidConfig(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    configPath:
      "/Users/test/Library/Application Support/Mojian/cli-config.json",
    sourceRoot: "/repo",
    remoteName: "origin",
    remoteUrl: "git@example.test:owner/repo.git",
    branch: "main",
    activeCommit: "a".repeat(40),
    activeRuntime: "/repo/.worktrees/cli-runtime",
    candidateRuntime: "/repo/.worktrees/cli-candidate",
    nodePath: "/opt/node/bin/node",
    npmPath: "/opt/node/bin/npm",
    label: "com.starsrift.mojian-story-planner.cli",
    plistPath:
      "/Users/test/Library/LaunchAgents/com.starsrift.mojian-story-planner.cli.plist",
    host: "127.0.0.1",
    port: 43127,
    stdoutLog: "/Users/test/Library/Logs/mojian-story-planner/cli.stdout.log",
    stderrLog: "/Users/test/Library/Logs/mojian-story-planner/cli.stderr.log",
    ...overrides,
  };
}

export function createHealthyStatus(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    configured: true,
    agentLoaded: true,
    listening: true,
    httpHealthy: true,
    activeCommit: "a".repeat(40),
    url: "http://127.0.0.1:43127",
    healthy: true,
    ...overrides,
  };
}

export function createIo() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    context: {
      options: { json: false, follow: false, stderr: false, purge: false },
      stdout: (value: string) => stdout.push(value),
      stderr: (value: string) => stderr.push(value),
    },
  };
}
