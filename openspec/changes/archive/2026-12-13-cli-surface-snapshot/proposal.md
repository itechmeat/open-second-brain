# Proposal

## Why

The command surface of Open Second Brain is described by one table, `src/cli/command-manifest.ts`, and several tests hold that table to the code: the dispatchers, the help text, the completions and the feature catalogue all agree with it. Nothing holds the table to a recorded state. A change that removes a command from the dispatcher, the manifest and the catalogue together, renames a flag, changes a flag type, reorders commands or rewrites a summary passes every existing check without the change of the surface being stated anywhere. The manifest is about to be split into several files, and that work needs a proof that the assembled surface is the same before and after.

## What Changes

1. Three checked-in snapshot files under `tests/contract/snapshots/`: the whole command tree with summaries, flags and flag types (`cli-surface.txt`), the output of the help renderer (`cli-help.txt`) and the output of the usage renderer (`cli-usage.txt`).
2. An update script, `scripts/cli-surface.ts`, that renders the three texts from the manifest and writes them.
3. A test, `tests/contract/cli-surface.test.ts`, that fails on any byte of difference between the files and what the code renders, and names the file, the first differing line and the update command.
4. A short section in `CLAUDE.md` that names the files and the command.

No file under `src/` changes and no behaviour of the product changes. No version bump and no `CHANGELOG.md` entry: the change adds a test and a development script, and nothing a user can observe.

## Capabilities

### New Capabilities

- `cli-surface-snapshot`: the recorded state of the command surface (commands, subcommands, summaries, flags, flag types, help texts) and the check that holds the code to it.

## Impact

1. Scripts: `scripts/cli-surface.ts` (new).
2. Tests: `tests/contract/cli-surface.test.ts` (new) and three new files in `tests/contract/snapshots/` (the directory is created when it does not exist; the change `mcp-surface-snapshot` puts its own files there, and either may merge first).
3. Shared files: `CLAUDE.md` (one new section after "Feature catalog"). No change to `package.json`, `.github/workflows/ci.yml` or `.githooks/pre-commit`. `.github/windows-test-timings.json` changes only if the Windows shards measure the new test file above five seconds (design Decision 7).
4. Every later pull request that changes the command manifest or the help renderer also commits the regenerated snapshot files.
5. Package: nothing this change adds is listed in `package.json` `files`.
6. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/cli-surface-snapshot/spec.md`.
