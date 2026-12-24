# task-board-module Specification

## Purpose

The module of Open Second Brain that owns this machine's private task board: its promises, the inputs its callers pass, its declaration, its light door and what each route loads.

## Requirements

### Requirement: The unit is a declared domain module

The directory `src/core/board/` SHALL be the declared module `core/board`, with layer `domain` and tier 1, a door `index.ts` and a `module.json`. Its `allow` SHALL be exactly the declared modules its files import. Every other imported source file SHALL be listed once in `exceptions` in the form rule M1 gives. No exception SHALL name a shim, a host file or a file planned for a later module.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the module listing prints `level declared` and no `inner`, `shim`, `host` or `later` line

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names the importing file

#### Scenario: A new process read

- **WHEN** a file of the module reads `process.env`
- **THEN** the gate fails with a finding of rule C2

### Requirement: Only the registration file moves

The file that registers the work operations of the board SHALL leave `src/core/board/`, because a declared module has no edge to an inner file of another. No other file SHALL move and no shim SHALL be left.

#### Scenario: A surface that reads the queue loads

- **WHEN** a command, a tool or a pass that reads the queue loads
- **THEN** the three operations of the board are registered, in the same order as before

### Requirement: The door holds the opener, the vocabulary and the types

`index.ts` SHALL export `openBoard`, the constants the design names, which tables outside read while they load, and types by whole `export type` statements. Its static closure SHALL be `index.ts`, `open.ts` and `constants.ts`.

#### Scenario: A value export is added

- **WHEN** a value of `actions.ts` is exported by the door
- **THEN** the door test fails on the inventory and on the closure

#### Scenario: A tool table loads

- **WHEN** the definition of `brain_board` is built
- **THEN** the names of its actions and slices come from the door, and no action file is loaded for them

### Requirement: Every operation is a member of a group

`openBoard()` SHALL return a handle with the method `groups` and one method for each of its 8 groups: `actions`, `capture`, `project`, `export`, `dreamLogs`, `session`, `settings` and `quotes`. Each group method SHALL load the files pinned for it by literal relative dynamic imports and return the identical bindings those files declare. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

#### Scenario: The partition is left

- **WHEN** `o2b store partition leave` runs in a fresh process
- **THEN** its load stays within the base, and no action, fold or capture file is loaded for it

### Requirement: Code reaches the board through its door or a recorded edge

The importers the design names as moving SHALL reach the module only through the door. Every other importer outside SHALL keep only the edges the declaration records, each with its disposition in the design and pinned by file and name in the door test. A handler SHALL await its groups before its first read of the board.

#### Scenario: The board command

- **WHEN** `o2b brain board` runs any subcommand
- **THEN** its handler reaches the module only through the door, and its answer and exit code equal those of the base

#### Scenario: A new inner import

- **WHEN** a file outside imports an inner file by an edge the declaration did not record
- **THEN** the gate fails with a finding of rule D1

### Requirement: The caller passes the store

A function of the module that touches the configured store SHALL receive a source of it: the look, the opener of the write handle, the store root and the configuration path. No file of the module SHALL resolve a configuration, a store or a device. The path SHALL only be handed to functions of other modules that take one. The module SHALL keep deciding whether a store holds the board.

#### Scenario: A call below local reach

- **WHEN** a board action runs below local reach with a source that records its calls
- **THEN** it answers its fixed refusal and no function of the source was called

#### Scenario: The order of the calls

- **WHEN** a board action runs at local reach with a source that records its calls
- **THEN** it asks for the root before the look, and raises the error of the look before it judges whether the store holds the board

#### Scenario: A configured store that cannot be inspected

- **WHEN** the configured store exists and cannot be inspected
- **THEN** the look gives the store's own error, and no caller reports a missing store

### Requirement: One configuration decides every read and write

Every read and every write of a board call SHALL use the store, the vault and the configuration its caller passed. No read or write of the board SHALL depend on the scope of a request's configuration. A function of another module that reads or writes a brain for the board SHALL be handed that configuration, and SHALL behave as before for a caller that hands it none.

#### Scenario: A decoy environment

- **WHEN** the environment names a decoy brain with pledges, topics and cards of its own, the caller names another configuration, and each action, the capture tool, the session block, the briefs, the doctor and the reads of the pass run
- **THEN** the decoy stays byte-identical, and nothing of it is in an answer

#### Scenario: A pledge is closed

- **WHEN** a server with its own configuration closes a pledge from the board
- **THEN** the pledge, its event and its grounds are written in the brain of that configuration only

#### Scenario: No scope around the call

- **WHEN** the board is called in process, with no scope of a configuration around it, while the environment names another brain, to show, explain, check, export, close a pledge or an occurrence, or raise the due triggers
- **THEN** the other brain stays byte-identical, nothing of it is in an answer, and a completion or a trigger lands in the brain of the configuration handed over

### Requirement: The caller passes the host values

The environment of the calling session, the home folder, the machine configuration, the agent name, the layout of a repository and the session folders SHALL reach the module through `BoardHost` and `SessionHost`, from which each function names only the members it reads. Each function SHALL keep its present rule for the home folder. No file of the module SHALL read process state or import a host file.

#### Scenario: The tool opens the board in a shared server

- **WHEN** `brain_board` runs `open` at local reach inside a connection whose environment differs from that of the server process
- **THEN** the desktop check, the surface and the program are decided from the environment of the connection, as before

### Requirement: A missing operation is refused by name

No function, source or host member a caller passes SHALL have a default or be optional, except the board input of the doctor. The configuration path SHALL be a present key whose value may be absent. An entry SHALL refuse a missing member by its name before its first read or write and before any early answer. No catch SHALL turn that refusal into a warning, an empty result, a partial answer or an author name.

#### Scenario: A missing member

- **WHEN** an entry runs without one member of its input, at local reach or below it
- **THEN** it raises `MissingOperationError` naming that member, and no record, page or file changes

#### Scenario: The step of a pass

- **WHEN** the step of the board is made without a function of the queue
- **THEN** the pass does not start, and no summary without a board part is returned

#### Scenario: The quarantine cannot be asked

- **WHEN** the projection lacks an operation it needs to read the quarantine
- **THEN** it raises the refusal and does not show the held items

#### Scenario: A session starts without an operation

- **WHEN** the session hook lacks an operation of the board
- **THEN** the name is on standard error, and the rules and the memory are injected

#### Scenario: A failure that is absorbed today

- **WHEN** the operation is present and fails for another reason
- **THEN** the answer is the answer of the base

### Requirement: The board takes the pass from its caller

The module SHALL import types of `core/dream` through its door and no value. It SHALL build its work operations, and a file outside SHALL register them when a surface that reads the queue loads. The functions of the queue and of the owner SHALL arrive with the input of the step, with the options of a read, or with the context of a work operation. The set and order of the registered operations SHALL stay those of the base at every surface that reads the queue.

#### Scenario: The same requests and records

- **WHEN** a pass runs over a brain with cards, quiet cards and due triggers
- **THEN** its work items, answers, records and summary equal those of the base byte for byte

#### Scenario: A value import of the dream

- **WHEN** a board file imports a value of the dream
- **THEN** the seams test fails and names that edge

### Requirement: State at module level is kept by store

The reads of a running apply SHALL arrive with the operation. The only value the module keeps in the process SHALL be the memory of work items whose log cannot be reached, held for each store by its id with the present bound for each. The contract page SHALL name it as an exception.

#### Scenario: One store's ids do not evict another's

- **WHEN** an item of store B is remembered and then 1000 other items of store A are
- **THEN** the item of store B is still remembered

#### Scenario: One store's ids do not mark another's

- **WHEN** store A remembers an item id that store B never saw
- **THEN** store B does not hold that id

### Requirement: The board is a function of its records

The board SHALL be computed from the board records of the private partition and the records it reads with them, and never stored. The same records SHALL fold to the same board whatever their order, and a record read twice SHALL count once. An item another lane holds in quarantine SHALL not be on the board.

#### Scenario: Records in another order

- **WHEN** the records of a board are folded in any permutation, one of them twice
- **THEN** the cards, their columns and their histories are the same

#### Scenario: A pledge in quarantine

- **WHEN** a repair holds a pledge in quarantine
- **THEN** the board does not show it

### Requirement: The board answers only at local reach on a machine that holds it

Below local reach every function of the module that reads or writes the board SHALL give its refusal or an empty answer before any store is resolved, read or written, also when it is called without the tool above it. At local reach an action SHALL remove the page and the transcript index a lost partition leaves, raise the error of a store that cannot be inspected, and answer `needs-private` where the machine does not hold the board.

#### Scenario: A remote transport

- **WHEN** `brain_board` is called below local reach on a machine that has a board
- **THEN** it answers `brain_board: the board is served at local reach only`, and the store and the device state are unchanged

#### Scenario: Each inner entry

- **WHEN** the session block, a completion, the check, the step of a pass, the reads of its logs or the text of a work item runs below local reach
- **THEN** each gives its refusal or nothing, and no record is read

#### Scenario: No private partition

- **WHEN** a board action runs at local reach on a store without the private partition, with the page of an earlier board in the device state
- **THEN** it removes that page and the transcript index, answers `needs-private` and writes no record

#### Scenario: The surfaces ask whether the board is held

- **WHEN** a surface asks below local reach whether this machine holds the board
- **THEN** the answer is no, and no store is looked at

#### Scenario: The partition is left

- **WHEN** this machine leaves the private partition
- **THEN** the page, the transcript index and the day of the quiet notice are gone

### Requirement: Every record of the board is private

Each record the module appends SHALL carry the private visibility and the id of this device, and each work item it produces SHALL be private. An agent that may take no private item SHALL be offered none. Nothing of the board SHALL be written to a file the machines share. A file of the board in the device state SHALL be readable by its owner alone.

#### Scenario: A work item

- **WHEN** a pass produces an item over the text of a private transcript, and the launched agent may take no private item
- **THEN** the item is recorded as private and is not offered

#### Scenario: A device file

- **WHEN** the board writes its page or an index on a system with file modes
- **THEN** the file has the mode 0600 and its folder 0700

#### Scenario: Another device

- **WHEN** a shard of another device lies in the store
- **THEN** the board does not change by it, and no write reaches it

### Requirement: Withheld and hidden things are not told apart

A source the caller may not read SHALL give the same answer whether it exists or not. An item hidden from the caller SHALL answer as an unknown one, and a private page or a page of another scope SHALL not be shown to a caller who may not read it.

#### Scenario: A withheld note

- **WHEN** a capture names a note the caller may not read, and another names a note that does not exist
- **THEN** both answers are equal

### Requirement: A transition is checked before anything is written

An action the rules of the board refuse SHALL answer its refusal and append no record. An accepted action SHALL append records that the fold replays into the answer it returned.

#### Scenario: A transition the authority may not make

- **WHEN** an agent requests a transition its authority may not make
- **THEN** the answer is a refusal and the records are unchanged

#### Scenario: An accepted move

- **WHEN** a move is accepted
- **THEN** a fresh read of the board shows the card in the column the answer named

### Requirement: A captured card rests on a verified source

With the turns of the named session read, a capture SHALL keep a quote only when a turn of the role its kind may claim holds it, and SHALL refuse a quote of fewer than two words. A page the board or the view rendered SHALL be no source. Discovered work and review findings SHALL wait in Inbox, and a retry SHALL make no second card.

#### Scenario: A quote not in the session

- **WHEN** a capture of a request names a quote that no turn of the user holds
- **THEN** the capture is refused and no card is written

#### Scenario: A retried capture

- **WHEN** the same capture runs twice
- **THEN** the board holds one card for it

### Requirement: Card text reaches an agent only as fenced data

The text board, the export, the session block and the quiet questions SHALL carry card text only inside a fence of a board origin. The HTML page SHALL escape card text. An exported file SHALL carry no recognised credential.

#### Scenario: A card title with an instruction

- **WHEN** a title holds text shaped as an instruction and the board is shown as text
- **THEN** the title stands only inside the fence of the board's origin

#### Scenario: A card title with markup

- **WHEN** a title holds markup and the HTML page is published
- **THEN** the page holds the title as escaped text

### Requirement: Showing the board writes no card

The actions `show`, `open`, `why`, `check` and `export` SHALL append no record to the store.

#### Scenario: Every read action

- **WHEN** each of the five runs against a board
- **THEN** the records of the store are byte-identical before and after

### Requirement: Freeze and migration keep their present effect

A freeze SHALL refuse every board write and the board's part of a pass, on a brain served from the store and on one that keeps its pages, and nothing SHALL be written. A held migration gate SHALL refuse the same on a brain that keeps its pages, and nothing on one served from the store, where it is a leftover. An export SHALL not enter a vault whose migration gate is held. This change SHALL alter none of these answers.

#### Scenario: A frozen store

- **WHEN** a capture, a move and a pass run on a frozen brain of either form
- **THEN** each is refused or reports no change, and the store is byte-identical

#### Scenario: A pledge during a migration

- **WHEN** a pledge is closed from the board while a migration holds the gate of a brain that keeps its pages
- **THEN** the completion is refused with the present error and its page does not change

### Requirement: Vaults do not affect each other

Operations on two vaults with separate stores in one process SHALL leave each board, its device files and its memory of work items unaffected by the other.

#### Scenario: Interleaved operations

- **WHEN** captures, moves and passes alternate between two temporary vaults in one process
- **THEN** each board shows only its own cards, and each device file lies under its own store

### Requirement: No route loads more than before

No hook, command, tool or start of the launcher SHALL load more files than on the base, and no pin SHALL be raised. The files that arrive at a point SHALL be those the design names for it. A pin with slack SHALL be lowered to the measured figure.

#### Scenario: The start of a session

- **WHEN** the session hook runs on a brain with a ready card
- **THEN** its load set holds the door, the opener and the source builder as its only new files, and its total is not above the base

#### Scenario: Files the door rule does not admit

- **WHEN** the loads are compared with the base
- **THEN** the accepted loads of the change name the opener, the source builder, the file that registers the work operations, and the repository reader at the executor of a session, and no other file

#### Scenario: A static import of the actions

- **WHEN** the tool handler imports `actions.ts` statically
- **THEN** the load test fails and names the file

### Requirement: Behaviour and surfaces do not change

Commands, options, tools, schemas, profiles, answers, exit codes, stored records, device files, golden files and released stores SHALL be those of the base, which includes the correction of the configuration. The rows of the reach census SHALL keep their files and functions. No existing assertion, snapshot or census SHALL be weakened.

#### Scenario: The recorded surfaces

- **WHEN** the surface snapshots, the golden store and the released stores are checked on the head
- **THEN** each check passes with its recorded files unchanged

### Requirement: Every guard has a run that shows it can fail

Each promise test and each guard this change adds SHALL fail when the behaviour it names is removed. The change SHALL record one such run for each in a disposable copy, with the assertion that failed. A failure by a missing import or an unrelated error SHALL not count.

#### Scenario: A test that cannot fail

- **WHEN** the behaviour a test names is removed and the test still passes
- **THEN** the test is rewritten before acceptance
