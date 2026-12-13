# Proposal

## Why

Open Second Brain loads most of its command and tool modules lazily: the dispatcher imports the module of a command when that command runs, and the tool registry is assembled when a server starts. A module that fails while it is being loaded (a missing export, a cycle that leaves a class undefined at module scope, a top-level statement that throws) is found only by a test that happens to run that command. The coming structural work moves files, splits the command manifest and the tool registry into several files and adds re-export files, and each of these steps can break loading without changing any behaviour a functional test looks at. No test today enumerates the modules and loads each one.

## What Changes

1. A test, `tests/contract/startup-smoke.test.ts`, that starts one fresh process which loads the entry module of the command line and then every source module under `src/`, every command module and every MCP tool module among them, and fails when any of them throws, ends the process or writes any byte to standard output while loading. The process reports how many modules it attempted and a digest of their paths in order, which the test compares with an inventory of its own.
2. In the same fresh process, a check that the tool table of every scope and the command manifest can be assembled.
3. A small program the test starts, `tests/contract/startup-smoke-child.ts`, with a short list of modules that cannot be loaded this way, each with a stated reason. The list is verified against the tree before the process is started, so that a wrong list can never load the bootstrap entry file and run the product. The test also runs that program on three small trees it writes itself, and exercises the list check and the output parser with synthetic inputs, to prove that each kind of failure is detected.

No file under `src/` changes and no behaviour of the product changes. No version bump and no `CHANGELOG.md` entry: the change adds a test, and nothing a user can observe.

## Capabilities

### New Capabilities

- `startup-smoke`: the proof, on every pull request, that every source module of the product loads in a fresh process and that the command and tool registries assemble.

## Impact

1. Tests: `tests/contract/startup-smoke.test.ts` and `tests/contract/startup-smoke-child.ts` (both new).
2. Shared files: none. No change to `package.json`, `.github/workflows/ci.yml`, `CLAUDE.md` or `.githooks/pre-commit`. `.github/windows-test-timings.json` changes only if the Windows shards measure the new test file above five seconds.
3. A later pull request that adds a file which runs a program when it is loaded, without an `import.meta.main` guard, adds that file to the exclusion list and to the list of approved entry paths with its reason, or the test fails.
4. Package: nothing this change adds is listed in `package.json` `files`.
5. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/startup-smoke/spec.md`.
