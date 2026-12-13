# Proposal

## Why

The module conventions of Open Second Brain say what a module is and state that "which module is planned for which layer is in the module catalogue, a separate document". That document does not exist. Without it nobody can say which directories will become which modules, which of two planned modules that import each other is the lower one, which modules owe the heaviest verification, or where the work pays off first. The boundary check that follows needs the same answers as data.

## What Changes

1. A new tracked document, `docs/module-catalogue.md`: every planned module with its layer, tier, the existing units and flat-root groups that feed it, and the modules it may depend on; the direction chosen for each pair of planned modules that import each other today (two directories that feed one planned module are joined, and the join is argued as a hypothesis); how a portable module is given configuration, paths and effects of the host; the list of tier 2 modules with the criterion; and the ranking of modules by change frequency, read as an order of priority.
2. A new tracked data file, `docs/module-catalogue.json`: the same module list in a form a program reads (name, layer, tier, hypothesis mark, units, flat-root groups, dependencies and intended dependencies, in the planned order). It is the only record of which flat-root files feed a module.
3. `docs/README.md` lists the document under "Contribute", and `docs/module-conventions.md` links to it where it names the catalogue.

No source file, test, script, workflow or manifest changes. No behaviour changes. No version bump and no `CHANGELOG.md` entry: the documents are for contributors and change nothing a user can observe.

## Capabilities

### New Capabilities

- `module-catalogue`: the tracked plan of which modules the source tree is divided into, their layers, tiers and dependency directions, and the measure that orders the work.

## Impact

1. Docs, the four deliverables: `docs/module-catalogue.md` (new), `docs/module-catalogue.json` (new), `docs/README.md`, `docs/module-conventions.md`. Beside them the change touches only its own bookkeeping under `openspec/`: ticked tasks, the review record, and, when it is archived, the archive and `openspec/specs/module-catalogue/`.
2. Code: none. No `module.json` is created and no directory is declared.
3. Tests: none added. `tests/docs/table-columns.test.ts` reads every Markdown file directly under `docs/`, so the tables of the new document must be well formed. `bun run fmt:check` covers the data file.
4. Risks: a plan read as a description of today. The document opens with its status and separates what is planned from what is estimated. A second risk is a plan that is wrong in detail: every module the imports do not settle is marked as a hypothesis with a test and its consequence, the numbers are named as estimates and carry their date and command, and the authority rule of the conventions applies (once a module is declared, its `module.json` is what is enforced and the catalogue entry is brought to agree).
5. Not in this change: a planned module for a flat-root file that no named group claims, any door or `module.json`, any relocation, the boundary check and its baseline, the list of imports to cut for each cycle.
