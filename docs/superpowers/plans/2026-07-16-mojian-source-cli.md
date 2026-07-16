# Mojian Source CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a globally invokable `mojian` command for source-checkout users that safely manages an isolated Mojian Web runtime through a per-user macOS LaunchAgent.

**Architecture:** A dependency-free Node.js ESM CLI delegates argument parsing, configuration, Git worktree management, LaunchAgent control, health checks, and activation rollback to focused modules under `scripts/mojian-cli/`. System effects cross a single injected process-runner boundary so Vitest can exercise behavior without changing the developer's real LaunchAgent; a final opt-in macOS acceptance task verifies the live service.

**Tech Stack:** Node.js 24 ESM, npm, Git worktrees, Vitest, Vite, macOS `launchd`/`launchctl`, `plutil`, `lsof`, and HTTP fetch.

## Global Constraints

- First release supports source-checkout users on macOS only.
- The CLI must use Node.js built-in modules and add no command-line framework dependency.
- The service must bind only to `127.0.0.1:43127` with strict port selection.
- The LaunchAgent label must be `com.starsrift.mojian-story-planner.cli`.
- The primary checkout must never be switched, reset, cleaned, pulled, or otherwise modified.
- Install may use the exact local `HEAD`; update must be explicit and fast-forward-only from the recorded remote-tracking branch.
- State-changing commands must be idempotent.
- Default uninstall must preserve configuration, runtime worktrees, logs, and browser IndexedDB data.
- Purge must require `--purge` plus interactive confirmation and must never manipulate browser profiles.
- Only configured, canonical, Git-verified worktree paths may be removed.
- Human output is Chinese; `status --json` is versioned JSON on stdout with diagnostics on stderr.
- Use `TMPDIR=/private/tmp` for repository-wide Vitest runs on macOS.
- Preserve the user's existing uncommitted `.gitignore` change and exclude it from every commit.

## Planned File Structure

```text
scripts/
├── install-mojian-cli.mjs       # npm bootstrap: global link then install
├── mojian-cli.mjs               # executable entry point and exit-code mapping
└── mojian-cli/
    ├── activation.mjs           # candidate activation and rollback transaction
    ├── build-runtime.mjs        # dependency install, tests, and Web build
    ├── commands.mjs             # command parsing and command handlers
    ├── config.mjs               # versioned config validation and atomic I/O
    ├── errors.mjs               # typed errors and stable exit codes
    ├── git-runtime.mjs          # source metadata, update safety, worktrees
    ├── health.mjs               # launchd, listener, and HTTP health
    ├── launch-agent.mjs         # plist rendering and launchctl operations
    ├── paths.mjs                # canonical managed paths
    ├── process-runner.mjs       # sanitized child-process boundary
    └── status.mjs               # human and JSON status rendering
tests/cli/
├── activation.test.ts
├── bootstrap.test.ts
├── commands.test.ts
├── config.test.ts
├── git-runtime.test.ts
├── git-fixture.ts             # temporary checkout and bare-remote helpers
├── health.test.ts
├── integration.test.ts
├── launch-agent.test.ts
├── process-runner.test.ts
├── status.test.ts
└── helpers.ts                 # shared valid config, health, and IO fixtures
```

---

### Task 1: Establish the CLI contract and executable entry point

**Files:**
- Create: `scripts/mojian-cli/errors.mjs`
- Create: `scripts/mojian-cli/commands.mjs`
- Create: `scripts/mojian-cli.mjs`
- Create: `tests/cli/commands.test.ts`
- Modify: `package.json:9-30`

**Interfaces:**
- Produces: `CliError`, `EXIT_CODES`, `parseArgs(argv)`, `HELP_TEXT`, and `executeCli(argv, context)`.
- `parseArgs(argv)` returns `{ command: string, options: { json: boolean, follow: boolean, stderr: boolean, purge: boolean } }`.
- `executeCli(argv, context)` returns a numeric exit code and never calls `process.exit()`.

- [ ] **Step 1: Write failing parser and entry-point tests**

Create `tests/cli/commands.test.ts` with these concrete cases:

```ts
import { describe, expect, it, vi } from 'vitest'
import { parseArgs, HELP_TEXT } from '../../scripts/mojian-cli/commands.mjs'
import { executeCli } from '../../scripts/mojian-cli.mjs'

describe('parseArgs', () => {
  it('defaults to help', () => {
    expect(parseArgs([])).toEqual({
      command: 'help',
      options: { json: false, follow: false, stderr: false, purge: false },
    })
  })

  it('parses status json and log flags', () => {
    expect(parseArgs(['status', '--json']).options.json).toBe(true)
    expect(parseArgs(['logs', '--follow', '--stderr']).options).toMatchObject({
      follow: true,
      stderr: true,
    })
  })

  it('rejects an unknown command with usage exit code 2', () => {
    expect(() => parseArgs(['destroy'])).toThrowError(
      expect.objectContaining({ exitCode: 2 }),
    )
  })

  it('documents every public command', () => {
    for (const command of ['install', 'start', 'stop', 'restart', 'status', 'logs', 'update', 'uninstall', 'help', 'version']) {
      expect(HELP_TEXT).toContain(`mojian ${command}`)
    }
  })
})

describe('executeCli', () => {
  it('writes usage failures to stderr without exiting the process', async () => {
    const stdout = vi.fn()
    const stderr = vi.fn()
    const code = await executeCli(['destroy'], { stdout, stderr, handlers: {} })
    expect(code).toBe(2)
    expect(stdout).not.toHaveBeenCalled()
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('未知命令'))
  })
})
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
npx vitest run tests/cli/commands.test.ts
```

Expected: FAIL because `commands.mjs` and `mojian-cli.mjs` do not exist.

- [ ] **Step 3: Implement errors, parsing, help, and the executable boundary**

Implement `errors.mjs` with the exact public shape:

```js
export const EXIT_CODES = Object.freeze({
  OK: 0,
  OPERATIONAL: 1,
  USAGE: 2,
  ENVIRONMENT: 3,
  HEALTH: 4,
  UPDATE_REJECTED: 5,
})

export class CliError extends Error {
  constructor(message, exitCode = EXIT_CODES.OPERATIONAL, details = undefined) {
    super(message)
    this.name = 'CliError'
    this.exitCode = exitCode
    this.details = details
  }
}
```

Implement `commands.mjs` with a fixed command set, per-command allowed flags,
Chinese `HELP_TEXT`, and rejection of unknown flags. Implement
`mojian-cli.mjs` so imports do not execute the process, while direct execution
sets `process.exitCode` from `executeCli(process.argv.slice(2), defaultContext)`.
The handler lookup is `context.handlers[parsed.command]`; `help` and `version`
have built-in fallbacks.

- [ ] **Step 4: Add the executable mapping and focused test script**

Modify `package.json` to include:

```json
"bin": {
  "mojian": "./scripts/mojian-cli.mjs"
},
"scripts": {
  "cli:test": "vitest run tests/cli"
}
```

Preserve every existing script. Mark `scripts/mojian-cli.mjs` executable with:

```bash
chmod +x scripts/mojian-cli.mjs
```

- [ ] **Step 5: Run focused tests and CLI smoke checks**

Run:

```bash
npx vitest run tests/cli/commands.test.ts
node scripts/mojian-cli.mjs help
node scripts/mojian-cli.mjs version
```

Expected: tests PASS; help lists all ten commands; version prints the package version.

- [ ] **Step 6: Commit the CLI contract**

```bash
git add package.json scripts/mojian-cli.mjs scripts/mojian-cli/errors.mjs scripts/mojian-cli/commands.mjs tests/cli/commands.test.ts
git commit -m "feat: add mojian cli command contract"
```

---

### Task 2: Add managed paths and versioned atomic configuration

**Files:**
- Create: `scripts/mojian-cli/paths.mjs`
- Create: `scripts/mojian-cli/config.mjs`
- Create: `tests/cli/config.test.ts`
- Create: `tests/cli/helpers.ts`

**Interfaces:**
- Consumes: `CliError`, `EXIT_CODES` from Task 1.
- Produces: `createManagedPaths({ homeDir, sourceRoot })`, `validateConfig(raw)`, `readConfig(path)`, and `writeConfig(path, config)`.
- Configuration schema version is integer `1`.

- [ ] **Step 1: Write failing path and configuration tests**

Create tests that use a temporary directory and assert the exact schema:

```ts
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { createManagedPaths } from '../../scripts/mojian-cli/paths.mjs'
import { readConfig, validateConfig, writeConfig } from '../../scripts/mojian-cli/config.mjs'

import { createValidConfig } from './helpers'

const validConfig = createValidConfig()

describe('managed paths', () => {
  it('keeps service state under the macOS user Library and runtimes under the source worktrees', () => {
    expect(createManagedPaths({ homeDir: '/Users/test', sourceRoot: '/repo' })).toMatchObject({
      configPath: '/Users/test/Library/Application Support/Mojian/cli-config.json',
      activeRuntime: '/repo/.worktrees/cli-runtime',
      candidateRuntime: '/repo/.worktrees/cli-candidate',
    })
  })
})

describe('configuration', () => {
  it('rejects a missing required key with environment exit code 3', () => {
    expect(() => validateConfig({ schemaVersion: 1 })).toThrowError(
      expect.objectContaining({ exitCode: 3 }),
    )
  })

  it('ignores unknown keys and preserves required values', () => {
    expect(validateConfig({ ...validConfig, futureKey: true })).toEqual(validConfig)
  })

  it('writes and reads a validated config atomically', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mojian-config-'))
    const path = join(directory, 'state', 'cli-config.json')
    await writeConfig(path, validConfig)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(validConfig)
    expect(await readConfig(path)).toEqual(validConfig)
  })

  it('reports corrupt json as an environment error', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mojian-config-corrupt-'))
    const path = join(directory, 'cli-config.json')
    await writeFile(path, '{broken', 'utf8')
    await expect(readConfig(path)).rejects.toMatchObject({ exitCode: 3 })
  })
})
```

Create `tests/cli/helpers.ts` with reusable concrete fixtures:

```ts
export function createValidConfig(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    configPath: '/Users/test/Library/Application Support/Mojian/cli-config.json',
    sourceRoot: '/repo',
    remoteName: 'origin',
    remoteUrl: 'git@example.test:owner/repo.git',
    branch: 'main',
    activeCommit: 'a'.repeat(40),
    activeRuntime: '/repo/.worktrees/cli-runtime',
    candidateRuntime: '/repo/.worktrees/cli-candidate',
    nodePath: '/opt/node/bin/node',
    npmPath: '/opt/node/bin/npm',
    label: 'com.starsrift.mojian-story-planner.cli',
    plistPath: '/Users/test/Library/LaunchAgents/com.starsrift.mojian-story-planner.cli.plist',
    host: '127.0.0.1',
    port: 43127,
    stdoutLog: '/Users/test/Library/Logs/mojian-story-planner/cli.stdout.log',
    stderrLog: '/Users/test/Library/Logs/mojian-story-planner/cli.stderr.log',
    ...overrides,
  }
}

export function createHealthyStatus(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    configured: true,
    agentLoaded: true,
    listening: true,
    httpHealthy: true,
    activeCommit: 'a'.repeat(40),
    url: 'http://127.0.0.1:43127',
    healthy: true,
    ...overrides,
  }
}

export function createIo() {
  const stdout: string[] = []
  const stderr: string[] = []
  return {
    stdout,
    stderr,
    context: {
      options: { json: false, follow: false, stderr: false, purge: false },
      stdout: (value: string) => stdout.push(value),
      stderr: (value: string) => stderr.push(value),
    },
  }
}
```

- [ ] **Step 2: Run the focused test and verify RED**

Run `npx vitest run tests/cli/config.test.ts`.

Expected: FAIL because `paths.mjs` and `config.mjs` do not exist.

- [ ] **Step 3: Implement canonical path calculation**

Implement `createManagedPaths` with `resolve()` and `join()` only. Return
`configPath`, `plistPath`, `logDirectory`, `stdoutLog`, `stderrLog`,
`activeRuntime`, and `candidateRuntime`. Do not read `$HOME`; the default export
uses `homedir()` while tests inject `homeDir`.

- [ ] **Step 4: Implement strict configuration validation and atomic I/O**

Use an explicit required-key descriptor rather than accepting arbitrary input.
`writeConfig` must create the parent directory, write JSON plus a trailing LF
to a unique sibling temporary file using mode `0o600`, and `rename` it over the
destination. On failure, remove only that temporary file. `readConfig` must
translate missing or invalid files into `CliError` with exit code 3.

- [ ] **Step 5: Run focused and aggregate CLI tests**

```bash
npx vitest run tests/cli/config.test.ts
npm run cli:test
```

Expected: both commands PASS.

- [ ] **Step 6: Commit configuration support**

```bash
git add scripts/mojian-cli/paths.mjs scripts/mojian-cli/config.mjs tests/cli/config.test.ts tests/cli/helpers.ts
git commit -m "feat: persist mojian cli configuration"
```

---

### Task 3: Add the sanitized process boundary and LaunchAgent rendering

**Files:**
- Create: `scripts/mojian-cli/process-runner.mjs`
- Create: `scripts/mojian-cli/launch-agent.mjs`
- Create: `tests/cli/process-runner.test.ts`
- Create: `tests/cli/launch-agent.test.ts`

**Interfaces:**
- Consumes: `CliError`, `EXIT_CODES` from Task 1.
- Produces: `runProcess(command, args, options)`, `escapeXml(value)`, `renderPlist(config)`, `validatePlist(tempPath, deps)`, `loadAgent(config, deps)`, `unloadAgent(config, deps)`, and `isAgentLoaded(config, deps)`.
- Process results are `{ code, stdout, stderr }`; nonzero exit throws only when `options.check !== false`.

- [ ] **Step 1: Write failing process-runner tests**

Test real harmless Node subprocesses:

```ts
import { expect, it } from 'vitest'
import { runProcess } from '../../scripts/mojian-cli/process-runner.mjs'

it('captures stdout and stderr without using a shell', async () => {
  const result = await runProcess(process.execPath, ['-e', "console.log('out'); console.error('err')"])
  expect(result).toEqual({ code: 0, stdout: 'out\n', stderr: 'err\n' })
})

it('returns a nonzero result when check is false', async () => {
  const result = await runProcess(process.execPath, ['-e', 'process.exit(7)'], { check: false })
  expect(result.code).toBe(7)
})

it('does not expose provided environment values in a thrown error', async () => {
  await expect(runProcess(process.execPath, ['-e', 'process.exit(9)'], {
    env: { MOJIAN_SECRET: 'do-not-print' },
  })).rejects.not.toThrow(/do-not-print/)
})
```

- [ ] **Step 2: Write failing plist tests**

Use the valid config fixture from Task 2 and assert:

```ts
import { expect, it, vi } from 'vitest'
import { renderPlist, loadAgent, unloadAgent } from '../../scripts/mojian-cli/launch-agent.mjs'
import { createValidConfig } from './helpers'

const validConfig = createValidConfig()

it('renders a localhost-only strict-port LaunchAgent with escaped paths', () => {
  const plist = renderPlist({ ...validConfig, sourceRoot: '/repo & source' })
  expect(plist).toContain('com.starsrift.mojian-story-planner.cli')
  expect(plist).toContain('127.0.0.1')
  expect(plist).toContain('43127')
  expect(plist).toContain('--strictPort')
  expect(plist).toContain('/repo &amp; source')
  expect(plist).toContain('<key>RunAtLoad</key>')
  expect(plist).toContain('<key>KeepAlive</key>')
})

it('loads and unloads only the configured label', async () => {
  const run = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '' })
  await unloadAgent(validConfig, { run, uid: 501 })
  await loadAgent(validConfig, { run, uid: 501 })
  expect(run.mock.calls.flat(2).join(' ')).toContain('com.starsrift.mojian-story-planner.cli')
  expect(run.mock.calls.flat(2).join(' ')).not.toContain('kill')
})
```

- [ ] **Step 3: Run focused tests and verify RED**

```bash
npx vitest run tests/cli/process-runner.test.ts tests/cli/launch-agent.test.ts
```

Expected: FAIL because both production modules are missing.

- [ ] **Step 4: Implement the process runner**

Use `spawn(command, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] })`.
Merge only explicitly provided environment values into `process.env`; error
messages contain command basename, exit code, and trimmed stderr but never
serialize the environment. Add optional `cwd`, `env`, `check`, and `signal`.

- [ ] **Step 5: Implement LaunchAgent rendering and operations**

Render a complete plist with absolute npm path, arguments
`run preview -- --host 127.0.0.1 --port 43127 --strictPort`, active runtime
working directory, `RunAtLoad`, `KeepAlive`, `ThrottleInterval` 10, explicit
Node-aware PATH, and both log paths. Implement:

```js
const domain = (uid, label) => `gui/${uid}/${label}`

export async function unloadAgent(config, { run = runProcess, uid = process.getuid() } = {}) {
  return run('launchctl', ['bootout', domain(uid, config.label)], { check: false })
}

export async function loadAgent(config, { run = runProcess, uid = process.getuid() } = {}) {
  await run('launchctl', ['bootstrap', `gui/${uid}`, config.plistPath])
  await run('launchctl', ['enable', domain(uid, config.label)])
  await run('launchctl', ['kickstart', '-k', domain(uid, config.label)])
}
```

`validatePlist` runs `plutil -lint`; `isAgentLoaded` runs `launchctl print` with
`check: false`.

- [ ] **Step 6: Run focused and aggregate tests**

```bash
npx vitest run tests/cli/process-runner.test.ts tests/cli/launch-agent.test.ts
npm run cli:test
```

Expected: PASS with no real LaunchAgent changes.

- [ ] **Step 7: Commit the system boundary**

```bash
git add scripts/mojian-cli/process-runner.mjs scripts/mojian-cli/launch-agent.mjs tests/cli/process-runner.test.ts tests/cli/launch-agent.test.ts
git commit -m "feat: manage mojian launch agent"
```

---

### Task 4: Record source metadata and enforce safe Git runtime updates

**Files:**
- Create: `scripts/mojian-cli/git-runtime.mjs`
- Create: `tests/cli/git-runtime.test.ts`
- Create: `tests/cli/git-fixture.ts`

**Interfaces:**
- Consumes: `runProcess`, `CliError`, `EXIT_CODES`, and managed runtime paths.
- Produces: `inspectSource(sourceRoot, deps)`, `fetchUpdate(config, deps)`, `assertFastForward(config, candidateCommit, deps)`, `createCandidateWorktree(config, commit, deps)`, `removeManagedWorktree(config, path, deps)`, and `swapRuntimeSlots(config, candidateCommit)`.
- `inspectSource` returns `{ sourceRoot, remoteName, remoteUrl, branch, headCommit }`.

- [ ] **Step 1: Write failing real-Git metadata and update tests**

Create temporary repositories with `git init -b main`, set local user name/email,
create commits, and add a local bare remote. Required assertions:

Create `tests/cli/git-fixture.ts` first:

```ts
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export async function git(cwd: string, args: string[]) {
  const result = await execFileAsync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
  return result.stdout.trim()
}

export async function sourceSnapshot(checkout: string) {
  return {
    branch: await git(checkout, ['branch', '--show-current']),
    head: await git(checkout, ['rev-parse', 'HEAD']),
    status: await git(checkout, ['status', '--porcelain=v1']),
  }
}

export async function createGitFixture() {
  const root = await mkdtemp(join(tmpdir(), 'mojian-cli-git-'))
  const remote = join(root, 'remote.git')
  const checkout = join(root, 'checkout')
  const publisher = join(root, 'publisher')
  const home = join(root, 'home')
  await mkdir(checkout)
  await mkdir(home)
  await execFileAsync('git', ['init', '--bare', remote])
  await execFileAsync('git', ['init', '-b', 'main', checkout])
  await git(checkout, ['config', 'user.name', 'Mojian Test'])
  await git(checkout, ['config', 'user.email', 'mojian@example.test'])
  await writeFile(join(checkout, 'story.txt'), 'first\n')
  await git(checkout, ['add', 'story.txt'])
  await git(checkout, ['commit', '-m', 'first'])
  await git(checkout, ['remote', 'add', 'origin', remote])
  await git(checkout, ['push', '-u', 'origin', 'main'])
  const localHead = await git(checkout, ['rev-parse', 'HEAD'])
  await execFileAsync('git', ['clone', remote, publisher])
  await git(publisher, ['config', 'user.name', 'Mojian Publisher'])
  await git(publisher, ['config', 'user.email', 'publisher@example.test'])
  let remoteHead = localHead
  return {
    root,
    remote,
    checkout,
    publisher,
    home,
    localHead,
    get remoteHead() { return remoteHead },
    async pushNextCommit() {
      await writeFile(join(publisher, 'story.txt'), 'second\n')
      await git(publisher, ['add', 'story.txt'])
      await git(publisher, ['commit', '-m', 'second'])
      await git(publisher, ['push', 'origin', 'main'])
      remoteHead = await git(publisher, ['rev-parse', 'HEAD'])
      return remoteHead
    },
  }
}
```

Then import `createGitFixture`, `git`, and `sourceSnapshot`; initialize
`const fixture = await createGitFixture()` inside each test and construct config
with `createValidConfig({ sourceRoot: fixture.checkout, remoteUrl: fixture.remote,
activeCommit: fixture.localHead, activeRuntime: join(fixture.checkout,
'.worktrees/cli-runtime'), candidateRuntime: join(fixture.checkout,
'.worktrees/cli-candidate') })`.

```ts
it('records the canonical repository, branch, remote, url, and exact local head', async () => {
  const fixture = await createGitFixture()
  const metadata = await inspectSource(fixture.checkout)
  expect(metadata).toMatchObject({
    sourceRoot: await realpath(fixture.checkout),
    branch: 'main',
    remoteName: 'origin',
  })
  expect(metadata.remoteUrl).toBe(fixture.remote)
  expect(metadata.headCommit).toMatch(/^[0-9a-f]{40}$/)
})

it('accepts only a candidate that descends from the active commit', async () => {
  const fixture = await createGitFixture()
  const firstCommit = fixture.localHead
  const secondCommit = await fixture.pushNextCommit()
  await git(fixture.checkout, ['fetch', 'origin', 'main'])
  const configAtFirstCommit = createValidConfig({ sourceRoot: fixture.checkout, activeCommit: firstCommit })
  const configAtSecondCommit = createValidConfig({ sourceRoot: fixture.checkout, activeCommit: secondCommit })
  await expect(assertFastForward(configAtFirstCommit, secondCommit)).resolves.toBeUndefined()
  await expect(assertFastForward(configAtSecondCommit, firstCommit)).rejects.toMatchObject({ exitCode: 5 })
})

it('creates a detached candidate without changing source status or branch', async () => {
  const fixture = await createGitFixture()
  const config = createValidConfig({
    sourceRoot: fixture.checkout,
    activeCommit: fixture.localHead,
    activeRuntime: join(fixture.checkout, '.worktrees/cli-runtime'),
    candidateRuntime: join(fixture.checkout, '.worktrees/cli-candidate'),
  })
  const before = await sourceSnapshot(fixture.checkout)
  await createCandidateWorktree(config, fixture.localHead)
  expect(await sourceSnapshot(fixture.checkout)).toEqual(before)
})

it('refuses to remove an unregistered or out-of-scope directory', async () => {
  const fixture = await createGitFixture()
  const config = createValidConfig({ sourceRoot: fixture.checkout })
  await expect(removeManagedWorktree(config, fixture.checkout)).rejects.toMatchObject({ exitCode: 3 })
})
```

- [ ] **Step 2: Run the focused test and verify RED**

Run `npx vitest run tests/cli/git-runtime.test.ts`.

Expected: FAIL because `git-runtime.mjs` does not exist.

- [ ] **Step 3: Implement source inspection and fetch-only updates**

Use `git -C <source> rev-parse --show-toplevel`, `symbolic-ref --short HEAD`,
`config --get branch.<branch>.remote`, `remote get-url <remote>`, and
`rev-parse HEAD`. Reject detached source HEAD or a branch without a configured
remote using exit code 3. `fetchUpdate` runs `git -C <source> fetch --prune
<remote> <branch>` and resolves `<remote>/<branch>` without modifying the source
checkout.

- [ ] **Step 4: Implement fast-forward checks and worktree guards**

Use `git merge-base --is-ancestor <active> <candidate>` and map code 1 to
`CliError` exit code 5. Before removal, parse `git worktree list --porcelain`,
compare canonical paths, require the target to equal configured active or
candidate runtime, and reject the source root. Remove with `git worktree remove
--force <verified-path>` only after all guards pass.

- [ ] **Step 5: Implement candidate creation and logical slot rotation**

Candidate creation removes only a previously registered candidate worktree,
then runs `git worktree add --detach <candidate> <commit>`. It never removes or
renames the active worktree. `swapRuntimeSlots` returns a new config with
`activeRuntime` set to the former candidate path, `candidateRuntime` set to the
former active path, and `activeCommit` set to the candidate commit. It performs
no filesystem or config write itself.

- [ ] **Step 6: Run focused and aggregate tests**

```bash
npx vitest run tests/cli/git-runtime.test.ts
npm run cli:test
```

Expected: PASS; fixture source branch and dirty-file snapshot remain unchanged.

- [ ] **Step 7: Commit Git runtime management**

```bash
git add scripts/mojian-cli/git-runtime.mjs tests/cli/git-runtime.test.ts tests/cli/git-fixture.ts
git commit -m "feat: isolate mojian cli runtime"
```

---

### Task 5: Implement health inspection and stable status output

**Files:**
- Create: `scripts/mojian-cli/health.mjs`
- Create: `scripts/mojian-cli/status.mjs`
- Create: `tests/cli/health.test.ts`
- Create: `tests/cli/status.test.ts`

**Interfaces:**
- Consumes: `isAgentLoaded(config, deps)` and injected `run`/`httpGet` effects.
- Produces: `checkHealth(config, deps)`, `renderHumanStatus(status)`, and `renderJsonStatus(status)`.
- Health result is `{ schemaVersion: 1, configured, agentLoaded, listening, httpHealthy, activeCommit, url, healthy }`.

- [ ] **Step 1: Write failing health tests**

```ts
import { expect, it, vi } from 'vitest'
import { checkHealth } from '../../scripts/mojian-cli/health.mjs'
import { createValidConfig } from './helpers'

const validConfig = createValidConfig()

it('is healthy only when agent, listener, and http all succeed', async () => {
  const run = vi.fn().mockResolvedValue({
    code: 0,
    stdout: 'node 123 user 20u IPv4 TCP 127.0.0.1:43127 (LISTEN)\n',
    stderr: '',
  })
  const status = await checkHealth(validConfig, {
    run,
    agentLoaded: async () => true,
    httpGet: async () => ({ ok: true, text: async () => '<title>墨笺</title>' }),
  })
  expect(status).toMatchObject({ listening: true, httpHealthy: true, healthy: true })
})

it('does not kill or replace an unrelated port owner', async () => {
  const run = vi.fn().mockResolvedValue({ code: 0, stdout: 'other 91 TCP *:43127 (LISTEN)\n', stderr: '' })
  const status = await checkHealth(validConfig, {
    run,
    agentLoaded: async () => false,
    httpGet: async () => ({ ok: false, text: async () => '' }),
  })
  expect(status.healthy).toBe(false)
  expect(run.mock.calls.flat(2).join(' ')).not.toContain('kill')
})
```

- [ ] **Step 2: Write failing status rendering tests**

```ts
import { expect, it } from 'vitest'
import { renderHumanStatus, renderJsonStatus } from '../../scripts/mojian-cli/status.mjs'
import { createHealthyStatus } from './helpers'

const healthyStatus = createHealthyStatus()

it('renders versioned machine-readable status without prose', () => {
  const raw = renderJsonStatus(healthyStatus)
  expect(JSON.parse(raw)).toEqual(healthyStatus)
  expect(raw).not.toContain('服务状态：')
})

it('renders actionable Chinese human status', () => {
  expect(renderHumanStatus({ ...healthyStatus, healthy: false, httpHealthy: false })).toContain('HTTP 健康检查：失败')
})
```

- [ ] **Step 3: Run focused tests and verify RED**

```bash
npx vitest run tests/cli/health.test.ts tests/cli/status.test.ts
```

Expected: FAIL because both modules are absent.

- [ ] **Step 4: Implement non-destructive health checks**

Check the fixed label through injected `agentLoaded`; run
`lsof -nP -iTCP:43127 -sTCP:LISTEN` with `check: false`; count a listener only
when output contains `127.0.0.1:43127`; fetch the fixed URL with an abort timeout
and require an OK response containing `墨笺` or `Mojian`. Return status instead
of throwing for an unhealthy service.

- [ ] **Step 5: Implement status renderers**

`renderJsonStatus` returns `JSON.stringify(status)` plus LF. Human output lists
source branch, shortened active commit, LaunchAgent state, listener, HTTP
health, URL, and an overall `健康/异常` line. It must never include remote URLs
that may contain credentials; show only remote name.

- [ ] **Step 6: Run focused and aggregate tests**

```bash
npx vitest run tests/cli/health.test.ts tests/cli/status.test.ts
npm run cli:test
```

Expected: PASS.

- [ ] **Step 7: Commit health and status support**

```bash
git add scripts/mojian-cli/health.mjs scripts/mojian-cli/status.mjs tests/cli/health.test.ts tests/cli/status.test.ts
git commit -m "feat: report mojian service health"
```

---

### Task 6: Build candidates and activate them with rollback

**Files:**
- Create: `scripts/mojian-cli/build-runtime.mjs`
- Create: `scripts/mojian-cli/activation.mjs`
- Create: `tests/cli/activation.test.ts`

**Interfaces:**
- Consumes: configuration, process runner, worktree functions, LaunchAgent functions, and `checkHealth`.
- Produces: `buildCandidate(config, deps)` and `activateCandidate({ currentConfig, candidateConfig }, deps)`.
- `activateCandidate` returns the committed candidate config only after healthy activation.

- [ ] **Step 1: Write failing candidate build tests**

Use an injected runner and filesystem accessor:

```ts
import { createValidConfig } from './helpers'

const validConfig = createValidConfig()

it('installs locked dependencies, tests with private tmp, and builds in order', async () => {
  const calls: string[] = []
  const run = vi.fn(async (command, args, options) => {
    calls.push(`${command} ${args.join(' ')} @ ${options.cwd}`)
    return { code: 0, stdout: '', stderr: '' }
  })
  await buildCandidate(validConfig, {
    run,
    fileExists: async (path) => path.endsWith('dist/index.html'),
  })
  expect(calls).toEqual([
    `${validConfig.npmPath} ci @ ${validConfig.candidateRuntime}`,
    `${validConfig.npmPath} run test:run @ ${validConfig.candidateRuntime}`,
    `${validConfig.npmPath} run build @ ${validConfig.candidateRuntime}`,
  ])
  expect(run.mock.calls[1][2].env.TMPDIR).toBe('/private/tmp')
})

it('stops before activation when dist index is missing', async () => {
  await expect(buildCandidate(validConfig, {
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    fileExists: async () => false,
  })).rejects.toThrow(/dist\/index\.html/)
})
```

- [ ] **Step 2: Write failing activation and rollback tests**

```ts
function createActivationDeps(events: string[], newHealthy: boolean, oldHealthy = true) {
  let healthChecks = 0
  const event = (name: string, value: unknown = undefined) => async () => {
    events.push(name)
    return value
  }
  return {
    renderCandidatePlist: event('render-plist', '<plist/>'),
    validateCandidatePlist: event('validate-plist'),
    backupCurrentPlist: event('backup-plist', '/tmp/old.plist'),
    unloadOld: event('unload-old'),
    installCandidatePlist: event('install-plist'),
    loadNew: event('load-new'),
    checkHealth: async () => {
      healthChecks += 1
      events.push(healthChecks === 1 ? 'health-new' : 'health-old')
      return { healthy: healthChecks === 1 ? newHealthy : oldHealthy }
    },
    writeConfig: event('write-swapped-config'),
    restoreOldPlist: event('restore-old-plist'),
    loadOld: event('load-old'),
  }
}

it('writes config only after the candidate service is healthy', async () => {
  const events: string[] = []
  const currentConfig = createValidConfig()
  const candidateConfig = createValidConfig({
    activeCommit: 'b'.repeat(40),
    activeRuntime: currentConfig.candidateRuntime,
    candidateRuntime: currentConfig.activeRuntime,
  })
  const result = await activateCandidate(
    { currentConfig, candidateConfig },
    createActivationDeps(events, true),
  )
  expect(events).toEqual([
    'render-plist', 'validate-plist', 'backup-plist', 'unload-old',
    'install-plist', 'load-new', 'health-new', 'write-swapped-config',
  ])
  expect(result.activeCommit).toBe(candidateConfig.activeCommit)
})

it('restores and verifies the previous service when new health fails', async () => {
  const events: string[] = []
  const currentConfig = createValidConfig()
  const candidateConfig = createValidConfig({
    activeCommit: 'b'.repeat(40),
    activeRuntime: currentConfig.candidateRuntime,
    candidateRuntime: currentConfig.activeRuntime,
  })
  await expect(activateCandidate(
    { currentConfig, candidateConfig },
    createActivationDeps(events, false, true),
  )).rejects.toMatchObject({ exitCode: 4 })
  expect(events).toContain('restore-old-plist')
  expect(events).toContain('load-old')
  expect(events).toContain('health-old')
  expect(events).not.toContain('write-config')
})
```

- [ ] **Step 3: Run the focused test and verify RED**

Run `npx vitest run tests/cli/activation.test.ts`.

Expected: FAIL because `build-runtime.mjs` and `activation.mjs` are missing.

- [ ] **Step 4: Implement deterministic candidate builds**

`buildCandidate` runs `npm ci`, full `npm run test:run` with
`TMPDIR=/private/tmp`, then `npm run build`, all in `candidateRuntime`. It checks
`dist/index.html` with an injected `fileExists`. Translate failures into a
Chinese `CliError` that identifies the failed phase but does not print the
environment.

- [ ] **Step 5: Implement activation as an explicit transaction**

Implement the exact event ordering asserted above. Back up an existing plist
to a unique sibling path, render and validate a temporary plist whose working
directory is the candidate slot, unload the old service, atomically install the
new plist, load, health check, then atomically write the slot-swapped config
returned by `swapRuntimeSlots`. Keep the old active worktree untouched until
the write succeeds. On any post-unload failure, restore the old plist, load the
old service from the intact active slot, and verify old health. If rollback also
fails, throw a single exit-code-4 error containing both sanitized failure
summaries.

- [ ] **Step 6: Run focused and aggregate tests**

```bash
npx vitest run tests/cli/activation.test.ts
npm run cli:test
```

Expected: PASS.

- [ ] **Step 7: Commit build and rollback orchestration**

```bash
git add scripts/mojian-cli/build-runtime.mjs scripts/mojian-cli/activation.mjs tests/cli/activation.test.ts
git commit -m "feat: activate mojian runtime with rollback"
```

---

### Task 7: Wire lifecycle, status, logs, install, and update handlers

**Files:**
- Modify: `scripts/mojian-cli/commands.mjs`
- Modify: `scripts/mojian-cli.mjs`
- Modify: `tests/cli/commands.test.ts`
- Create: `tests/cli/integration.test.ts`

**Interfaces:**
- Consumes: every public module from Tasks 1-6.
- Produces: `createCommandHandlers(deps)` with handlers for `install`, `start`, `stop`, `restart`, `status`, `logs`, and `update`.
- Each handler accepts `{ options, stdout, stderr }` and returns exit code `0` or throws `CliError`.

- [ ] **Step 1: Write failing handler contract tests**

Add tests using fully injected dependencies:

```ts
it('status emits only json on stdout when requested', async () => {
  const stdout = vi.fn()
  const stderr = vi.fn()
  const healthyStatus = createHealthyStatus()
  const handlers = createCommandHandlers({
    readConfig: vi.fn().mockResolvedValue(createValidConfig()),
    checkHealth: vi.fn().mockResolvedValue(healthyStatus),
  })
  const code = await executeCli(['status', '--json'], { stdout, stderr, handlers })
  expect(code).toBe(0)
  expect(JSON.parse(stdout.mock.calls[0][0])).toMatchObject({ schemaVersion: 1, healthy: true })
  expect(stderr).not.toHaveBeenCalled()
})

it('start is idempotent when the service is already healthy', async () => {
  const deps = {
    readConfig: vi.fn().mockResolvedValue(createValidConfig()),
    checkHealth: vi.fn().mockResolvedValue(createHealthyStatus()),
    loadAgent: vi.fn(),
  }
  await createCommandHandlers(deps).start({ options: {}, stdout: vi.fn(), stderr: vi.fn() })
  expect(deps.loadAgent).not.toHaveBeenCalled()
})

it('update fetches and rejects a non-fast-forward before creating a candidate', async () => {
  const deps = {
    readConfig: vi.fn().mockResolvedValue(createValidConfig()),
    fetchUpdate: vi.fn().mockResolvedValue('b'.repeat(40)),
    assertFastForward: vi.fn().mockRejectedValue(new CliError('拒绝更新', 5)),
    createCandidateWorktree: vi.fn(),
  }
  const { context } = createIo()
  await expect(createCommandHandlers(deps).update(context)).rejects.toMatchObject({ exitCode: 5 })
  expect(deps.createCandidateWorktree).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Write a failing isolated install/update integration test**

Create a temporary source plus bare remote, inject LaunchAgent/health effects,
and assert:

```ts
it('installs local head then updates to a fast-forward remote commit without changing the source checkout', async () => {
  const fixture = await createGitFixture()
  const { context: ioContext } = createIo()
  let savedConfig: ReturnType<typeof createValidConfig> | undefined
  const handlers = createCommandHandlers({
    sourceRoot: fixture.checkout,
    homeDir: fixture.home,
    inspectSource,
    createManagedPaths,
    resolveExecutable: async (name: string) => name === 'node' ? process.execPath : '/usr/bin/npm',
    createCandidateWorktree: vi.fn(),
    buildCandidate: vi.fn(),
    activateCandidate: vi.fn(async ({ candidateConfig }) => {
      savedConfig = candidateConfig
      return candidateConfig
    }),
    readConfig: vi.fn(async () => savedConfig),
    fetchUpdate,
    assertFastForward,
    swapRuntimeSlots,
    checkWorktreesIgnored: vi.fn().mockResolvedValue(true),
    checkPortAvailable: vi.fn().mockResolvedValue(true),
  })
  const before = await sourceSnapshot(fixture.checkout)
  await handlers.install(ioContext)
  expect(savedConfig?.activeCommit).toBe(fixture.localHead)
  await fixture.pushNextCommit()
  await handlers.update(ioContext)
  expect(savedConfig?.activeCommit).toBe(fixture.remoteHead)
  expect(await sourceSnapshot(fixture.checkout)).toEqual(before)
})
```

- [ ] **Step 3: Run focused tests and verify RED**

```bash
npx vitest run tests/cli/commands.test.ts tests/cli/integration.test.ts
```

Expected: FAIL because command handlers are not wired.

- [ ] **Step 4: Implement lifecycle and status handlers**

`start` loads only when unhealthy and reports the resulting health. `stop`
unloads idempotently. `restart` unloads, loads, and requires healthy status.
`status` reads config, calls health, and selects human or JSON renderer. `logs`
selects stdout/stderr path and uses `tail -n 200` or `tail -n 200 -f`; missing
logs produce an actionable exit-code-1 error.

- [ ] **Step 5: Implement install and update handlers**

`install` validates Darwin, inspects the source path passed by bootstrap or the
CLI package root, resolves Node/npm absolute paths, verifies `.worktrees` is
ignored, rejects an unrelated port owner, constructs schema-1 config at local
HEAD, creates/builds the candidate, and activates it. Repeated install returns
success immediately only when recorded source metadata and health match.

`update` reads config, fetches the recorded remote branch, enforces
fast-forward, returns success without rebuild when candidate equals active,
otherwise creates/builds/activates the candidate. It never calls `git pull`.

- [ ] **Step 6: Run focused, CLI, and repository tests**

```bash
npx vitest run tests/cli/commands.test.ts tests/cli/integration.test.ts
npm run cli:test
TMPDIR=/private/tmp npm run test:run
```

Expected: all tests PASS; repository suite reports 0 failures.

- [ ] **Step 7: Commit command orchestration**

```bash
git add scripts/mojian-cli.mjs scripts/mojian-cli/commands.mjs tests/cli/commands.test.ts tests/cli/integration.test.ts
git commit -m "feat: add mojian service lifecycle commands"
```

---

### Task 8: Add bootstrap installation and safe uninstall/purge

**Files:**
- Create: `scripts/install-mojian-cli.mjs`
- Modify: `scripts/mojian-cli/commands.mjs`
- Modify: `package.json:13-31`
- Create: `tests/cli/bootstrap.test.ts`
- Modify: `tests/cli/commands.test.ts`

**Interfaces:**
- Consumes: `executeCli`, config/path/worktree guards, LaunchAgent unload, and process runner.
- Produces: `bootstrapInstall({ sourceRoot, run, execute })`, plus `uninstall` command behavior.

- [ ] **Step 1: Write failing bootstrap tests**

```ts
import { expect, it, vi } from 'vitest'
import { bootstrapInstall } from '../../scripts/install-mojian-cli.mjs'

it('creates the global npm link before invoking install for the source root', async () => {
  const events: string[] = []
  const run = vi.fn(async () => {
    events.push('npm-link')
    return { code: 0, stdout: '', stderr: '' }
  })
  const execute = vi.fn(async () => {
    events.push('install')
    return 0
  })
  expect(await bootstrapInstall({ sourceRoot: '/repo', run, execute })).toBe(0)
  expect(events).toEqual(['npm-link', 'install'])
  expect(run).toHaveBeenCalledWith(expect.any(String), ['link'], expect.objectContaining({ cwd: '/repo' }))
})

it('does not invoke install when global linking fails', async () => {
  const execute = vi.fn()
  await expect(bootstrapInstall({
    sourceRoot: '/repo',
    run: async () => { throw new Error('permission denied') },
    execute,
  })).rejects.toThrow(/全局命令/)
  expect(execute).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Write failing uninstall and purge tests**

```ts
it('default uninstall preserves config runtimes and logs', async () => {
  const deps = {
    readConfig: vi.fn().mockResolvedValue(createValidConfig()),
    unloadAgent: vi.fn(),
    removePlist: vi.fn(),
    unlinkGlobal: vi.fn(),
    removeManagedWorktree: vi.fn(),
    removeFile: vi.fn(),
    confirm: vi.fn(),
  }
  await createCommandHandlers(deps).uninstall({ options: { purge: false }, stdout: vi.fn(), stderr: vi.fn() })
  expect(deps.unloadAgent).toHaveBeenCalledOnce()
  expect(deps.unlinkGlobal).toHaveBeenCalledOnce()
  expect(deps.removeManagedWorktree).not.toHaveBeenCalled()
  expect(deps.removeFile).not.toHaveBeenCalledWith(validConfig.configPath)
})

it('purge requires confirmation before deleting verified managed state', async () => {
  const deps = {
    readConfig: vi.fn().mockResolvedValue(createValidConfig()),
    unloadAgent: vi.fn(),
    removePlist: vi.fn(),
    unlinkGlobal: vi.fn(),
    removeManagedWorktree: vi.fn(),
    removeFile: vi.fn(),
    confirm: vi.fn().mockResolvedValue(false),
  }
  await expect(createCommandHandlers(deps).uninstall({ options: { purge: true }, stdout: vi.fn(), stderr: vi.fn() })).rejects.toThrow(/已取消/)
  expect(deps.removeManagedWorktree).not.toHaveBeenCalled()
})

it('confirmed purge removes only verified runtimes config and logs and prints browser guidance', async () => {
  const stdout = vi.fn()
  const validConfig = createValidConfig()
  const deps = {
    readConfig: vi.fn().mockResolvedValue(validConfig),
    unloadAgent: vi.fn(),
    removePlist: vi.fn(),
    unlinkGlobal: vi.fn(),
    removeManagedWorktree: vi.fn(),
    removeFile: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  }
  await createCommandHandlers(deps).uninstall({ options: { purge: true }, stdout, stderr: vi.fn() })
  expect(deps.removeManagedWorktree).toHaveBeenCalledWith(validConfig, validConfig.activeRuntime)
  expect(stdout).toHaveBeenCalledWith(expect.stringContaining('127.0.0.1:43127'))
  expect('removeBrowserData' in deps).toBe(false)
})
```

- [ ] **Step 3: Run focused tests and verify RED**

```bash
npx vitest run tests/cli/bootstrap.test.ts tests/cli/commands.test.ts
```

Expected: FAIL because bootstrap and uninstall behavior are absent.

- [ ] **Step 4: Implement bootstrap installation**

Resolve the repository root from `import.meta.url`, run the absolute npm
executable with `['link']` in that root, then call
`executeCli(['install', '--source-root', sourceRoot], context)`. Add the
internal-only `--source-root` option accepted solely for `install`; do not show
it in public help. On global-link failure, report npm prefix/PATH diagnostics
without modifying shell startup files.

- [ ] **Step 5: Implement safe uninstall and purge**

Always unload the fixed agent and remove its plist if present, then run
`npm unlink --global mojian-story-planner` with `check: false`. Without purge,
stop. With purge, read one line from TTY and require exact Chinese confirmation
`彻底删除`. Use `removeManagedWorktree` for runtimes, then remove only configured
log files, empty managed log directory, and config file. Print browser site-data
instructions; do not inspect or remove browser profiles.

- [ ] **Step 6: Add the bootstrap package script**

Add without changing existing scripts:

```json
"cli:install": "node scripts/install-mojian-cli.mjs"
```

- [ ] **Step 7: Run focused and aggregate tests**

```bash
npx vitest run tests/cli/bootstrap.test.ts tests/cli/commands.test.ts
npm run cli:test
TMPDIR=/private/tmp npm run test:run
```

Expected: PASS with no real global link or LaunchAgent changes because tests inject effects.

- [ ] **Step 8: Commit bootstrap and uninstall support**

```bash
git add package.json scripts/install-mojian-cli.mjs scripts/mojian-cli/commands.mjs tests/cli/bootstrap.test.ts tests/cli/commands.test.ts
git commit -m "feat: install and uninstall mojian cli"
```

---

### Task 9: Document, verify, and perform opt-in macOS acceptance

**Files:**
- Modify: `README.md:76-174`
- Modify: `docs/superpowers/specs/2026-07-16-mojian-source-cli-design.md:1-341`
- Modify: `docs/superpowers/plans/2026-07-15-macos-cli-launch-agent.md:1-9`

**Interfaces:**
- Consumes: all completed CLI commands.
- Produces: source-user installation and operations documentation, supersession markers, and verified release-ready behavior.

- [ ] **Step 1: Update README with exact source-user commands**

Add a `macOS 常驻 CLI` section containing:

```bash
npm install
npm run cli:install
mojian status
mojian logs --follow
mojian update
mojian uninstall
```

Document all commands, localhost URL, explicit update behavior, rollback,
default data preservation, `--purge` browser-data limitation, PATH diagnostics,
port conflicts, and log paths.

- [ ] **Step 2: Mark superseded documents and finalize spec status**

Change the new design status to `Implemented` only after Steps 3-5 pass. Add a
top-level notice to the 2026-07-15 implementation plan:

```markdown
> Superseded by `2026-07-16-mojian-source-cli.md`. Do not execute this plan.
```

- [ ] **Step 3: Run fresh complete automated verification**

```bash
npm run cli:test
TMPDIR=/private/tmp npm run test:run
npm run build
git diff --check
```

Expected: CLI tests PASS; repository tests report 0 failures; TypeScript/Vite build exits 0 and creates `dist/index.html`; diff check prints nothing.

- [ ] **Step 4: Inspect scope and source-checkout preservation**

```bash
git status --short
git diff --name-only bc48119..HEAD
git branch --show-current
```

Expected: `.gitignore` remains the user's only unrelated modification; implementation files match this plan; branch remains `codex/cli-archive-build`.

- [ ] **Step 5: Request approval and run live macOS acceptance**

Because this step writes `~/Library`, creates a global npm link, and controls a
real LaunchAgent, request sandbox escalation immediately before running it.
After approval:

```bash
npm run cli:install
mojian status --json
lsof -nP -iTCP:43127 -sTCP:LISTEN
curl --fail http://127.0.0.1:43127/
mojian restart
mojian status
```

Expected: bootstrap exits 0; parsed JSON has `healthy: true`; only
`127.0.0.1:43127` listens; HTTP contains Mojian HTML; restart returns to healthy.

Then record the managed PID, terminate only that PID, and poll for at most 30
seconds until a different PID listens. Verify HTTP again. Do not run uninstall
automatically because the user requested a persistent service.

- [ ] **Step 6: Re-run automated verification after live acceptance**

```bash
npm run cli:test
TMPDIR=/private/tmp npm run test:run
npm run build
```

Expected: all commands exit 0 after the live installation.

- [ ] **Step 7: Commit documentation and supersession markers**

```bash
git add README.md docs/superpowers/specs/2026-07-16-mojian-source-cli-design.md docs/superpowers/plans/2026-07-15-macos-cli-launch-agent.md
git commit -m "docs: document mojian source cli"
```

- [ ] **Step 8: Finish the development branch**

Invoke `superpowers:finishing-a-development-branch`, run its required fresh
verification, and present the integration choices to the user. Do not push or
open a pull request without explicit user direction.
