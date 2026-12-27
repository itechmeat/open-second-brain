# pulse-board-module Specification

## Purpose

The declared module of Open Second Brain that owns the pulse board: its promises, the values and operations it receives, its light door, the code that reaches it, what it loads, and the evidence for the merge of its records.

## Requirements

### Requirement: The unit is a declared domain module of tier 2

The directory `src/core/pulse/` SHALL be the declared module `core/pulse`, with layer `domain` and tier 2, holding the board's files, its door `index.ts`, its opener `open.ts` and its `module.json`. `allow` SHALL be exactly the declared modules its files import, and every other source file they import SHALL be listed once in `exceptions`. The boundaries report SHALL give it the level declared.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the report counts one more declared module than the base, at the level declared

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names the importing file

#### Scenario: A tier that disagrees with the catalogue

- **WHEN** the declaration states tier 1 while the catalogue row states tier 2
- **THEN** the gate fails on the agreement of declaration and catalogue

### Requirement: The exceptions take the fixed forms

Each entry of `exceptions` SHALL state the condition rule M1 gives for its target, with the owner the catalogue plans for the file. No entry SHALL name a host file, a file of a declared module or a shim, or state that the import is removed. An entry for a file of the egress unit SHALL end when that unit is declared. The module SHALL import the task board, the topics and the dream through their doors alone.

#### Scenario: A condition in another form

- **WHEN** an entry of `exceptions` states a condition other than the form rule M1 gives for its target
- **THEN** the gate fails with a finding of rule M1 that names the entry and the expected form

#### Scenario: A neighbour is declared later

- **WHEN** a later change declares the egress unit while the board still imports one of its inner files
- **THEN** the gate fails with a finding of rule M2 until that change turns the import to the new door

#### Scenario: An inner file of a declared neighbour

- **WHEN** a file of the module imports `src/core/board/provenance.ts` or `src/core/topics/fold.ts`
- **THEN** the gate fails, and neither the baseline nor `exceptions` can record the edge

### Requirement: The door holds the opener and types

`src/core/pulse/index.ts` SHALL export the value `openPulse` and types only. The handle SHALL have the method `groups` and one method for each group pinned in the door test. Each group method SHALL load exactly the files pinned for its group, by literal relative dynamic imports, and return their members, each the identical binding its file declares. Opening the handle SHALL load no file and hold no state.

#### Scenario: The inventory

- **WHEN** the exports of the door and the members of the groups are compared with the pinned inventory
- **THEN** they are equal, every member belongs to one group, and no other value is exported

#### Scenario: The closure of the door

- **WHEN** a fresh process imports the door and opens the handle
- **THEN** `index.ts` and `open.ts` are the only files of the module that are loaded

#### Scenario: A value is added to the door

- **WHEN** the door exports `PULSE_ACTIONS` as a value
- **THEN** the door test fails and names it

### Requirement: Code reaches the module through its door or a recorded edge

The command handlers and every importer the design moves SHALL import only the door. Every other shipped importer SHALL keep only the inner edges recorded at the declaration, each with the disposition the design names, pinned by name in the door test. A new import of an inner file from outside the module SHALL fail the gate.

#### Scenario: The board commands and tool

- **WHEN** a subcommand of `o2b brain pulse` or the tool `brain_pulse` runs before and after the change on brains with equal records
- **THEN** its answer, its exit code and the records it adds are equal but for identifiers and times

#### Scenario: A new inner import

- **WHEN** an outside file that imports the door imports an inner file instead
- **THEN** the gate fails with a finding of rule D1 for that edge

### Requirement: Host values come from the caller

No file of the module SHALL read the process environment, the home folder, the account, this process's identity or uptime or the machine configuration, look at another process, register or remove a signal handler, or start a program. These values and effects SHALL arrive from the caller through the ports of the design.

#### Scenario: A decoy environment

- **WHEN** the process environment and the home folder point at a decoy directory and the caller passes other values
- **THEN** every outcome equals the outcome without the decoy, and the decoy stays byte-identical

#### Scenario: A temporary folder of the process alone

- **WHEN** the temporary folder of the process is set to the working repository while the caller passes other temp roots
- **THEN** the repository stays the project of the call, and it is outside projects only when the caller names it as a temp root

#### Scenario: Another account

- **WHEN** the caller passes an account that differs from the account the process runs as
- **THEN** a folder named as the passed account is withheld from the row of an outdated server, and a folder named as the process's own account is shown

#### Scenario: The account cannot be read

- **WHEN** the caller passes `null` as the account
- **THEN** the last part of the home folder is still withheld, as before

#### Scenario: The dispatcher's stop handlers

- **WHEN** the dispatcher of the change command runs with a host that records its stop handlers
- **THEN** it registers them through the host and removes them through the remover the host returned, and the process's own handlers are unchanged

### Requirement: A missing operation is refused by name

An entry point SHALL check every member its run needs before its first read, write, program start or early answer, and SHALL raise `MissingOperationError` with the name of the member. Before an append, no catch in the module SHALL turn that error into an empty answer, a warning or a success. A write that appended nothing SHALL NOT answer that a change was recorded. A best-effort caller SHALL name the member. An absent member is missing; a member that returns `null` is not.

#### Scenario: The page operation is missing

- **WHEN** a raise is made with view operations that lack `refreshPage`
- **THEN** it is refused by the name `refreshPage`, and no record is appended

#### Scenario: A display name alone that cannot be appended

- **WHEN** a write holds a display name alone, no board record is due, and the settings writer lacks a member, meets a frozen store or no longer accepts the name
- **THEN** the write fails or is refused, and neither stream gets a record

#### Scenario: A display name after a committed record

- **WHEN** the same append fails after a board record of the call was committed
- **THEN** the answer is `ok` with `name_warning`, so the record is not sent again

#### Scenario: The operation that names the view writer is missing

- **WHEN** a raise is made with view operations that lack `viewWriterOf`
- **THEN** it is refused by that name, and no record is appended

#### Scenario: A relayed name without the operations that find it

- **WHEN** a relayed name or relayed letters come with a transcript and without the operations that look for the owner's words
- **THEN** the call is refused by name, nothing is appended, and the quote does not count as found

#### Scenario: A transcript reader without its detection

- **WHEN** a relayed name is checked with session operations that lack `detectAdapterFromHead`
- **THEN** the refusal names it, and no transcript counts as absent

#### Scenario: A question without its secret resolver or a limit

- **WHEN** the check of an ask lacks `resolveSecret` or the length its text is cut to
- **THEN** it is refused by that name before any text is prepared

#### Scenario: A session block without its fence

- **WHEN** the session block is asked for with one member of its input left out
- **THEN** the refusal reaches the caller instead of an empty block

#### Scenario: A hook reports it and goes on

- **WHEN** a member is missing in the start of a session, in the reply hook or at the end of a session
- **THEN** the hook still gives the output that does not come from the board, and the name of the member is on standard error

### Requirement: The environment of a call is unchanged in the shared process

In the shared MCP process the child role of a board write SHALL be read from the environment of the connection that made the call. The module SHALL pass the start of the dispatcher no environment: the caller's start SHALL use the environment it used before, with the configuration path the refresh read when there is one.

#### Scenario: A child session in the shared process

- **WHEN** a board write runs inside a connection of the shared MCP process, and only one of the connection's environment and the server's own marks a child session
- **THEN** the write is refused exactly when the connection's environment marks it, as before

#### Scenario: A child session reads

- **WHEN** a child session reads the board
- **THEN** it gets the board, as before

#### Scenario: The dispatcher's environment

- **WHEN** a board write queues a change while the call's environment differs from the process environment
- **THEN** the start of the dispatcher receives the configuration path and no environment from the module

### Requirement: A write goes to the store it was decided from

Every record the module appends, a renumber and the end of a session included, and every settings record of project names and order SHALL go to the store whose board the write was decided from. A configuration that names another store by then SHALL lead to a refusal or to a write in the first store, never to a record in the other one.

#### Scenario: The watch service after a change of configuration

- **WHEN** the watch service holds store A, an item of A is displaced, and the machine configuration then names store B
- **THEN** no check of the service appends a record to B

#### Scenario: A name set while the configuration changes

- **WHEN** the configuration names another store right after the writer checked it
- **THEN** the name is in the store the board was read from, and the other store gets nothing

### Requirement: A running service publishes only the brain it holds

The watch service SHALL hold the store and the vault of its start. It SHALL use a web setting, a page folder or the change command only after proving, once the value was read, that the configuration still names both. Otherwise it SHALL write no Markdown page and start no change command; its checks and renumbers SHALL go on in the held store. A configuration that cannot be read proves nothing.

#### Scenario: The configuration names another store

- **WHEN** the service of store A runs with the view folder of A, and the configuration then names store B with another view folder
- **THEN** the view folder of B stays empty, and the page of A is left for later

#### Scenario: The configuration names another vault

- **WHEN** the configuration names the same store with another vault, token and view folder
- **THEN** the outcome is the same as for another store, and the state of the web page names the vault

#### Scenario: A write of the page after the configuration changed

- **WHEN** the configuration names another vault and an order or a mark is sent before the next check closes the page
- **THEN** it is refused with status 503 and no record is appended; while the configuration names the held brain, the write is judged by the held vault and carries the agent that configuration names

#### Scenario: The change command of another brain

- **WHEN** the dispatcher holds the queue of A while the configuration names B and the change command of B
- **THEN** it runs nothing and keeps the queue, and the command of A gets the queue once the configuration names A again

### Requirement: The web page closes while the configuration names another brain

At its next check the watch service SHALL close the web page and its open streams, and name the reason once in its log and in the state `watch status` shows. The token of its start SHALL open nothing then, and the page SHALL NOT be served without one. Until that check the applied settings stand. When the configuration names the held brain again, the service SHALL serve by the settings read then and write the page it left.

#### Scenario: Neither token opens the board

- **WHEN** the service of store A runs with the token of A, and the configuration then names store B with another token
- **THEN** after a check neither token gets the board of A, and the log and the state of the web page name the store of B

#### Scenario: The configuration names the held brain again

- **WHEN** the configuration of A is put back while the service runs
- **THEN** the token of A gets the board again, and the page of A shows what changed meanwhile

### Requirement: The board stays in the shared partition

The module SHALL read and write the board and its settings in the shared partition only. A text with a private region SHALL be refused before any record is appended, and a write inside a private operation SHALL be refused. No record of the private partition SHALL reach the board, its snapshot, its index, its page, a session block or the input of the change command.

#### Scenario: A pulse record in the private partition

- **WHEN** the private partition of a store holds a record of the pulse stream
- **THEN** its text is in no answer, snapshot, index, page, session block or change document

#### Scenario: A write inside a private operation

- **WHEN** a raise is made inside an operation whose privacy verdict is private
- **THEN** it is refused, and neither partition gets a record

### Requirement: A frozen store takes no board record

While the store is frozen, every writer of the module SHALL be refused, and no record SHALL be appended. A read, a session block and the page SHALL still show the board. The checks of the watch service SHALL go on as if the renumber had been left to a later check.

#### Scenario: Every writer on a frozen store

- **WHEN** a raise, a mark as seen, an adoption, a move, a display name, an order, a renumber and the end of a session are tried on a frozen store
- **THEN** the store holds the records it held before

#### Scenario: A displaced item on a frozen store

- **WHEN** the watch service checks a frozen store that holds a displaced item
- **THEN** the check ends with the board it read, and the web page shows it

### Requirement: A board write does not touch a vault under migration

A board write SHALL append to the store and to device-local files only, so it SHALL go on while a store migration holds its gate. It SHALL create or change no file of the vault then. A Markdown page whose view folder lies inside that vault SHALL wait: the note of a page left for later SHALL stay, and the first refresh after the gate SHALL write the page. A render pass of the view into such a folder SHALL be refused by the gate.

#### Scenario: A raise during a migration

- **WHEN** a raise, a mark as seen, an adoption, a move, a display name, an order and the end of a session are made while the migration gate of the vault is held
- **THEN** their records are in the store, and every file of the vault is byte-identical

#### Scenario: The view folder lies inside the vault

- **WHEN** a raise and a refresh are made while the gate is held and the page lies in a view folder inside the vault
- **THEN** the vault stays byte-identical and the page is noted as left for later, and the first refresh after the gate is released writes the raised item

#### Scenario: A render pass during a migration

- **WHEN** a render pass of the view runs into a folder inside the gated vault
- **THEN** it is refused with the migration's message and writes no page, and the next pass after the gate renders the view

### Requirement: The local page lives in the host group

The live web page of the board, its server, its packaged files, the watch service and its service unit SHALL lie under `src/core/pages/pulse/`. No file of the module SHALL import a file under `src/core/pages/`, and no file of the human view SHALL import the page service. The page, its address, its port, its secret and its served bytes SHALL be the same as on the merged base.

#### Scenario: The board does not reach the page service

- **WHEN** the direction check lists the edges from the module's files
- **THEN** no edge targets a file of the page service or of another host module

#### Scenario: The page is served

- **WHEN** the watch service serves the web page on the result
- **THEN** the shell, the icons and the manifest have the bytes and headers of the base

### Requirement: The page reads arrive from the caller

A board write SHALL wake a listening watch service through the board's own wake signal and SHALL wait for nothing. The session block SHALL read the web address, and the vault page the address and the count of outdated servers, only through readers the caller passes, at the points where they read them today. No reader SHALL give the access token.

#### Scenario: No service listens

- **WHEN** a board write lands and no service holds the wake channel
- **THEN** the write succeeds, writes no channel file and waits for nothing

#### Scenario: A running service

- **WHEN** the reader gives the address of a running service that asks for an access token
- **THEN** the block and the page show the address without the token

#### Scenario: A failing read

- **WHEN** the reader of the session block throws
- **THEN** the block is empty, as on any other failure of the block, and no second store is opened

### Requirement: No route loads more than before

The change SHALL compare the set of files each hook, command and tool loads with its merged base. No total SHALL grow and no pin SHALL be raised. A file SHALL arrive at a point only if the design names it for that point and at least as many files leave there.

#### Scenario: A hook

- **WHEN** the pinned hooks are traced after the change
- **THEN** no total is above the pin of the base, and every file that arrived is named for that hook

#### Scenario: A list of the board

- **WHEN** `o2b brain pulse list` runs in a fresh process
- **THEN** the settings writer, the dispatcher, and the writers of an adoption and of a move are not loaded

#### Scenario: An unlisted addition

- **WHEN** a hook helper imports the door statically and the design does not name it there
- **THEN** the comparison names the files that arrived and exits 1

### Requirement: The merge is verified through the door

The model of the board merge SHALL keep its fifteen rows with their invariants, controls, witnesses, bounds, kept traces and fault patches byte-identical, and `fold.ts` SHALL stay byte-identical. The replay, the fault loader and the property tests SHALL reach the fold only through the door, and each seeded fault SHALL run in a disposable copy of the source tree.

#### Scenario: The model checks

- **WHEN** the model checks of the board run
- **THEN** every invariant passes, and every control and witness fails with a counterexample

#### Scenario: A seeded fault

- **WHEN** one seeded fault is applied to a disposable copy of the tree
- **THEN** the property of its row reports the row's named wrong result, and a kept trace of the row fails

#### Scenario: The fold changes

- **WHEN** an edit alters a line of the fold that a fault patch is anchored to
- **THEN** the patch no longer applies, and the staging of the faults refuses it

#### Scenario: The time budget

- **WHEN** the checks and the rederivation of the traces run warm
- **THEN** their time stays within half of the timeout of the leg that runs them, and an overrun fails acceptance without a lowered bound

### Requirement: Vaults do not affect each other

Operations on the boards of two vaults in one process SHALL have no effect on each other, and the module SHALL hold no value of a vault, a store or a caller between two calls.

#### Scenario: Mixed operations on two vaults

- **WHEN** raises, answers, closes, names and refreshes alternate between two temporary vaults with separate stores
- **THEN** each board, snapshot, index and change queue reflects only the operations of its own vault

### Requirement: Commands, tools and stored bytes are unchanged

The command surface, the tool surface, the plugin surface, the golden store, the released stores, the device-local files of the board and the input of the change command SHALL be the same as before. No source file SHALL move, and no relocation shim SHALL be created.

#### Scenario: The recorded surfaces

- **WHEN** the surface snapshots and the golden store are checked after the change
- **THEN** they pass with no snapshot, fixture or exclusion changed

#### Scenario: Renames

- **WHEN** the renames and copies under `src` and `hooks` are listed against the merged base
- **THEN** none is listed, and the count of forwarding files is that of the base

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL fail when the behaviour it names is removed. The change SHALL record for each one run in a disposable copy in which that behaviour is disabled, with the command, the assertion that failed and the restored result. A run that fails on a missing import or an unrelated error SHALL NOT count.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence records the failing run of the new test
