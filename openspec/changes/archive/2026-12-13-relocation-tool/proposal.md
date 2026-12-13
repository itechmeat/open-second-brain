# Proposal

## Why

`docs/module-conventions.md` defines how a source file of Open Second Brain is relocated (rules R1 to R5): the file moves and leaves a re-export file of an exact form, the shim; references that are not imports are updated in the same step; importers are rewritten in a second step; the shim is removed in a third. Done by hand this is slow and easy to get wrong: a specifier that no longer resolves, a shim that differs from the exact form by one character, a mock path left behind, two parallel relocations that edit the same file. The coming structural work relocates several hundred files, so the procedure is carried out by a program whose result can be checked.

## What Changes

1. A script, `scripts/relocate.ts`, with helpers under `scripts/relocation/`, that takes a move plan (a JSON file listing old and new paths and the condition of shim removal) and performs one of the three steps of rule R3: `move`, `rewrite` or `remove`.
2. The script refuses, before it changes anything, a plan that names a file the shim procedure does not cover (a door, an entry file, a file with path-sensitive behaviour, an unrelated shim, a test file), a plan that is inconsistent with the tree, and a plan that overlaps another plan given to it. Every refusal names the move and a fixed reason code.
3. Read-only `check` previews the move and projects rewrite importers from the graph. Every step is idempotent, completes a run that was interrupted, and has a dry run that reports the same changes and writes nothing.
4. Tests on fixture trees for every step and every refusal, and a dry run on the real tree that is proven to change nothing.

No file under `src/` changes and no file is relocated by this change. No version bump and no `CHANGELOG.md` entry: the change adds a development tool, and nothing a user can observe.

## Capabilities

### New Capabilities

- `relocation-tool`: the program that performs the relocation procedure of the module conventions on a move plan, in three separate steps, and refuses what the procedure excludes.

## Impact

1. Scripts: `scripts/relocate.ts` and `scripts/relocation/*.ts` (new). Tests: `tests/scripts/relocation-*.test.ts` and `tests/helpers/relocation-tree.ts` (new).
2. Shared files: `CLAUDE.md` gains one paragraph in the section "Module conventions" (design Decision 9 says how a parallel edit is reconciled). No change to `package.json`, `.github/workflows/ci.yml` or `.githooks/pre-commit`. The timing files change only under the rule of design Decision 9.
3. Reuse: the import graph of `scripts/boundaries/` is read through its exported functions and is not changed.
4. Package: nothing this change adds is listed in `package.json` `files`.
5. The pull request carries `relocation-tool`, `verification-toolchain` and `store-compat-baseline`, each with its archive and spec, including `openspec/specs/relocation-tool/spec.md`. Their `CLAUDE.md` edits belong to “Module conventions”, “Verification” and “Stored data baseline” respectively. The optional Windows timing update shares `.github/windows-test-timings.json`.
