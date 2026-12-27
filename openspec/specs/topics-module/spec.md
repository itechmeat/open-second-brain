# topics-module Specification

## Purpose

Define the topics module of Open Second Brain: what it promises about topics, privacy, freezes and incomplete reads, how its callers hand it what it needs, and the light door through which other code reaches it.

## Requirements

### Requirement: The fold is a function of the records

Folding the topic records of a store SHALL give the same topics whatever order the records arrive in and however often one is repeated. The id of a topic SHALL never change. An undo SHALL remove exactly the record it names, and an undo of that undo SHALL restore it.

#### Scenario: Order and duplicates

- **WHEN** one set of topic records is folded in generated orders and with generated duplicates
- **THEN** every fold gives the same topics, items, statuses, scopes and links

#### Scenario: An undo is undone

- **WHEN** a route into a topic is undone, and then that undo is undone
- **THEN** the route is absent after the first and present after the second

### Requirement: A requested change is applied or refused whole

A requested change SHALL write topic records that the next fold shows, or SHALL be refused with its reason and write nothing. A change over a topics shard that cannot be read SHALL be refused.

#### Scenario: A change is applied

- **WHEN** a topic is created and an item is recorded on it
- **THEN** the next fold holds both, with the authority of the caller

#### Scenario: A refused request

- **WHEN** a request names an unknown topic, an unknown action or a body the fold would reject
- **THEN** it is refused with its reason, and every file of the store is unchanged

### Requirement: A freeze stops every topic change

While the vault of the caller is frozen, every change of a topic SHALL be refused before anything is written, whether the machine has switched to the store, still writes to the vault as well, or has no vault. With a vault, a requested action that changes a topic SHALL be refused before the topics are read.

#### Scenario: A machine that has not switched

- **WHEN** a topic is created on a frozen vault whose machine has not switched to the store
- **THEN** the command is refused as frozen, and no file of the store or the vault changes

#### Scenario: A store migration holds the vault

- **WHEN** a topic is changed while a store migration holds a vault that keeps its pages
- **THEN** the change is refused with the message of the migration, and nothing is written

#### Scenario: A note that names a topic

- **WHEN** a note names an open topic on such a vault and its log event is accepted
- **THEN** the note is not attached, and the answer says that the freeze is the reason

### Requirement: The reach of the caller decides what exists

A caller below local reach SHALL read and change topics as a machine that holds only the shared partition. A private topic, item or record SHALL not exist for it, human authority SHALL be refused, and topic text SHALL reach it fenced.

#### Scenario: A remote caller names a private topic

- **WHEN** a caller below local reach shows or changes a private topic
- **THEN** it is answered as for a topic that does not exist, and nothing is written

#### Scenario: A remote caller lists shared topics

- **WHEN** a caller below local reach lists topics, and one shared record carries a private region
- **THEN** that record is withheld, and the text of the others is fenced

### Requirement: What comes from private input stays private

A record derived from private input SHALL be written to the private partition. No shared topic record and no request to a hosted provider SHALL carry its words.

#### Scenario: A private note joins a shared topic

- **WHEN** a note with a private region joins a shared topic
- **THEN** the assignment is written to the private partition, and no shared record names the note

#### Scenario: A shared topic merged into a private one

- **WHEN** a shared topic has been merged into a private one and an item it owns is edited on the private topic
- **THEN** the new text is written to the private partition only

#### Scenario: A remote change of such a topic

- **WHEN** a caller below local reach edits an item of that shared topic
- **THEN** the edit stays shared, and nothing tells the caller of the merge

#### Scenario: A cluster of private records

- **WHEN** planning groups records that were captured as private
- **THEN** the topic it creates is private

### Requirement: Planning follows the present state of a signal

Planning and the closed questions SHALL treat a signal by its present state: a rejected or removed signal is not used, and a signal made private after its capture is private input. When that state cannot be read in full, they SHALL report an incomplete read and write nothing.

#### Scenario: A rejected signal

- **WHEN** the owner has rejected a signal and the next pass runs with a hosted provider
- **THEN** no work item, request or route names the signal or holds its text

#### Scenario: A signal made private later

- **WHEN** a shared signal has been made private and the next pass runs
- **THEN** no shared work item and no request to a hosted provider holds its text

#### Scenario: The state is not readable

- **WHEN** a record of the lifecycle of a signal is pending or lies in an unreadable shard
- **THEN** the pass reports an incomplete read and plans no topic

### Requirement: An incomplete read is said

An answer that lists or shows topics SHALL say that it is incomplete when a topics shard could not be read, and the command SHALL then end with the exit code of an incomplete review. Below local reach the answer SHALL name no shard.

#### Scenario: A list over an unreadable shard

- **WHEN** topics are listed while one shard cannot be read
- **THEN** the answer carries the topics that were read and the mark `incomplete`, and the exit code is not that of success

#### Scenario: A topic that was not found

- **WHEN** a topic is asked for by an id that a partial read does not hold
- **THEN** the refusal says that the topics could not be read in full, and does not claim that the topic does not exist

### Requirement: A question over an unreadable state is unavailable

Each work operation of topics SHALL report its input as unavailable when the state it depends on cannot be read, and the recheck of the queue SHALL not take the item for a current one.

#### Scenario: The wording of a topic

- **WHEN** an answered wording item is checked again while the topics cannot be read
- **THEN** its input is unavailable, and the answer is not applied

### Requirement: A note joins one open topic or none

A note that names a topic SHALL join the one open topic of the project of the caller, or of the personal scope for a caller in no project, that the name matches. A name that matches none or several SHALL write nothing and answer the open topics. A name SHALL never open a topic.

#### Scenario: An unknown name

- **WHEN** a note names a topic that is not open in the project of the caller
- **THEN** nothing is written, and the answer lists the open topics of that project

### Requirement: The nightly pass plans once and only for the owner

Only the device of the dream owner SHALL plan topics; on a brain with no dream owner the view writer's device SHALL run the step, where, with no answer to apply, it creates and routes nothing. Producing questions again from an unchanged store SHALL add no work item. A route the user undid SHALL not be made again. A dry pass, a pass past its deadline and a pass whose records changed since it read them SHALL write no topic.

#### Scenario: An undone route

- **WHEN** planning runs after the user undid its route of a record into a topic
- **THEN** that record is not routed into that topic again

#### Scenario: Another writer came first

- **WHEN** a topic record arrives between the read of a pass and its first write
- **THEN** the pass writes no topic and reports that it was overtaken

#### Scenario: Undo commands name the configuration

- **WHEN** the pass runs with a configuration file named and without one
- **THEN** each undo command of its report names that file exactly when it was named

### Requirement: Vaults do not affect each other

Operations on two vaults in one process SHALL leave each vault as the same operations on that vault alone would. A command that names a configuration SHALL read and write only the store of that configuration.

#### Scenario: Alternating vaults

- **WHEN** changes, reads, questions and planning alternate between two vaults in the order A, B, A
- **THEN** the topics and the work items of each reflect only its own operations

#### Scenario: The environment names another store

- **WHEN** a topic command names one configuration while the environment names another
- **THEN** the store of the environment is unchanged, byte for byte

### Requirement: Callers pass what the module does not own

The module SHALL take the agent, the device, the platform folders, the model budget, the facts of the decision model and the operations of the dream from its caller. No file of the module SHALL import host code, and only its loaders SHALL load values of the dream or of the decision model.

#### Scenario: A value import returns

- **WHEN** the planning file imports a queue operation of the dream as a value
- **THEN** the test of the operations fails and names that edge

### Requirement: The code of a pass is loaded before it writes

Every operation a pass uses SHALL be loaded before the first write of the pass, and the topic step SHALL run synchronously inside it. No operation of the module that writes SHALL contain a dynamic import.

#### Scenario: The step runs

- **WHEN** a pass reaches its topic step
- **THEN** the step loads no source file

### Requirement: A missing operation is refused by name

An entry SHALL check every operation it needs before it answers early, reads or writes, and SHALL refuse with an error that names the missing one. No catch in the module or in a caller SHALL turn that error into a default, an empty section or a report of success.

#### Scenario: Every member in turn

- **WHEN** an entry is called without one of its operations, for each operation in turn
- **THEN** it is refused by that name, and every file of the store is unchanged

#### Scenario: The digest

- **WHEN** a digest is rendered without the operations of the topic review
- **THEN** it is refused by name, and no digest without a topic section is returned

### Requirement: Every queue surface knows the same operations

The doctor, the commands, the owner tool and the server of the work queue, and every pass SHALL register the work operations of topics by an explicit call. The set and the order SHALL be those the surface had before the call replaced the effect at load, and a second call SHALL change nothing.

#### Scenario: A surface runs

- **WHEN** each surface runs in a fresh process
- **THEN** its registry holds the operations recorded on the base, in the same order

#### Scenario: A server serves two requests

- **WHEN** the executor server registers the operations for a second request
- **THEN** the registry is unchanged, and no error is raised

### Requirement: The door holds the opener, the types and the shared vocabulary

`src/core/topics/index.ts` SHALL export `openTopics`, types, and only those constants that another module reads while it loads or in a synchronous call. Its static closure SHALL be the door, its opener and the constants. Every other value SHALL be a member of a group, loaded by a literal dynamic import and identical to the binding of its file.

#### Scenario: The door is opened

- **WHEN** a fresh process opens the door and calls no group
- **THEN** it has loaded three files of the module

#### Scenario: A value is added to the door

- **WHEN** the door exports an operation as a value
- **THEN** the test of the door fails and names it

### Requirement: The unit is a declared domain module

`src/core/topics/` SHALL be the declared module `core/topics`, layer `domain`, tier 1. Its `allow` SHALL list exactly the declared modules it imports, its exceptions SHALL take the forms of rule M1, and the catalogue SHALL agree with it. Importers that keep inner edges SHALL be those the design names.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundary gate checks the tree against its base
- **THEN** it reports no finding and one more declared module

#### Scenario: A new inner import

- **WHEN** a command imports `src/core/topics/actions.ts` instead of the door
- **THEN** the gate fails under D1 for that edge

### Requirement: No route loads more files than before

No command, tool, resource or hook SHALL load more files than on the base of the change. A file that arrives SHALL be listed with its reason, and no hook SHALL gain one. A pin SHALL be a measured figure and SHALL not be raised.

#### Scenario: A read of topics

- **WHEN** `o2b topic list` runs in a fresh process
- **THEN** it does not load the file of the closed questions, and it loads fewer files than on the base

#### Scenario: Load sets compared

- **WHEN** the load sets of the base and of the result are compared
- **THEN** every arriving file is one the change lists for that point, and no total has grown

### Requirement: Results do not change beyond the corrections

Apart from the freeze and a held migration, the state of a signal, the mark of an incomplete read, the unavailable question and the partition of a change to a merged topic, every answer, exit code, record, prompt and undo command SHALL equal that of the base, and each record SHALL name the same writer.

#### Scenario: The writer of a record

- **WHEN** a token caller of `brain_topic`, a note with its own agent and `o2b topic` with another configuration each write a record
- **THEN** each record names the agent it named on the base

#### Scenario: The topic section of a digest

- **WHEN** the digest command, the digest resource and the brief view render a vault whose queue holds a standing merge verdict
- **THEN** each topic section equals that of the base

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL be shown to fail when the behaviour it names is removed. The record SHALL give the command and the assertion that failed. A timeout, a missing import or an unrelated error SHALL not count.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance

### Requirement: The topics handle serves the human view

Among the groups of the handle `openTopics()` returns SHALL be, for the human view, `fold`, `pages`, `show` and `viewWriter`: the records folded into topics, what the pages of a topic show and are named, one topic as stored, and the holder of the view writer role with its records. The view and the callers that start it SHALL reach the topics through them alone, and each group SHALL load only the files pinned for it.

#### Scenario: A group is loaded

- **WHEN** one of these groups resolves
- **THEN** its members are the names pinned for its files, each identical to the export of its file

#### Scenario: The writer role alone

- **WHEN** store creation opens the group `viewWriter` in a fresh process
- **THEN** no file of the group `pages` is loaded by it

#### Scenario: The copied folder name

- **WHEN** the test compares the names the topics hold of the view with those of the `core/paths` door
- **THEN** they are equal
