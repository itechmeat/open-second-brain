# Proposal

## Why

The import graph of `src/` holds cycles: among the planned modules of `docs/module-catalogue.json` nearly all form one, and at file level two groups of files import each other at run time. Y3 forbids cycles among declarations. M2 allows individual declarations with exact temporary exceptions for dependencies that remain undeclared. The work of cutting the cycles needs its scope as data: which imports, exactly, are to go. The boundaries program computes the membership of every cycle but prints only sizes, and proposes nothing.

## What Changes

1. A form `--cycles` of `scripts/module-boundaries.ts`, with `--json`, that prints the members of every cycle (files, units, planned modules) and the import edges it proposes to cut.
2. A tracked cut list, `boundaries/cycle-cuts.jsonl`: one resolved file edge per line. It is made once, by `bun run boundaries:update`, from the proposals of the tree as it is.
3. The gate `bun run boundaries:check` verifies the list against the tree: an entry that is no longer a proposal, the edge that no longer exists included, fails as stale, and with a recorded base the gate rejects a missing `cuts` line or an added entry without an eligible predecessor. The list only shrinks.
4. A `cuts` key in the report, one line in `package.json` `scripts`, one paragraph in `CLAUDE.md`.

A proposal is decided per edge from two facts that do not depend on how cycles are found: the planned order of the catalogue and the kinds of the edge. Inside run-time file cycles only dynamic edges without a value kind qualify at file level.

This change is the third of three in one pull request. How the three share files, types and the order of work is stated once, in the design of `boundaries-gate`, section "One pull request, three changes". This change ends with the push of the branch and the pull request.

No file under `src/` changes and no behaviour of the product changes. No version bump, no release heading and no line under the unreleased heading of `CHANGELOG.md`.

## Capabilities

### New Capabilities

- `cycle-report`: the report of the cycles of the source tree with the import edges proposed for cutting, and the tracked list of those edges that the gate holds to the tree.

## Impact

1. Scripts: `scripts/module-boundaries.ts` and new files under `scripts/boundaries/`.
2. Tracked data: `boundaries/cycle-cuts.jsonl` (new) and one more line in `boundaries/recorded.txt`.
3. Tests: new files `tests/scripts/boundaries-*.test.ts`.
4. Shared files: `package.json` and `CLAUDE.md` (design Decision 7); the timing files only under the condition of the last section of `tasks.md`.
5. A later pull request that removes a listed import runs `bun run boundaries:update` and commits the shorter list. A new import inside a cycle is reported and not gated.
6. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/cycle-report/spec.md`.
