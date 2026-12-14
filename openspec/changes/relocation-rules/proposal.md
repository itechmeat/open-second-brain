# Proposal

## Why

The module conventions of Open Second Brain relocate a file in three steps: a move that leaves a forwarding shim, a rewrite of the importers, and a later removal of the shim. Phase 4 of the modularity programme claims about 572 source files into their planned roots. Under the three steps each of those files would be touched once per step and once more per module that imports it, every shim would add recorded edges that keep modules from graduating, and the module changes of the phase would repeat one another's importer edits. The phase is therefore split by kind of work: one mechanical relocation of every file, then the substantive module changes. That needs rules that let a file move once to its final place with no shim, a program that can carry out and prove such a move for hundreds of files, a template for the substantive changes that no longer plans relocations or sizes its parts, and a verification job whose time budget can hold the protocols the phase adds.

## What Changes

- Amend `docs/module-conventions.md`. Direct relocation becomes the procedure of R3: one validated mapping of any number of moves, every importer rewritten to the final path in the same pull request, the old paths gone, no shim created. R1 lists the edits such a pull request may hold and keeps its ban on behaviour changes; no rule limits the number of files. The three steps with a shim stay for exactly three cases: the shims that exist today, a shim of a change that was already open and names it, and a stated exception. B1, D5, D6 and R5 say what a move without a shim means for a tolerance, a test, a load set and a reference that is not an import.
- Replace the twelve steps of `docs/module-graduation.md` with two templates: the mechanical wave (eight steps) and the substantive batch (ten steps), the module release template of phase 4. The size target of 70 to 90 changed files and the overflow rule are removed. A pull request is cut by kind of work: one reviewable dependency transition or protocol boundary, with its own acceptance.
- Extend `scripts/relocate.ts` with three commands. `derive` computes a move plan from a rules file and the module catalogue on the tree it runs on. `direct` applies a plan without shims: moved files, packaged resources, importers under `src/`, `tests/`, `scripts/`, `hooks/` and `plugins/`, literal `require()` calls, mock paths and the other references of R5. `verify` proves, against a base revision, that every changed file is explained by the plan. The existing commands keep their behaviour.
- Let `bun run boundaries:update` and `bun run boundaries:check` take a move plan, so that a tolerance follows a moved file only through its mapped predecessor. The comparison of `bun run boundaries:measure` already takes a shim plan; it learns the direct plan and gains an exact mode that compares a relocation by equality of mapped load sets.
- Record the warm time of the model checks on a developer machine and on a CI run, and, when the expected sum over the protocols of the phase exceeds the budget of one job, restructure the `verification` job of `.github/workflows/ci.yml` into one leg per protocol folder with an aggregate result under the same name, and restate rule 13 of `docs/verification.md` per leg. This is a contract change under rule 7 of that page, stated as such.
- Restate the relocation paragraph of `CLAUDE.md`, and add the tests of the new commands and of the two pages.

No product behaviour changes. No file under `src/` is touched in this change.

## Capabilities

### Modified Capabilities

- `modularity-conventions`: the relocation requirement describes direct relocation as the procedure and confines the shim procedure; new requirements cover mapped tolerances, exact load equality for a relocation and the wider reference set.
- `module-graduation`: the template requirement names the two templates and drops the size of a part; a new requirement binds a relocation comparison to exact mapped equality.
- `relocation-tool`: the command set gains `derive`, `direct` and `verify`, with the plan format, the refusals and the equivalence report.
- `verification-toolchain`: the job checks each protocol in a leg of its own, and the budget binds each leg.

## Impact

`docs/module-conventions.md`, `docs/module-graduation.md`, `docs/verification.md`, `CLAUDE.md`, `scripts/relocate.ts`, `scripts/relocation/`, `scripts/boundaries/` (succession by plan, the exact comparison), `scripts/module-boundaries.ts`, `.github/workflows/ci.yml`, the tests under `tests/scripts/` and `tests/verification/`, and the four specifications above. Nothing under `src/` changes, so the package, the command and tool surfaces, stored bytes and supported upgrades are untouched. No version change, release heading or changelog entry is due. The change depends on no other open change and can merge before the foundation work of the phase is complete.
