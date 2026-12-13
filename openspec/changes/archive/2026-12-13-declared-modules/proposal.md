# Proposal

## Why

`docs/module-conventions.md` binds a declared module, a unit whose root holds a `module.json`, by every rule: the door, the declaration, the layers, the external targets it must not reach, and the shims a relocation leaves behind. The boundaries program does not read a `module.json` today; it only knows whether one exists. The first module cannot be declared until a program holds a declaration to those rules, because a declaration that nothing checks decays with the next import.

## What Changes

1. The gate `bun run boundaries:check` reads every placed `module.json` and enforces, for declared modules, rules M1 to M3, D1 to D4, Y1 and Y3, and the agreement of each declaration with its row of `docs/module-catalogue.json`. Rule D5 is a Review rule; the gate serves it by recording the test edges it tolerates.
2. Relocation shims: the gate recognises a shim by its first line, holds it to the exact form of rule R2, applies the exemptions of that rule, and enforces rule R4.
3. Two more recording moments of rule B1: when a module is declared, the import edges from code outside declared modules to its inner files (rule D1); when a shim is created, the import edges that point at it (rule R4). Each is recorded once, by `bun run boundaries:update`, and marked by a line in `boundaries/recorded.txt`.
4. A `modules` key in the report.
5. One paragraph in the section "Module conventions" of `CLAUDE.md`.

Everything is proved on trees the tests write. No module of the real tree is declared in this pull request, and the gate gives the same verdict on the real tree as before this change.

This change is the second of three in one pull request. How the three share files, types and the order of work is stated once, in the design of `boundaries-gate`, section "One pull request, three changes"; this change refers to it.

No file under `src/` changes and no behaviour of the product changes. No version bump, no release heading and no line under the unreleased heading of `CHANGELOG.md`.

## Capabilities

### New Capabilities

- `declared-modules`: the enforcement of the conventions for declared modules and relocation shims by the boundaries gate.

### Modified Capabilities

- `module-boundaries` — Keep discovery path based and read placed declarations for enforcement.

## Impact

1. Scripts: new files under `scripts/boundaries/`; the gate, the update and the report register the new rules.
2. Tracked data: no file changes on the real tree. `boundaries/recorded.txt` gains the line kinds `module` and `shim`, and `boundaries/baseline/` the rules D1 and R4, for later pull requests.
3. Tests: new files `tests/scripts/boundaries-*.test.ts`.
4. Shared files: `CLAUDE.md` only (design Decision 12). No change to `package.json`, `.github/workflows/ci.yml` or `.githooks/pre-commit`.
5. Every later pull request that declares a module or leaves a shim is checked by the gate from its first commit.
6. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/declared-modules/spec.md` and updates `openspec/specs/module-boundaries/spec.md`.
