# relocation-tool Specification

## Purpose

The program that performs the relocation procedure of the module conventions of Open Second Brain (rules R1 to R5 of `docs/module-conventions.md`) on a move plan, in three separate steps, and refuses what the procedure excludes.

## Requirements

### Requirement: A move plan drives three separate commands

The tool SHALL read a move plan, a list of old and new paths with the condition under which the shims are removed, and SHALL perform exactly one step per mutating command, chosen from `move`, `rewrite` or `remove`. It SHALL validate the whole plan before its first write, and a plan with one refused move SHALL change nothing.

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
