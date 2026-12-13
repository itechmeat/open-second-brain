# Brainstorm

## Problem

The source tree has no written rule for what a module is, what it may import, how it receives the vault and store it works on, or how a file is relocated without breaking importers. Later changes (a module catalogue, an automated boundary check, relocations) need one short document they can cite by rule id. It must be the minimum that binds, not a description of an ideal tree.

## Related work

No change in flight under `openspec/changes/` concerns module boundaries. Two existing mechanisms are precedents: the link ratchet (`scripts/link-ratchet.ts`, a checked-in count that may only shrink) and the feature catalogue (`docs/catalog/`, a hand-edited declaration checked against the code in CI). Neither looks at imports.

## Doubts

1. Whether a rule that binds "all new code under `src/core`" is decidable while code that only runs on the user's machine lives there too.
2. Whether a separate file for types is needed beside the door, given that type-only imports are erased at compile time.
3. Whether a declared module may import code that is not declared yet, and how a relocation shim inside a declared module relates to its declared dependencies.
4. Whether forty to fifty rules are a minimum, and which of them a program can check.
5. Whether a relocation keeps file history, and which references to a path are not imports.

## Approaches considered

1. **A central registry file** listing every module, its door and its dependencies. One place to read, but every module change edits the same file, and it repeats what paths already say.
2. **A declaration beside the code**, `module.json` next to `index.ts`, holding only what the path cannot say (layer, tier, allowed dependencies). Conflicts stay local to a module. The file is published with `src/`, which is harmless at a few lines per module.
3. **Two public files per module**, a door and a `types.ts` importable for types. It adds a second entry with its own edge cases and gives nothing: with `verbatimModuleSyntax`, `import type` from the door loads no runtime code, and type cycles are excluded by the acyclic dependency graph anyway.
4. **A new top directory `src/host/`** so that `src/core` is portable by path. Clean, but it is a relocation of its own and does not belong in a documentation change.
5. **Layer rules as strict "below only"** against same-layer imports that are listed and acyclic. Features depend on each other in practice; a strict rule would force artificial layers.
6. **Free declaration order** against bottom-up declaration. Free order needs a second notion of "allowed but undeclared" dependency; bottom-up with listed exceptions needs none and makes the remaining work visible.

## Decision

A single document, `docs/module-conventions.md`, with thirty-one numbered rules in nine groups, each marked as checked statically or enforced by review and tests, and unnumbered guidance for everything a program or a test cannot decide. Existing breaches are tolerated through one mechanism, a recorded baseline that only shrinks; a new breach is forbidden. A module is a directory; its door is `index.ts` with named re-exports only; its declaration is a `module.json` beside the door; declaration is bottom-up except for temporary imports of undeclared files, which are listed exceptions; portable modules take explicit context and keep state in handles with an explicit close; five layers with a direction table and the same directions by top directory for undeclared code; three tiers, the third as a placeholder; relocation in three steps with a shape-recognised shim.

## Rejected

1. A central registry file: a shared file every module change edits.
2. `types.ts` as a second entry: no capability gained, more edge cases.
3. `src/host/` now: a relocation, out of scope for a document.
4. Binding every rule on all code from the start: most of the tree would be in breach on day one and the rules would be ignored.
5. A numbered rule for each piece of guidance: a rule nobody can check weakens the ones that can be checked.
6. Judging an import of a shim by the shim's target: the first step of a relocation would then break declarations that were valid before it.
7. Letting a door forward exports of other modules or packages: the contract of a module would then include code it does not own.
8. Formal protocol verification spelled out for tier 2 now: no tier 2 module exists yet to test the wording against.
9. A changelog entry: nothing a user can observe changes.
