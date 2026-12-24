# relocation-tool Specification

## Purpose

The program that performs the relocation procedure of the module conventions of Open Second Brain (rules R1 to R5 of `docs/module-conventions.md`) on a move plan, in three separate steps, and refuses what the procedure excludes.

## Requirements

### Requirement: A move plan drives three separate commands

The tool SHALL read a move plan of one of two kinds. For a shim plan, old and new paths with the condition under which the shims are removed, it SHALL perform exactly one step per mutating command, chosen from `move`, `rewrite` or `remove`. For a direct plan it SHALL perform the whole relocation in the one command `direct`. It SHALL validate the whole plan before its first write, and a plan with one refused move, or one given to a command of the other kind, SHALL change nothing.

#### Scenario: One move of a plan is refused

- **WHEN** a plan holds two moves and one of them is refused
- **THEN** the run exits with a failure, names the refused move with its reason code, and no file of the tree has changed

#### Scenario: A plan that cannot be read

- **WHEN** a plan has an unknown key, a path with a backslash, a repeated endpoint or a self-move
- **THEN** the run reports `plan-invalid`, exits 2 and changes nothing

#### Scenario: Only the destination exists

- **WHEN** the source is absent and the destination is a regular source without a shim marker
- **THEN** the state is `removed`, `move` refuses with `missing`, and `rewrite` and `remove` succeed without edits

#### Scenario: The destination is a shim

- **WHEN** the destination has a shim marker
- **THEN** the refusal is `occupied` for a plain source, `shim` for a marked source and `inconsistent` for an absent source

#### Scenario: Two exclusions apply

- **WHEN** a fresh entry file also reads its own location
- **THEN** `move` reports only `entry` for it and writes nothing

#### Scenario: A plan of the other kind

- **WHEN** a shim plan is given to `direct`, or a direct plan to `move`, `rewrite` or `remove`
- **THEN** the run reports `plan-invalid`, exits 2 and changes nothing

### Requirement: The first step moves the file and leaves the exact shim

For each fresh source, `move` SHALL preserve all bytes except R5 edits and relative specifiers, which retain their extensions and resolve to the same files at their final paths. It SHALL leave the exact R2 shim, including the third line only for a default export, and retarget earlier shims directly to the new file. Imports from outside the plan other than these shim exports SHALL remain unchanged.

#### Scenario: A file without a default export

- **WHEN** a file is moved to another directory
- **THEN** the old path holds two lines, the marker line with the condition of the plan and `export * from "<relative specifier of the new path>";`, and nothing else

#### Scenario: A file with a default export

- **WHEN** the moved file exports a default
- **THEN** the shim holds the third line `export { default } from "<same target>";`

#### Scenario: Two files that import each other move together

- **WHEN** a plan moves a file and a file it imports
- **THEN** the import in the moved file resolves to the new path of the other file and not to its shim

#### Scenario: A relative import cannot resolve

- **WHEN** a fresh file imports a missing relative resource or one outside the repository
- **THEN** `move` refuses with `unresolved` before creating any file

#### Scenario: Importers are left alone

- **WHEN** an ordinary source file outside the plan or a test imports the old path
- **THEN** that import is unchanged after `move`

### Requirement: The first step updates references that are not imports

`move` SHALL rewrite, in a fixed reference set of the repository, the old path written relative to the repository root, matched as a whole path, and in test files the first argument of `mock.module` that resolves to the old path. This pass SHALL skip shims, declarations, the baseline, history, generated files, released-store fixtures and data containing NUL or invalid UTF-8. The report SHALL identify unreadable mock arguments and declarations naming plan paths.

#### Scenario: A generated bundle depends on a moved file

- **WHEN** either endpoint is reachable from `src/openclaw/index.ts`
- **THEN** each step lists `bunx bun@1.4.4 run build:openclaw` without editing the bundle, `move` and `remove` list manifest regeneration and `move` and `rewrite` list formatting

#### Scenario: A longer path that starts with the old one

- **WHEN** a document names `src/core/a/read.ts` and `src/core/a/read.ts.bak`, and the first is moved
- **THEN** only the first mention is rewritten

#### Scenario: A mock path held in a constant

- **WHEN** a test passes to `mock.module` a constant of the same file whose value is the relative path of the moved file
- **THEN** the value of the constant becomes the relative path of the new location

#### Scenario: A dated note

- **WHEN** a file under an excluded history directory names the old path
- **THEN** it is unchanged

### Requirement: The second step rewrites every importer

For each statement importing a moved shim in any of the five forms, `rewrite` SHALL target the new file when the new path lies in no declared module or the importer lies in that module. Any other importer, under `src/` or not, SHALL target the door in every statement naming a moved file of the module when those statements use only static named bindings that the door forwards unchanged, with value exports for values; otherwise it SHALL stay unchanged and be listed as `kept on shim`. Skip shims.

#### Scenario: Verification after a rewrite

- **WHEN** an edge to this plan's shim remains from an importer that the report does not list as kept on the shim
- **THEN** verification after actual writes fails with exit 1, while a dry run skips that post-write check

#### Scenario: One importer needs two targets

- **WHEN** a source outside the destination module imports a forwarded value by name and separately imports a default with named bindings from the same shim
- **THEN** neither statement changes and the report lists the importer as kept on the shim

#### Scenario: A type export cannot forward a value

- **WHEN** an outside source imports a name as a value and separately as a type and the door only forwards that type
- **THEN** neither import changes and the importer is kept on the shim

#### Scenario: Internal and test importers

- **WHEN** a source in the destination module and a test import the same forwarded name
- **THEN** the source targets the inner file and the test targets the door, without a note

#### Scenario: A dynamic import and a type import

- **WHEN** one file imports the old path with `import("...")` and another with `import("...").T` in type position, and the new path lies in no declared module
- **THEN** both specifiers resolve to the new path after `rewrite`

#### Scenario: A dynamic import into a declared module

- **WHEN** a file outside the destination module imports the old path with `import("...")` and the new path lies in a declared module
- **THEN** the import is unchanged and the importer is kept on the shim

#### Scenario: The door exports the name

- **WHEN** the new path lies in a declared module whose door re-exports the imported value unchanged from the relocated file and an outside source imports only that named value
- **THEN** the import targets the door

#### Scenario: The door lacks the name

- **WHEN** the door does not export a name an outside source imports
- **THEN** the importer keeps the old path and the report lists it as kept on the shim

### Requirement: The third step removes a shim nothing imports

`remove` SHALL delete the shim of a move only when no import edge of the tree targets it, and SHALL otherwise refuse the plan and name the importers.

#### Scenario: A test still imports the old path

- **WHEN** one test file still imports the old path
- **THEN** `remove` exits with a failure, names that test file, and the shim is still there

### Requirement: What the shim procedure excludes is refused with a reason

The tool SHALL refuse, with a fixed reason code per cause, a move whose old path is the door of a declared module, an entry file, a file with path-sensitive behaviour, a shim other than the exact shim of an applied move, a test file or declaration file, or not a source file; a move whose new path holds conflicting bytes, lies directly in `src/` or lies directly in a flat root; and a move whose state on disk fits no step.

#### Scenario: An entry file

- **WHEN** a fresh source other than a door tests `import.meta.main` in code, has a whole-path mention in `package.json` or under `bin/`, or is a protected entry
- **THEN** the move is refused with the code `entry`

#### Scenario: A file that reads its own location

- **WHEN** a fresh non-entry source passes the door check and uses `import.meta.url` in code
- **THEN** the move is refused with the code `path-sensitive`

#### Scenario: The same words in a comment

- **WHEN** a file names `import.meta.url` only inside a comment
- **THEN** the move is not refused for it

#### Scenario: A listed entry file disappears

- **WHEN** a path on the tool's list of entry files no longer exists in the real tree
- **THEN** a test fails until the list is corrected

### Requirement: Overlapping plans are refused

The tool SHALL validate all plans first, exclude completed steps and then refuse overlap with another plan for the same command on the same tree. Any shared touched path or shared endpoint in any role SHALL count and be reported.

#### Scenario: An invalid comparison plan

- **WHEN** even one `--other` is unreadable or has a self-move
- **THEN** the command exits 2 without writing even if a different comparison would report overlap

#### Scenario: A destination is another source

- **WHEN** one pending plan targets an old path of another
- **THEN** the shared endpoint produces `overlap`

#### Scenario: Two plans edit one document

- **WHEN** two plans move different files and one document names both old paths
- **THEN** `move` of either plan, given the other, is refused with the code `overlap` and names the document

#### Scenario: The other plan is already applied

- **WHEN** the step of the other plan is already applied to the tree
- **THEN** it overlaps nothing

### Requirement: Every command is idempotent and resumable

A successful command run again on its own result SHALL change nothing and exit with success, and a `move` interrupted after writing the new file or the shim SHALL complete on the next run.

#### Scenario: The shim is in place before reference updates

- **WHEN** a rerun finds the exact shim with its own old path in the condition, an earlier shim still forwarding to it and a stale document
- **THEN** both exports of the earlier shim target the final file, both marker lines survive unchanged and the document names the new path

#### Scenario: A second run

- **WHEN** `move` is run twice on the same plan
- **THEN** the second run reports no change and every file is byte for byte the same

### Requirement: A dry run writes nothing

With the dry-run option every command SHALL report what it would change and SHALL write nothing. Read-only `check` SHALL report the move preflight and the projected importer paths for `rewrite` without requiring a shim. A real-tree test SHALL verify both previews.

#### Scenario: A fresh plan with a test importer

- **WHEN** `check --plan <file> --json` inspects a valid fresh plan
- **THEN** it exits 0 with `dryRun` true, planned move edits, empty refusals and an `importers` pair for the test, while actual `rewrite` and `remove` refuse with `not-moved`

#### Scenario: A dry run on the real tree

- **WHEN** `move` and `check` run with the dry-run option for a relocatable source file of the repository
- **THEN** the size and modification time of every file of the reference set are unchanged, the new path does not exist, and the importers `check` names equal the eligible importers in both edge lists of the input graph

### Requirement: The result is the same on every platform

Paths SHALL be written with forward slashes in plans and reports and compared by exact string, and a moved file SHALL keep its bytes apart from adjusted specifiers and R5 references.

#### Scenario: A plan that differs by letter case

- **WHEN** a plan names an old path that differs from the file on disk only by letter case and the destination is absent
- **THEN** the move is refused as missing on every platform, also where the file system ignores letter case

### Requirement: The door rewrite fixes its candidates before any edit

The tool SHALL provide a `doors` command without a plan. Before its first edit, it SHALL fix its candidates: validated shims that target a declared module, non-door files of a declared module with an importer outside it, a shim counting as such an importer, and files outside declared modules that forward a name from a declared door with `export { name } from` or with an import of the name and an `export { name }` of that unshadowed binding.

#### Scenario: A named forwarder

- **WHEN** a source imports a name that a file outside the module re-exports from the door with `export { name } from`
- **THEN** the statement targets the door

#### Scenario: A forwarder that imports and exports

- **WHEN** a file outside the module imports `X` from the door, uses it and writes `export { X }`, and a source imports `X` from that file
- **THEN** the statement targets the door
- **AND** the file is listed as a mixed forwarder

#### Scenario: An inner file imported only by its shim

- **WHEN** the only importer of a non-door file outside its module is a shim that targets it
- **THEN** the file is listed as a candidate, and the shim's `export *` statement is unchanged and reported as `form`

### Requirement: A forwarder created by the run stays outside a filtered run

A file that becomes a forwarder through a run of the `doors` command SHALL be reported as a created forwarder. A run with `--from` SHALL act on it only when `--from` names it. A run without `--from` SHALL list it as a candidate like any other forwarder.

#### Scenario: A created forwarder

- **WHEN** the command runs with `--from` naming a shim, an outside file re-exports a name from that shim, and a third file imports that name from the outside file
- **THEN** the re-export targets the door, the report lists the outside file as a created forwarder and the third file is unchanged
- **AND** a second run with the same `--from` reports no edited file

#### Scenario: An unfiltered run after a created forwarder

- **WHEN** a later run without `--from` reads the tree that holds the created forwarder
- **THEN** it lists the created forwarder as a candidate and the third file's statement for retargeting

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
- **THEN** the statement targets the shim's target by its direct relative path, not the door, and the verification before writing accepts the edge

### Requirement: The door rewrite keeps what the door cannot serve

The `doors` command SHALL leave a statement unchanged with a reason: `test-inner` for a test of an inner file; `form` for a default, namespace, side-effect, other dynamic or type-query use, for `export *` and for a destructured dynamic import with a rest element or a computed key; and `withheld` when the door does not forward a requested name under the same name with the requested kind. A statement SHALL never be split, merged or reordered.

#### Scenario: A withheld name

- **WHEN** an outside source imports through a shim a name that the door does not export
- **THEN** the statement is unchanged, the report lists it as `withheld` with that name, and no edge to the file behind the shim appears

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

### Requirement: The door rewrite reports one reason for each kept row

Each kept row SHALL carry exactly one reason, that of the first check that keeps it, one of: `test-inner`, `form`, `declaration`, `boundary`, `withheld`, `load`, `order`, `mock` and `cycle`. The rows SHALL be sorted by importer, line and old target.

#### Scenario: A namespace import of an inner file in a test

- **WHEN** a test imports a non-door file of a declared module with a namespace import
- **THEN** the report gives `test-inner`, not `form`

### Requirement: The door rewrite verifies before writing

The `doors` command SHALL compute every edit in memory, rebuild the graph from the result and run on it the boundary gate's declaration, direction and cycle checks. For a finding the tree before the run lacks, and for a retargeted edge from outside a declared module to one of its non-door files, it SHALL name the finding or edge, exit 1 and write nothing. An edge inside the importer's own module SHALL pass. With `--dry-run`, it SHALL write nothing.

#### Scenario: Verification before writing

- **WHEN** a computed edit would leave a retargeted edge from outside a declared module that resolves to a non-door file of that module
- **THEN** the command names the edge, exits 1 and every file is unchanged

#### Scenario: A finding of the combined graph

- **WHEN** the retargets of one run together add a finding of the boundary gate that no single retarget adds
- **THEN** the command names the finding and its statements, exits 1 and every file is unchanged

#### Scenario: A preview

- **WHEN** the command runs with `--dry-run` on a tree with eligible statements
- **THEN** every file is unchanged and each eligible statement appears with its importer, old target and line

### Requirement: The door rewrite keeps one importer of each exception

When the retargets of one run would together leave an `exceptions` entry without an importer, the `doors` command SHALL keep the statement of its first importer in path and line order under `declaration`, and compute and verify again. With `--by-load-points` it SHALL retarget the statement and remove the entry instead.

#### Scenario: Two importers of one exception

- **WHEN** two files of one declared module import the same undeclared file through one `exceptions` entry, and one run would retarget both statements
- **THEN** the statement of the first file in path order is unchanged and reported as `declaration`, and the other statement targets the door

#### Scenario: The last importer with the option

- **WHEN** the option is given and the last importer of an exception is retargeted
- **THEN** the entry is gone from the declaration, and the gate reports no entry without an importer

### Requirement: The door preview lists candidates

The preview SHALL list every candidate with its kind, door, importer count, each forwarded name of a forwarder with its own importer count, the files of the reference set and of `native/` that name its whole path, and whether it is drained. Only shims, pure forwarders and forwarded names can be drained. A reference SHALL NOT make a candidate undrained.

#### Scenario: A drained shim

- **WHEN** no import edge in either graph list targets a shim and a document names its path
- **THEN** the shim is listed as drained, and the document is listed among its references

#### Scenario: A mixed forwarder

- **WHEN** a file outside the module holds code besides its re-exports from the door
- **THEN** it is listed as a mixed forwarder, and only its forwarded names can be drained

### Requirement: A forwarded name is drained only when nothing can request it

A forwarded name SHALL be drained only when no statement requests it. A statement kept as `form` whose old target is the forwarder SHALL count as a request of every forwarded name.

#### Scenario: A namespace consumer of a mixed forwarder

- **WHEN** a source imports a mixed forwarder with a namespace import, and no statement requests a forwarded name by name
- **THEN** no forwarded name of that forwarder is listed as drained

### Requirement: The door preview lists statements

The preview SHALL list every statement the command would retarget, every kept statement with its reason and names, every mock argument that resolves to a candidate, every created forwarder and every `--from` path that selects no statement. A second run with the same filters and without `--dry-run` SHALL edit nothing.

#### Scenario: A kept statement in the report

- **WHEN** the preview keeps a statement for `withheld`
- **THEN** the report gives its importer, line, old target, reason and missing names

#### Scenario: A repeated run

- **WHEN** the command runs twice with the same filters and without `--dry-run`
- **THEN** the second run reports no edited file

### Requirement: The door rewrite takes filters

`--from` SHALL limit the run to statements whose old target is a named candidate, and `--within` SHALL limit it to importers whose path equals a given path or lies below it, matched by whole path segments. Both options SHALL repeat.

#### Scenario: An importer prefix

- **WHEN** the command runs with `--within tests/`
- **THEN** only importers under `tests/` change

#### Scenario: A segment boundary

- **WHEN** the command runs with `--within src/core/brain` and `src/core/brain.ts` imports a candidate
- **THEN** `src/core/brain.ts` is unchanged

#### Scenario: Another candidate

- **WHEN** the command runs with `--from` naming one candidate, and a statement imports another candidate
- **THEN** that statement is unchanged and not reported as retargeted

### Requirement: A spent filter selects nothing

A `--from` path that is a non-door file of a declared module and no candidate, or a path that no longer exists, SHALL select no statement and SHALL be reported under `drained`. Any other `--from` path that is not a candidate SHALL cause a `not-candidate` refusal, exit 1 and no write.

#### Scenario: A drained path in the filter

- **WHEN** `--from` names a non-door file of a declared module that no file outside its module imports any more, and a removed shim path
- **THEN** the run selects no statement for either path, lists both under `drained` and exits 0

#### Scenario: A path that is no candidate

- **WHEN** `--from` names a source file outside every declared module that forwards nothing
- **THEN** the run refuses with `not-candidate`, exits 1 and writes nothing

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

### Requirement: A direct plan has one byte form

A direct plan SHALL be a JSON object with exactly four lists: source moves, resource moves, files that read their own location with the paths they read, and files edited by hand with a reason. Entries SHALL be sorted in code unit order and no endpoint SHALL appear twice.

#### Scenario: An unsorted plan

- **WHEN** two moves of a direct plan stand in another order than code unit order
- **THEN** the plan is refused with `plan-invalid` and exit 2

#### Scenario: A resource listed as a source

- **WHEN** the list of source moves names a file that is no source file under `src/`
- **THEN** the plan is refused with `not-source`

### Requirement: The plan is derived from rules and the catalogue

The command `derive` SHALL compute a direct plan on the tree it runs on from a rules file that names catalogue rows, explicit destinations, holds and resource bundles. A file of a listed row outside its root SHALL get the destination the graduation template fixes unless a rule overrides or holds it. The command SHALL write nothing when it refuses, and its check form SHALL exit 1 when a committed plan differs from a fresh derivation.

#### Scenario: A feeder unit with the root's prefix

- **WHEN** a row with the root `core/dream` is fed by the unit `core/brain/dream-queue`
- **THEN** each file of that unit is mapped below `src/core/dream/queue/` with its relative path kept

#### Scenario: A file nobody placed

- **WHEN** a file of a listed row lies outside its root and no rule moves or holds it
- **THEN** the derivation refuses with `unplaced`, names the file and writes no plan

#### Scenario: A rule that matches nothing

- **WHEN** an explicit entry or a hold names a path the tree does not hold
- **THEN** the derivation refuses with `stale-rule`

#### Scenario: The base moved

- **WHEN** a file is added to a feeder unit after a plan was committed
- **THEN** the check form exits 1 and names the entry the committed plan lacks

#### Scenario: A move that changes the owner

- **WHEN** an explicit entry moves a file out of the units of the row the catalogue plans it for
- **THEN** the report prints one line with the file and both rows

### Requirement: A direct relocation leaves no shim and no stale importer

The command `direct` SHALL write every moved file at its final path, remove the old paths, create no shim, and rewrite every importer under `src/`, `tests/`, `scripts/`, `hooks/` and `plugins/` in all five import forms, keeping the form and the kind. Each specifier SHALL be computed from the final places of both of its ends. A remaining importer of an old path SHALL fail the run.

#### Scenario: Two files move apart

- **WHEN** a plan moves a file and a file it imports to different directories
- **THEN** the import in the moved file resolves to the final path of the other file

#### Scenario: A dynamic import in a hook

- **WHEN** a hook imports a moved file with a literal `import("...")`
- **THEN** the specifier resolves to the final path and the import is still dynamic

#### Scenario: A type-only import

- **WHEN** a test imports a moved file with a whole statement `import type`
- **THEN** the statement is still type-only after the run

#### Scenario: An importer the rewrite missed

- **WHEN** an import edge still resolves to an old path after staging
- **THEN** the run refuses with `stale-importer`, names the importer and has written nothing

### Requirement: A direct relocation removes the directories it empties

After its writes, `direct` SHALL remove every directory the old paths leave empty, below the top directory of an old path, and list each in its report; a dry run SHALL list the same directories and write nothing. A directory that holds any other entry, receives a new file or was empty before the run SHALL stay. A removal that fails for any reason other than an entry in the directory or a directory that no longer stands SHALL fail the run with that error.

#### Scenario: A move that empties a directory

- **WHEN** a plan moves every file out of a directory below the top directory of its path
- **THEN** the run removes that directory and each parent it empties and lists them in its report

#### Scenario: A directory that still holds a file

- **WHEN** a directory the old paths stand in also holds a file outside the plan
- **THEN** the run keeps that directory and every directory above it

### Requirement: Alternate loaders, mocks and references follow the move

`direct` SHALL retarget the literal specifier of an existing `require()` call and the first argument of `mock.module` that resolve to a moved file, without moving or changing the call, and SHALL rewrite whole-path references in the reference set, which SHALL include the verification folder and the workflow files. A reference it cannot read SHALL refuse the run unless the plan lists its file as edited by hand.

#### Scenario: A lazy require

- **WHEN** a function body holds `require("./x.ts")` and `x.ts` moves
- **THEN** the literal names the final path and the call stays inside the function body

#### Scenario: A fault patch

- **WHEN** a patch under the verification folder names a moved file in its header lines
- **THEN** both header lines name the final path

#### Scenario: A census that walks a directory

- **WHEN** a test or a script outside the plan names, in a string or in the literal segments of a path join, a directory the plan moves a source file or a resource out of
- **THEN** the report lists that file with the directory, so that its population can be compared before and after

#### Scenario: An unreadable mock argument

- **WHEN** a test passes to `mock.module` an expression the tool cannot evaluate and the plan does not list that test
- **THEN** the run refuses with `unresolved-reference` and writes nothing

### Requirement: Declarations follow the move

`direct` SHALL re-key every `exceptions` entry of a declaration that names a moved file to the mapped path, keep the list sorted and unique, and rewrite the condition of each such entry to the form the conventions give under the catalogue of the tree. It SHALL change nothing else in a declaration and SHALL list every declaration it edited.

#### Scenario: An exception that names a moved file

- **WHEN** a declaration excepts two files and a plan moves both so that their order by path changes
- **THEN** both entries name the final paths, the list is sorted, and every other field of the declaration is byte for byte the same

#### Scenario: The condition changes its form

- **WHEN** a plan moves an excepted file from a flat root into the root of the row that plans it
- **THEN** the condition of that entry has the form the conventions give for the new target

### Requirement: Resources move with the file that reads them

`direct` SHALL move a file that reads its own location only when the plan lists it with the paths it reads, SHALL move each listed resource byte for byte, and SHALL refuse a listed path that neither exists nor is a resource of the plan. Unless the plan states that the lookup is edited, it SHALL refuse a move after which the relative path from the directory of the file to a read path differs.

#### Scenario: A file that reads its own location without a listing

- **WHEN** a plan moves a file that uses `import.meta.url` in code and does not list it
- **THEN** the run refuses with `path-sensitive`

#### Scenario: A bundle

- **WHEN** a plan moves a page file, lists the template and the icons it reads, and moves them as resources
- **THEN** each resource lies at its final path with the same bytes and nothing remains at the old paths

#### Scenario: A lookup that would miss

- **WHEN** a plan moves a file one level deeper while the directory it reads beside itself stays, and the plan does not state an edited lookup
- **THEN** the run refuses with `path-sensitive`

#### Scenario: A missing resource

- **WHEN** a listed path does not exist and no resource move produces it
- **THEN** the run refuses with `resource`

### Requirement: A claim into a declared module is refused

`direct` SHALL refuse a move whose destination lies in a declared module while a file outside that module imports the source.

#### Scenario: A test still imports the file

- **WHEN** a plan moves a file into the root of a declared module and a test imports that file
- **THEN** the run refuses with `declared-destination` and names the test

#### Scenario: Only the module imports the file

- **WHEN** every importer of the source lies in the declared module of the destination
- **THEN** the move is accepted

### Requirement: The relocation is proven against its base

The command `verify` SHALL compare the tree with a base revision under a direct plan, give every changed, added or removed path exactly one class with a fixed accepted difference, compare both import graphs and every load set with the mapping applied, and exit 1 when a path has no class or a comparison differs. Its report SHALL hold the count of each class, the diff of every file edited by hand, each changed line once with three lines of context, and every finding.

#### Scenario: A moved file that names another moved file by its whole path

- **WHEN** a moved file holds, in a string, the repository-relative path of another moved file, and that string names the final path after the move
- **THEN** the file is classed as moved without a finding, and a string changed in any other way is a finding

#### Scenario: A comment

- **WHEN** a moved file or an importer differs from its base file only inside a comment
- **THEN** the comparison reports no finding, because comments are not compared

#### Scenario: A moved file with an added statement

- **WHEN** a moved file differs from its base file by one statement besides its specifiers
- **THEN** the report holds a finding for that file and the command exits 1

#### Scenario: A re-wrapped import

- **WHEN** the formatter split an import statement over two lines because its specifier grew
- **THEN** the file is classed as an importer without a finding

#### Scenario: A lost dynamic importer

- **WHEN** an importer's dynamic import of a moved file became a static import
- **THEN** the graph comparison reports the edge and the command exits 1

#### Scenario: A resource that disappeared

- **WHEN** a resource of the plan exists at neither path
- **THEN** the report holds a finding of the resource class

#### Scenario: A move that turns an import against the order

- **WHEN** a plan moves a file that a domain file imports under the root of a host row, and the import is unchanged
- **THEN** the comparison of directions reports that import as a proposal the base did not have, and the command exits 1

#### Scenario: A registry ordered by path

- **WHEN** a table keyed by path holds the same lines as before under the mapping, in another order
- **THEN** the file is classed as a registry without a finding, and a table that lost or gained a line is a finding

#### Scenario: The report and its own folder

- **WHEN** the report is written into the folder of the change and the command runs again
- **THEN** the second report equals the first, because the folder of the change counts as one entry

#### Scenario: An unexplained file

- **WHEN** a file outside the plan, the reference set and the regenerated records differs from the base
- **THEN** the report lists it without a class and the command exits 1

### Requirement: A direct relocation is idempotent and previewable

`direct` with the dry-run option SHALL report every edit and refusal and write nothing. A second run on a fully applied plan SHALL change nothing and exit 0. A tree that holds some moves of the plan as applied and others as fresh SHALL be refused, and a run SHALL NOT resume. The report SHALL list the regeneration commands in order, and the tool SHALL edit no generated file and no baseline file itself.

#### Scenario: A dry run on the real tree

- **WHEN** `direct` runs with the dry-run option on a plan of real files
- **THEN** the size and modification time of every file of the reference set are unchanged and no destination exists

#### Scenario: A second run

- **WHEN** `direct` is run twice on the same plan
- **THEN** the second run reports no change and every file is byte for byte the same

#### Scenario: A run that was interrupted

- **WHEN** a run was killed after it wrote some files and `direct` runs again on the same plan
- **THEN** it refuses with `inconsistent`, changes nothing, and the tree is restored from the index before the run is repeated

#### Scenario: The package list

- **WHEN** a plan moves a file the package ships
- **THEN** the package list is unchanged by the run and the report lists the command that rewrites it
