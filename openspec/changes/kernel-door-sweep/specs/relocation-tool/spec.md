# Spec Delta

## ADDED Requirements

### Requirement: The door rewrite fixes its candidates before any edit

The tool SHALL provide a `doors` command without a plan. Before its first edit, it SHALL fix its candidates: validated shims that target a declared module, non-door files of a declared module with an importer outside it, and files outside declared modules that forward a name from a declared door with `export { name } from` or with an import of the name and an `export { name }` of that unshadowed binding.

#### Scenario: A named forwarder

- **WHEN** a source imports a name that a file outside the module re-exports from the door with `export { name } from`
- **THEN** the statement targets the door

#### Scenario: A forwarder that imports and exports

- **WHEN** a file outside the module imports `X` from the door, uses it and writes `export { X }`, and a source imports `X` from that file
- **THEN** the statement targets the door
- **AND** the file is listed as a mixed forwarder

### Requirement: A forwarder created by the run is no candidate

A file that becomes a forwarder through a run of the `doors` command SHALL be reported as a created forwarder. It SHALL be a candidate of no run unless `--from` names it, so that a second run edits nothing.

#### Scenario: A created forwarder

- **WHEN** an outside file re-exports a name from a shim, and a third file imports that name from the outside file
- **THEN** the re-export targets the door, the report lists the outside file as a created forwarder and the third file is unchanged
- **AND** a second run reports no edited file

### Requirement: The door rewrite retargets servable statements

Each eligible statement of an outside importer of a candidate, in either graph list, SHALL target the door with a relative `.ts` specifier in its original quote style. A file of the target module that imports the module's own shim SHALL target the shim's target by its direct relative path, unless its declaration would have to change.

#### Scenario: A forwarded value

- **WHEN** an outside source imports by name only values that the door forwards unchanged from the shim's target
- **THEN** the statement targets the door with a relative `.ts` specifier and its original quote
- **AND** the edge to the shim is gone from both graph lists

#### Scenario: A test imports a shim

- **WHEN** a test imports a forwarded name through a shim
- **THEN** the test imports the door

#### Scenario: A destructured dynamic import

- **WHEN** a file writes `const { a } = await import("...")` with a literal specifier that resolves to a shim, and the door forwards `a` as a value
- **THEN** the specifier names the door

#### Scenario: An importer inside the module

- **WHEN** a file of the target module imports the module's own shim and no declaration names that import
- **THEN** the statement targets the shim's target by its direct relative path, not the door

### Requirement: The door rewrite keeps what the door cannot serve

The `doors` command SHALL leave a statement unchanged with a reason: `test-inner` for a test of an inner file; `form` for a default, namespace, side-effect, other dynamic or type-query use and for a destructured dynamic import with a rest element or a computed key; and `withheld` when the door does not forward a requested name under the same name with the requested kind. A statement SHALL never be split, merged or reordered.

#### Scenario: A withheld name

- **WHEN** an outside source imports `isoSecond` through the time shim
- **THEN** the statement is unchanged, the report lists it as `withheld` with `isoSecond` and no edge to `src/core/paths/time.ts` appears

#### Scenario: One statement with a forwarded and a withheld name

- **WHEN** one statement imports a name the door forwards and a name it withholds
- **THEN** the whole statement is unchanged and reported as `withheld`

#### Scenario: A value requested from a type export

- **WHEN** a statement imports a name as a value and the door forwards that name only as a type
- **THEN** the statement is unchanged and reported as `withheld`

#### Scenario: An aliased forwarder export

- **WHEN** a forwarder writes `export { A as B } from` the door and a source imports `B` from the forwarder
- **THEN** the statement is unchanged and reported as `withheld` with `B`

#### Scenario: A test reaches an inner file

- **WHEN** a test imports a non-door file of a declared module, also through a namespace import
- **THEN** the test is unchanged and reported as `test-inner`

#### Scenario: A rest element

- **WHEN** a file writes `const { a, ...rest } = await import("...")` with a specifier that resolves to a shim
- **THEN** the statement is unchanged and reported as `form`

### Requirement: The door rewrite adds no boundary finding, load or cycle

The `doors` command SHALL leave a statement unchanged with a reason: `declaration` when the importer's declared module would need a change of `allow`, `exceptions` or `forbidExternal`; `boundary` for a direction fault of rule Y2; `load` when the door adds a file outside declared modules, an external other than `node:fs`, `node:path` and `node:crypto`, or skips a forwarder with a top-level effect; and `cycle` when the target module reaches the importer.

#### Scenario: An importer whose declaration lacks the door

- **WHEN** a file of a declared module imports a shim through an `exceptions` entry, and the shim's target module is missing from that module's `allow`
- **THEN** the statement is unchanged and reported as `declaration`

#### Scenario: A direction fault

- **WHEN** a file under `src/core` in an undeclared unit imports a shim whose target lies in a declared entry unit
- **THEN** the statement is unchanged and reported as `boundary`

#### Scenario: A door that loads more

- **WHEN** the door's run-time reach adds an external target that the old target's reach lacks and that is not `node:fs`, `node:path` or `node:crypto`
- **THEN** the statement is unchanged and reported as `load`

#### Scenario: A mixed forwarder with an effect

- **WHEN** a mixed forwarder holds a top-level call and a source imports a forwarded name from it
- **THEN** the statement is unchanged and reported as `load`

#### Scenario: A retarget would close a cycle

- **WHEN** a file of the target module reaches the importer, also by a type-only edge, or the door's planned module reaches the importer's planned module
- **THEN** the statement is unchanged and reported as `cycle`

### Requirement: The door rewrite reports one reason in a fixed order

A kept statement SHALL carry the first reason that applies, in this order: `test-inner`, `form`, `declaration`, `boundary`, `withheld`, `load` and `cycle`.

#### Scenario: A namespace import of an inner file in a test

- **WHEN** a test imports a non-door file of a declared module with a namespace import
- **THEN** the report gives `test-inner`, not `form`

### Requirement: The door rewrite verifies before writing

The `doors` command SHALL compute every edit in memory and rebuild the graph from the result. When a retargeted edge reaches a non-door file of a declared module, it SHALL name the edge, exit 1 and write nothing. With `--dry-run`, it SHALL write nothing.

#### Scenario: Verification before writing

- **WHEN** a computed edit would leave a retargeted edge that resolves to a non-door file of a declared module
- **THEN** the command names the edge, exits 1 and every file is unchanged

#### Scenario: A preview

- **WHEN** the command runs with `--dry-run` on a tree with eligible statements
- **THEN** every file is unchanged and each eligible statement appears with its importer, old target and line

### Requirement: The door preview lists candidates

The preview SHALL list every candidate with its kind, door, importer count, each forwarded name of a forwarder with its own importer count, the files of the reference set and of `native/` that name its whole path, and whether it is drained. Only shims, pure forwarders and forwarded names can be drained, and a reference SHALL NOT make a candidate undrained.

#### Scenario: A drained shim

- **WHEN** no import edge in either graph list targets a shim and a document names its path
- **THEN** the shim is listed as drained, and the document is listed among its references

#### Scenario: A mixed forwarder

- **WHEN** a file outside the module holds code besides its re-exports from the door
- **THEN** it is listed as a mixed forwarder, and only its forwarded names can be drained

### Requirement: The door preview lists statements

The preview SHALL list every statement the command would retarget, every kept statement with its reason and names, every mock argument that resolves to a candidate and every created forwarder. A second run without `--dry-run` SHALL edit nothing.

#### Scenario: A kept statement in the report

- **WHEN** the preview keeps a statement for `withheld`
- **THEN** the report gives its importer, line, old target, reason and missing names

#### Scenario: A repeated run

- **WHEN** the command runs twice without `--dry-run`
- **THEN** the second run reports no edited file

### Requirement: The door rewrite takes filters

`--from` SHALL limit the run to statements whose old target is a named candidate, and `--within` SHALL limit it to importers whose path equals a given path or lies below it, matched by whole path segments. Both options SHALL repeat. A `--from` path that is not a candidate SHALL cause a `not-candidate` refusal, exit 1 and no write.

#### Scenario: An importer prefix

- **WHEN** the command runs with `--within tests/`
- **THEN** only importers under `tests/` change

#### Scenario: A segment boundary

- **WHEN** the command runs with `--within src/core/brain` and `src/core/brain.ts` imports a candidate
- **THEN** `src/core/brain.ts` is unchanged

#### Scenario: Another candidate

- **WHEN** the command runs with `--from` naming one candidate, and a statement imports another candidate
- **THEN** that statement is unchanged and not reported as retargeted

#### Scenario: A path that is no candidate

- **WHEN** `--from` names a source file outside every declared module that forwards nothing
- **THEN** the run refuses with `not-candidate`, exits 1 and writes nothing
