# human-view-module Specification

## Purpose

The declared module of Open Second Brain that owns the human view: its promises to the person who reads and edits the pages, the values and operations it receives, its light door, the code that reaches it, and what it loads.

## Requirements

### Requirement: The unit is a declared domain module

The directory `src/core/view/` SHALL be the declared module `core/view`, with layer `domain` and tier 1, holding the files of the view, its door `index.ts`, its opener `open.ts` and its `module.json`. `allow` SHALL be exactly the declared modules its files import, and every other source file they import SHALL be listed once in `exceptions`. The boundaries report SHALL give it the level declared.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the report counts one more declared module than the base, at the level declared

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names the importing file

#### Scenario: A tier that disagrees with the catalogue

- **WHEN** the declaration states tier 2 while the catalogue row states tier 1
- **THEN** the gate fails on the agreement of declaration and catalogue

### Requirement: The exceptions take the fixed forms

Each entry of `exceptions` SHALL state the condition rule M1 gives for its target, with the owner the catalogue plans for the file. No entry SHALL name a host file, a file of a declared module or a shim, or state that the import is removed.

#### Scenario: A host file

- **WHEN** a file of the module imports `src/core/config.ts`
- **THEN** the module listing prints a `host` line and the test of the declaration fails

#### Scenario: A wrong owner

- **WHEN** an entry names an owner other than the one the catalogue plans for its file
- **THEN** the gate fails under M1 and names the entry

### Requirement: The door holds the opener and the types

The door `src/core/view/index.ts` SHALL export the value `openView` and type names only. The handle SHALL have the method `groups` and one method for each of the groups `pass`, `auto`, `dreamStep`, `writer`, `recover`, `accept` and `topicPage`. Each group method SHALL load its files by literal relative dynamic imports and return members that are the identical bindings their files declare.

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

The configured view folder, the vault, the agent, the device, the import of late writes and the collection of garbage SHALL arrive from the caller. No file of the module SHALL import a host file, or read the environment, the home folder or the working directory of the process. A value SHALL be resolved at the point where it is resolved today, so a step that stops earlier still calls no resolver after it.

#### Scenario: A throttled session start

- **WHEN** a session start runs within the hour of the previous one while the configured view folder is refused
- **THEN** the pass returns `throttled`, writes nothing, and calls neither the agent nor the folder resolver

#### Scenario: A machine without a store

- **WHEN** an automatic pass runs where no store or no device id exists
- **THEN** it returns nothing, writes no file and mints no id

#### Scenario: Another brain in the environment

- **WHEN** a pass gets a configuration that names one brain while the environment of the process names another
- **THEN** pages and records of the first change, and nothing of the second is read or written

### Requirement: Rule operations come from the caller

The view SHALL receive the fold of the rule subjects, the check of what is held back from the page about the person, and the nightly check of misfiled rules from its caller, which opens them from the rules handle. No file of the module SHALL import an inner file of a declared module.

#### Scenario: The nightly pass

- **WHEN** a dream pass ends on the device that holds the writer role
- **THEN** a misfiled rule is held back before the render, and the page about the person of the same pass does not show it

#### Scenario: An inner import

- **WHEN** a file of the module imports `src/core/rules/rule-subject.ts`
- **THEN** the gate fails under D1 and names the edge

### Requirement: Topic operations come from the caller

The view SHALL receive the fold of the topics, what a topic page shows and is named, and the reads and records of the writer role from its caller, which opens them from the topics handle. The creation of a store and the store migration SHALL receive the operations of the writer role the same way and SHALL refuse a missing one by name before the store is made.

#### Scenario: A pass without a topic operation

- **WHEN** a pass gets topic operations without `topicFolders`
- **THEN** it raises `MissingOperationError` naming that member, and no page and no record is written

#### Scenario: A store made without the role

- **WHEN** store creation is asked for without an operation of the writer role
- **THEN** it is refused by name, and no store is made

#### Scenario: An inner import of the topics

- **WHEN** a file of the module imports `src/core/topics/fold.ts`
- **THEN** the gate fails under D1 and names the edge

### Requirement: A missing operation is refused by name

An entry of the module that gets a port without a member its run needs SHALL raise `MissingOperationError` naming the member and the entry, before the first read, write or early return. A pulse record that is absent as a whole SHALL raise its own class, as on the base. No catch inside the module SHALL turn a refusal into another answer. A hook or a worker whose own block is best effort SHALL name the member on standard error and go on.

#### Scenario: The refresh of the pulse page is missing

- **WHEN** an automatic pass gets view operations without `refreshPage`
- **THEN** it raises `MissingOperationError` naming that member, and no page and no record is written

#### Scenario: The nightly check is missing

- **WHEN** a dream pass is given a view step without `holdBackMisfiled`
- **THEN** building the step is refused by name, so the dream pass writes nothing

#### Scenario: The hook of a session start

- **WHEN** the hook meets the refusal
- **THEN** it exits 0 and standard error names the member

### Requirement: No route loads more than its base

No hook, command, tool or resource SHALL load more source files than on the base. A file that arrives SHALL be a door of a declared module, its opener, or one listed in the accepted loads of this change. The three hooks that need only the folder of the hook audit SHALL not load the renderer. A pinned figure SHALL be lowered where files leave and SHALL never be raised.

#### Scenario: An audit hook

- **WHEN** the load of the stop hook is measured
- **THEN** it holds no file of the module, and its total is below the base

#### Scenario: One subcommand

- **WHEN** `o2b view writer` runs
- **THEN** `render.ts` and `corrections.ts` are not loaded

#### Scenario: The renderer returns to a hook

- **WHEN** `hooks/pulse-reply.ts` imports a file of the module again
- **THEN** the load test fails and names the hook

### Requirement: Other importers keep recorded edges with a stated end

An importer outside the module SHALL use the door, or keep only the inner edge recorded when the module is declared, with its disposition pinned in the door test. Tests SHALL stay on recorded edges. A new inner import from outside SHALL fail the gate.

#### Scenario: A synchronous importer

- **WHEN** the edges into the module are listed after the change
- **THEN** each edge of a shipped file is one of those the door test pins with a disposition

#### Scenario: A new inner import

- **WHEN** an outside file that did not import the module imports one of its inner files
- **THEN** the gate fails under D1 for that edge

### Requirement: One writer renders the view

Only the device that the records of the view writer name SHALL write pages, and the role SHALL be looked at again under the lock of the render. A pass on another device SHALL write no file in the view folder and SHALL name the writer. The role SHALL move only by a claim or a request with human authority, and a fresh claim SHALL wait for one catch-up before its first render.

#### Scenario: A pass off the writer

- **WHEN** a device that is not the view writer runs a pass
- **THEN** no file in the view folder changes and the report names the writer

#### Scenario: The role moves before the lock

- **WHEN** the role moves to another device after the pass started and before it holds the lock
- **THEN** the pass writes no page

#### Scenario: A request without human authority

- **WHEN** a request for the role without human authority is in the store
- **THEN** the writer does not change

### Requirement: A page is a function of the store

A pass SHALL write a page only when its rendered bytes differ from the file. The same records SHALL give the same pages whatever order they arrived in, a second pass over them SHALL write no file and no record, and a record the repairs quarantine SHALL appear on no page. A decision whose newer version cannot be read SHALL lend no title to a page.

#### Scenario: A repeated pass

- **WHEN** a pass runs twice over the same records
- **THEN** the second changes no bytes and no modification time, and appends no record

#### Scenario: A record in quarantine

- **WHEN** a decision is quarantined
- **THEN** no page shows its text or its title

### Requirement: Private text reaches no page

A private record, a private region of a shared record and a private field of a report or a source SHALL reach no page, in a log event, a topic item, a decision, a held note and a rule alike; the page of the pulse board relies on the refusal at the board's own write. A private edit of a page SHALL be stored in the private partition, or, where this machine does not hold that partition, SHALL be refused and left on disk.

#### Scenario: A marked word in every source

- **WHEN** a pass runs over a store that holds one marked private word in each kind of source
- **THEN** no file of the view folder holds one of the words

#### Scenario: A private edit without the private partition

- **WHEN** the owner writes a private region into a page on a machine without that partition
- **THEN** the pass refuses the edit, the page keeps the owner's bytes, and no shared shard holds the word

### Requirement: Nothing the owner wrote is lost silently

Before a page is replaced, bytes the view did not write SHALL be stored: as records the next render shows, or as a version `o2b view recover` lists for 30 days where its partition is held. A repeated edit SHALL be kept again once its earlier version has left that window. An edit that deletes most of a page SHALL be applied only when the owner accepts that version.

#### Scenario: A hand edit

- **WHEN** the owner rewords a generated line and a pass runs
- **THEN** the store holds a human record of the edit and the page shows the owner's text

#### Scenario: A conflict copy of a page

- **WHEN** a sync tool leaves a conflict copy of a page that holds text the view did not render
- **THEN** that text is stored before the copy is removed

#### Scenario: The earlier default folder

- **WHEN** the default folder of an earlier release holds a note of the person's own, or a page whose text the new folder does not hold
- **THEN** that folder stays with its files, and one line says so once

#### Scenario: A save while the page is replaced that may not be stored

- **WHEN** the owner saves a page while a pass replaces it, and the vault is frozen or the text is private on a machine without that partition
- **THEN** the page holds the owner's latest save again, an earlier one is kept for recovery, and no render is recorded over them

#### Scenario: A private edit that can neither be stored nor go back

- **WHEN** a private edit is saved while a pass replaces the page on a machine without that partition, and a newer save holds the page before the edit is back
- **THEN** the edit lies in a device-local file outside the view folder that its owner alone can read, the pass names the file once, and the next passes render the page and refuse nothing

#### Scenario: A large deletion

- **WHEN** the owner deletes most of the keyed lines of a page
- **THEN** the pass applies nothing, the version is listed, and only the owner's acceptance of it stores its changes

#### Scenario: The same edit of a board file after the window

- **WHEN** a board file is edited to the text of a version that is older than 30 days
- **THEN** the replaced bytes are listed by `o2b view recover` again

### Requirement: An agent cannot write a page of the view

The guard of the note tools SHALL refuse every page the view writes, in a view folder inside the vault and at the vault root, so that no text of an agent is read back as an edit of the owner. The guard and the renderer SHALL take the names of the pages from the `core/paths` door.

#### Scenario: The rules page at the vault root

- **WHEN** the view folder is the vault root and a note tool appends to `rules.md`
- **THEN** the write is refused, and the next pass stores no record with human authority

#### Scenario: A year page of the decisions

- **WHEN** a note tool creates a year page below `decisions/` in that vault
- **THEN** the write is refused

#### Scenario: A page behind a broken fence

- **WHEN** a shared writer replaces a file whose id line stands in a code block that is never closed, or that meets another opening line of its own kind before it is closed
- **THEN** the write is refused, and a note that quotes the line in a closed code block is written

#### Scenario: A new page of the view

- **WHEN** a page is added to the renderer and the guard does not know it
- **THEN** the test that asks the guard about every rendered page fails and names it

### Requirement: Pages stay in the view folder

A view folder inside the brain tree of the vault or inside the store SHALL be refused before anything is written. A page path taken from records SHALL be used only when it has the shape of a page and lies inside the view folder with links resolved. A file at a page path that the view did not write SHALL not be taken over where the view does not read that page back.

#### Scenario: A forged page path

- **WHEN** a render record of another device names a path outside the view folder
- **THEN** no file operation touches that path

#### Scenario: A file of the person at the path of the pulse page

- **WHEN** a note of the person's own lies at the path of the pulse page
- **THEN** the pass leaves it as it is and reports the page

### Requirement: A frozen vault takes no edit

While a vault is frozen or a migration holds it, no pass and no acceptance SHALL store an edit of a page, on a machine that has switched to the store and on one that has not. The edited page SHALL stay as the owner left it, except where `view-edit-authority` has it kept for recovery and rendered back. A gate left over on a switched machine SHALL hold back no edit of a page in a view folder outside the vault.

#### Scenario: An edit on a machine that has not switched

- **WHEN** the vault is frozen, the owner has edited a page and `o2b view render` runs on such a machine
- **THEN** the command fails, the store gains no content record, and the page keeps the edit

#### Scenario: The pages beside an edited page

- **WHEN** a pass of a frozen vault meets an edited page and other pages have something new to show
- **THEN** the other pages are rendered, the edited page keeps its bytes, and the pass then fails with the refusal

#### Scenario: An edit that would be kept for recovery only

- **WHEN** the vault is frozen and the owner has deleted most of a page, or edited a file of the board family
- **THEN** `o2b view recover` lists the owner's bytes, no record of the edit is applied, and the file is rendered back whole

#### Scenario: A pass without an edit

- **WHEN** a pass of a frozen vault meets no edited page
- **THEN** it renders as on a free vault

### Requirement: A held migration gate changes no file of the vault

A pass into a view folder inside a vault whose migration gate is held SHALL be refused with the gate's own message before it writes anything, on both kinds of machine, and SHALL render after the gate is released. A pass that is running when the gate is taken SHALL begin no further write into that folder, the pulse page included, and SHALL then fail with that message. A pass into a folder outside that vault SHALL change no file of the vault.

#### Scenario: The migration gate is held

- **WHEN** a pass runs while another process holds the migration gate, with a view folder inside the vault
- **THEN** it is refused, no file of the vault changes, and the first pass after the gate renders the view

#### Scenario: The migration gate is taken during a pass

- **WHEN** the gate is taken while the first page of a pass is being replaced
- **THEN** that page is finished, every other page and the pulse page stay as they were, and the first pass after the gate renders them

#### Scenario: The migration gate is held and the view folder lies elsewhere

- **WHEN** a pass without an edit runs while the gate is held, with a view folder outside the vault
- **THEN** the pages are written, and no file of the vault changes

### Requirement: A budget defers whole pages

A pass with a deadline SHALL stop between pages, and every page and board family file it does not reach SHALL keep its bytes and be reported as deferred, as on the base. No page SHALL be left partly written. The page of the pulse board, which the base does not report, SHALL be skipped without a line. A step of the board page SHALL run only in what is left of the budget, and never at a session start.

#### Scenario: A deadline in the middle of a pass

- **WHEN** a budget ends before the last page
- **THEN** the pages not reached are reported as deferred and are byte-identical to before

#### Scenario: A session start with a board page

- **WHEN** an automatic pass runs at a session start
- **THEN** the publisher of the board page is not loaded and the page is not refreshed

### Requirement: Vaults do not affect each other

Passes, edits, recoveries and claims for two vaults in one process SHALL each read and write their own vault, view folder and store only. The module SHALL keep no value of a vault, a store or an identity at module level.

#### Scenario: Alternating passes

- **WHEN** passes and edits alternate between two temporary vaults in one process
- **THEN** each vault's pages, records and device state equal those of a process that saw that vault alone

### Requirement: Behaviour does not change

Commands, their output and exit codes, tools, resources, profiles, stored bytes, pages, hooks and supported upgrades SHALL stay as on the base, and the writer named in every record the view writes SHALL be the same. The change SHALL move no source file and SHALL create no relocation shim.

#### Scenario: The surfaces and stores

- **WHEN** the surface snapshots, the golden store and the released stores are checked after the change
- **THEN** every recorded file is unchanged

#### Scenario: The automatic pass

- **WHEN** an automatic pass runs for each trigger on the characterization fixture
- **THEN** its report, pages, device state and records equal those of the base

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL fail when the behaviour it names is removed, with every guard that stands behind the same property removed as well. The change SHALL record one such run for each, with the command, the failed assertion and the restored result. A run that fails on a missing import or an unrelated error SHALL NOT count.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is removed and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence records the failing run of the rewritten test
