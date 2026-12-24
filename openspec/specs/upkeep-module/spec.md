# upkeep-module Specification

## Purpose

The declared module of Open Second Brain that keeps a brain tidy: its promises on removals, repairs, scheduled work and storage, the values and operations it receives, its light door, the code that reaches it, and what it loads.

## Requirements

### Requirement: The unit is a declared domain module

The directory `src/core/upkeep/` SHALL be the declared module `core/upkeep`, with layer `domain` and tier 1. `allow` SHALL be exactly the declared modules its files import, and every other source file they import SHALL be listed once in `exceptions`, with the condition rule M1 gives and the owner the catalogue plans. No entry SHALL name a file of a declared module or a shim. No entry SHALL name a host file, except `core/reliability/command-bridge.ts`, of which the module imports types only.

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

The door `src/core/upkeep/index.ts` SHALL export the value `openUpkeep` and type names only. The handle SHALL have the method `groups` and one method for each of the 22 groups of the design. Each group method SHALL load its files by literal relative dynamic imports and return the bindings those files declare.

#### Scenario: The door is imported

- **WHEN** a fresh process imports the door and opens the handle
- **THEN** exactly two files of the module are loaded, `index.ts` and `open.ts`

#### Scenario: A value beside the opener

- **WHEN** the door exports another value
- **THEN** the door test fails and names it

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for it, each identical to the export of its file

### Requirement: Host values come from the caller

The configuration path, the platform folders, the device, the agent and the served vault SHALL arrive from the caller. No file of the module SHALL import a value of a host file, start a program, or read the environment, the home folder or the working directory of the process. No function except `isPayloadRemotelyReadable` SHALL fall back to a default configuration; the value SHALL be required.

#### Scenario: The watchdog

- **WHEN** the watchdog runs with a configuration that places the search index elsewhere
- **THEN** it looks at that place and not at the one of the default configuration

#### Scenario: The one read by the default configuration

- **WHEN** `isPayloadRemotelyReadable`, which takes no configuration path, decides about a payload
- **THEN** it locates the payload by the default configuration, as the payload registry that serves the read does

#### Scenario: A process started in the module

- **WHEN** a file of the module imports `node:child_process`
- **THEN** the gate fails under C3 and names the file

### Requirement: Custom commands run through a runner of the caller

The lane SHALL start a configured command only through the runner its caller passes, by the id the resolution holds. The module SHALL hand the runner an environment without variables named like credentials and SHALL redact the error output of the command before it is cut and stored. At most one exit listener SHALL exist per process, and it SHALL end the commands still running.

#### Scenario: A credential in the environment

- **WHEN** the process holds `EXAMPLE_API_KEY` and a custom command prints its environment
- **THEN** the variable is absent

#### Scenario: An unknown id

- **WHEN** the runner is asked for an id its resolution does not hold
- **THEN** it refuses and starts nothing

#### Scenario: Two runners in one process

- **WHEN** two lanes with a command each are open and the first ends
- **THEN** the command of the second still runs to its end, its result is recorded, and one exit listener is installed

### Requirement: Operations of other modules come from the caller

The module SHALL receive every rule, claim, policy, link and decision operation as a member of a port its caller fills from the handles. Each member SHALL be the identical binding its owner declares, and for the policy handle, which wraps its members, SHALL give the same results.

#### Scenario: A wrong binding

- **WHEN** a composer passes another function under the name of a member
- **THEN** the identity test fails and names the member

### Requirement: A missing operation is refused by name

An entry that gets a port without a member its run needs SHALL raise `MissingOperationError` with the names of the member and the entry, before the first read, write, start or early return. No catch inside the module SHALL turn that error into another answer. A hook whose own block is best effort SHALL name the member on standard error and exit 0.

#### Scenario: A detector without its reader

- **WHEN** a hygiene scan gets a port without `readRuleSubjects`
- **THEN** the scan is refused by name, and no report with an error row is returned

#### Scenario: The lane without a runner

- **WHEN** `buildLaneTasks` gets no runner, with or without a configured command
- **THEN** it is refused by name, and no lease, no journal row and no process exists after it

#### Scenario: The hook

- **WHEN** a preload of the test removes one member from a read group and the hygiene hook runs
- **THEN** it exits 0, prints no line and standard error names the member

#### Scenario: A hook that has its operations

- **WHEN** the hygiene hook runs past every gate on a vault with two contested claims
- **THEN** it prints one line with the finding, or hands the line over when the delivery is asynchronous, writes its ledger and leaves standard error empty

### Requirement: No route loads more than its base

No hook, command, tool or resource SHALL load more source files than on the base. Files that arrive SHALL be the doors and openers a route opens and the host file of the custom commands at the lane, and nothing else. A pinned figure SHALL be lowered where files leave and SHALL never be raised.

#### Scenario: The help text

- **WHEN** `o2b brain help` runs
- **THEN** no file of the module is loaded, and the total is below the base

#### Scenario: The hygiene hook past its gates

- **WHEN** the hook runs with its setting on, after a turn that wrote a file, on a vault with a finding
- **THEN** it prints the line or hands it over, and its total is not above the base

#### Scenario: A narrow command

- **WHEN** `o2b brain storage` runs
- **THEN** its total is not above the base, and no hygiene and no lane file is loaded

#### Scenario: A tool that does not use the module

- **WHEN** a tool of another subject is called
- **THEN** it loads files of the module only through the edges the door test pins, and fewer than on the base

### Requirement: Other importers keep recorded edges with a stated end

An importer outside the module SHALL use the door, or keep only the inner edge recorded when the module is declared, with its disposition pinned in the door test. Tests SHALL stay on recorded edges. A new inner import from outside SHALL fail the gate.

#### Scenario: A recorded edge

- **WHEN** the edges into the module are listed after the change
- **THEN** each edge of a shipped file is one the door test pins with a disposition

#### Scenario: A new inner import

- **WHEN** an outside file that did not import the module imports one of its inner files
- **THEN** the gate fails under D1 for that edge

### Requirement: A hygiene plan applies exactly what it names

A scan SHALL change nothing and give the same findings for the same content. A plan SHALL route no finding that only a person may decide. An apply SHALL run exactly the selected actions, and a dry run SHALL write nothing. A page an action takes away SHALL be kept whole in the archive, and any other removal SHALL wait for its recovery point, taken by the configuration of the caller.

#### Scenario: A finding for a person

- **WHEN** a finding is marked for review only and its id is given to an apply
- **THEN** no action runs for it and the answer lists it as excluded

#### Scenario: A dry run

- **WHEN** an apply runs with the dry run option
- **THEN** no byte of the vault or the store changes

### Requirement: Private members stay out of findings and actions

Below local reach an action whose member is held in the private partition SHALL be refused with one fixed answer before its first write. A finding the reach withholds SHALL be answered as an id nobody issued. The lane SHALL never write the id of a private entity into a signal a remote reader can list.

#### Scenario: A private member

- **WHEN** a remote caller applies a merge with one private member
- **THEN** the fixed answer is given, and no file, record or audit row is written

#### Scenario: A withheld id

- **WHEN** a remote caller names the id of a withheld finding
- **THEN** the answer equals the one for an invented id

### Requirement: One lane runs per vault

A lane SHALL start its tasks only while it holds the lease of the vault. Force SHALL pass the time window and the load and capacity gates, never the lease. While a store is migrated no lease SHALL be given, and a release the gate refuses SHALL not replace the result of the run. A frozen vault SHALL get no content write.

#### Scenario: A second lane

- **WHEN** a lane is forced while another holder's lease is live
- **THEN** it is skipped and no task runs

#### Scenario: A migration

- **WHEN** a lane starts while a store migration holds the gate
- **THEN** it gets no lease and creates no lease database

#### Scenario: An expired lease

- **WHEN** the holder died and the lease ran out
- **THEN** the next lane takes it

### Requirement: Capacity is decided from a fresh measurement

The capacity gate of the lane and of an import SHALL decide from sizes measured in that run and from the storage block of the caller's configuration. A storage block that cannot be read SHALL refuse the import and SHALL not become a default. A gate that could not measure SHALL say so in the journal.

#### Scenario: A full disk

- **WHEN** the measurement passes the critical limit
- **THEN** the lane is skipped with the capacity verdict and an import is refused with the remedy

#### Scenario: An unreadable block

- **WHEN** the storage block has a value of the wrong type
- **THEN** the import is refused and the error names the setting

### Requirement: Nothing referenced is collected

The payload collection SHALL remove a payload only when no page, record, lane page or other payload of the vault and of every held partition names it, the scan read all of them, and it is older than the grace period. It SHALL decide again under the lock of the payload store. A scan that could not read a place SHALL name it and remove nothing, unless the operator vouched for that place with `--ignore-unread`; a part of the store cannot be vouched for.

#### Scenario: A machine that keeps its memory in the store

- **WHEN** a session record in the store names a payload and the collection is applied
- **THEN** the payload stays, and `brain doctor` does not call it unused

#### Scenario: A page that cannot be read

- **WHEN** a page of the vault has no read permission and the collection runs on the machine itself
- **THEN** nothing is removed, the page is named and the exit code is 1

#### Scenario: A reference that arrives late

- **WHEN** a page gains the reference between the plan and the lock
- **THEN** the payload stays

### Requirement: A failed delivery is recovered once

A recovery SHALL write only the items of a dead letter that did not arrive before, judged by content and by topic within its session. A repeated recovery SHALL write nothing. A letter that cannot be recovered SHALL keep its record and say why.

#### Scenario: A delivery that arrived under its topic

- **WHEN** an item of the letter is in the inbox with other words and the same topic
- **THEN** the plan leaves it out and the apply writes no second signal

#### Scenario: A second run

- **WHEN** the same recovery is applied twice
- **THEN** the second writes nothing

### Requirement: A page of the user is changed only where the step says

The heal step SHALL change only the title line it adds and the body text it links. Every other byte of the page SHALL stay, comments, nested values and block text of the frontmatter included. A page whose frontmatter cannot be read whole, or that changed since it was read, SHALL be left alone.

#### Scenario: Nested frontmatter

- **WHEN** a page has a comment, a nested map and a block text in its frontmatter and gains a link in its body
- **THEN** the frontmatter is byte-identical

#### Scenario: An edit during the step

- **WHEN** the person saves the page between the read and the write of the step
- **THEN** the page keeps the text of the person

### Requirement: Vaults do not affect each other

Operations on two vaults in one process SHALL not affect each other. Every configured value, lease, journal, running command and exit listener SHALL belong to the vault or the runner it was created for. The one read of a vault the caller did not name is the search for payload references on a machine whose vaults share one store: it covers every vault bound to that store and the vault the environment names.

#### Scenario: Mixed operations

- **WHEN** operations on two temporary vaults with separate stores alternate in one process
- **THEN** each vault ends with the bytes it has when its operations run alone

#### Scenario: Another brain in the environment

- **WHEN** a run other than the search for payload references gets a configuration that names one brain while the environment names another
- **THEN** nothing of the second is read or written

#### Scenario: References on a machine that keeps its memory in the store

- **WHEN** the vaults of a machine share one store and its payloads, and the environment names another vault than the caller
- **THEN** the payload collection reads that vault for references only, keeps a payload it names, and writes nothing there
