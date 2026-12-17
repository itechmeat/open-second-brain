# Spec Delta

## ADDED Requirements

### Requirement: Shipped code enters the kernel modules only through their doors

Once this change is complete, no file the package ships SHALL import an inner file of `core/fs`, `core/integrity`, `core/paths` or `core/text`, and no file of the tree SHALL import a shim that targets a file of one of them. The boundaries output SHALL name no unmet condition 3 and no unmet condition 4 of rule G2 for these four modules. The gate SHALL keep rejecting a new such import as a breach of rule D1 or R4 that no baseline entry tolerates.

#### Scenario: The output on the final tree

- **WHEN** the boundaries report runs on the tree the last part leaves
- **THEN** `core/fs`, `core/integrity`, `core/paths` and `core/text` have no unmet condition 3 and no unmet condition 4, each stays at the level declared because files of its row lie outside its root, and the report counts 14 shims, none of a kernel module

#### Scenario: A shipped file reaches past a door again

- **WHEN** a change adds to a source file under `src/` an import of an inner file of a kernel module or of the path of one of its former shims
- **THEN** the gate fails with a new breach of rule D1 or R4, and the update adds no entry

#### Scenario: A test keeps its recorded edge

- **WHEN** a test keeps its recorded import of an inner file of a kernel module
- **THEN** the gate passes, the edge is still a baseline entry, and the report counts it under no condition of rule G2

#### Scenario: A shim returns at a new path

- **WHEN** a change writes a file with the shim marker at a path that held no source file before
- **THEN** the gate fails with a finding of forbidden R2

### Requirement: A rewritten importer keeps its import forms

A rewrite to a door SHALL change only the specifier of each statement that names an inner file or a shim, and the expression of an instant where a time operation needs one. A type-only import SHALL stay a whole `import type` or `export type` statement, a dynamic import SHALL stay dynamic at its call site, a statement SHALL never become a star re-export, and every imported name SHALL be the same declaration the door forwards.

#### Scenario: A type-only import of a digest type

- **WHEN** a file imported a type from an inner file of `core/integrity` with a whole `import type` statement
- **THEN** it imports the type from the `core/integrity` door with a whole `import type` statement, and the type check passes unchanged

#### Scenario: A lazy load stays lazy

- **WHEN** a file loaded an inner file of a kernel module through `await import`
- **THEN** the load stays at the same call site, targets the door, and the fresh-process trace shows the door loaded there and nowhere earlier

#### Scenario: A file that names an inner file and a shim of one module

- **WHEN** a file imported `sha256HexOfFile` from `src/core/integrity/digest.ts` and `computeContentHash` through the content-hash shim
- **THEN** it imports both from the `core/integrity` door in one statement, and no statement of the file names either old path

### Requirement: Rewriting importers to doors preserves behaviour

The command line, MCP and plugin surfaces, start-up, stored bytes, upgrades from supported releases and the recorded lazy-load traces SHALL remain compatible while importers are rewritten and shims removed. Every file a load set gains SHALL be a file of a declared kernel module, which rule D6 admits without an accepted load.

#### Scenario: A compatible tree

- **WHEN** the surface, start-up, golden store and released upgrade suites run after a part
- **THEN** they pass with the original snapshots, exclusions, golden data and upgrade expectations

#### Scenario: The load comparison of a part

- **WHEN** the load points of the head are compared with the saved listing of the base
- **THEN** the comparison reports no finding with no accept file

#### Scenario: A load set gains a file outside the kernel modules

- **WHEN** a copy of the head adds to a rewritten file an import of a file of a module that is not a kernel module
- **THEN** the comparison prints that file, and what it loads, as added at each load point that reaches it, with a finding of rule D6

#### Scenario: An import pointed back at an inner file

- **WHEN** a copy of the head changes one rewritten statement back to the inner file
- **THEN** the gate fails with a new breach of rule D1 that the update does not record

### Requirement: A shim is removed only once nothing imports it

The last part SHALL remove the six shims of the kernel modules with the `remove` step of the relocation tool, SHALL NOT remove a shim that any file imports, SHALL leave no line of a removed shim in `boundaries/recorded.txt`, no path of it in `package-files.txt`, and no entry that names it in the baseline. The dormant shims of other changes SHALL stay.

#### Scenario: An importer remains

- **WHEN** one file still imports a shim when `remove` runs
- **THEN** `remove` refuses, names that file, and the shim is still there

#### Scenario: The records after the removal

- **WHEN** the removal and the update have run
- **THEN** `boundaries/recorded.txt` holds the 14 `shim` lines of the dormant shims and none of a kernel shim, `package-files.txt` holds none of the 6 paths, a second update writes nothing, and the gate passes against the base
