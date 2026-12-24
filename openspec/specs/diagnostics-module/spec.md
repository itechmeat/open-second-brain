# diagnostics-module Specification

## Purpose

The declared module of Open Second Brain that checks a brain and repairs it with consent: its promises on findings, verdicts and repairs, the values and operations it receives, its light door, the code that reaches it, and what it loads.

## Requirements

### Requirement: The unit is a declared domain module

The directory `src/core/brain/doctor/` SHALL be the declared module `core/brain/doctor`, with layer `domain` and tier 1. `allow` SHALL be exactly the declared modules its files import, and every other source file they import SHALL be listed once in `exceptions`, with the condition rule M1 gives and the owner the catalogue plans. No entry SHALL name a host file, a file of a declared module or a shim.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the report counts the module at the level declared

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names the importing file

#### Scenario: An inner file of a declared module

- **WHEN** a file of the module imports `src/core/rules/preference.ts`
- **THEN** the gate fails under D1 and names the edge

### Requirement: The door holds the opener and the types

The door `src/core/brain/doctor/index.ts` SHALL export the value `openDoctor` and type names only. The handle SHALL have the method `groups` and one method for each group pinned in its door test. Each group method SHALL load its files by literal relative dynamic imports and return the bindings those files declare.

#### Scenario: The door is imported

- **WHEN** a fresh process imports the door and opens the handle
- **THEN** exactly two files of the module are loaded, `index.ts` and `open.ts`

#### Scenario: A value beside the opener

- **WHEN** the door exports another value
- **THEN** the door test fails and names it

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for it, each identical to the export of its file

### Requirement: Host facts come from the caller

The reads of agent hosts, session logs, the upgrade lock, the device, the agent and git SHALL arrive as members of one port, the environment as a value of the pass. No file of the module SHALL import a host file, start a program or read the environment of the process. The installation checks SHALL stay in the module and SHALL use the port.

#### Scenario: The environment of the pass

- **WHEN** a pass gets an environment without a rerank key while the process holds one
- **THEN** the finding about the missing key is reported

#### Scenario: Git is missing

- **WHEN** the reader of the project history cannot start git
- **THEN** the check gives the answer it gave before, and no other finding changes

### Requirement: The operations of upkeep and the rules come from the caller

The module SHALL receive rule, claim, policy, search, notes and link operations, and the payload, storage and stale dependency operations of upkeep, as members of the operations its caller fills from the handles. Each member SHALL be the binding its owner declares. The pass SHALL stay synchronous.

#### Scenario: A wrong binding

- **WHEN** a composer passes another function under the name of a member
- **THEN** the identity test fails and names the member

### Requirement: A missing operation is refused by name

An entry that gets a port without a member its run needs SHALL raise `MissingOperationError` with the names of the member and the entry, before the first check, read or write. No check, loop or best effort block of the module SHALL turn that error into a missing or a wrong finding.

#### Scenario: A check without its reader

- **WHEN** a pass gets no `parseSignal`
- **THEN** the pass is refused by name, and no report is returned

#### Scenario: The semantic report

- **WHEN** `computeSemanticHealth` gets no `resolveHealth`
- **THEN** it is refused by name and does not return an absent report

### Requirement: No route loads more than its base

No hook, command, tool or resource SHALL load more source files than on the base. Files that arrive SHALL be doors and openers and the host record of the doctor. A command that needs one part SHALL not load the pass. A pinned figure SHALL be lowered where files leave and SHALL never be raised.

#### Scenario: The scorecard

- **WHEN** `o2b brain vitals` runs
- **THEN** `run.ts`, `repair.ts` and the installation checks are not loaded

#### Scenario: A trigger list

- **WHEN** `o2b brain trigger list` runs
- **THEN** no file of the module is loaded

### Requirement: Other importers keep recorded edges with a stated end

A shipped importer outside the module SHALL use the door. An inner edge that has to stay SHALL be pinned in the door test with its disposition. Tests SHALL stay on recorded edges. A new inner import from outside SHALL fail the gate.

#### Scenario: A new inner import

- **WHEN** an outside file that did not import the module imports one of its inner files
- **THEN** the gate fails under D1 for that edge

### Requirement: A pass is read-only and ordered

A pass SHALL run each check once, in the order of the registry, with the installation checks at their places, and SHALL write nothing into the vault or the store. In the state folder it MAY write only the bookkeeping of a pass: the pointer to the store (`index/store-root`) and the marker of a switched machine (`store-only.json`). It SHALL record no shard as seen. Two passes over the same content SHALL give the same findings in the same order.

#### Scenario: A pass over a vault and a store

- **WHEN** `brain doctor` runs
- **THEN** no byte of the vault or the store changes
- **AND** in the state folder no file changes but the pointer to the store and the marker of a switched machine
- **AND** no shard is recorded as seen

#### Scenario: A hygiene scan over a vault and a store

- **WHEN** `brain hygiene scan` runs
- **THEN** no byte of the vault or the store changes
- **AND** in the state folder only those two files and the notes of the shards the scan has read (`seen-shards-*.json`) change

#### Scenario: The order

- **WHEN** the names of the checks of one pass are recorded
- **THEN** they equal the pinned list, each once

### Requirement: A failure is never read as health

A check marked as fail-soft that throws SHALL not remove the findings of another check, and a check that is not marked SHALL end the pass. A store or a partition that cannot be read SHALL give an error, so that the verdict is not healthy.

#### Scenario: One broken check

- **WHEN** a fail-soft check throws a file error
- **THEN** every other finding of the pass is still reported

#### Scenario: A lost partition

- **WHEN** a partition this machine has held has no identity file
- **THEN** the report is not `ok`

### Requirement: Every code has a next command or a reason

Each code a pass can report SHALL have either a next command or a recorded reason why there is none, and never both.

#### Scenario: A new code

- **WHEN** a check reports a code that has neither
- **THEN** the test of the exits fails and names the code

### Requirement: A repair changes only what was approved

A repair or a remediation SHALL change only the targets its plan names and, where a preview was approved, only the approved ones. A preview SHALL write nothing. A rule that changed, or that has a record which cannot be read, SHALL be left for the next run. A change of permissions SHALL follow no symbolic link.

#### Scenario: A target that was not shown

- **WHEN** the plan of the apply names a target the approved preview did not
- **THEN** the target is skipped and nothing is logged for it

#### Scenario: An incomplete rule

- **WHEN** a record of the rule cannot be read when its evidence is repaired
- **THEN** the rule keeps its evidence

#### Scenario: A link in place of a folder

- **WHEN** a folder of the plan is replaced by a symbolic link before the apply
- **THEN** the permissions of the target of the link do not change

### Requirement: Private records leave no trace below local reach

Below local reach no finding, count, limit or verdict SHALL tell of a private record, page or partition, a lost one included, and an approved repair SHALL touch no private target. A repair of a private rule SHALL be stored in the private partition.

#### Scenario: A gap in a private shard

- **WHEN** a remote caller runs `brain_doctor`
- **THEN** findings, counts and `ok` equal those of a store without that shard

#### Scenario: A place that cannot be read

- **WHEN** a page, a folder or a private partition that may name a payload cannot be read and a remote caller runs `brain_doctor`
- **THEN** the finding keeps its code and holds no path, no partition, no reason and no number of places

#### Scenario: Withheld pages and a limited list

- **WHEN** more withheld pages than the list holds come before a visible one
- **THEN** the visible page is listed

#### Scenario: The evidence of a private rule

- **WHEN** a repair removes a dead link from a private rule
- **THEN** no shared shard names the rule

### Requirement: Vaults do not affect each other

Operations on two vaults in one process SHALL not affect each other. No list of checks, configuration or finding SHALL be kept between passes.

#### Scenario: Mixed operations

- **WHEN** operations on two temporary vaults with separate stores alternate in one process
- **THEN** each vault ends with the bytes it has when its operations run alone

#### Scenario: Another brain in the environment

- **WHEN** a run gets a configuration that names one brain while the environment names another
- **THEN** nothing of the second is read or written
