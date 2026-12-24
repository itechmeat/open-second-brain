# dream-module Specification

## Purpose

The module of Open Second Brain that runs the daily pass: its safety properties, declaration, door, ports, loads, and the evidence of the protocol that decides which device may run it.

## Requirements

### Requirement: The unit is a declared domain module of tier 2

The directory `src/core/dream/` SHALL be the declared module `core/dream`, with layer `domain` and tier 2, a door `index.ts` and a `module.json`. Its `allow` SHALL be exactly the declared modules its files import. Every other imported source file SHALL be listed once in `exceptions` in the form rule M1 gives. No exception SHALL name a shim, a host file or a file planned for a module after `core/dream`. No file moves to declare it.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the module listing prints `level declared` and no `inner`, `shim`, `host` or `later` line

#### Scenario: An unlisted import

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2

#### Scenario: Rows of the store remainder

- **WHEN** the module is declared
- **THEN** no row of `docs/module-store-remainder.md` waits for its declaration

### Requirement: The door holds the opener and the types

`index.ts` SHALL export `openDream` as its only value, and types by whole `export type` statements. Its static closure SHALL be `index.ts` and `open.ts`.

#### Scenario: A value export is added

- **WHEN** a value of `dream.ts` is exported by the door
- **THEN** the door test fails on the inventory and on the closure

#### Scenario: A new inner import

- **WHEN** a file outside the module imports an inner file by an edge the declaration did not record
- **THEN** the gate fails with a finding of rule D1

### Requirement: Every value is a member of a group

`openDream()` SHALL return a handle with the method `groups` and one method for each of its 19 groups: `pass`, `operations`, `scan`, `step`, `staged`, `owner`, `creation`, `run`, `dayLook`, `dayDue`, `dayStatus`, `forget`, `queue`, `queueStatus`, `replayStatus`, `agent`, `diagnostics`, `executor` and `executors`.

#### Scenario: The handle is opened

- **WHEN** a fresh process opens the door and calls no group
- **THEN** the handle holds one method for each named group, and no file of a group is loaded

### Requirement: A group loads its pinned files

A group method SHALL load exactly its pinned files by literal relative dynamic imports and return the identical bindings they declare. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

#### Scenario: The look of the day

- **WHEN** the group `dayLook` resolves in a fresh process
- **THEN** `due.ts` is not loaded for it

#### Scenario: The queue without an executor

- **WHEN** the group `queue` resolves in a fresh process
- **THEN** neither the rollup work nor an executor is loaded for it

#### Scenario: A read of the owner

- **WHEN** the group `owner` resolves in a fresh process
- **THEN** the planning, the staging and the agent executor are not loaded for it

### Requirement: A pass loads its code before it writes

A command, a tool or a worker that runs a pass SHALL await every group and every operation of another module before it calls the pass, and the executors SHALL await theirs before they take a lease. The module SHALL hold no dynamic import outside `open.ts`, `pass-operations.ts` and the two executors, and no `require`.

#### Scenario: The installed files change during a pass

- **WHEN** the source tree becomes unreadable after a pass began
- **THEN** the pass ends with the result it has with a readable tree

#### Scenario: A lazy import inside the pass

- **WHEN** a dynamic import is added to `dream.ts`
- **THEN** the door test fails and names the file

### Requirement: A missing operation is refused by name

Every operation of another module, process fact, resolved place and program start SHALL come from the caller, through a parameter of only the members read, or from a declared door or kernel file. No member SHALL have a default, and none but those one work operation alone reads SHALL be optional. An entry point SHALL refuse a missing member by name before its first read or write and any early answer. A resolved value such as the empty device id SHALL keep its meaning.

#### Scenario: A member of one work operation

- **WHEN** a queue is opened without `boardHost` or `preferencePageProse` and the operation that reads it runs
- **THEN** that operation refuses its absence by name

#### Scenario: A missing member

- **WHEN** an entry point runs, live or dry, without one member of its port
- **THEN** it raises `MissingOperationError` naming that member, and no rule, signal, record, claim, lock or file changes

#### Scenario: A catch on the way

- **WHEN** the scan, a retirement, a signal move, the queue or the day check runs without an operation
- **THEN** the refusal reaches the caller, and no damaged file, warning or absent result stands in its place

#### Scenario: A summary runs its dry pass

- **WHEN** `brain summary` lacks a member of the pass
- **THEN** it fails by name and does not show a line that the pass failed

#### Scenario: A session starts without an operation

- **WHEN** the day check of the session hook lacks an operation
- **THEN** the hook writes its name to standard error and still injects the standing rules and the memory

#### Scenario: A server lacks an operation of the due step

- **WHEN** `initialize` or a tool call reaches a due day and an operation is missing
- **THEN** the request is answered, the name is on standard error, and the next call looks at the day again

#### Scenario: The worker lacks an operation of the outcome

- **WHEN** `dream run` starts without a member the outcome needs
- **THEN** it refuses before it takes the claim and installs its handlers

#### Scenario: A live run with questions that wait
- **WHEN** `dream run`, `brain dream`, the dream task of the lane or the tool `brain_dream` starts a live pass while an operation of the pass or of its host record is missing
- **THEN** the run is refused by that name before the closed questions are prepared
- **AND** the store, the work queue and the claim of the run are as they were, and no model and no agent is asked

#### Scenario: A failure that is absorbed today

- **WHEN** one of those operations is present and fails for another reason
- **THEN** the answer is the answer of the base

### Requirement: The composers pass the real operations

`pass-operations.ts` SHALL be the only file that builds the operations of a pass and of a scan from the doors of rules, policy and the decision model, unless the design names a caller that builds the scan operations from groups it holds. Each member SHALL be the binding its owner declares.

#### Scenario: A permissive stand-in

- **WHEN** a composer passes a function for `moveToRetired` that is not the binding of its owner
- **THEN** the composer test fails and names the member and the composer

### Requirement: One configuration decides a pass

Every read and every write of a pass, a scan, a staged operation, a status and a queue operation SHALL use the configuration, the folders and the device its caller passes. The configuration SHALL reach every call of the module as a parameter. The scope `withConfigFile` SHALL stay at the entries that open it on the base and at the listing of the staged bundles, and SHALL serve only the calls into other units that take no configuration, which the design names.

#### Scenario: A decoy environment

- **WHEN** the environment and the home folder name a decoy store with signals and rules of its own, the caller names another configuration, and every entry point runs
- **THEN** the decoy stays byte-identical, and every report and record equals that of the same run without the decoy

#### Scenario: The scope does nothing

- **WHEN** the same entry points run in a copy in which `withConfigFile` only calls its argument
- **THEN** the decoy stays byte-identical and the reports are the same

#### Scenario: A run with its own configuration file

- **WHEN** `dream run --config` names a store with three signals of one topic, and the machine's configuration names another store
- **THEN** the rule is built from the signals of the named store, those signals are consumed, and the other store does not change

### Requirement: A report names only what happened

A pass SHALL report and log a rule as retired only after its retirement is written, and a signal as moved only after its move. A failure SHALL be a warning of the summary.

#### Scenario: A retirement that fails

- **WHEN** a rule is due to retire and its retired page cannot be written
- **THEN** the rule stays active, the summary and the log do not name it as retired, and the summary carries the warning `retire-failed` with the reason

#### Scenario: The retired name is taken

- **WHEN** the retired page of the rule holds another text
- **THEN** that text stays, the rule retires under the next free name, and the next pass has nothing left to do

### Requirement: A move never replaces another text

Moving a consumed or an archived signal SHALL not replace a file with other content.

#### Scenario: A file of the same name was processed

- **WHEN** a signal is consumed and the `processed` folder holds a file of its name with another text
- **THEN** both texts are kept, the signal under a free name that every reference to it uses

#### Scenario: The move was made before

- **WHEN** the file in the folder has the same content
- **THEN** the move is completed and the signal is no longer in the inbox

### Requirement: A release names coverage it could read

A release of the owner role SHALL name the last covered window only from a complete read of the coverage records. When a shard of them cannot be read, or the body of one is pending, the release SHALL be refused with the reason and SHALL write no record. A pending request SHALL stay pending, and the owner status SHALL say why.

#### Scenario: The last coverage record is damaged

- **WHEN** the owner covered three days, the record of the third is damaged, and `dream owner --release` runs
- **THEN** it refuses, names the shard, and the device is still the owner

#### Scenario: Another device asked for the role

- **WHEN** a request is pending and the owner's device looks while its coverage cannot be read
- **THEN** no release is written, the request stays pending, the status names the shard, and a look after the repair hands the role over with the third day

#### Scenario: The role is taken by force

- **WHEN** the other device takes the role by force in that state
- **THEN** the take succeeds and the status warns that windows may be missing

### Requirement: An interrupted pass is finished, not repeated

A replayed window SHALL be admitted before anything depends on it and, once planned, SHALL be finished from its plan. A pass that stops at any point and runs again SHALL leave the rules, retired rules and signals an uninterrupted pass leaves, on a store and on a brain without one. A pass whose snapshot cannot be made SHALL write nothing. A dry run SHALL write nothing.

#### Scenario: An interrupted window

- **WHEN** a pass stops after the plan record of a window and a later pass runs
- **THEN** the later pass finishes that window from its plan and writes no second plan for it

#### Scenario: A brain without a store

- **WHEN** a pass stops at any checkpoint, or after a rule is written and before its signals are moved, and runs again
- **THEN** there is one rule for the topic and its signals are consumed once

#### Scenario: The snapshot fails

- **WHEN** the snapshot of a pass cannot be created or ends part way
- **THEN** the pass fails and rules, signals and records are byte-identical

#### Scenario: The snapshot is restored

- **WHEN** the snapshot of a pass is restored on a brain without a store
- **THEN** every file the pass changed has its content from before the pass

#### Scenario: A bundle is applied twice

- **WHEN** a staged bundle was applied, the process stopped before the bundle was archived, and it is applied again
- **THEN** it is refused as drifted and nothing changes

### Requirement: The day check starts at most one worker

The look of the day check SHALL be synchronous, SHALL load neither the pass nor the due step, and SHALL write nothing on a day that is closed with no notice owed and no legacy record to adopt. The due step SHALL load only when the look asks for it. The MCP server SHALL mark the day before it waits for the due step.

#### Scenario: A closed day

- **WHEN** a session starts on a day whose pass is recorded
- **THEN** no file of the due step is loaded, nothing is written and no worker starts

#### Scenario: Two calls at once

- **WHEN** a server receives two calls in parallel on a day that is due
- **THEN** one worker starts

#### Scenario: A stale server

- **WHEN** the server is older than the installation
- **THEN** it starts no worker, and the day stays unmarked

### Requirement: Results and the order of work do not change

A live pass, a dry run, a step, the staged lifecycle, the queue, the executors and the replay SHALL produce the records, pages, prompts, reports, exit codes and errors of the base, which includes both corrections. The set and the order of the registered work operations SHALL be those of the base at every surface. No existing assertion, snapshot, fixture or census SHALL be weakened.

#### Scenario: Recorded reports

- **WHEN** the recorded forms run on the base and on the head with the same input
- **THEN** their outputs and the written records are equal

#### Scenario: A surface stops loading a registration

- **WHEN** a command that shows the queue no longer loads the operations of the topics or the board
- **THEN** the registration test fails and names the surface

### Requirement: No route of another module loads more files

At every traced hook and every route of another module the number of loaded files SHALL not exceed the base, and each file that arrives SHALL be one the design names for that point. A route that runs a pass or manages the owner SHALL grow only by files the design names. Load sets SHALL be compared as sets, and no pin SHALL be raised.

#### Scenario: A session starts

- **WHEN** the hook of a session start runs on a closed day
- **THEN** its load set holds no file the design does not name for it, and its total does not exceed the base

#### Scenario: The primary agent is changed

- **WHEN** `brain set-primary` runs
- **THEN** the planning of the pass is not loaded

#### Scenario: Another setting is written

- **WHEN** `brain settings set` writes a key other than `dream.auto`
- **THEN** no file of the module is loaded for it

#### Scenario: The setting under its longer name

- **WHEN** `brain settings set` or the settings tool writes `brain.dream.auto`, or the name with spaces around it
- **THEN** the setting is written and the remembered owner check is cleared, as for `dream.auto`

### Requirement: The owner gate follows the local fold

Devices that folded the same dream owner records SHALL name the same owner, pending request and request outcomes. A device SHALL run a live pass only when its own fold names it owner and the recheck under the pass lock still does: after an earlier look that noted its own non-forced claim, or at once for a role held through a forced claim, a request made while no owner was bound or a release that names the pending request. An unbound brain SHALL pass, and unreadable owner records SHALL refuse.

#### Scenario: Two claims race

- **WHEN** two devices record a claim before either has seen the other's, and the records arrive late, twice and out of order
- **THEN** once both hold the same records they name the same owner, and the device the fold does not name refuses a live pass with `dream_not_owner`

#### Scenario: A fresh claim waits one look

- **WHEN** a device takes the role by its own claim without force and runs two live passes
- **THEN** the first is refused as unsettled, its look notes the claim, and the second passes

#### Scenario: A forced take passes at its first look

- **WHEN** a device records a forced claim over another owner and runs a live pass
- **THEN** the gate passes at that first look, and the old owner keeps passing its own gate until the forced claim reaches it

#### Scenario: A request on a brain with no owner

- **WHEN** a device records a request while its fold names no owner, and then runs a live pass
- **THEN** the request is granted at once and the gate passes at that first look

#### Scenario: A refused pass

- **WHEN** a live pass is refused by the owner gate
- **THEN** it writes no pass record, page, bundle or day outcome; the look the gate made may write only its protocol bookkeeping, a release that hands a pending request over and the note that settles the device's own claim

#### Scenario: An unbound brain and unreadable owner records

- **WHEN** a live pass runs on a brain with no owner bound, and on a brain whose owner records cannot be read
- **THEN** the first runs on any device, and the second refuses as an unknown owner and is never treated as unbound

### Requirement: Owner requests settle once per ownership period

Once every record has arrived, every device the fold names owner has looked and no request is pending, every device SHALL name the same owner or none and the same outcome for each request. Within one ownership period, in the fold's order, at most one request SHALL be granted, the one a release names, and every other request of that period SHALL be lost; a request ordered after the release that ends a period SHALL belong to the next one.

#### Scenario: Two requests before the hand-over

- **WHEN** two devices ask for the role while a third owns it, the fold orders both requests before the release that hands the role over, every record has arrived, every device the fold names owner has looked and no request is pending
- **THEN** exactly one request is granted and the other is lost, the same on every device

#### Scenario: A request ordered after the hand-over

- **WHEN** a request is ordered after the release that handed the role to another device
- **THEN** it is a request to the new owner, which hands the role on at a later look, and it is not counted against the earlier period

#### Scenario: A relinquishment

- **WHEN** the owner gives the role up with no successor while a request is pending
- **THEN** that request is lost, no device owns the brain, and the next claim or request takes the role

#### Scenario: A look while the pass lock is held

- **WHEN** the owner's device looks while a pending request waits and its pass lock is held past the lock budget
- **THEN** no release is written, the request stays pending, and a later look hands it over

### Requirement: The owner protocol is model-checked and replayed

A device that took the role through a release SHALL run no replay window before it holds the coverage the release names, that window's admission and every shard the admission names up to its recorded offset. The protocol SHALL keep every check, bound, control, witness and trace it had before this change, SHALL have a control, a witness and a seeded fault for each accepted invariant, and SHALL be replayed against the code only through the door.

#### Scenario: The release arrives before its coverage

- **WHEN** a device holds the release that gives it the role, and not yet the covered window it names or a shard that window's admission names up to its recorded offset
- **THEN** it runs no replay window and reports that it waits for sync

#### Scenario: Records arrive in different orders

- **WHEN** two devices of the model receive the same owner records in different orders, one of them twice
- **THEN** they name the same owner, and the control that folds in the order of arrival fails

#### Scenario: Convergence holds by construction in the model

- **WHEN** the invariants file is read
- **THEN** `convergence` and `convergenceArrival` have the status `candidate` with their reason, and the replay, the generated histories and the seeded faults of the fold are named as what checks the order of arrival against the code

#### Scenario: The exclusive pass is deferred

- **WHEN** the invariants file is read
- **THEN** "no two devices pass the live gate at the same moment" has the status `deferred` with its reason, its three witness traces and its follow-up change

#### Scenario: The checks report their words

- **WHEN** the model checks run at the stated bound
- **THEN** each accepted invariant reports `PASS`, and its control and its witness report `FAIL`, within the time budget of the verification rules

#### Scenario: A kept trace is replayed

- **WHEN** the adapter drives the devices of a kept trace through the door
- **THEN** every step gives the observation of the trace

#### Scenario: A seeded fault

- **WHEN** one seeded fault is applied to the code in an isolated copy
- **THEN** the replay reports the named wrong result of that fault

#### Scenario: A counterexample in the product

- **WHEN** the model or the replay finds a trace the code allows and an accepted invariant forbids
- **THEN** the work stops with the code unchanged, and the pull request names the trace as a product defect

### Requirement: A frozen brain is not changed by a pass

A live pass, a stage and an apply on a frozen vault, or while a store migration holds its gate, SHALL be refused, and SHALL change no rule, signal, record or bundle.

#### Scenario: The vault is frozen

- **WHEN** a live pass runs on a frozen vault with signals that would make a rule
- **THEN** it is refused by the error of the freeze, and rules and signals are byte-identical

### Requirement: Brains do not affect each other

Operations of the module on two brains with separate stores in one process SHALL not affect each other: owner records, work items, replay windows, staged bundles, day records and claims of one SHALL be invisible to and unchanged by operations on the other. The only values the module keeps in the process SHALL be the registered work operations and the claim releases that failed, both named on its contract page.

#### Scenario: Two brains interleaved

- **WHEN** a test interleaves owner claims, passes, queue work and day checks on two temporary brains with separate stores and state folders
- **THEN** the results of each equal those of the same operations run on it alone

#### Scenario: A claim release that failed

- **WHEN** a release fails on one brain and the next claim of the process is made on the other
- **THEN** the remembered release is given back only by the next claim at its own path

### Requirement: Every guard and promise has a disabled-behaviour run

Each safety property, refusal and promise of the contract page SHALL have a test, and one recorded run in which the test fails with the behaviour removed.

#### Scenario: A guard is removed

- **WHEN** the check of the destination of a signal move is removed in a disposable copy
- **THEN** its test fails and names the lost text

### Requirement: The queue group holds the hash of an item's input

The group `queue` of the dream handle SHALL hold `dreamWorkInputHash` and the functions of the queue the step of the task board takes, each the identical binding its file declares. The group SHALL load no file it did not load before.

#### Scenario: The group is loaded

- **WHEN** the group `queue` resolves in a fresh process
- **THEN** it holds `dreamWorkInputHash`, and its load set equals the set before the member was added

### Requirement: The context of a work operation carries the queue

The context the queue hands to a work operation SHALL carry, as `work`, the function `dreamWorkInputHash` and, as `boardReads` and only while answers are applied, the reads its caller made for that store. Every place that makes a context SHALL fill `work`. An operation of another module SHALL need no value import of the queue to run. The set and the order of the registered operations SHALL not change.

#### Scenario: An operation reads the queue

- **WHEN** an operation of the task board checks, serves or applies an item
- **THEN** it takes the hash of the input from its context, and its answers equal those of the base byte for byte

#### Scenario: The reads of another store

- **WHEN** a context holds reads made for a store other than the one the item belongs to
- **THEN** the operation does not use them

#### Scenario: Two passes in one process

- **WHEN** the answers of two brains are applied one after the other in one process
- **THEN** no read made for the first reaches an operation of the second
