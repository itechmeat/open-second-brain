# source-layout Specification

## Purpose

Where the source files of the planned modules of Open Second Brain lie after the combined relocation of the modularity programme, how each place was derived, and the kept map from old paths to final paths that later changes read.

## Requirements

### Requirement: The claimed files lie under their planned roots

Every file that the rules of the combined relocation assign to a catalogue row SHALL lie under the root of that row, and the measurement of each such row SHALL list as planned outside its root only the files the rules hold, each with the condition under which it moves, and the validated shims the derivation names.

#### Scenario: A row with a new root

- **WHEN** the row `core/claims` is measured after the relocation
- **THEN** its files lie under `src/core/claims/`, the feeder directories `src/core/brain/truth/` and `src/core/brain/entities/` hold no source file, and no planned file is listed outside the root

#### Scenario: A feeder that carried the root's name

- **WHEN** the files of `src/core/brain/dream-queue/` are looked up after the relocation
- **THEN** they lie under `src/core/dream/queue/` with their relative paths kept

#### Scenario: A held file

- **WHEN** the row `core/runtime` is measured
- **THEN** `src/core/config.ts` is its only planned file outside the root, and the rules state the condition under which it moves

#### Scenario: A row without a module change

- **WHEN** the row `core/audit` is measured after the relocation
- **THEN** its files lie under `src/core/audit/`, each feeder unit as a subdirectory under its last path segment, and its planned owner of every file is the one the catalogue gave before

#### Scenario: The briefs

- **WHEN** the row `core/brain/temporal` is measured after the relocation
- **THEN** the briefs lie under `src/core/brain/temporal/`, the two files of their feeder under `temporal/render/`, none is planned for `core/delivery`, and no file of the row lies outside its root

#### Scenario: A renamed row

- **WHEN** a declaration, a catalogue row or a registration file is searched for the name `core/machine`
- **THEN** none holds it: the row is `core/runtime` and the registration files are named after it

### Requirement: The files that stay are named with their reason

The combined relocation SHALL NOT move a feeder of a module that is already declared while files outside that module import it, a feeder of the storage row, a file no row plans and no `explicit` entry of the rules assigns to a row, a validated shim, or a file the rules hold, and its design SHALL list each of these kinds with its count and its reason. A file that stays SHALL keep its planned owner.

#### Scenario: A feeder of a declared module

- **WHEN** a file planned for the declared sessions module lies outside its root and a test imports it
- **THEN** the relocation leaves it where it is, and the tool refuses a plan that would move it

#### Scenario: An owner changed without a move

- **WHEN** the catalogue of the head plans a file that did not move for another row than the catalogue of the base
- **THEN** the acceptance fails, because a catalogue edit of a relocation follows the moves only

### Requirement: The relocation left no shim and no old path

No source file SHALL remain at a path the combined relocation moved a file from, the number of relocation shims SHALL equal the number before it, and no import edge, literal alternate loader, mock path or path reference in the reference set SHALL name such a path.

#### Scenario: An old flat-root path

- **WHEN** `src/core/brain/doctor.ts` is looked up after the relocation
- **THEN** it does not exist, and its importers import `src/core/brain/doctor/run.ts`

#### Scenario: A forwarding file at an old path

- **WHEN** a change writes a re-export file at a path the relocation vacated
- **THEN** the boundaries gate rejects it as a shim at a path that held no source file before the change

#### Scenario: The former configuration barrel of search

- **WHEN** `src/core/search/index.ts` is looked up after the relocation
- **THEN** it does not exist, its content lies unchanged at `src/core/search/search-config.ts`, and every former importer imports that file

### Requirement: The move list is derived from the rules

The move list SHALL be the output of the derivation command on the merged base for the committed rules file, and SHALL NOT be edited by hand. A file of a listed row that the rules neither move nor hold SHALL stop the derivation.

#### Scenario: A plan edited by hand

- **WHEN** one destination of the committed move list is changed by hand
- **THEN** the check form of the derivation exits 1 and names the entry

#### Scenario: A file added to a feeder before the move

- **WHEN** the base gains a file in a feeder directory of a listed row after the rules were written
- **THEN** the derivation gives it the destination of the rule, and the committed move list differs until it is derived again

#### Scenario: A rule that lost its file

- **WHEN** an explicit rule names a file the base no longer holds
- **THEN** the derivation refuses and writes no move list

### Requirement: The relocation changed nothing but paths

Against its base, the combined relocation SHALL leave every moved source file equal apart from its relative specifiers and the whole-path references the move list explains, every importer equal apart from specifiers and path references, every packaged resource equal in bytes, the import graph equal under the mapping in both directions, and the load set of every load point equal under the mapping. Every changed file SHALL be explained by the equivalence report, with zero findings.

#### Scenario: A statement added to a moved file

- **WHEN** a moved file differs from its base file by a statement
- **THEN** the equivalence check exits 1 and names the file

#### Scenario: A lazy load made static

- **WHEN** a dynamic import of a moved file became a static import
- **THEN** the equivalence check reports the edge, and the exact comparison of load sets reports the files added at the load point

#### Scenario: A resource of the pulse page

- **WHEN** the shell page and the icons are read through an unpacked package after the relocation
- **THEN** each has the bytes it had before, read from the moved directory

#### Scenario: An unexplained edit

- **WHEN** the pull request holds an edit to a file that the plan, the reference set, the regenerated records and the list of hand-edited files do not explain
- **THEN** the equivalence check lists the file without a class and exits 1

### Requirement: Surfaces, stores and protocols are unchanged by the relocation

The command, tool and plugin surface snapshots, the store golden data, the upgrades from every released store, the start-up smoke and the model checks with their words SHALL be the same before and after the combined relocation. No recorded expectation SHALL be regenerated in it, and none SHALL be edited other than in a path the move list explains or in a census count the next requirement admits.

#### Scenario: The surface snapshots

- **WHEN** the three surface checks run on the head
- **THEN** they pass against snapshot files that are byte for byte those of the base

#### Scenario: A recorded fixture that names paths

- **WHEN** a recorded fixture or a census table names a moved file
- **THEN** it differs from the base only in those paths, and in the order of its lines where it is ordered by path

#### Scenario: A fault patch

- **WHEN** a seeded fault of a modelled protocol is applied after the relocation
- **THEN** the patch applies to the file at its final path and its property reports the named wrong result

### Requirement: A census holds the mapped population

The population of every census test SHALL be its base population with the move list applied, plus the files that enter it by the move, each named in its entry of the list of hand-edited files, and an expected count of a census SHALL change only to the size of that population.

#### Scenario: A census that walked a vacated directory

- **WHEN** a census examined files under a directory the relocation moved files out of
- **THEN** it examines the same files at their final paths plus the files that enter it by the move, each named in its entry of the list of hand-edited files, and an expected number changes only to the size of that population

### Requirement: Records are regenerated by commands

The boundary baseline, the cut list, the feature catalogue index, the package list and the OpenClaw bundle SHALL be the output of their commands on the relocated tree. A baseline entry SHALL be re-keyed only to the path the move list maps its file to, or end where its file became host code and the entry names no breach any more.

#### Scenario: A second regeneration

- **WHEN** each regeneration command is run again on the head
- **THEN** no file changes

#### Scenario: A new breach in the relocation

- **WHEN** the relocated tree holds a breach of a Static rule at a path the move list does not map a recorded file to
- **THEN** the boundaries check with the move list fails, although the path appeared in the same change as a recorded file vanished

### Requirement: The catalogue page follows the data file in its Modules table

The Modules table of the page form of the catalogue SHALL be the one its render command prints from the edited data file, and the other tables of the page SHALL stay as they were measured.

#### Scenario: The catalogue check on the head

- **WHEN** the catalogue check compares the page with the data file after the relocation
- **THEN** its Modules table and the names of the tier 2 modules agree with the data file, and no other table of the page was rewritten

### Requirement: Declarations and inventories follow the moved files

Every `exceptions` entry of a declaration that names a moved file SHALL name its final path with its condition in the form the conventions give, every other field of the declaration SHALL be unchanged, and an inventory of the files of a unit SHALL hold a row for every file that entered the unit.

#### Scenario: The sessions declaration

- **WHEN** the boundaries check runs on the head
- **THEN** every entry of the sessions declaration names an existing file at its final path, and no entry names the row `core/machine`

#### Scenario: A file enters the storage unit

- **WHEN** the two migration files lie under `src/core/store/`
- **THEN** the inventory of the storage remainder holds a row for each, and its test passes

### Requirement: A server from before the relocation is told to restart

A long-lived server of a checkout install that started before the relocation, from code that holds the guard for a shipped path that is gone, SHALL refuse the first write after its next look at the tree, at most one check interval of the guard after its last look, with the message to restart the session. The pull request of the relocation SHALL state that sessions of a checkout install are restarted after the pull, since a read that loads a moved file lazily fails until then.

#### Scenario: A write after the pull

- **WHEN** a server started on the base and its tree is then moved to the head
- **THEN** a write made once the check interval of the guard has passed since its last look is refused with the restart message

#### Scenario: The guard is removed

- **WHEN** the same case runs with the comparison of the tree taken out
- **THEN** the write goes on, and a later lazy load of a moved file fails

### Requirement: The path map is kept

The move list of the combined relocation SHALL be kept in the archived change, its equivalence report SHALL NOT be committed, the pull request SHALL state the summary of that report and the command that reproduces it, and a later move plan SHALL NOT move a file the list already moved.

#### Scenario: A later change looks up a file

- **WHEN** a later change of the programme needs the final path of a file its design named by an old path
- **THEN** the archived move list gives it

#### Scenario: A second move of the same file

- **WHEN** a later plan names as a source a destination of the archived move list
- **THEN** its design states the change of the destination rule as a change of its own, since a plan names the final place of a file

### Requirement: A flat-root file moves when its place is final

A file SHALL leave a flat root only for a place under the root of its own row, or into the entry unit that alone ships its use, and SHALL move once. The first such move SHALL take the 40 files of its move list. A file that code outside a declared module imports SHALL stay until the door of that module can serve those imports.

#### Scenario: A file whose place is final

- **WHEN** a contributor looks up `src/core/brain/response-shape.ts` after the move
- **THEN** it lies at `src/core/answers/response-shape.ts`, and no file is left at the old path

#### Scenario: A file that has to wait

- **WHEN** a contributor asks why `src/core/config.ts` still lies in the flat root
- **THEN** the catalogue gives its owner, and the move list does not name it

#### Scenario: A file enters its door later

- **WHEN** a door can take a file that stayed
- **THEN** the file moves into that module, and this is its first move

### Requirement: The first flat-root move changes paths only

The 40 files SHALL move in one direct relocation whose plan the derivation prints, with no shim, no changed declaration of code and no deleted file. Every load point SHALL load the same set of files under the mapping. Every moved file SHALL keep the catalogue row it had on the base, no row SHALL be added, and no module SHALL join a cycle.

#### Scenario: The comparison of loads

- **WHEN** the loads of base and head are compared with the plan and the exact option
- **THEN** no point, file or set differs, and the command exits 0

#### Scenario: The page template

- **WHEN** the explorer page is written from an installed package after the move
- **THEN** it has the same bytes, and the lookup in `explorer.ts` is the only edit by hand in a moved file

### Requirement: A move of shipped files names the processes to restart

The changelog of a pull request that removes or moves shipped source files SHALL list the old and new paths, and SHALL say that a checkout restarts its sessions, the shared server process and the pulse watch service after the pull, with the command for each.

#### Scenario: A read in an old process

- **WHEN** a process started before the pull loads a moved file at its first use
- **THEN** the read fails or mixes old and new files until the restart, and the changelog says so

#### Scenario: The shared server

- **WHEN** the version did not change and a new session joins a shared server from before the pull
- **THEN** the restart of the session alone does not help, and the changelog gives `o2b mcp shared drain`

### Requirement: The creation of a store lies with the installation

The step that creates the configured store of a machine and binds the machine to it SHALL lie under the root of `core/install`, the catalogue SHALL name `core/install` as its owner, and no file SHALL remain at its former path under `core/upkeep`.

#### Scenario: Looking up the step

- **WHEN** the file that declares `ensureBrainStore` is looked up
- **THEN** it is `src/core/install/init-store.ts`, and nothing lies at `src/core/upkeep/init-store.ts`

#### Scenario: Installation without upkeep

- **WHEN** the imports of `core/install` are measured after the move
- **THEN** none leads to `core/upkeep`

#### Scenario: A store is created

- **WHEN** a brain is initialised on a machine with no store, or the store migration creates one
- **THEN** the store, its identity, the claims and the messages are the same as before the move
