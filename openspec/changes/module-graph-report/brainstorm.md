# Brainstorm

## Problem

The module conventions are binding, but nothing measures the tree against them. The first step is a faithful reading of the import graph: the five forms of an import edge, their kinds, the unit of every file, cycles, direction faults and the counted uses of process state and child processes. It must be exact enough that a baseline can later be recorded from it and only shrink, fast enough to run on every pull request, and honest about which parts later changes reuse and which they extend.

## Related work

1. `tests/core/architecture/import-cycles.test.ts` asserts that `src/` has no cycle over static import statements. It uses regular expressions, counts `import type` as an edge and leaves out dynamic imports and `import("x").T`. It stays as it is.
2. `scripts/link-ratchet.ts` is the precedent for a script with a run function that takes a root and output sinks, so that tests call it in process.
3. `scripts/feature-catalog.ts` is the precedent for a check over the tree with a build form and a check form. It does not look at imports.
4. No change in flight under `openspec/changes/` reads imports.

## Doubts

1. Whether a regular expression is enough. It is not: it misses `import("x").T`, reads specifiers inside strings and comments, and cannot tell an inline `type` modifier from a whole-statement `import type`.
2. Whether to use the type checker. Not for resolution: specifiers are relative with the `.ts` extension. For the counted uses a checker would be exact, but it costs several times the run time; a binding lookup inside one file closes the holes that matter for a shrinking count (a shadowed local, an import under another name), and what stays open is marked per file.
3. What an edge is when one file imports another twice, once for types and once for values. The conventions define an edge as a pair of an importing file and a target, so one pair carries a set of kinds. A source file and a package whose name is spelled like its path are different targets.
4. Whether cycles are counted over all edges or over run-time edges. Both matter and they differ widely in this tree, so the report gives three edge sets.
5. Whether a count per file is the right record for every breach. It is not for a breach that is an import edge: replacing one forbidden target by another keeps the count. Rule B1 names edges by target and everything else by number, and the records follow that.
6. Whether TypeScript files are the whole tree. They are not: rule L4 speaks of files of any kind, and a unit whose root holds only a `module.json` is a unit. The inventory is of all files.
7. Whether tests belong to the graph. Rule B1 records the edges from tests to the inner files of a module, so they do, as importers without a unit that enter no figure of the source tree.
8. Whether fixture sources may live as `.ts` files under `tests/fixtures/`. They may not: `tsconfig.json` includes `tests/**/*.ts`, and fixtures with broken imports or forbidden forms would fail the type check and the lint.
9. Whether the report may fail the build. Its command exits with code 1 on an extraction error, because then its numbers are wrong; no test depends on the real tree being free of one, and a finding is never a failure.

## Approaches considered

1. **One script file.** Simple to start, but four later changes would edit the same file side by side.
2. **A script entry plus one helper file per concern** under `scripts/boundaries/`. Later changes add a file and one line in the entry. Chosen.
3. **A test instead of a script.** A test can hold the tree to a number, but a report is read by people and by later tools; the suite would also pay the parse on every run of that file. The script is tested; the real tree is read once, by one group of one test file, for self-consistency only.
4. **Extending the existing cycle test.** It answers one question with its own edge definition and carries its own reasoning. Rewriting it is a behaviour change of a gate and does not belong in a change that adds a report.
5. **A dependency rule tool from the registry.** None knows the units, the five edge forms or the baseline of the conventions, and each adds a development dependency. Rejected.
6. **Recording the first baseline now.** The baseline needs a file format of its own, the gate that reads it, and a decision on which undeclared code under `src/core` is host code, which must be settled before C2 and C3 are recorded so that nothing is grandfathered by mistake. Y2 by itself needs no data of the module catalogue. Left to the gate change, with the stages written down in the design.
7. **A data model promised stable for every later change.** Tried and withdrawn where it was a guess: the door and shim checks need facts and a previous tree this change does not have. The design fixes what is certain (edge identity, rule ids, the two record shapes, the policy input, a visit callback for later facts) and names which later change extends what.

## Decision

A parser-based extractor in small files under `scripts/boundaries/` with one entry, `scripts/module-boundaries.ts --report`. It holds an inventory of all files under `src/`, the parsed source files with their facts, import edges with a target identity that keeps source and external targets apart, importers outside `src/` in a collection of their own, units named by their path relative to `src/`, and breach records in the two shapes of a baseline entry of rule B1. Uses are counted with a binding lookup inside the file. The report prints numbers; only an extraction error changes the exit code of the command. Tests build small trees in a temporary directory from strings; two of them are compared with complete literal reports; one group reads the real tree once and holds the program to consistency with itself. Unit cycles are computed without the two flat roots by default and reported a second time with them, because a flat root is a hub of several hundred unrelated files and would otherwise tie almost every unit into one cycle.

## Rejected

1. Regular expressions: cannot tell the kinds apart and read text that is not code.
2. The type checker: too slow for every pull request; the remaining imprecision is marked instead.
3. Checked-in `.ts` fixtures: they would be type-checked and linted.
4. A gate in this change: the baseline, its format and the host decision come with the ratchet.
5. Replacing `tests/core/architecture/import-cycles.test.ts`: a separate decision with its own risk.
6. A `CLAUDE.md` edit now: the existing section "Module conventions" is updated when the gate exists, which keeps that shared file out of this change.
7. A `CHANGELOG.md` entry: nothing a user can observe changes.
8. Real-tree assertions on error-free extraction in the suite: they would turn the report into a gate.
