# Proposal

## Why

`docs/module-conventions.md` binds every change by rule B1: a breach of a Static rule is tolerated only while the baseline records it, and the baseline only shrinks. The program `scripts/module-boundaries.ts` already reads the import graph of `src/` and produces the breach records, but it only reports. No baseline exists, so today nothing stops a change from adding a file to a flat root, an import from `src/core` into an entry unit, a `require()`, an `export *` or a read of process state in portable code. The structural work that follows moves hundreds of files in parallel pull requests and needs that stop to be a program, not a reading of the diff.

## What Changes

1. The baseline of rule B1 as tracked data: one file per unit under `boundaries/baseline/`, one entry per line, and `boundaries/recorded.txt`, the record of which rules have had their first recording.
2. Two new forms of `scripts/module-boundaries.ts`: `--check`, the gate, and `--update`, which rewrites the baseline so that it only loses entries. Both take `--base <git ref>`; with it the gate also rejects growth after recording, allowing one-to-one successors.
3. The rules enforced on all code from now on: Y2, L1 (the excluded loading forms), L4, L5, D2, C2 and C3. For C2 and C3 the code under `src/core` that is host code is read from `docs/module-catalogue.json`.
4. The first baseline, made once in this pull request from the tree as it is.
5. One step in the `validate-static` job of `.github/workflows/ci.yml`, one block in `.githooks/pre-commit`, two lines in `package.json` `scripts`, and the rewritten section "Module conventions" of `CLAUDE.md`.
6. A `baseline` key and a `policy` key in the report, and the report computed with the host paths of the catalogue.

This change is the first of three that share one pull request; `design.md` "One pull request, three changes" states once how they share files, types and the order of work. The two others are `declared-modules` and `cycle-report`.

No file under `src/` changes and no behaviour of the product changes. No version bump, no release heading and no line under the unreleased heading of `CHANGELOG.md`: the change adds development tooling and nothing a user can observe.

## Capabilities

### New Capabilities

- `boundaries-gate`: the baseline of tolerated breaches, the gate that fails on a breach the baseline does not record and on a baseline that is stale or has grown, and the update that only removes.

### Modified Capabilities

- `module-boundaries` — Scope the exit rules to the report, allow catalogue errors and version the JSON schema as the report evolves.

## Impact

1. Scripts: `scripts/module-boundaries.ts` and `scripts/boundaries/` (new files and edits).
2. Tracked data: `boundaries/recorded.txt` and `boundaries/baseline/` (new). Nothing under `boundaries/` is listed in `package.json` `files`, so the npm package does not ship it.
3. Tests: new files `tests/scripts/boundaries-*.test.ts`; `tests/scripts/boundaries-report.test.ts` changes for the new report keys.
4. Shared files: `package.json`, `.github/workflows/ci.yml`, `.githooks/pre-commit` and `CLAUDE.md`, each as `design.md` Decision 9 states, with the way a parallel pull request is reconciled.
5. Every later pull request: a new breach of an enforced rule fails `validate`; a pull request that removes a breach runs `bun run boundaries:update` and commits the smaller baseline.
6. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/boundaries-gate/spec.md` and updates `openspec/specs/module-boundaries/spec.md`.
