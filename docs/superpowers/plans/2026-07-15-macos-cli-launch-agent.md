# Mojian macOS CLI LaunchAgent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the Mojian CLI/Web build continuously on macOS at `http://127.0.0.1:43127` through a per-user LaunchAgent.

**Architecture:** A detached Git worktree pins the runtime to `origin/codex/cli-archive-build`, isolating it from the primary checkout. A user LaunchAgent runs Vite preview against `dist/`, starts at login, restarts after unexpected exits, and writes logs under `~/Library/Logs/mojian-story-planner`.

**Tech Stack:** Git worktrees, Node.js 24, npm, Vite preview, macOS launchd/launchctl

## Global Constraints

- Bind only to `127.0.0.1`.
- Use port `43127` with strict port selection.
- Preserve the existing `.gitignore` working-tree modification.
- Do not delete or change GitHub branches.
- Use a per-user LaunchAgent, not a privileged LaunchDaemon.
- Keep the runtime pinned until an explicit update is requested.

---

### Task 1: Stop the temporary server and prepare isolation

**Files:**
- Runtime directory: `.worktrees/cli-runtime`

**Interfaces:**
- Consumes: `origin/codex/cli-archive-build`
- Produces: detached runtime worktree at the exact remote commit

- [ ] **Step 1: Stop the temporary port 5173 process**

Send `SIGINT` to the managed Vite session, then run:

```bash
lsof -nP -iTCP:5173 -sTCP:LISTEN
```

Expected: no listener output.

- [ ] **Step 2: Verify worktree prerequisites**

```bash
git rev-parse --git-dir --git-common-dir
git check-ignore -q .worktrees
```

Expected: normal checkout and `.worktrees` ignored.

- [ ] **Step 3: Create the detached runtime worktree**

```bash
git worktree add --detach .worktrees/cli-runtime origin/codex/cli-archive-build
```

Expected: the worktree exists at the remote CLI commit.

### Task 2: Install, test, and build the runtime

**Files:**
- Generated: `.worktrees/cli-runtime/node_modules/`
- Generated: `.worktrees/cli-runtime/dist/`

**Interfaces:**
- Consumes: `package.json`, `package-lock.json`
- Produces: tested static Web build under `dist/`

- [ ] **Step 1: Install dependencies**

Run `npm install` from `.worktrees/cli-runtime`.

Expected: exit status 0.

- [ ] **Step 2: Run baseline tests**

```bash
TMPDIR=/private/tmp npm run test:run
```

Expected: 124 tests pass and 3 tests skip.

- [ ] **Step 3: Build the Web application**

```bash
npm run build
test -f dist/index.html
```

Expected: Vite build succeeds and `dist/index.html` exists.

### Task 3: Install the per-user LaunchAgent

**Files:**
- Create: `/tmp/com.starsrift.mojian-story-planner.cli.plist`
- Install: `~/Library/LaunchAgents/com.starsrift.mojian-story-planner.cli.plist`
- Create directory: `~/Library/Logs/mojian-story-planner/`

**Interfaces:**
- Consumes: absolute npm path, runtime worktree, built `dist/`
- Produces: launchd label `com.starsrift.mojian-story-planner.cli`

- [ ] **Step 1: Resolve absolute paths**

Run `command -v node`, `command -v npm`, and `pwd -P` in the runtime worktree.

Expected: canonical absolute paths.

- [ ] **Step 2: Generate and validate the plist**

The plist sets label `com.starsrift.mojian-story-planner.cli`, the absolute npm
path, working directory, `RunAtLoad`, `KeepAlive`, a 10-second throttle,
localhost port 43127 arguments, an explicit Node-aware `PATH`, and dedicated
stdout/stderr paths.

```bash
plutil -lint /tmp/com.starsrift.mojian-story-planner.cli.plist
```

Expected: `OK`.

- [ ] **Step 3: Install and bootstrap the agent**

```bash
launchctl bootout gui/$UID/com.starsrift.mojian-story-planner.cli || true
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.starsrift.mojian-story-planner.cli.plist
launchctl enable gui/$UID/com.starsrift.mojian-story-planner.cli
launchctl kickstart -k gui/$UID/com.starsrift.mojian-story-planner.cli
```

Expected: bootstrap and kickstart exit with status 0.

### Task 4: Verify persistence and hand off operations

**Files:**
- Inspect: `~/Library/Logs/mojian-story-planner/cli.stdout.log`
- Inspect: `~/Library/Logs/mojian-story-planner/cli.stderr.log`

**Interfaces:**
- Consumes: installed LaunchAgent
- Produces: verified persistent local Mojian service

- [ ] **Step 1: Verify service and HTTP**

```bash
launchctl print gui/$UID/com.starsrift.mojian-story-planner.cli
lsof -nP -iTCP:43127 -sTCP:LISTEN
curl --fail http://127.0.0.1:43127/
```

Expected: launchd reports the job, port 43127 listens on localhost, and curl returns the Mojian HTML page.

- [ ] **Step 2: Verify automatic restart**

Record the listener PID, terminate it, and poll until a different PID listens on port 43127.

Expected: launchd starts a replacement within the throttle interval and HTTP passes again.

- [ ] **Step 3: Verify checkout preservation**

```bash
git status --short --branch
git branch --show-current
```

Expected: the primary checkout remains on `codex/cli-archive-build`, with the existing `.gitignore` change untouched.

- [ ] **Step 4: Hand off lifecycle commands**

Provide exact commands for status, start, stop, restart, logs, explicit runtime update, and uninstall.
