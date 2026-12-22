# Design

## Context

The catalogue gives the storage row's former flat-root file `init-store.ts` to `core/upkeep`, because the file coordinates the identity, view writer and dream owner claims of a new store. The combined relocation then placed it under the root of that row. The change that prepares the door of upkeep measured the importers and found none in upkeep.

## Decisions

### Decision 1. The destination rule for this file changes

The specification of the source layout lets a later plan move a file the combined relocation already moved only when the design states the change of the destination rule. The rule changes here for one file: `init-store.ts` belongs to `core/install`, not to `core/upkeep`. Reasons:

1. Its product importers are the install step and the command line. Upkeep never creates a store.
2. It reads the device, the agent and the vault from the configuration of the machine. `core/install` is a host module and may do that.
3. It cannot go lower, to storage or to the runtime, because it claims the roles of the dream and of the view, which are domain modules.

`payload-inventory.ts`, the other file the same correction gave to upkeep, stays: it does the work of upkeep.

### Decision 2. A direct relocation, no forwarding file

The move follows the procedure of rule R3: one plan, every importer rewritten in the same pull request, no shim. No condition of a stated exception applies, since all importers are in the repository. The one `manual` entry of the plan is `tests/core/architecture/dependency-direction.test.ts`, which names the file relative to `src/` and names its planned owner; its rows follow the move and none is added.

### Decision 3. The catalogue follows the scan

The list of modules `core/install` may depend on is measured for an undeclared row. With the move it gains `core/dream` and `core/view`, whose claims the file makes, and loses `core/upkeep`, which nothing else in install imports. The row of `core/upkeep` keeps its list.

## Risks

- An open change that edits the file at its old path meets a rename. The text of the file is unchanged, so a merge carries such an edit to the new path; an import added there is checked by the type check.
- An open change that adds an importer of the old path is not a text conflict. The type check fails on it, because no file is left at the old path.
