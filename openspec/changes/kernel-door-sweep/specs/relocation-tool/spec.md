# Spec Delta

## ADDED Requirements

### Requirement: A door rewrite routes importers through declared doors

The tool SHALL provide a `doors` command without a plan. It SHALL find three kinds of path: validated shims that target a declared module, non-door files of a declared module with an importer outside it, and files outside declared modules that re-export names from a declared door. Each eligible statement of an outside importer of such a path, in either graph list, SHALL then target the door.

#### Scenario: A forwarded value

- **WHEN** an outside source imports by name only values that the door forwards unchanged from the shim's target
- **THEN** the statement targets the door with a relative `.ts` specifier and its original quote
- **AND** the edge to the shim is gone from both graph lists

#### Scenario: A test imports a shim

- **WHEN** a test imports a forwarded name through a shim
- **THEN** the test imports the door

#### Scenario: A destructured dynamic import

- **WHEN** a file writes `const { a } = await import("...")` with a literal specifier that resolves to a shim, and the door forwards `a`
- **THEN** the specifier names the door

#### Scenario: A named forwarder

- **WHEN** a source imports a name that a file outside the module re-exports from the door
- **THEN** the statement targets the door

### Requirement: A door rewrite never writes an inner edge

The `doors` command SHALL leave a statement unchanged and give it one reason in this order: `withheld` when the door does not forward a requested name with the requested kind, `form` for an unsupported form, `test-inner` for a test of an inner file and `cycle` when the target module reaches the importer. Statements SHALL never target a non-door file of a declared module, be split, merged or reordered. Importers inside the module SHALL stay unchanged.

#### Scenario: A withheld name

- **WHEN** an outside source imports `isoSecond` through the time shim
- **THEN** the statement is unchanged, the report lists it as `withheld` with `isoSecond` and no edge to `src/core/paths/time.ts` appears

#### Scenario: One statement with a forwarded and a withheld name

- **WHEN** one statement imports a name the door forwards and a name it withholds
- **THEN** the whole statement is unchanged and reported as `withheld`

#### Scenario: A value requested from a type export

- **WHEN** a statement imports a name as a value and the door forwards that name only as a type
- **THEN** the statement is unchanged and reported as `withheld`

#### Scenario: A test reaches an inner file

- **WHEN** a test imports a non-door file of a declared module
- **THEN** the test is unchanged and reported as `test-inner`

#### Scenario: A retarget would close a cycle

- **WHEN** a file of the target module reaches the importer by run-time edges
- **THEN** the statement is unchanged and reported as `cycle`

#### Scenario: Verification after writing

- **WHEN** a retargeted edge resolves to a non-door file of a declared module after the write
- **THEN** the command names the edge and exits 1

### Requirement: The door preview lists candidates and kept statements

With `--dry-run`, the `doors` command SHALL write nothing. It SHALL list every candidate with its kind, door, importer count, whole-path references and removability, every statement it would retarget, and every kept statement with its reason. It SHALL also list every mock argument that resolves to a candidate. Only shims and pure forwarders can be removable. A second run without `--dry-run` SHALL edit nothing.

#### Scenario: A preview

- **WHEN** the command runs with `--dry-run` on a tree with eligible statements
- **THEN** every file is unchanged and each eligible statement appears with its importer, old target and line

#### Scenario: A drained shim

- **WHEN** no import edge in either graph list targets a shim and no file of the reference set names its path
- **THEN** the shim is listed as removable

#### Scenario: A mixed forwarder

- **WHEN** a file outside the module holds code besides its re-exports from the door
- **THEN** it is listed as a candidate that is never removable

#### Scenario: A repeated run

- **WHEN** the command runs twice without `--dry-run`
- **THEN** the second run reports no edited file

### Requirement: The door rewrite takes filters

`--from` SHALL limit the run to the named candidates, and `--within` SHALL limit it to importers whose paths start with a given prefix. Both options SHALL repeat. A `--from` path that is not a candidate SHALL cause a `not-candidate` refusal, exit 1 and no write.

#### Scenario: An importer prefix

- **WHEN** the command runs with `--within tests/`
- **THEN** only importers under `tests/` change

#### Scenario: A path that is no candidate

- **WHEN** `--from` names a source file outside every declared module that forwards nothing
- **THEN** the run refuses with `not-candidate`, exits 1 and writes nothing
