# Brainstorm

## Problem

Carry out rules R1 to R5 of `docs/module-conventions.md` by a program: step one moves a file, leaves the exact shim and updates the references that are not imports; step two rewrites the importers; step three removes the shim. The program must refuse what the procedure excludes, must be safe to run twice, and must let two relocations that run in parallel find out that they collide before either is merged.

## Related work

1. `scripts/boundaries/` (the import graph and its report) already parses every source file with the TypeScript compiler API, resolves specifiers exactly as written, and lists the import edges from `src/` and from the importer roots `hooks`, `plugins`, `scripts` and `tests`. The relocation tool needs the same facts and reuses them.
2. `tests/helpers/boundaries-tree.ts` writes a fixture tree from strings into a temporary directory. Fixture sources hold broken imports on purpose, so they are never checked-in `.ts` files.
3. No change in flight under `openspec/changes/` moves files or writes shims. The planned boundary gate recognises shims and records baseline entries; it reads the same exact form of rule R2 and is a separate change.
4. `scripts/pack-manifest.ts --write` regenerates `package-files.txt`, `bun run catalog:build` regenerates the feature catalogue index and `bun run sync-plugin-mirrors` regenerates the Codex plugin copies.

## Doubts

1. What a "reference that is not an import" is, precisely enough for a program. Two forms can be decided: the path of the file relative to the repository root written as text, and the first argument of `mock.module` in a test, which is relative to the test file.
2. Which files are entry files. `import.meta.main` and a mention in `package.json` or under `bin/` can be seen. A file started through a path that is built from segments at run time cannot; `src/cli/deps-bootstrap.ts` also loads `src/cli/stdout-guard.ts` this way.
3. Whether history is rewritten. Dated design notes and the changelog name paths that were true when written.
4. What "overlap" means for two plans. Two plans with different files can still edit the same document, catalogue file or importer.
5. Where an importer outside a declared module is pointed in step two: at the door or at the new inner path. Rule B1 says an import rewritten from a shim to its target is the same edge, so the inner path is always legal; the door is right only when it exports every name the import uses.
6. Generated files. Editing them by text would be undone by the next regeneration, and `package-files.txt` must list the shim and the new file, which no text replacement gives.
7. Windows: path separators in a plan, letter case on a file system that ignores it, line endings of a rewritten file.
8. A step interrupted half way: the new file is written and the old one is not yet a shim.

## Approaches considered

1. **A codemod framework as a dependency.** A new dependency for three small transformations, and its own resolution rules beside the ones of the import graph. Rejected.
2. **Text replacement of the old path everywhere.** Cannot adjust the relative specifiers of the moved file and would touch imports in step one, which rule R3 forbids. Rejected as the only mechanism; kept for root-relative mentions in documents and data files.
3. **A script on the existing import graph, one command per step of rule R3, a JSON plan, edits by source position.** Chosen.
4. **One command that performs all three steps.** Rule R3 makes them three pull requests; one command would invite mixing them. Rejected.
5. **Editing `module.json` files and the baseline too.** Neither exists yet, and their re-keying belongs to the gate that owns them. The tool lists the declarations that name a plan path and edits none.

## Decision

A script with the commands `move`, `rewrite`, `remove` and `check`, reading a JSON move plan and, optionally, other plans to compare with. It builds the import graph with the existing functions, validates the whole plan before any write, edits files at the positions the parser reports, and prints a report of what it changed. Reason codes of refusals are fixed. History and generated files are never edited: the report names the regeneration commands that are due.

## Rejected

1. Moving test files with their source: rule L5 keeps tests where they are.
2. Relocating doors, entry files and files with path-sensitive behaviour with a shim: rule R1 excludes the first two, and a file that computes paths from its own location needs a hand-made adjustment that a program cannot prove right.
3. Running `git mv`: the tool works on the file system so that it runs on a fixture tree without a repository; the resulting tree is the same.
4. A `package.json` script and a CI step: the tool is run by hand on a plan, and its tests run with the suite.
5. A `CHANGELOG.md` entry: nothing a user can observe changes.
