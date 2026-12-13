# Brainstorm

## Problem

After the serving and migration relocations, remove the remaining dependencies that prevent the entry units, storage and diagnostics of Open Second Brain from acquiring enforceable boundaries. Preserve the results of every existing operation, including operations that run without a vault and operations that refuse a write.

## Related work

1. `docs/module-conventions.md` defines an import edge, the layers, the baseline, the door of a module and the life of a shim.
2. `docs/module-catalogue.md` and `docs/module-catalogue.json` assign existing code to planned modules. The hypotheses for storage, migration, diagnostics and serving describe the separations this change needs.
3. The import graph report already distinguishes a resolved pair of files from the statements that create it. The boundary gate and the cycle report provide the lasting records of the cuts.
4. The CLI and MCP snapshots cover the exposed surfaces. The start-up smoke test covers loading and assembly. The store fixtures and upgrade tests cover the persisted representation. None alone proves which code decides whether to write or which checks run.
5. The in-process CLI and MCP harness makes repeated assembly and independent temporary stores observable in one process.

## Doubts

1. Does a file that imports several features count once or once per target? The distinction changes the size of the storage cut.
2. Can a command still start an MCP server if neither entry imports the other? A registration that nobody supplies would pass the import check and fail at first use.
3. Which parts of a fold are the interpretation of a stored record, and which are the policy of the feature that wrote it?
4. Can the absence of a registration ever mean that a write is allowed? A missed requirement check would be a data compatibility fault even with identical record encoding.
5. Does a consumer of a diagnostic result need the checker, its report type, a shared fact or an operation on demand?
6. How can a pass preserve the distinction between a check whose failure is tolerated and a check whose failure makes the result unusable?

## Approaches considered

### Declare the current directories and list exceptions

Declarations would expose the present dependencies immediately. Exceptions cannot waive the direction of an entry import, permit a forbidden layer or close a cycle. The storage and doctor rows also contain files from several units. A declaration before the cuts would describe the wrong boundary.

### Move the common code into a lower directory

This works for facts such as the format of a shared socket key, a record discriminator and the structure of a transport message. Moving a server that constructs its tool table, a report that queries search or a check that reads the installation would take its higher dependencies along.

### Register every dependency

A registry can invert a dependency whose behaviour varies by operation. Applying it to a constant, a pure decoder or a path would make a simple fact depend on assembly. A mutable registry in portable code would also make the result depend on which store was opened first.

### Separate facts, decisions and assembly

A lower module owns the facts necessary to interpret what it already owns. A higher operation supplies a feature decision, assembles a report or registers checks. Composition supplies the host inputs and the operations that know the entry protocol. The resolved graph proves the direction and behaviour tests prove that the operation is still supplied.

## Decision

Use the last approach. Keep a single owner for each fact, make required decisions explicit and preserve the order of effects. Measure both the physical storage unit and the planned storage module. Count imports of the diagnostic implementation separately from imports of the public provider surface.

## Rejected

- A new common entry unit. The composition layer cannot import it.
- Moving tool registration into the host layer. That would give serving responsibility for the tool surface.
- A global registry populated by loading files. Its result depends on load order and can survive the store that supplied it.
- A wrapper that imports the same higher module. It changes the spelling of the dependency and preserves the cycle.
- Updating snapshots, golden data or the tolerated breach list to accept a difference. That would discard the evidence needed for a structural change.
