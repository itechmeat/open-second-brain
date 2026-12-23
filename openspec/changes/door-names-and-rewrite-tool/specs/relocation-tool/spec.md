# Spec Delta

## ADDED Requirements

### Requirement: A door rewrite can be judged by its load points

With `--by-load-points`, the `doors` command SHALL judge the combined rewrite by the load sets of all load points. It SHALL split a statement whose names have different homes, SHALL treat a name as served by a door that exports the same binding, and SHALL retarget to the declaring file when that file lies in no declared module. Every other guard SHALL hold as without the option, and without it the command SHALL behave as before.

#### Scenario: A door that every point loads already

- **WHEN** an importer of a forwarder would load the door, and every load point that reaches the importer loads that door already
- **THEN** the statement is retargeted, although the reach of the statement alone grows

#### Scenario: One point would gain a file

- **WHEN** one load point would gain one file, a kernel file included
- **THEN** the statements that cause it are kept as `load`, and the output names the point and the file

#### Scenario: Names with two homes

- **WHEN** a statement takes a name the door exports and a name the old file declares
- **THEN** it becomes two statements, and each name keeps its declaration and its type-only form

#### Scenario: A name declared below its door

- **WHEN** a file declares a name that a door exports as the same binding
- **THEN** outside importers of that name are retargeted to the door, and files of the door's module are left alone

#### Scenario: The default form

- **WHEN** the command runs without the option on the fixtures of its present tests
- **THEN** its edits, its kept statements and their reasons are the same as before

### Requirement: The load points include every test and script

The entries, the hooks, each target of an import on demand, and each test, helper and script SHALL be a load point of its own, for the option and for the comparison alike.

#### Scenario: Only one test would lose an effect

- **WHEN** a retarget takes a file with a top-level effect from the load set of one test, and every entry keeps that file
- **THEN** the option keeps the statement as `load`, and the comparison reports a tree that retargets it

### Requirement: A door rewrite keeps the order of evaluation

With `--by-load-points`, a statement SHALL be kept as `order` when its retarget makes a load point run two files in another order, unless neither file writes what the other reads or writes as it loads. Code SHALL count as free of an effect only through a class listed by name with its reason; everything else SHALL count as reading and writing all state. The comparison SHALL report such a change of order as a finding of its own.

#### Scenario: Two effects change places

- **WHEN** a retarget makes a file that reads a global value run before the file that sets it
- **THEN** the option keeps the statement as `order`, and the comparison names the point and both files

#### Scenario: A cycle is entered at another file

- **WHEN** a retarget makes a load point enter an existing cycle of files at another member, so that its members run in another order
- **THEN** the option keeps the statement, and the comparison reports the change

#### Scenario: Two files that only declare

- **WHEN** the files that change places only build values of the listed classes
- **THEN** the statement is retargeted, and the comparison reports nothing

#### Scenario: A reader that loads later

- **WHEN** a file that only reads shared state leaves the start of a load point, and an import on demand loads it later
- **THEN** the option keeps the statement as `load`, and the comparison names the point and the file

#### Scenario: A name that is bound again

- **WHEN** a file imports a value, uses it in types only, and gives a parameter the same name
- **THEN** both commands treat the import as one that loads nothing

### Requirement: Imports under way at once are never passed over

Two imports on demand that may be under way at once SHALL count as running their files in either order. When that order matters only after the rewrite, the option SHALL keep a statement as `order` and the comparison SHALL report it. When it mattered in the base too and the graphs changed, the comparison SHALL list the importer and two of the files, and exit as if the note were absent. A call beside an import in one group that cannot be followed SHALL be listed.

#### Scenario: A pair that depended on the time before

- **WHEN** two imports of one `Promise.all` each load a file that sets the same global value, and the rewrite shortens the way to one of them
- **THEN** the comparison lists the importer and both files, and the option retargets the statement

#### Scenario: A pair that comes to depend on the time

- **WHEN** a reader leaves the static imports of a file, and one of two imports under way at once loads it while the other loads a writer
- **THEN** the option keeps the statement, and the comparison exits 1

#### Scenario: Imports one after the other

- **WHEN** the second import begins after the first was awaited
- **THEN** neither command reports the pair

#### Scenario: What is not followed

- **WHEN** an import outlives the function that began it, begins in a function known only as a value, or belongs to another request of the same process
- **THEN** no pair is formed for it, and the project instructions state this limit

### Requirement: A door rewrite keeps what a test mocks

With `--by-load-points`, a statement SHALL be kept as `mock` when its retarget takes a name past a file that a test which loads the statement mocks, or leads it through one. The comparison SHALL report such a name, and a mock of a file that nothing but the test itself loads any more. A mock whose path cannot be read from the code SHALL be listed.

#### Scenario: A test mocks the old path

- **WHEN** a test mocks a forwarder and loads a file that takes a name through it
- **THEN** the option keeps the statement as `mock`, and the comparison reports a tree that retargets it

### Requirement: An interrupted door rewrite can be finished

The command SHALL check every target before the first write. When a write fails, it SHALL exit with the refusal `write`, name each file already written and say how to finish and how to go back. A repeated run SHALL finish the work, the lists of each `module.json`, the catalogue rows and their page included.

#### Scenario: A target cannot be written

- **WHEN** one target is found unwritable before the first write
- **THEN** the command refuses, and no file has changed

#### Scenario: A run stopped before the lists

- **WHEN** the sources are rewritten, the lists are stale and the command runs again
- **THEN** the lists become exact, and the comparison passes

### Requirement: The comparison covers the lists that follow from imports

`verify-doors` SHALL accept a difference only in import and export statements without their comments, in the lists of a `module.json` and in the rows of the catalogue, and SHALL require that those lists and rows follow from the imports. Import attributes SHALL stay. The scope list and `boundaries/` are outside the comparison and are listed when they change. The report SHALL name each path of the scope list that still has importers.

#### Scenario: A stale list

- **WHEN** the `allow` or the `exceptions` of a `module.json` or a catalogue row does not follow from the imports
- **THEN** the command names the file and the entry, and exits 1

### Requirement: A door rewrite is proved by a comparison

The command `verify-doors --base <ref> --scope <file>` SHALL compare a tree with its base and exit 1 with the file and the reason unless each imported name resolves to the same declaration in the same kind, no load point gains a file, no file with a top-level effect and no package leaves a load set, and no run-time cycle of files is new.

#### Scenario: A door exports a value as a type

- **WHEN** a value is taken from a door that exports it with `export type`
- **THEN** the command names the file and the name, and exits 1

#### Scenario: An edit slips in

- **WHEN** one file differs from its base by more than its import and export statements
- **THEN** the command names the file and exits 1

#### Scenario: A name reaches another binding

- **WHEN** a statement binds a name to another declaration than in the base
- **THEN** the command names the file, the name and both declarations, and exits 1

#### Scenario: A rule of the rewrite is wrong

- **WHEN** the rewrite gives the same wrong tree in two runs
- **THEN** the comparison still fails, because it reads the base and not the rewrite

#### Scenario: A lost effect

- **WHEN** a file with a top-level call no longer loads at one point
- **THEN** the command names the point and the file, and exits 1

#### Scenario: A new cycle of files

- **WHEN** two files import each other at run time after the rewrite and did not before
- **THEN** the command names both and exits 1

## MODIFIED Requirements

### Requirement: The door rewrite changes no load beyond the door's module

The `doors` command SHALL leave a statement unchanged with the reason `load` when the door adds a file outside its own module or an external other than `node:fs`, `node:path` and `node:crypto`, or when the statement would stop loading a file with a top-level effect, a side-effect import included, or an external other than a `node:` built-in. With `--by-load-points` it SHALL judge the same conditions for each load point, and a file of the door's own module SHALL count as added.

#### Scenario: A door that loads more

- **WHEN** the door's run-time reach adds an external target that the old target's reach lacks and that is not `node:fs`, `node:path` or `node:crypto`
- **THEN** the statement is unchanged and reported as `load`

#### Scenario: A mixed forwarder with an effect

- **WHEN** a mixed forwarder holds a top-level call and a source imports a forwarded name from it
- **THEN** the statement is unchanged and reported as `load`

#### Scenario: A mixed forwarder with a side-effect import

- **WHEN** a mixed forwarder holds `import "./setup.ts"` and otherwise no statement with an effect, and a source imports a forwarded name from it
- **THEN** the statement is unchanged and reported as `load`

#### Scenario: A file that only the forwarder loads

- **WHEN** a mixed forwarder imports a file with a top-level call that the door does not reach, and a source imports a forwarded name from the forwarder
- **THEN** the statement is unchanged and reported as `load`

#### Scenario: An effect that another import still loads

- **WHEN** a statement would stop loading a file with a top-level call, and every load point concerned still loads that file by another import
- **THEN** with the option the statement is retargeted, and without it the statement is kept as `load`

### Requirement: The door rewrite closes no cycle

The `doors` command SHALL leave a statement unchanged with the reason `cycle` when a file of the target module reaches the importer over edges of any kind, or when the door's planned module reaches a different planned module of the importer. An edge inside one planned module SHALL NOT count as a module cycle. With `--by-load-points`, neither SHALL an edge between two planned modules that already have an edge in that direction and in the same edge set.

#### Scenario: A retarget would close a cycle

- **WHEN** a file of the target module reaches the importer, also by a type-only edge, or the door's planned module reaches the importer's different planned module
- **THEN** the statement is unchanged and reported as `cycle`

#### Scenario: An importer in the door's planned module

- **WHEN** an importer outside the declared module lies in the door's planned module, and no file of the target module reaches it
- **THEN** the statement targets the door

#### Scenario: A direction that exists

- **WHEN** a file of policy takes a name of the store format, policy already imports the row of the engine, and that row reaches policy
- **THEN** with the option the statement targets the door, and the set of modules in a cycle is unchanged

#### Scenario: A direction that exists for types only

- **WHEN** the only edge between the two planned modules is type-only and the retargeted statement takes a value
- **THEN** the statement is kept as `cycle`

### Requirement: The door rewrite adds no boundary finding

The `doors` command SHALL leave a statement unchanged with a reason: `declaration` when the importer's declared module would need a change of `allow`, `exceptions` or `forbidExternal`, or when another declared module that reaches the importer would reach an entry of its own `forbidExternal` through the door; and `boundary` for a direction fault of rule Y2. With `--by-load-points` it SHALL add the door's module to `allow` where layers, order and rule Y3 permit it.

#### Scenario: An importer whose declaration lacks the door

- **WHEN** a file of a declared module imports a shim through an `exceptions` entry, and the shim's target module is missing from that module's `allow`
- **THEN** the statement is unchanged and reported as `declaration`

#### Scenario: A module that reaches the importer

- **WHEN** an undeclared file imports a shim, a declared module with `forbidExternal` reaches that file by run-time edges, and the door reaches an entry of that `forbidExternal`
- **THEN** the statement is unchanged and reported as `declaration`

#### Scenario: A direction fault

- **WHEN** a file under `src/core` in an undeclared unit imports a shim whose target lies in a declared entry unit
- **THEN** the statement is unchanged and reported as `boundary`

#### Scenario: An allowed direction that no import used

- **WHEN** a file of the notes module takes a format name, and its declaration does not list the engine
- **THEN** with the option the statement targets the door, and the declaration and its catalogue row list the engine

### Requirement: The door rewrite keeps one importer of each exception

When the retargets of one run would together leave an `exceptions` entry without an importer, the `doors` command SHALL keep the statement of its first importer in path and line order under `declaration`, and compute and verify again. With `--by-load-points` it SHALL retarget the statement and remove the entry instead.

#### Scenario: Two importers of one exception

- **WHEN** two files of one declared module import the same undeclared file through one `exceptions` entry, and one run would retarget both statements
- **THEN** the statement of the first file in path order is unchanged and reported as `declaration`, and the other statement targets the door

#### Scenario: The last importer with the option

- **WHEN** the option is given and the last importer of an exception is retargeted
- **THEN** the entry is gone from the declaration, and the gate reports no entry without an importer
