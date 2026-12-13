# Proposal

## Why

`docs/module-conventions.md` defines import edges, units and the rules that bind every change, and it says that the Static rules are applied by hand until a program checks them. No program reads the import graph of `src/` today: the one existing check, `tests/core/architecture/import-cycles.test.ts`, matches static import statements with regular expressions and answers a single question. The work on boundaries needs one parser-based extractor whose output every later check (the ratchet gate, the declared-module rules, the cycle report) can build on, and a report that shows where the tree stands.

## What Changes

1. A new script, `scripts/module-boundaries.ts`, with one form in this change: `--report` (text) and `--report --json`. It takes an inventory of every file under `src/`, reads every source file with the TypeScript parser, builds the import edges exactly as the conventions define them, maps files to units by path, reads the importers outside `src/` (tests, hooks, scripts, plugins) as participants without a unit, finds cycles, direction faults and the counted uses of process state and child processes, and prints the progress numbers.
2. Helper files under `scripts/boundaries/`, one concern per file, so that later changes add files instead of editing a shared one.
3. A package script, `boundaries:report`.
4. Tests under `tests/scripts/` and one test helper under `tests/helpers/`.

Not a gate. A finding (a cycle, a direction fault, a counted use) never fails anything. An extraction error (a relative import that resolves to nothing, a file directly in `src/`) makes the report command exit with code 1, because its numbers are then incomplete, but no test, CI step or hook depends on the real tree being free of one. No file under `src/` changes. No behaviour of the product changes. No version bump and no `CHANGELOG.md` entry: the script is a development tool and changes nothing a user can observe.

## Capabilities

### New Capabilities

- `module-boundaries`: the program that reads the import graph of `src/` and reports and, in later changes, enforces the Static rules of the module conventions. This change adds the extraction and the report.

## Impact

1. Scripts: `scripts/module-boundaries.ts` (new), `scripts/boundaries/` (new, twelve files).
2. Tests: five new files under `tests/scripts/`, one new helper `tests/helpers/boundaries-tree.ts`.
3. Shared files: `package.json` (one line in `scripts`). No change to `.github/workflows/ci.yml`, `.githooks/pre-commit`, `CLAUDE.md`, `docs/` or any manifest. `.github/windows-test-timings.json` changes only if the Windows shards measure one of the five new test files above five seconds (design Decision 13).
4. Dependencies: none added. `typescript` is already a development dependency and is imported by the script and by existing tests.
5. Package: nothing under `scripts/boundaries/` or the new script is listed in `package.json` `files`, so the packed package does not change.
6. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/module-boundaries/spec.md`.
