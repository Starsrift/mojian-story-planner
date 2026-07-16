# Mojian Source CLI Design

Date: 2026-07-16
Status: Approved

## Summary

Mojian will provide a real, globally invokable `mojian` command for users who
run the application from a cloned source repository. A one-time
`npm run cli:install` command will register the CLI, create an isolated Web
runtime, install a per-user macOS LaunchAgent, and verify that the application
is healthy at `http://127.0.0.1:43127`.

This design supersedes the manual-only service design in
`2026-07-15-macos-cli-launch-agent-design.md`. The corresponding 2026-07-15
implementation plan must not be executed as written; a replacement plan will
be produced after this specification is reviewed.

## Scope

### Included

- A Node.js ESM CLI exposed through `package.json` as `mojian`.
- One-time global registration from a source checkout.
- Per-user macOS LaunchAgent lifecycle management.
- Isolated Git worktrees for build candidates and the active runtime.
- Explicit, safe updates from the repository and branch recorded at install.
- Status, logs, health checks, rollback, uninstall, and purge behavior.
- Human-readable Chinese output and machine-readable JSON status output.
- Automated unit and isolated integration tests plus macOS acceptance checks.

### Excluded

- Installing the CLI from a DMG or Electron application bundle.
- Windows or Linux service management.
- Direct CLI access to story projects, chapters, or IndexedDB data.
- Deleting browser-owned IndexedDB data during uninstall.
- Automatically updating the runtime without an explicit user command.

Future story commands such as `mojian context export` and `mojian chapter` will
reuse the command entry point and output conventions defined here, but they are
not part of this implementation.

## User Workflow

From a cloned Mojian source repository, the user runs:

```bash
npm install
npm run cli:install
```

After installation, `mojian` is available globally in terminals supported by
the active npm installation. The service remains available after the terminal
closes, starts when the current macOS user logs in, and restarts after an
unexpected process exit.

The initial installation records the source repository, checked-out branch,
remote, and current `HEAD`. Updates are never implicit. `mojian update` fetches
the recorded remote and evaluates the recorded branch without modifying the
user's primary checkout.

## Command Contract

```text
mojian install
mojian start
mojian stop
mojian restart
mojian status [--json]
mojian logs [--follow] [--stderr]
mojian update
mojian uninstall [--purge]
mojian help
mojian version
```

### Bootstrap Installation

`npm run cli:install` performs two operations:

1. Registers the repository's Node ESM executable through npm's global link
   mechanism.
2. Invokes the same install workflow used by `mojian install`.

The command fails with a clear permission or PATH diagnostic if npm cannot
create a usable global link. It does not modify shell startup files.

### Lifecycle Commands

`install`, `start`, `stop`, and `restart` are idempotent. They only operate on
the fixed LaunchAgent label `com.starsrift.mojian-story-planner.cli` and never
kill an arbitrary process merely because it owns the configured port.

`status` reports the configured source, branch, active commit, LaunchAgent
state, listener, and HTTP health. `status --json` emits a versioned JSON object
to standard output and writes diagnostics only to standard error.

`logs` prints standard output logs by default. `--stderr` selects the error log
and `--follow` streams appended lines until interrupted.

### Updates

`update` fetches the recorded remote and resolves the recorded remote-tracking
branch. It does not run `git pull` and does not change the branch, index, or
working tree of the source checkout.

The initial install may run the exact local `HEAD`, including a commit that has
not yet been pushed. A later update is accepted only when the candidate commit
is a fast-forward descendant of the active runtime commit. A non-fast-forward,
missing remote branch, or candidate older than the active commit is rejected
with exit code 5 and an actionable explanation.

### Uninstall and Purge

`uninstall` unloads and removes the LaunchAgent and removes the global npm link.
It preserves CLI configuration, runtime worktrees, logs, and browser-owned
IndexedDB data so that the service can be reinstalled without destroying
creative work.

`uninstall --purge` requires interactive confirmation and additionally removes
CLI-managed configuration, runtime worktrees, build candidates, and log files.
It does not attempt to manipulate Chrome, Safari, or other browser profiles.
The command explains how to remove site data for `127.0.0.1:43127` manually.

## Architecture

### Entry Point

`scripts/mojian-cli.mjs` is the executable declared by:

```json
{
  "bin": {
    "mojian": "./scripts/mojian-cli.mjs"
  }
}
```

It parses arguments, dispatches a command, renders the result, and maps errors
to stable process exit codes. It does not contain worktree, plist, or health
check implementation details.

### Modules

Implementation modules live under `scripts/mojian-cli/`:

- `paths.mjs` owns all configuration, runtime, plist, and log paths.
- `config.mjs` validates and atomically reads or writes the versioned config.
- `commands.mjs` parses and dispatches the public command contract.
- `git-runtime.mjs` resolves repositories, remotes, branches, commits, and
  isolated worktrees.
- `build-runtime.mjs` installs dependencies, runs tests, and builds a candidate.
- `launch-agent.mjs` renders, validates, installs, loads, and unloads the plist.
- `health.mjs` inspects launchd state, the listener, and the HTTP endpoint.
- `process-runner.mjs` is the single boundary for spawning system commands and
  collecting sanitized results.
- `errors.mjs` defines typed operational errors and stable exit codes.

Each module exposes a narrow API and accepts dependencies where system effects
must be replaced during tests.

### Configuration

The versioned configuration file is stored at:

```text
~/Library/Application Support/Mojian/cli-config.json
```

It records:

- Schema version.
- Canonical configuration file path.
- Canonical source repository path.
- Remote name and remote URL at installation time.
- Source branch name.
- Active runtime commit.
- Active and candidate worktree paths.
- Absolute Node.js and npm executable paths.
- LaunchAgent label and plist path.
- Host and port.
- Standard output and error log paths.

Unknown keys are ignored for forward compatibility. Missing or invalid required
keys make state-changing commands stop with a diagnostic instead of guessing.

### Runtime Layout

The active runtime remains isolated from normal branch changes. Runtime paths
live under the repository's ignored `.worktrees/` directory:

```text
.worktrees/cli-runtime
.worktrees/cli-candidate
```

The two paths operate as rotating slots. The configured active slot is detached
at the recorded active commit. A new commit is built in the configured candidate
slot while the active slot remains intact. The candidate plist starts the new
service directly from that slot. Only after health checks pass does the config
atomically swap the active and candidate path roles. This preserves the previous
runtime for rollback without renaming or deleting a running worktree. Runtime
deletion is allowed only when Git confirms that the canonical path is a
registered worktree under the configured source repository.

### LaunchAgent

The per-user plist is installed at:

```text
~/Library/LaunchAgents/com.starsrift.mojian-story-planner.cli.plist
```

It uses absolute paths, binds Vite preview to `127.0.0.1:43127` with
`--strictPort`, sets `RunAtLoad`, enables restart after unexpected exits, and
writes logs under `~/Library/Logs/mojian-story-planner/`.

The service never binds to a public interface. A port conflict is reported and
left for the user to resolve; Mojian does not terminate an unrelated owner.

## Installation and Update Data Flow

1. Validate macOS, source Git repository, branch, remote, Node.js, npm, ignored
   worktree directory, and port availability.
2. Resolve canonical paths and write a candidate configuration.
3. Create a detached candidate worktree at the selected commit.
4. Install locked dependencies, run the complete test suite with
   `TMPDIR=/private/tmp`, and build the Web application.
5. Verify that `dist/index.html` exists.
6. Render the candidate plist to a temporary file and validate it with
   `plutil -lint`.
7. Preserve the current plist and active runtime metadata when updating.
8. Stop the old LaunchAgent, install a plist pointing at the candidate slot,
   and start the new agent without removing the old runtime.
9. Verify launchd state, the localhost listener, and the HTTP response.
10. Atomically commit configuration with the active and candidate slot roles
    swapped only after health checks pass.

If any step after stopping the old service fails, the CLI restores the previous
plist and runtime metadata, starts the previous service, verifies it, and
reports the failed update. Candidate files remain available only when useful
for diagnosis; otherwise they are safely removed.

## Safety and Error Handling

### Exit Codes

| Code | Meaning |
| --- | --- |
| 0 | Command completed successfully |
| 1 | General operational failure |
| 2 | Invalid arguments or command usage |
| 3 | Unsupported or incomplete environment |
| 4 | Service health verification failed |
| 5 | Update rejected by repository safety rules |

### Invariants

- The primary source checkout is never switched, reset, cleaned, or pulled.
- Existing uncommitted files in the source checkout are preserved.
- Only the configured LaunchAgent label may be loaded or unloaded.
- Only configured, Git-verified worktree paths may be removed.
- plist and config files are written to temporary files, validated, and then
  atomically renamed.
- Existing plist content is backed up before replacement.
- Secrets, environment variables, Git credentials, and story content are not
  included in logs or error messages.
- Destructive purge requires both `--purge` and interactive confirmation.

## Testing Strategy

### Unit Tests

Vitest tests cover:

- Argument parsing, help, version output, and exit-code mapping.
- Config schema validation, atomic writes, and corrupt-config diagnostics.
- Path calculation and worktree deletion guards.
- XML escaping and required plist properties.
- Remote/branch recording and fast-forward update decisions.
- Human and versioned JSON status rendering.
- Uninstall versus purge cleanup plans.

Every production behavior is introduced with a failing test first, followed by
the minimum implementation needed to pass it.

### Isolated Integration Tests

Tests create temporary local and bare Git repositories to exercise install and
update decisions. The process boundary is injected so tests can simulate
`launchctl`, `lsof`, `curl`, and `plutil` without modifying the developer's real
LaunchAgent.

Integration cases include:

- First install and repeated idempotent install.
- Successful fast-forward update.
- Rejection of non-fast-forward or missing remote updates.
- Dependency, test, and build failure before service changes.
- plist installation and health-check failures after service stop.
- Successful rollback to the previous runtime.
- Safe uninstall and confirmed purge behavior.

### macOS Acceptance

The real-machine acceptance sequence verifies:

1. `npm run cli:install` makes `mojian status` available in a new shell.
2. The service listens only on `127.0.0.1:43127` and returns Mojian HTML.
3. Closing the terminal does not stop the service.
4. Killing the managed process causes launchd to start a replacement.
5. Lifecycle and log commands match the documented contract.
6. A failed update leaves the previous version healthy.
7. `uninstall` removes the service and global command while preserving CLI
   state, runtime files, logs, and browser data.

The repository-wide verification command is:

```bash
TMPDIR=/private/tmp npm run test:run
npm run build
```

CLI-specific tests will also be exposed through `npm run cli:test`.

## Documentation Changes

The implementation will update the README with:

- Source-user CLI installation requirements.
- The complete command reference.
- Data-preservation and browser IndexedDB boundaries.
- Update and rollback behavior.
- Troubleshooting for PATH, port conflicts, logs, and LaunchAgent state.

## Acceptance Criteria

- A source user can run one bootstrap command and invoke `mojian` globally.
- All lifecycle commands are idempotent and use the fixed per-user label.
- The primary checkout and its uncommitted changes are never modified.
- Updates are explicit, fast-forward-only, tested, built, and health checked.
- Failed activation restores a verified previous service.
- Default uninstall preserves all creative data and recoverable CLI state.
- Purge deletes only verified CLI-managed files and explains browser cleanup.
- Unit, isolated integration, repository, build, and macOS acceptance checks pass.
