# module-boundaries Specification

## Purpose

The program that reads the import graph of the `src/` tree of Open Second Brain as `docs/module-conventions.md` defines it, reports where the tree stands against the Static rules of that document and, in later changes, enforces them.

## Requirements

### Requirement: Import edges are read with a parser

The program SHALL read every file under `src/` whose name ends in `.ts` and that has a unit with the TypeScript parser, once, and SHALL derive import edges from syntax nodes only, never from a pattern over the text. It SHALL recognise the five forms of an import edge that the conventions define.

#### Scenario: Text that looks like an import

- **WHEN** a source file holds the text of an import statement inside a comment or a string
- **THEN** no edge is created for it

#### Scenario: The five forms

- **WHEN** a file holds an `import ... from` statement, a side-effect import, a re-export (`export *` included), a dynamic `import()` with a string literal and an `import("x").T` in type position
- **THEN** each creates an import edge

### Requirement: Every edge carries the kinds the conventions give it

An import SHALL be type-only when it is a whole statement `import type` or `export type` or the type position form, value for every other static form, and dynamic for an `import()` expression. All imports of one file that resolve to one target SHALL be one edge that carries the set of their kinds; an edge is a run-time edge unless its only kind is type-only.

#### Scenario: Inline type modifiers

- **WHEN** a statement imports only names marked with an inline `type` modifier
- **THEN** its edge has the value kind

#### Scenario: A type and a value import of the same file

- **WHEN** one file imports another once with `import type` and once by value
- **THEN** the graph holds one edge between them with both kinds, and the edge is a run-time edge

#### Scenario: A computed dynamic import

- **WHEN** a file calls `import()` with an argument that is not a string literal
- **THEN** no edge is created and the count of unresolved dynamic imports of that file grows by one

### Requirement: Relative specifiers resolve exactly as written

A relative specifier SHALL be resolved against the directory of the importing file exactly as written, with no extension added and no index file looked up. A relative specifier that names no existing file, or that resolves outside the repository, SHALL be reported as an extraction error and SHALL create no edge. Paths SHALL be compared by exact string on every platform, also where the file system ignores letter case.

#### Scenario: A specifier without its extension

- **WHEN** a file imports `./b` while `b.ts` exists beside it
- **THEN** the program reports an unresolved specifier for that file and exits with code 1

#### Scenario: A difference in letter case

- **WHEN** a file imports `./B.ts` while only `b.ts` exists beside it, or `src/core/fs/a.ts` imports `../../../Package.json` while only `package.json` exists
- **THEN** the specifier is reported as unresolved on every platform, Windows included

#### Scenario: A specifier that leaves the repository

- **WHEN** a relative specifier resolves to a path above the repository root
- **THEN** it is reported as outside the repository, whether or not a file exists there

#### Scenario: A directory

- **WHEN** a relative specifier names a directory
- **THEN** it is reported as unresolved

### Requirement: Targets are named as the conventions name them

A target that is a source file SHALL be named by its path relative to the repository root with forward slashes. A relative specifier that names an existing file which is not a source file SHALL become an external target written as its path relative to the repository root with a leading `./`. Any specifier that is not relative SHALL be an external target kept as written. A source target and an external target SHALL never be merged, also when their text is equal.

#### Scenario: A file outside the source tree

- **WHEN** a source file imports the `package.json` of the repository by a relative specifier
- **THEN** the edge has the external target `./package.json`

#### Scenario: A package named like a source path

- **WHEN** one file imports `./b.ts` and also the bare specifier `src/cli/b.ts`
- **THEN** the graph holds two edges, one to the source file and one to the external target, and only the first can be part of a cycle

### Requirement: Units follow from the path

The program SHALL map every file under `src/`, of any extension, to its unit by rule L3 from the path alone, and SHALL name a unit by the path of its root relative to `src/` with forward slashes. The files directly in `src/core` and directly in `src/core/brain` SHALL form the two flat roots. A file directly in `src/` SHALL be reported as an extraction error and left out of the graph.

#### Scenario: A file deep in a unit

- **WHEN** a file lies at `src/core/brain/sessions/a/b.ts`
- **THEN** its unit is `core/brain/sessions`

#### Scenario: A new top directory

- **WHEN** a directory other than `core` is added directly under `src/`
- **THEN** its files form one entry unit named after it, with no change to the program

### Requirement: Declarations are discovered from the inventory of all files

Units, declarations and layout facts SHALL be derived from an inventory of every file under `src/`, not from the TypeScript files alone. A unit that is not a flat root and whose root holds a `module.json` SHALL be counted as declared, also when it holds no other file. A `module.json` anywhere else SHALL be counted as misplaced. The gate SHALL read the contents of placed declarations to enforce the module rules. A malformed declaration SHALL still count as placed when its path qualifies.

#### Scenario: A unit root with only a declaration

- **WHEN** `src/core/fs/module.json` exists and the directory holds no TypeScript file
- **THEN** the unit `core/fs` exists and is counted as declared

#### Scenario: A file of another extension in a flat root

- **WHEN** a file `src/core/notes.json` is added
- **THEN** it is counted among the files of that flat root and one L4 record names it

#### Scenario: A declaration deeper inside a unit

- **WHEN** a `module.json` lies in a subdirectory of a unit or in a flat root
- **THEN** it is counted as misplaced and one L5 record names it

### Requirement: Importers outside the source tree are part of the graph

The program SHALL read the TypeScript files of the roots outside `src/` that import source files (`tests`, `hooks`, `scripts`, `plugins`) and SHALL keep their edges to source files in a collection of their own. Such an importer has no unit. It SHALL enter no cycle, no direction fault and no count of the source tree, and what it cannot resolve SHALL be no error.

#### Scenario: A test imports an inner file

- **WHEN** a file under `tests/` imports a file under `src/core/fs/`
- **THEN** the graph holds that edge among the importer edges, and the figures of the source tree are the same as without the test

### Requirement: Cycles are maximal components at file level and at unit level

The program SHALL find the cycles among source files and among units over three sets of edges between source files: all edges, run-time edges and value edges. A cycle SHALL be a maximal strongly connected component of at least two members; an edge from a member to itself makes none, and edges inside one unit make no unit cycle. For each set it SHALL report the number of cycles, their sizes in descending order and the number of members.

#### Scenario: A cycle closed only by a type import

- **WHEN** two files import each other and one of the two imports is a whole statement `import type`
- **THEN** they form a cycle over all edges and no cycle over run-time or value edges

#### Scenario: A cycle closed only by a dynamic import

- **WHEN** two files import each other and one of the two imports is a dynamic `import()` with a string literal
- **THEN** they form a cycle over all edges and over run-time edges, and no cycle over value edges

#### Scenario: Overlapping rings and a self import

- **WHEN** three files import each other in a ring with one more edge across it, and a fourth file imports itself
- **THEN** exactly one cycle of three is reported and the fourth file is in none

### Requirement: Unit cycles are computed without the flat roots and again with them

By default the two flat roots SHALL be no members of the unit graph: an edge with an end in a flat root joins no units. The report SHALL also give the unit cycles with each flat root counted as one unit, under a separate key.

#### Scenario: A path that exists only through a flat root

- **WHEN** unit A imports one file of a flat root, another file of that flat root imports unit B, and unit B imports unit A
- **THEN** no unit cycle is reported by default, and one cycle of A, B and the flat root is reported in the figures with flat roots

### Requirement: Direction faults are found

The program SHALL report as a direction fault every edge between two source files, of any kind, in which a file under `src/core` imports a file of an entry unit or a file of an entry unit imports a file of another entry unit, unless both ends lie in declared units or the importing file is given to the program as a validated shim.

#### Scenario: A type-only import across entry units

- **WHEN** a file under `src/cli` imports a file under `src/mcp` with `import type`
- **THEN** the edge is reported as a direction fault

### Requirement: Uses of process state are counted by syntactic form

The program SHALL count, per file and per form, the uses rule C2 lists: the named member accesses of `process` and `Bun`, by name or by string literal; every other reference to those globals; imports of `node:process` or `process` and of their named members; an import of `env` from `bun`; and `homedir` of `node:os` or `os`, reached through a static import, a dynamic import or a destructuring.

#### Scenario: A member access the rules do not list

- **WHEN** a file reads `process.platform` or writes to `process.stdout`
- **THEN** nothing is counted

#### Scenario: A dynamic import of the os module

- **WHEN** a file calls `homedir` on the result of `await import("node:os")`
- **THEN** one use is counted

### Requirement: Uses of child processes are counted by syntactic form

The program SHALL count, per file and per form, the uses rule C3 lists: run-time imports of `node:child_process` or `child_process`; the member accesses `Bun.spawn`, `Bun.spawnSync` and `Bun.$`, by name or by string literal; and imports of `spawn`, `spawnSync` or `$` from `bun` of any kind, type-only ones included.

#### Scenario: A type-only import of the child process module

- **WHEN** a file imports a type from `node:child_process` with `import type`
- **THEN** nothing is counted under rule C3

#### Scenario: A type-only import of spawn from bun

- **WHEN** a file holds `import type { spawn } from "bun"`
- **THEN** one use is counted under rule C3

### Requirement: A count is not changed by a rename or a shadowed name

The program SHALL resolve, from the syntax of the one file, whether a name refers to a binding the file declares. A local binding named like a global SHALL count nothing, and a name the file binds to an import of the process, `bun` or `os` module SHALL count like the global or module it stands for. A file that hands a global or one of its members to another name SHALL be marked, and the report SHALL state the number of marked files, whose counts are a lower bound.

#### Scenario: A shadowed local replaced by the global

- **WHEN** a function with a parameter named `process` reads `process.env`, and the parameter is then renamed so that the same expression reads the global
- **THEN** the count of that file rises from 0 to 1

#### Scenario: An import under another name

- **WHEN** a file imports the default export of `node:process` as `p` and reads `p.env`
- **THEN** one `process.env` use is counted

#### Scenario: An alias of the global

- **WHEN** a file assigns `process` to a variable or destructures it
- **THEN** one other use of `process` is counted and the file is marked

### Requirement: Excluded loading forms and export stars are counted

The program SHALL count, per file, the calls of the loading forms rule L1 excludes (`require`, `module.require`, `createRequire` and `import.meta.require`, also when the member is written as a string literal or `createRequire` is imported under another name), an import-equals declaration of an external module, and the `export *` statements rule D2 excludes.

#### Scenario: A require call

- **WHEN** a source file calls `require("x")`
- **THEN** one loading form is counted for that file and no import edge is created

#### Scenario: createRequire under another name

- **WHEN** a file imports `createRequire` from `node:module` as `make` and calls `make`
- **THEN** one loading form is counted

#### Scenario: An import-equals alias of a namespace member

- **WHEN** a file holds `import x = Ns.A`
- **THEN** nothing is counted

### Requirement: The report states the progress numbers

The program SHALL offer a report form, `bun run boundaries:report`, as text and, with `--json`, as JSON with a schema number. The report SHALL state the counts of files, units, declarations, importers and edges, the cycles of the three edge sets, the direction faults, the reach of each entry unit into `src/core`, the counted uses and the breach records by rule id.

#### Scenario: The JSON form

- **WHEN** `bun run boundaries:report -- --json` runs with a valid catalogue
- **THEN** stdout holds one JSON object and nothing else, with the key `schema` set to the numeric version of the report format

#### Scenario: Reach into the core

- **WHEN** files of an entry unit import files under `src/core`
- **THEN** the report gives, for that entry unit, the number of distinct files under `src/core` it imports

### Requirement: The report is deterministic

Two runs over the same tree SHALL give identical bytes in the JSON form, with forward slashes on every platform and with no absolute path and no time.

#### Scenario: Two runs

- **WHEN** the JSON report is produced twice from an unchanged tree
- **THEN** the two outputs are identical

#### Scenario: A platform with another path separator

- **WHEN** the graph is built on a platform whose path separator is a backslash
- **THEN** every path of every file, unit, edge, importer and error in it uses forward slashes

### Requirement: The report is not a gate

The report form SHALL exit with code 0 regardless of findings, with code 1 for extraction errors or a missing or invalid module catalogue, and with code 2 for invalid arguments. These exit rules apply only to the report. CI and the pre-commit hook SHALL run the separate check, which fails on gate findings including extraction errors.

#### Scenario: The catalogue cannot be read

- **WHEN** the report runs with a missing or invalid catalogue
- **THEN** it names the error on stderr, prints no report and exits with code 1

#### Scenario: A tree with direction faults and cycles

- **WHEN** the report runs on a tree that holds direction faults, cycles and counted uses
- **THEN** it prints them and exits with code 0

#### Scenario: An unknown argument

- **WHEN** the script is started with no argument or with an argument it does not know
- **THEN** it prints a usage line on stderr, nothing on stdout, and exits with code 2

#### Scenario: The real tree gains an unresolved import

- **WHEN** a later change leaves an unresolved relative import in `src/`
- **THEN** the report command exits with code 1 and names it, the report tests still pass and the gate fails

### Requirement: Breaches are produced in the two shapes of a baseline entry

The program SHALL produce, for rules L1, L4, L5, D2, Y2, C2 and C3, one sorted record per breach in a shape rule B1 gives a baseline entry: for a breach that is an import edge, the rule, the file and the target; for any other, the rule, the file and the number of breaches of that file. The rule id of a record SHALL be able to name every Static rule of the conventions. C2 and C3 records SHALL be produced for files under `src/core` that are not given to the program as host code.

#### Scenario: A file directly in a flat root

- **WHEN** a file lies directly in `src/core` or directly in `src/core/brain`
- **THEN** one L4 record names it

#### Scenario: A forbidden import replaced by another

- **WHEN** a file under `src/core` replaces its import of `node:child_process` by an import of `child_process`
- **THEN** the old record is gone and a new record with the new target exists, although the number of forbidden imports is unchanged

#### Scenario: Process state in an entry unit

- **WHEN** a file under `src/cli` calls `process.exit`
- **THEN** the use is counted in the report and no C2 record is produced for it

### Requirement: The run fits a time budget

The report form SHALL finish within eight seconds on Linux on the tree of the repository. The tests of the program SHALL read the real tree exactly once, in one test file.

#### Scenario: Running the report on the repository

- **WHEN** `bun run boundaries:report` runs on the repository on Linux
- **THEN** the elapsed time it prints is below 8000 milliseconds

#### Scenario: A flat root is emptied

- **WHEN** a later change relocates the last file out of a flat root
- **THEN** the tests of the program pass without an edit
