# Proposal

## Why

The coming structural work relocates and splits the storage code of Open Second Brain without changing what it does. Nothing today can prove that: no test compares the files a store holds with a recorded state, the only data written by an earlier release is one vault of the last release before the store existed, and most of what the plugin manifests, the hook definitions and the skills declare to a host is compared with nothing. A relocation that changes one byte of a shard, stops reading what an earlier release wrote, or drops a field of a manifest would pass every gate.

## What Changes

1. **Golden store.** A recorded file, `tests/contract/snapshots/store-golden.txt`, holds every file of a store and of its view folder as a fixed scenario writes them, byte for byte apart from generated ids and the digests that follow them. A script renders it and a test compares it. The scenario and the three replacements are in `design.md` Decision 3.
2. **Stores written by released versions.** Four files under `tests/fixtures/released-stores/`, each the vault that one released version wrote, built once by a script that runs that release from its tag. One test per release opens the vault with the current code, lets the start-up repairs run, reads the content back and proves that no byte an earlier release wrote was changed (Decisions 4 and 5).
3. **Plugin surface.** A recorded file, `tests/contract/snapshots/plugin-surface.txt`, holds the parts of the plugin manifests, the hook definitions, the skill headers and the curated tool list of one plugin that no existing check compares with a recorded state (Decision 6).
4. **One text format for a file tree** (Decision 2), shared by parts 1 and 2, so that a store is checked in as one text file and not as a directory.
5. One section in `CLAUDE.md` that names the three update commands.

No file under `src/` changes and no behaviour of the product changes. No version bump and no `CHANGELOG.md` entry: the change adds tests, fixtures and scripts for development, and nothing a user can observe.

## Capabilities

### New Capabilities

- `store-compat-baseline`: the proof, on every pull request, that the files the product writes to a store and its view folder are unchanged, that stores written by released versions still open and read, and that the recorded plugin surface is unchanged.

## Impact

1. Scripts (new, not packed): `scripts/store-golden.ts`, `scripts/released-store-fixture.ts`, `scripts/plugin-surface.ts`.
2. Tests and fixtures (new): the files listed in `design.md` Decision 1.
3. Shared files: `CLAUDE.md` gains one section (Decision 7). No change to `package.json`, `.github/workflows/ci.yml`, `.githooks/pre-commit` or `package-files.txt`. `.github/windows-test-timings.json` changes only under the condition of Decision 8.
4. A later pull request that changes a byte of what the scenario writes, a recorded manifest field, a hook definition or a skill header runs the matching update command and commits the changed recorded file, so the change is visible in its diff.
5. Package: nothing this change adds is listed in `package.json` `files`.
6. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/store-compat-baseline/spec.md`.
