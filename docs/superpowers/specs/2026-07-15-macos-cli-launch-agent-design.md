# Mojian macOS CLI LaunchAgent Design

Date: 2026-07-15
Status: Approved direction, pending written-spec review

## Goal

Keep the terminal-started Mojian Web application available at
`http://127.0.0.1:43127` after terminals and Codex sessions close. Start it when
the current macOS user logs in, restart it after unexpected exits, and provide
predictable local logs and lifecycle commands.

## Chosen Approach

Use a per-user macOS LaunchAgent backed by a dedicated Git worktree.

- Runtime worktree: `.worktrees/cli-runtime`
- Source ref: `origin/codex/cli-archive-build`
- Build command: `npm run build`
- Service command: `npm run preview -- --host 127.0.0.1 --port 43127 --strictPort`
- LaunchAgent label: `com.starsrift.mojian-story-planner.cli`
- LaunchAgent file:
  `~/Library/LaunchAgents/com.starsrift.mojian-story-planner.cli.plist`
- Standard output log:
  `~/Library/Logs/mojian-story-planner/cli.stdout.log`
- Standard error log:
  `~/Library/Logs/mojian-story-planner/cli.stderr.log`

The worktree isolates the long-running service from branch switching and
uncommitted changes in the primary checkout. The service binds only to
`127.0.0.1`, so it is not exposed to other devices on the network.

## Alternatives Considered

### `nohup`

Simple and useful for temporary terminal detachment, but it does not restart
after logout or reboot and has no reliable lifecycle management.

### `tmux`

Convenient for interactive development, but it does not provide login startup
or automatic restart and requires manual session management.

### Docker Compose

Can provide restart policies, but adds an unnecessary container runtime and
volume/network configuration for a local-only static Web application.

## Runtime Lifecycle

1. Fetch the current `codex/cli-archive-build` remote ref.
2. Create a detached runtime worktree at `.worktrees/cli-runtime`.
3. Install dependencies from `package-lock.json` and build `dist/`.
4. Stop the temporary Vite development server currently using port 5173.
5. Install and bootstrap the per-user LaunchAgent.
6. `launchd` runs the preview server at login and restarts it after unexpected
   exits.

Updates are explicit: stop the LaunchAgent, refresh the runtime worktree to the
new remote commit, reinstall dependencies when the lockfile changes, rebuild,
and start the LaunchAgent again. The runtime never silently changes versions.

## LaunchAgent Behavior

- `RunAtLoad` starts the service when the agent is loaded or the user logs in.
- `KeepAlive` restarts the service after unexpected termination.
- `ThrottleInterval` prevents a rapid crash loop.
- `WorkingDirectory` points at the dedicated runtime worktree.
- `PATH` includes the detected Node.js installation plus standard macOS paths.
- `StandardOutPath` and `StandardErrorPath` point at the dedicated log files.

The plist uses absolute paths for the runtime directory and npm executable so
it does not depend on an interactive shell configuration.

## Error Handling

- Worktree creation stops if `.worktrees/` is not ignored.
- Dependency installation or build failure prevents LaunchAgent installation.
- `--strictPort` makes a port conflict fail visibly instead of changing URLs.
- A failed service is diagnosed through `launchctl print` and the two log files.
- Existing plist content is backed up before replacement when applicable.
- Uninstall unloads the agent and removes only its plist; runtime deletion is a
  separate explicit cleanup step.

## Verification

The setup is accepted when all of the following are observed:

1. Baseline tests pass in the isolated runtime worktree.
2. `npm run build` succeeds and creates `dist/index.html`.
3. `launchctl print gui/$UID/com.starsrift.mojian-story-planner.cli` reports a
   running service.
4. a process listens on `127.0.0.1:43127`.
5. `curl http://127.0.0.1:43127/` returns the Mojian HTML page.
6. terminating the managed process causes `launchd` to start a replacement.
7. the main checkout remains on its current branch with its existing
   uncommitted `.gitignore` change untouched.

## Operational Commands

The final handoff will include copyable commands to start, stop, restart,
inspect, update, and uninstall the service. No system-wide LaunchDaemon or root
privileges are required; the service runs only for the current macOS user.
