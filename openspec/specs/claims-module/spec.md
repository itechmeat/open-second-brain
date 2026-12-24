# claims-module Specification

## Purpose

The module of Open Second Brain that owns claims, entities and their vocabulary: its file set, its door, its declared dependencies, the code that reaches it, and the promises it keeps for the vaults it reads and writes.

## Requirements

### Requirement: The claims files form one declared domain module

Every file the catalogue assigns to `core/claims` SHALL lie under `src/core/claims/`, which SHALL be the declared module `core/claims` with layer `domain` and tier 1. Its `allow` SHALL list exactly the declared modules its files import. Every other source file it imports SHALL appear exactly once in `exceptions`.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against its base
- **THEN** it reports no finding, the progress report counts one more declared module at the level declared, and the catalogue row agrees with the declaration

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names that file

#### Scenario: A dependency that is declared but not used

- **WHEN** `allow` names a module that no file of the module imports
- **THEN** the gate fails with a finding of rule M2

### Requirement: Exceptions take the fixed forms

The condition of every `exceptions` entry SHALL be the form rule M1 gives for the owner the catalogue plans for its file. No entry of this change SHALL name a shim or state that the import is removed.

#### Scenario: A condition of another form

- **WHEN** the `until` of an entry names an owner other than the one the catalogue plans for its file
- **THEN** the gate fails with a finding of rule M1 that names the entry and the expected form

### Requirement: The level of the module is stated

The declaring change SHALL name declared as the level of the module and list each unmet condition of graduation with its count, as the module listing prints them.

#### Scenario: The level of the module

- **WHEN** the module listing runs on the result
- **THEN** it prints the level declared with one `unmet` line per unmet condition of graduation, and the design records the same conditions and counts

### Requirement: Imports follow the planned order

No file of the module SHALL import a shim, an inner file of another declared module or a file of a later planned module, declared or not. No file of an earlier planned module SHALL import a file of this module, its door included.

#### Scenario: The listing on the result

- **WHEN** the module listing runs on the result
- **THEN** it prints no `inner`, `shim`, `host` or `later` marker and no `incoming` line of class `forbidden`

#### Scenario: Imports against the order are visible

- **WHEN** a file of the module imports a file planned for a later module that is not declared, or a file of an earlier planned module imports a file of the module or its door
- **THEN** the listing prints a `later` marker for the first and an `incoming` line of class `forbidden` for the second

#### Scenario: A later declared module

- **WHEN** a file of the module imports the door of the later host module `core/brain/sessions`, and `allow` names that module in the declaration and in both catalogue rows
- **THEN** the gate fails with a finding of rule Y1, and the catalogue command reports that the entry breaks the order or the layers

#### Scenario: An inner import from outside

- **WHEN** a command handler imports a file of the module other than the door
- **THEN** the gate fails with a finding of rule D1

### Requirement: Claims reaches the decision model through its door

Every file of `core/claims` that uses the decision model SHALL import only the door of `core/decision-model`, which SHALL be declared before `core/claims` in the same change. No file of `core/decision-model` SHALL import a file of `core/claims` or its door: a use report SHALL receive its claims reads as operations from the command that runs it.

#### Scenario: The order of the two declarations

- **WHEN** the comparison with the saved base runs over the whole change
- **THEN** the declared count grew by exactly two, `core/claims` lists `core/decision-model` in `allow`, and no `new cycle member` line is printed

#### Scenario: A report reads claims directly

- **WHEN** a use report of the decision model imports the labels file of `core/claims`
- **THEN** the gate fails under D1 for that edge, and the comparison prints a `new cycle member` line and exits 1

### Requirement: Censuses count the same population

Every census that walks or matches claims files SHALL count on the result the same population it counted on the merged base, with no forwarding file among the files it counts. A census of text that recognises producers by import path SHALL recognise static and literal dynamic imports of the door, with equal populations.

#### Scenario: The populations are compared

- **WHEN** each census is made to print what it counts in a copy of the base and a copy of the head
- **THEN** the two lists are equal

#### Scenario: A census pointed at an empty place

- **WHEN** the walk root of the claim-attribution census is pointed at a directory that holds none of the counted files
- **THEN** the population check fails and names the census

### Requirement: The door exports what other code uses

The door SHALL export the opener `openClaims` and whole type statements, the inventory the requirement "The claims door holds the opener and the types" of the capability `claims-light-door` states. Every operation other code takes from the module SHALL be a member of exactly one group of the claims handle, the original binding under its own name. Names that only tests use SHALL stay private.

#### Scenario: Public inventory

- **WHEN** a consumer imports the door
- **THEN** its only value is `openClaims`, its type names equal the pinned inventory, and the members of the groups equal the pinned members of their files

#### Scenario: A test-only name

- **WHEN** a group is made to hold `__clearEntityIndexCache`
- **THEN** the door test fails

### Requirement: Owned commands and tools reach claims through the door

Every command and tool registered by `core/claims` whose handler reaches claims code SHALL take that code from the door, at the point of use, apart from listed values needed when the tool table or the command manifest is built. Open Second Brain SHALL keep the registration order, flags, schemas, profiles, visibility, output and errors of these routes.

#### Scenario: A route reaches the door

- **WHEN** each owned command and tool is exercised in process with a fixture that reaches its claims operation
- **THEN** it returns the same result as on the base, and its handler imports no inner claims file beyond its listed registration values

### Requirement: Load points gain only what the load rule admits

Compared with its base, the change SHALL add at an existing load point no file other than a door of a declared module, a file of a declared kernel module, or a file that the change's accept file lists for that point with its reason, and the accept file SHALL list exactly those files. The door SHALL be the only new load point, and its route load SHALL be stated. This SHALL hold for startup, hooks, unrelated commands and the points of other declared modules after their exceptions move to the door.

#### Scenario: Load points compared with the base

- **WHEN** the load points of this change are compared with those of its base, with the accept file of the change
- **THEN** the comparison reports no finding, the door is the only new load point, and its route line gives the stated route load

#### Scenario: An eager door import at startup

- **WHEN** the MCP entry is made to import the door statically
- **THEN** the comparison with this change reports files of the module as added at that entry and fails, and reports no finding for the door itself

#### Scenario: An accept file that does not match

- **WHEN** the accept file omits a file the comparison finds added at a point, or lists one file more
- **THEN** the comparison fails

### Requirement: Host values arrive from the caller

No file of the module SHALL read process state, start a process or resolve a vault, a store, a configuration path or an identity for itself. A door function that touches a vault, a store or an identity SHALL receive it explicitly, and a door function that reaches the entity index, the person index, the lexicon or a note path SHALL receive an absolute vault root.

#### Scenario: Static process rules

- **WHEN** the gate checks the module
- **THEN** it finds no use of rule C2 or C3, and the baseline holds no C2 or C3 entry for a module file

### Requirement: Time is explicit

Timestamps SHALL come from an instant passed to the `core/paths` door. For every valid instant the text SHALL be identical to the text written before, and a call that can receive an invalid date from parsed input SHALL fail with the error it raised before, the error the engine raises for formatting that date.

#### Scenario: A pinned clock

- **WHEN** a dead end is recorded with a pinned instant
- **THEN** the stamp written is the whole-second form of that instant, as before

#### Scenario: An invalid date from parsed input

- **WHEN** such a call receives a date that is not valid
- **THEN** it throws an error whose class and message equal those that formatting an invalid date as ISO text throws in the same process

### Requirement: Memos are bounded and stated

The only module-level collections that depend on a vault SHALL be the memos of the entity index, the person index and the lexicon, each keyed by its vault, checked on every call and bounded to 16 vaults, together with the map keyed by the entity objects of one vault's index. Each SHALL be recorded under `## Exceptions` of the contract page as an exception to rule S1 whose condition names the handle that will hold it. The baseline entries the module carries SHALL NOT be written on the page.

#### Scenario: The recorded exception

- **WHEN** the contract page of the module is read
- **THEN** its state section names these collections with their keys, checks and bound, and its `## Exceptions` section holds one line of rule S1 for each, whose condition names the claims handle that composition opens per vault

#### Scenario: The page test

- **WHEN** the test of contract pages runs
- **THEN** it accepts the page, and it fails for a line under `## Exceptions` without a condition

### Requirement: The truth of a slot depends only on its events

For every set of claim events in which no two events of one slot that differ in any field share time, agent, source and value, the truth state computed from the set SHALL be identical for every order in which its events are given. Consecutive assertions of one value in the fold's order, differing only in case or in surrounding and repeated whitespace, SHALL form one version.

#### Scenario: Permuted events

- **WHEN** the truth state with conflicts is computed over generated permutations of one event set of that domain, with competing values, independent sources, repeated assertions and validity windows
- **THEN** every result is deeply equal to the first

#### Scenario: Events that tie on the order key

- **WHEN** two events of one slot share time, agent, source and value but differ in another field
- **THEN** the result for each order is the one recorded as the known defect

#### Scenario: Two spellings of one value

- **WHEN** two agents claim the same value for one slot in direct succession, spelled with different case and spacing
- **THEN** the slot holds one version, and it is not contested

### Requirement: Truth at an instant follows validity

Truth at an instant SHALL hold exactly the claims that are not tombstoned and whose half-open validity interval contains that instant. The current truth SHALL equal the truth at the instant passed as now. A claim superseded in time SHALL remain the truth for its own interval.

#### Scenario: Succession in time

- **WHEN** a claim valid until an instant is followed by a successor valid from that instant
- **THEN** a probe before the instant returns the first claim, a probe at the instant returns the successor, and a tombstoned claim is returned by neither

### Requirement: One entity per identity

Entity names that differ only in case, whitespace or quotation mark variants SHALL resolve to one entity. Repeating an upsert, under the same name or such a variant, SHALL update the existing entity, SHALL report it as not created and SHALL create no second entity page. For every name whose once-normalised form is in NFC, normalising it twice SHALL give the same result as normalising it once.

#### Scenario: Repeated upsert

- **WHEN** an entity is upserted, and then upserted again under a variant of its name
- **THEN** the second upsert reports no creation, the vault holds one page for the entity, and the index lists it once under one identifier

#### Scenario: Normalisation is idempotent

- **WHEN** generated names of that domain, holding quotation mark variants, whitespace runs, combining marks and letters that change case, are normalised once and twice
- **THEN** both results are equal

### Requirement: Labels and attributes stay within the vocabulary

An assignment of a label or an attribute value outside the vocabulary the schema declares SHALL be refused with its documented error and SHALL leave the note byte-identical. An accepted assignment SHALL be returned by the next read of that note.

#### Scenario: Refused and accepted labels

- **WHEN** a label outside the declared vocabulary and then a declared label are assigned to one note
- **THEN** the first fails with its vocabulary error and changes no file, and the read after the second returns the declared label

### Requirement: Schema changes are previewed before they are written

A preview of schema mutations SHALL write nothing. Applying the same mutations to the same pack SHALL make the active pack equal to the pack the preview returned.

#### Scenario: Preview, then apply

- **WHEN** a list of mutations is previewed and then applied
- **THEN** the vault is byte-identical after the preview, and the active pack after the application equals the previewed pack

### Requirement: Vaults do not affect each other

Operations of the module on one vault SHALL NOT change what the module reports for, or writes into, another vault in the same process, including answers served from a memo.

#### Scenario: Two vaults in one process

- **WHEN** claims, entity upserts, labels, index reads and alias candidates run alternately in one process against two temporary vaults with separate stores, the same entity names and different nickname maps and lexicons, with warm person-index and lexicon lookups
- **THEN** each vault's ledger, entity pages, index, labels, person matches, alias candidates and lexicon verdicts reflect only that vault, and every handle the test opens is closed at the end

#### Scenario: A memo evicts a vault

- **WHEN** more vaults than a memo holds are read in turn and the first is read again
- **THEN** the first answers from its own files

### Requirement: Surfaces and stored data stay as they were

Declaring the module SHALL NOT change any command, tool, profile, resource, plugin record, stored byte or supported upgrade of Open Second Brain. The OpenClaw bundle SHALL change only where a source file it includes changed in this change.

#### Scenario: Compatibility evidence

- **WHEN** the surface snapshots, the startup smoke test, the store golden archive and the released-store upgrades are checked
- **THEN** each passes without a snapshot, fixture or exclusion being changed

#### Scenario: The rebuilt bundle

- **WHEN** the OpenClaw bundle is rebuilt with the pinned build and compared with the bundle of the base
- **THEN** every differing region belongs to a source file this change edited, and the bundle tests pass

### Requirement: No file moves and no shim appears

This change SHALL move no file of the row and SHALL create no relocation shim. Every file of the row SHALL stay at the path `combined-relocation` gave it, the only renames SHALL be the four kernel moves of the design, and files the change adds SHALL be new files under the module root or under the unit that owns their subject.

#### Scenario: The diff holds no rename and no copy

- **WHEN** the renames and copies of the change under `src` and `hooks` are listed against the merged base, with rename and copy detection on, and the forwarding files of the tree are counted on the base and on the result
- **THEN** no copy is listed, the only renames are `stance.ts` and `schema-vocab.ts` into `core/paths` and the similarity primitives and the untrusted-text neutralizer into `core/text`, and the two counts are equal

#### Scenario: A file is moved with a forwarding file

- **WHEN** a file of the module is moved to another directory and a forwarding file is left at its old path
- **THEN** the check prints a copy line for the new path, the count of forwarding files grows by one, and acceptance fails

#### Scenario: A file is moved without a forwarding file

- **WHEN** a file of the module is moved to another directory and nothing is left at its old path
- **THEN** the check prints a rename line, and acceptance fails

### Requirement: Lists are derived on the merged base

The files, importers, exceptions, handlers, tests and inventory rows this change works on SHALL be derived on the merged base by the commands the design gives, at the first task, and derived again on the result. A difference between a derived list and a fixed fact of the design SHALL be recorded with its cause and settled before any edit. No list of files or importers written in advance SHALL decide the work.

#### Scenario: The base differs from the fixed facts

- **WHEN** the module listing of the merged base prints a door name, a dependency or a `planned` line the design does not expect
- **THEN** the difference is recorded with its cause, and the work continues only by the rule the design gives for it

#### Scenario: A list is copied instead of derived

- **WHEN** the acceptance evidence holds no saved output of a listing command for `core/claims`
- **THEN** acceptance fails, because the recorded edges, exceptions and level cannot be compared with the base

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL fail when the behaviour it names is removed. The change SHALL record, for each, one run in a disposable copy in which that behaviour is disabled, with the command, the assertion that failed and the restored result. A run that fails on a missing import or an unrelated error SHALL NOT count.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence file records the failing run of the rewritten test

#### Scenario: A guard without a recorded run

- **WHEN** the evidence file lacks the row of one promise, of the inventory test, of the load comparison, of the route tests, of the two properties or of a census population check
- **THEN** acceptance fails and names the missing row

### Requirement: The claims door exposes the lifecycle reads

The door of `core/claims` SHALL export the contamination marker predicate `hasEntityContaminationMarker` from the file that declares it. It SHALL export the lifecycle-state vocabulary and chain walk from `truth/memory-lifecycle-state.ts` by name and as whole type statements.

#### Scenario: The door inventory is checked

- **WHEN** the values and whole-statement types of the claims door are compared with its pinned inventory
- **THEN** the eleven values and four whole types of the lifecycle state file and the marker predicate are present, and no private cache hook is exported
