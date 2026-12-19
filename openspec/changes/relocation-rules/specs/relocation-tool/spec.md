# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
