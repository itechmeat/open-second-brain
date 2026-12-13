# Spec Delta

## Purpose

The program that performs the relocation procedure of the module conventions of Open Second Brain (rules R1 to R5 of `docs/module-conventions.md`) on a move plan, in three separate steps, and refuses what the procedure excludes.

## ADDED Requirements

### Requirement: A move plan drives three separate commands

The tool SHALL read a move plan, a list of old and new paths with the condition under which the shims are removed, and SHALL perform exactly one step of the procedure per run: `move`, `rewrite` or `remove`. It SHALL validate the whole plan before its first write, and a plan with one refused move SHALL change nothing.

#### Scenario: One move of a plan is refused

- **WHEN** a plan holds two moves and one of them is refused
- **THEN** the run exits with a failure, names the refused move with its reason code, and no file of the tree has changed

#### Scenario: A plan that cannot be read

- **WHEN** a plan has an unknown key, a path with a backslash, a path named twice or a new path that is the old path of another move
- **THEN** the run exits with the code for wrong input and changes nothing

### Requirement: The first step moves the file and leaves the exact shim

`move` SHALL write the file at its new path with only its relative specifiers changed, so that each resolves to the same file as before and a specifier to a file moved by the same plan resolves to that file's new path. It SHALL leave at the old path a shim in exactly the form of rule R2, with the line for a default export exactly when the file has one, and SHALL retarget an existing shim that pointed at the moved file. It SHALL change no import edge that targets the old path.

#### Scenario: A file without a default export

- **WHEN** a file is moved to another directory
- **THEN** the old path holds two lines, the marker line with the condition of the plan and `export * from "<relative specifier of the new path>";`, and nothing else

#### Scenario: A file with a default export

- **WHEN** the moved file exports a default
- **THEN** the shim holds the third line `export { default } from "<same target>";`

#### Scenario: Two files that import each other move together

- **WHEN** a plan moves a file and a file it imports
- **THEN** the import in the moved file resolves to the new path of the other file and not to its shim

#### Scenario: Importers are left alone

- **WHEN** another source file or a test imports the old path
- **THEN** that import is unchanged after `move`

### Requirement: The first step updates references that are not imports

`move` SHALL rewrite, in a fixed reference set of the repository, the old path written relative to the repository root, matched as a whole path, and in test files the first argument of `mock.module` that resolves to the old path. It SHALL never edit history or generated files, and SHALL report the regeneration commands that are due and the mock arguments it could not read.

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

`rewrite` SHALL rewrite every import edge that targets the old path, in each of the five forms of an import edge, in the source tree and in the importer roots outside it, to the door of the declared module that holds the new path when the door exports every name the import uses, and otherwise to the new path. It SHALL fail when an edge to the old path remains afterwards.

#### Scenario: A dynamic import and a type import

- **WHEN** one file imports the old path with `import("...")` and another with `import("...").T` in type position
- **THEN** both specifiers resolve to the new path after `rewrite`

#### Scenario: The door exports the name

- **WHEN** the new path lies in a declared module whose door re-exports the imported name from the relocated file, and the importer is a source file outside that module
- **THEN** the import targets the door

#### Scenario: The door lacks the name

- **WHEN** the door does not export a name the import uses
- **THEN** the import targets the new path and the report lists the edge as kept

### Requirement: The third step removes a shim nothing imports

`remove` SHALL delete the shim of a move only when no import edge of the tree targets it, and SHALL otherwise refuse the plan and name the importers.

#### Scenario: A test still imports the old path

- **WHEN** one test file still imports the old path
- **THEN** `remove` exits with a failure, names that test file, and the shim is still there

### Requirement: What the shim procedure excludes is refused with a reason

The tool SHALL refuse, with a fixed reason code per cause, a move whose old path is the door of a declared module, an entry file, a file with path-sensitive behaviour, a shim, a test file or declaration file, or not a source file; a move whose new path is occupied, lies directly in `src/` or lies directly in a flat root; and a move whose state on disk fits no step.

#### Scenario: An entry file

- **WHEN** the old path tests `import.meta.main`, or is named in `package.json` or under `bin/`, or is on the tool's list of entry files
- **THEN** the move is refused with the code `entry`

#### Scenario: A file that reads its own location

- **WHEN** the old path uses `import.meta.url` in code
- **THEN** the move is refused with the code `path-sensitive`

#### Scenario: The same words in a comment

- **WHEN** a file names `import.meta.url` only inside a comment
- **THEN** the move is not refused for it

#### Scenario: A listed entry file disappears

- **WHEN** a path on the tool's list of entry files no longer exists in the real tree
- **THEN** a test fails until the list is corrected

### Requirement: Overlapping plans are refused

Given other plans, the tool SHALL refuse a plan when the paths its command would create, delete or edit meet those of another plan for the same command on the same tree, or when two plans share an old or a new path, and SHALL name the shared paths.

#### Scenario: Two plans edit one document

- **WHEN** two plans move different files and one document names both old paths
- **THEN** `move` of either plan, given the other, is refused with the code `overlap` and names the document

#### Scenario: The other plan is already applied

- **WHEN** the step of the other plan is already applied to the tree
- **THEN** it overlaps nothing

### Requirement: Every command is idempotent and resumable

A command run again on its own result SHALL change nothing and exit with success, and a `move` that was interrupted after the new file was written SHALL complete on the next run.

#### Scenario: A second run

- **WHEN** `move` is run twice on the same plan
- **THEN** the second run reports no change and every file is byte for byte the same

### Requirement: A dry run writes nothing

With the dry-run option every command SHALL report what it would change and SHALL write nothing. A test SHALL prove this on the real tree of the repository.

#### Scenario: A dry run on the real tree

- **WHEN** `move` is run with the dry-run option for a relocatable source file of the repository
- **THEN** the size and modification time of every file of the reference set are unchanged, the new path does not exist, and the importers the tool names equal the importers the import graph of the tree names

### Requirement: The result is the same on every platform

Paths SHALL be written with forward slashes in plans and reports and compared by exact string, and a moved file SHALL keep its bytes apart from the rewritten specifiers.

#### Scenario: A plan that differs by letter case

- **WHEN** a plan names an old path that differs from the file on disk only by letter case
- **THEN** the move is refused as missing on every platform, also where the file system ignores letter case
