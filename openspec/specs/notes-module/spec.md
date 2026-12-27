# notes-module Specification

## Purpose

The module of Open Second Brain that owns notes and their writes: its file set, its door, its declared dependencies, the code that reaches it, and the promises it keeps for the vaults it writes into.

## Requirements

### Requirement: The notes files form one declared domain module

Every file the catalogue assigns to `core/brain/notes` SHALL lie under `src/core/brain/notes/`, which SHALL be the declared module `core/brain/notes` with layer `domain` and tier 1, at the level declared.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against its base
- **THEN** it reports no finding, the progress report counts one more declared module and states its level as declared, and the catalogue row agrees with the declaration

### Requirement: The declaration lists what the module imports

The `allow` of the module SHALL list exactly the declared modules its files import, and the catalogue row SHALL carry the same `allow`, with every other planned dependency in its `intended` list. Every other source file the module imports SHALL appear exactly once in `exceptions`, with the condition of removal that rule M1 gives for that file and its planned owner.

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names that file

#### Scenario: A condition in another form

- **WHEN** an `exceptions` entry carries a condition of removal other than the form rule M1 gives for its file
- **THEN** the gate fails with a finding of rule M1 that names the entry and the expected form

#### Scenario: A dependency that is declared but not used

- **WHEN** `allow` names, in sorted order, a declared module that no file of the module imports, and the catalogue row names it too
- **THEN** the gate fails with a finding of rule M2 that names that module

### Requirement: Rules files are reached through the rules door

A file of the module that imports a file of `core/rules` SHALL import the rules door `src/core/rules/index.ts`, `core/rules` SHALL be in `allow`, and no entry of `exceptions` SHALL name a file of `core/rules`.

#### Scenario: An inner rules import

- **WHEN** a file of the module imports an inner file of `core/rules`
- **THEN** the gate fails with a finding of rule D1 that names that import

### Requirement: The module imports no shim, no host file and nothing later

No file of the module SHALL import a shim, an inner file of another declared module, a file planned for a host module or a file of a module that comes after `core/brain/notes` in the catalogue, whether that module is declared or not.

#### Scenario: An import of a later module

- **WHEN** the measurement of the module finds an outgoing edge whose target is planned into a module after `core/brain/notes` in the catalogue
- **THEN** the declaration does not proceed, because a cut is missing

#### Scenario: The declaring change

- **WHEN** the measurement of the module runs on the declaring change
- **THEN** it prints no `later`, `shim`, `inner` or `host` line

### Requirement: The module holds no shim

Every file the catalogue assigns to `core/brain/notes` SHALL lie under `src/core/brain/notes/`, and no relocation shim of a notes file SHALL exist. This is already satisfied by `combined-relocation`, and this change SHALL keep it.

#### Scenario: No shim of a notes file

- **WHEN** the boundaries report counts the shims whose targets lie in `src/core/brain/notes/`
- **THEN** it counts none, and condition 4 of level G2 is met

### Requirement: A file that reads its own location lies with its resources

A file that reads its own location SHALL lie together with the resources it reads, under `src/core/brain/notes/`, with no shim, so that every reader finds the same bytes, in the tree and in the published package. This is already satisfied by `combined-relocation`.

#### Scenario: Templates after their move

- **WHEN** a vault is initialised or upgraded and its view definitions are stamped, from the tree and from the unpacked package
- **THEN** the manual and the four bundled view files have the same bytes as before the move

### Requirement: Importers use final paths

No importer SHALL import a shim of a notes file, tests and files of declared modules included, and an `exceptions` entry of a declared importer SHALL name the final path with the form rule M1 gives for it. This already holds on the base after `combined-relocation` and is kept as a check. A census that matches a notes file by a path fragment of an import specifier SHALL keep its population.

#### Scenario: The base of the declaring change

- **WHEN** the declaring change starts
- **THEN** no import edge targets a shim of this change, the baseline holds no R4 entry for one, and the census populations equal those of the base

### Requirement: The door exports the opener and the types

`src/core/brain/notes/index.ts` SHALL export the value `openNotes` and type names only: `NotesHandle`, `NotesGroups`, `NotesGroupName`, `NotesGroupsOf`, the 19 group interfaces and the 57 type names of the pinned inventory, each forwarded by a whole `export type` statement from the file that declares it. Loading the door SHALL load the door and `src/core/brain/notes/open.ts` and no other source file.

#### Scenario: Public inventory

- **WHEN** a consumer imports the door
- **THEN** its only value is `openNotes`, its type names equal the pinned inventory, and nothing else is exported

#### Scenario: The door is loaded

- **WHEN** the static closure of the door is computed
- **THEN** it holds `src/core/brain/notes/index.ts` and `src/core/brain/notes/open.ts`

### Requirement: Every notes operation other code uses is a member of one group

The handle `openNotes()` returns SHALL have the method `groups` and one method for each group pinned in its door test. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. Each member SHALL be in exactly one group.

#### Scenario: Which names are members

- **WHEN** the members are compared with the operations importers outside the module took from its files on the base
- **THEN** each operation defined in the module is a member, except the entry checks, member lists and record read helpers only the synchronous importers of design Decision 13 item 9 take (`requireBasenameReads`, `requireRetargetOperations`, `RETIRED_READ_MEMBERS`, `NOTE_WALK_POLICY_MEMBERS`, `contextOf`, `listRecordDir` and `MARKDOWN_EXT`), no name a kernel door declares is one, and a name only tests take is none

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for its files, each identical to the export of its file

#### Scenario: Two groups are loaded together

- **WHEN** `groups("walk", "retarget")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

#### Scenario: The load test

- **WHEN** `tests/contract/notes-loads.test.ts` reads the opener
- **THEN** it finds no static value import, no import outside a group method, and per method exactly its pinned files

### Requirement: Which importers the door serves

An importer SHALL be eligible when it is not planned into the module, no import path leads from the module to it, and neither the layers and order of the catalogue nor a listed cut forbids its edge. An importer outside `src/` SHALL count as composition, and one planned for no module SHALL be judged by the cut list alone. Names only tests take SHALL stay private.

#### Scenario: A name taken by a dynamic import

- **WHEN** an eligible outside source file took a name from a module file only by a literal dynamic import
- **THEN** the name is a member of a group

### Requirement: The door forwards nothing foreign and nothing private

The door SHALL NOT forward a name defined outside the module, whatever form a module file forwards it by. Names that only tests use SHALL stay private. Every importer that keeps an edge past the door SHALL have one stated disposition: claimed with the row, a named cut, the door when its own module is declared, an accepted load, or a dated open question. An importer of class `reachable` without one of these dispositions SHALL stop the change.

#### Scenario: A foreign name

- **WHEN** the door is made to export `WriteRefusedError`, which `core/paths` defines
- **THEN** the inventory test fails

#### Scenario: A test-only name

- **WHEN** the door is made to export `encodePendingTargetPath`, which only tests import
- **THEN** the inventory test fails

### Requirement: Owned commands and tools reach notes through the door

Every command and tool registered by `core/brain/notes` whose handler reaches notes code SHALL take that code from a group of the notes handle, at the point of use. Open Second Brain SHALL keep the registration order, flags, schemas, profiles, visibility, output and errors of these routes.

#### Scenario: A value a table reads

- **WHEN** the tool table or the command manifest is built
- **THEN** the notes vocabulary it reads comes from the `core/paths` door, and no notes file loads

#### Scenario: A route reaches the door

- **WHEN** each owned command and tool is exercised in process with a fixture that reaches its notes operation
- **THEN** it returns the same result as on the base, and its handler imports no module file, directly or through a shim, but the door

### Requirement: Handlers without a notes edge stay as they are

Owned registrations whose handler reaches no notes code (`note-history`, `tiers` and `admin-tools`, and the tools of `synthesis-tools` other than `brain_session_checkpoint`) SHALL keep their registrations and take no door. A command or tool file of another module that reaches notes code SHALL take it through the door as the owned handlers do, so that no file under `src/cli/` or `src/mcp/` imports an inner notes file.

#### Scenario: A non-owned handler

- **WHEN** the baseline is read after the declaration
- **THEN** it holds no D1 entry from a file under `src/cli/` or `src/mcp/` to a file of the module

### Requirement: No source file outside the module keeps a recorded edge into it

A file under `src/` or `hooks/` outside the module SHALL reach a notes operation through the door, or take it from its caller, and the baseline SHALL hold no edge from such a file to an inner file of the module.

#### Scenario: The recorded importers

- **WHEN** the D1 entries whose target lies in the module and whose file lies under `src/` or `hooks/` are listed
- **THEN** the list is empty

### Requirement: A synchronous importer takes notes operations from its caller

A function of another module that reads a notes operation synchronously SHALL take it from its caller, in a value it already receives or in a required parameter, and SHALL refuse, before any read or write, a value without a member it needs, with a `TypeError` naming the function and the member. A path that absorbs failures SHALL ask before it starts, so a missing member is never one more collected failure.

#### Scenario: A member is missing

- **WHEN** the open loop scan, the citation scan, the dashboard of today, the merged link pass, the maintenance collector, the digest, the page merge, the document retirement, the hygiene apply, the classification of a dead letter or the forecast of its recovery runs without one of its members
- **THEN** it raises a `TypeError` naming that member, and no file changes

#### Scenario: The marker grammar is missing

- **WHEN** a capture, a distillation, a poll for captures or the plan of the planted rows runs without `markerGrammar`, or with one that lacks a reader
- **THEN** it raises a `TypeError` naming what is missing, whatever the mode of the neutralizing gate, and nothing is fetched or written

#### Scenario: A pass that absorbs failures

- **WHEN** the doctor pass, the repair, the stale dependency audit or the lint of written pages runs without one of its members
- **THEN** it raises a `TypeError` naming that member before any check runs, and no report is returned

#### Scenario: A session save or capture

- **WHEN** a session checkpoint runs without `appendBrainNote`, with or without a diary line, or a session capture or its dedup check runs without a marker reader
- **THEN** it raises a `TypeError` naming that member, no item is collected as failed, and nothing is written

#### Scenario: The published SDK call

- **WHEN** a program calls `createBrain(vault)` with the vault alone and then `createNote`
- **THEN** the note is written synchronously, as before

#### Scenario: The ingest of the SDK without a queue operation

- **WHEN** a program passes `createBrain` a review queue operation or the marker grammar with no value and then calls `ingestSource`
- **THEN** it raises a `TypeError` naming what is missing, and no source page is written

#### Scenario: The review queue is missing

- **WHEN** an ingest, an intake or a drain of the inbox runs without a queue operation or without the marker grammar, at any reach
- **THEN** it raises a `TypeError` naming what is missing, and no entity, summary, staged page or ledger row is written

#### Scenario: The commands and tools above them

- **WHEN** a command or tool that runs one of these functions is traced in a fresh process
- **THEN** it takes the operations from the notes door where it runs, its answer is that of the base, and it loads no more files than before

### Requirement: Other entry points load nothing more

Startup, hooks and unrelated commands SHALL load no additional file other than the door of a declared module, a file of a declared kernel module, or a file the change's accept file lists for that load point; only the growth of a rewrite that rule M2 forces SHALL be listed there, each set with its reason.

#### Scenario: Load points compared with the base

- **WHEN** the load listing of the measurement command runs on the base and on the head of a part, and the two file sets of each load point are compared
- **THEN** no load point gains a file other than those the requirement permits, and the only new load points are the door, the files the opener names and `src/core/topics/note-topic.ts`, which `brain note` loads at run time for a note that names a topic

### Requirement: Owned route loads are pinned

The load of every owned route, counted by the resolve tracer in a fresh process, SHALL stay at or below its pin in a notes route test, set at the measured head figure, and no pin SHALL lie above the figure of the base. The complete operation of `brain note` and the first call of `brain_note` SHALL be measured and stated, and the pins of routes owned by other modules and of hooks SHALL NOT rise.

#### Scenario: Owned command load

- **WHEN** each owned command runs on the base and on the head under the resolve tracer, each invocation against a fresh copy of the same fixture vault
- **THEN** it succeeds on both, the door resolves on the head where the route reads a notes operation, and the head loads no more files than the base

### Requirement: A note without a topic loads no topic writer

`brain note` SHALL load the topic operations by a literal dynamic import only when `--topic` names a topic. The answer, the stored record and the errors of both forms SHALL be those of the base.

#### Scenario: The two forms

- **WHEN** `brain note` runs once without `--topic` and once with it, each in a fresh process
- **THEN** the first does not load `src/core/topics/note-topic.ts`, and the second loads it and answers as before

### Requirement: Host values arrive from the caller

No file of the module SHALL read process state, start a process or resolve a vault, a store or an identity for itself. A door function that touches a vault, a store or an identity SHALL receive it explicitly. No module-level collection SHALL depend on a vault, a store or an identity: the memory page memo `REBUILT_PAGES` belongs to `core/rules/memory-pages.ts`, and no S1 exception SHALL be recorded for the module.

#### Scenario: Static process rules

- **WHEN** the gate checks the module
- **THEN** it finds no use of rule C2 or C3, and the baseline holds no C2 or C3 entry for a module file

### Requirement: Marker and target paths take an absolute vault root

The note path of a marker or a target SHALL be read below an absolute vault root only: a command or tool that accepts a relative vault makes it absolute first, and the module SHALL refuse a blank or relative root as a fault of the caller, never read it against the working folder and never report it as a missing note.

#### Scenario: A relative vault

- **WHEN** `brain scaffold-stub write` runs with a relative `--vault` for a target that exists and for one that does not
- **THEN** both answer as with the absolute path of the same vault

#### Scenario: A root that is not absolute

- **WHEN** a path target is resolved below a blank or a relative vault root
- **THEN** the call fails with a `RangeError` of the `core/paths` door

### Requirement: Staging names and warnings read no process state

A staging name SHALL NOT use `process.pid`. A warning SHALL go to the sink the caller supplies; only when the caller supplies none SHALL it be written to the standard error of the process, with the text it had before, by one function in each of the two files that warn.

#### Scenario: Static process rules for staging and warnings

- **WHEN** the gate checks the module for rule C2 and its files are searched for `process.pid`
- **THEN** neither finds a use

#### Scenario: A caller with a sink

- **WHEN** a feedback advisory meets a signal it cannot read and its caller supplied a sink
- **THEN** the sink receives the warning and nothing is written to the standard error of the process

### Requirement: Note paths resolve as before

A note path SHALL resolve to the same file, or be refused with the same message, as before the module took the `core/paths` door, including a drive-relative note path on Windows.

#### Scenario: A drive-relative path on Windows

- **WHEN** a marker on Windows names a drive-relative note path on the vault's drive, and another names one on a different drive
- **THEN** the first resolves to the file inside the vault it resolved to before, and the second is refused with the message that names a path outside the vault

### Requirement: Stamps keep their text

Whole-second and day stamps SHALL come from an instant passed to the `core/paths` door, and for every valid instant the text SHALL be identical to the text written before. File ages and whole days SHALL come from `fileAgeMs` and `msToWholeDays` of the same door. Stamps written at millisecond precision SHALL keep it.

#### Scenario: A pinned clock

- **WHEN** a narrative note is appended with a pinned instant that has nonzero milliseconds
- **THEN** the stamp written is the whole-second form of that instant, as before

#### Scenario: Millisecond stamps of a write session

- **WHEN** a write session is opened with a pinned instant that has nonzero milliseconds
- **THEN** its stored record carries that instant with its milliseconds, as before

### Requirement: Every landed write returns a receipt

Every note write that lands SHALL return a receipt that carries either the id of its write ledger row or the reason that row could not be recorded. The row SHALL record the hashes and sizes of the note before and after the write, and the replaced bytes SHALL be kept in the before-image store, apart from the ledger. The note's bytes land first, and a failed recording SHALL NOT undo them.

#### Scenario: A receipt for every write

- **WHEN** a note write lands
- **THEN** its receipt carries a write id or, when the ledger row could not be recorded, the reason, and the note holds the written bytes in both cases

### Requirement: A recorded write can be undone exactly

Applying a planned revert with the digest of its plan SHALL act on the actionable targets only: it SHALL restore the bytes the oldest selected write replaced, read from the before-image store, or delete the note when the selected writes brought it into existence, and SHALL leave every refused target unchanged. After an application that changed the vault, applying the same sealed digest again SHALL be refused with `digest_mismatch` and SHALL change no file of the vault.

#### Scenario: Update, revert, revert again

- **WHEN** a note exists, an agent updates it twice, and the revert of that agent's writes is planned and applied with the plan's digest, then applied again with the same digest
- **THEN** the first application restores the note's bytes from before the first update, and the second is refused with `digest_mismatch` and leaves the vault byte-identical

#### Scenario: Create and update undone

- **WHEN** an agent creates a note and updates it, and the revert of both writes is planned and applied
- **THEN** the note no longer exists

### Requirement: A revert plan names what it cannot undo

A planned revert SHALL list every target the recorded writes of the selected agent in the selected window touched, each either actionable or refused with its reason: a write that was not recorded, a note changed since the selected writes, writes interleaved with another writer's, a target already reverted, or a missing before-image.

#### Scenario: A refused target

- **WHEN** a note an agent wrote is changed by hand afterwards, and the revert of that agent's writes is planned and applied together with an actionable target
- **THEN** the plan names the changed note as refused for drift, and the application restores the actionable target and leaves the changed note byte-identical

### Requirement: A refused write leaves the vault unchanged

A write SHALL be refused, with its documented error, when its target lies outside the vault, when it would replace a note that carries text with a blank body without explicit consent, or when it would create a note that exists under the `refuse` policy. A refused write SHALL leave the notes, the write ledger and the before-images unchanged, apart from the decision-ledger rows its gates record first, such as a permissions deny or an owner warning.

#### Scenario: Three refusals

- **WHEN** a write outside the vault, a blank overwrite and a create over an existing note are attempted in a vault without a permissions document, with no owner named in the frontmatter
- **THEN** each fails with its error, and the vault is byte-identical before and after

### Requirement: Nothing reaches a note before its approval

When the effective disposition of a lane is to stage, a write that would publish a new note in it SHALL be staged in that lane and SHALL NOT create its target; an update or append of a note already published is not staged. Listing SHALL show each staged entry with its decoded target. Applying an entry SHALL publish its staged bytes unchanged, and rejecting it SHALL retire it with its reason, without touching other entries.

#### Scenario: Stage, list, apply, reject

- **WHEN** two new notes are staged in one lane, one is applied and the other rejected
- **THEN** the applied target holds the staged bytes, the rejected target does not exist, and the lane lists neither any more

#### Scenario: Target path through the queue

- **WHEN** generated vault-relative paths are staged in the notes lane and the lane is listed
- **THEN** each listed entry's publish target equals the path it was staged with

### Requirement: The permissions document decides over the lane setting

The effective disposition of a lane SHALL be its approval setting when the vault has no permissions document, and the document's rule when it has one, the document taking precedence over the lane setting in both directions.

#### Scenario: A permissions document over the lane setting

- **WHEN** a vault's permissions document asks for review of a write while the lane's approval setting is off
- **THEN** the write is staged and its target is not created

### Requirement: A write session in review mode waits for approval

A write session opened in review mode SHALL change no note before it is approved, and an abandoned session SHALL change none.

#### Scenario: A session in review mode

- **WHEN** a write session opened in review mode submits its artifact, and another session is abandoned
- **THEN** neither changes a note of the vault

### Requirement: Moving a note keeps its links

A planned rename or move of a note SHALL write nothing. An applied one SHALL keep the note's bytes apart from rewritten links, and SHALL rewrite every inbound wikilink that names the note unambiguously in the files its scan covers. A move onto an existing note SHALL be refused and SHALL write nothing.

#### Scenario: Rename with inbound links

- **WHEN** a note with a unique basename that two other notes link to is renamed, first as a plan and then applied
- **THEN** the plan leaves the vault unchanged, and after the application both links name the new note and resolve

#### Scenario: Occupied destination

- **WHEN** a note is moved onto a path that holds another note
- **THEN** the move is refused and the vault is byte-identical

### Requirement: The link scan of a move has a stated scope

The scan of a move SHALL cover the files whose real path lies inside the vault and inside the vault's include and ignore settings, outside `Brain/log`, and SHALL leave links in fenced blocks and code spans as they are. A file whose rewrite cannot be written SHALL be named in the result, without undoing the move.

#### Scenario: A link in a code span

- **WHEN** a note is renamed and applied while another note names it once in plain text and once inside a code span
- **THEN** the plain link names the new note and the link inside the code span is unchanged

### Requirement: Ambiguous links and the observation log stay as they are

A link by a basename that other notes share, to a note not at the top of the vault, SHALL be left as it is by a rename that changes the basename, and the result SHALL report the basename rewrite as ambiguous. `Brain/log` SHALL be read and never rewritten.

#### Scenario: A shared basename

- **WHEN** a note in a folder whose basename another note shares is renamed to a new basename and applied
- **THEN** the result reports the basename rewrite as ambiguous, and the links by that bare basename are unchanged

#### Scenario: The observation log

- **WHEN** a note that an entry of `Brain/log` links to is renamed and applied
- **THEN** every file of `Brain/log` is byte-identical

### Requirement: Vaults do not affect each other

Operations of the module on one vault SHALL NOT change what the module reports for, or writes into, another vault in the same process.

#### Scenario: Two vaults in one process

- **WHEN** writes, reverts and staged entries run alternately against two temporary vaults with separate stores and the same note names
- **THEN** each vault's notes, ledger and lanes reflect only the operations made on that vault

### Requirement: Policy operations arrive through a module-owned port

A function of the module that needs a policy operation SHALL take it from a notes-owned port type built from the members of the policy handle, and SHALL NOT take it from a static name of the policy door beyond the names the module already imports. A function that already takes the rule policy port SHALL keep that parameter.

#### Scenario: No static policy door name is added

- **WHEN** the policy load test runs on the declaring change
- **THEN** it passes, and no module file gains a static value import of the policy door; a type-only import is allowed

### Requirement: The policy handle serves the notes groups

The policy door SHALL export the types of the operation groups the notes files read, and the policy handle SHALL load named groups together through `groups(...names)`, refusing on a closed handle. The eager closure of the policy door SHALL stay its four files.

#### Scenario: The door inventory

- **WHEN** `tests/contract/policy-door.test.ts` runs
- **THEN** the door exports `PolicyBindingGroup`, `PolicyGroupName`, `PolicyGroupsOf`, `PolicyScopeGroup`, `InspectResult` and `VaultScope` as whole type statements
- **AND** the scope group holds `resolveVaultScopeAt` and `inspectPathAt`, which take the vault explicitly, and `RulePolicyPort` holds `loadNotesConfigSafe`
- **AND** the door's static closure is the door, `open.ts`, `safeguard.ts` and `protect-targets.ts`

#### Scenario: A closed handle

- **WHEN** `groups("scope")` is called on a policy handle after `close()`
- **THEN** the call is refused with an error that names the handle as closed

### Requirement: Pure page, tier and block facts lie in the paths kernel

The `core/paths` door SHALL export the rules block markers, the page axes of a memory page and the frontmatter tier model, each defined in an existing kernel file. Neither the rules door nor a group of the rules handle SHALL hold the block markers or the page axes, and the claims door SHALL NOT export the tier model. Lowering them SHALL add no file to any load point.

#### Scenario: The kernel inventory

- **WHEN** `tests/contract/kernel-doors.test.ts` runs
- **THEN** the paths door exports `DEFAULT_BEGIN_MARKER`, `DEFAULT_END_MARKER`, `RULES_BLOCK_ID`, `RULES_BLOCK_MARKERS` and the type `RulesBlockId`
- **AND** it exports `PAGE_LIFECYCLE`, `PAGE_TIER`, `isMergeResolved`, `mergePointerLookup`, `readMergedInto` and the types `MergePointerLookup`, `PageLifecycle`, `PageTier`
- **AND** it exports `DEFAULT_TIER_MAP`, `FRONTMATTER_TIERS`, `resolveFieldTier`, `tieredFieldsForKind` and the types `FrontmatterTier`, `TierPack`, with their existing values and semantics

#### Scenario: The former doors no longer forward them

- **WHEN** `tests/contract/rules-door.test.ts` and `tests/contract/claims-door.test.ts` run
- **THEN** the inventory of the rules door and of the groups of its handle holds none of the block markers and page axes, and the claims door inventory holds none of the tier model names

#### Scenario: The installer leaves the rules module

- **WHEN** `bun run boundaries:catalogue` and `bun run boundaries:check` run
- **THEN** both pass with the `core/install` row planning no dependency on `core/rules`

### Requirement: The note mirror lies beside the log writer

`mirrorNote`, `mirrorReportFields` and the type `MirrorOutcome` SHALL be defined in `src/core/brain/log.ts`, and neither the rules door nor a group of the rules handle SHALL hold them. The rules declaration SHALL carry no exception for `core/vault-unexaminable.ts`, which only the note mirror imported.

#### Scenario: The mirror outside the rules door

- **WHEN** the rules door inventory test runs
- **THEN** `mirrorNote`, `mirrorReportFields` and `MirrorOutcome` are neither exports of the rules door nor members of the `mirror` group, and `bun run boundaries:check` passes without the removed exception

### Requirement: The note templates take their configuration from the caller

The render functions of the note templates SHALL take a required configuration of type `ManualConfig` and SHALL NOT read a default configuration of the policy module. The installer and the upgrade plan SHALL pass the default configuration, so the manual they render is unchanged.

#### Scenario: The recorded manual hash

- **WHEN** the template revision hash guard renders the manual with the default configuration of the policy module
- **THEN** the hash equals `BRAIN_MANUAL_TEMPLATE_SHA256`, and raising the default schema version by one makes the guard fail

### Requirement: A missing policy operation is a fault of the caller

Every notes envelope that reads policy operations from its caller, the repair lane when it scaffolds included, SHALL refuse a missing policy value, and a value without a member the envelope reads, with a `TypeError` naming that member, before any read or write. A `TypeError` the policy value raises inside the path check SHALL NOT become a refusal of the path.

#### Scenario: The envelopes

- **WHEN** `tests/core/brain/notes/policy-operations-required.test.ts` runs
- **THEN** it holds a case per member for `resolveNoteTarget`, `createNote`, `applyWriteBatch`, the batch privacy judge, the note and folder lifecycles, the stub scaffold, the repair lane and the write session functions

#### Scenario: A partial policy value

- **WHEN** an envelope is called with a policy value that lacks one member it reads
- **THEN** it throws a `TypeError` whose message names the envelope and the member, and every file of the vault and of the temporary root is as before the call

#### Scenario: No policy value

- **WHEN** an envelope is called without a policy value
- **THEN** it throws a `TypeError` saying the policy value is missing, and nothing is written

#### Scenario: A fault in the path check

- **WHEN** the policy value's `inspectPathAt` throws a `TypeError` during a note target resolution or a folder move
- **THEN** that `TypeError` reaches the caller unchanged, and no `CreateNoteError` with the code `invalid_path` is raised

### Requirement: A session commit reads the caller's binding and configuration

`submitToSession`, `approveSession`, `submitToPanelSession` and `dispatchSubmit` SHALL take the write binding check as `policy` on the input object they already take, and `commitArtifact` as its last parameter. The `brain_write_session` tool SHALL commit under the configuration the server was started with on submit and on approve alike, and the default configuration only when the server has none.

#### Scenario: Approve under a configuration other than the default

- **WHEN** the server's configuration names a store whose settings declare a write binding, the default configuration declares none, and a parked session whose target lies outside the binding is approved through the tool
- **THEN** the approve is refused as outside the write binding and the target is neither written nor held in the store

#### Scenario: Submit under the same configuration

- **WHEN** a session without review on the same target is submitted through the tool
- **THEN** the submit is refused the same way

### Requirement: Owned routes that open the policy groups are pinned

A notes-owned command whose handler opens the policy groups at its demand point SHALL load no more files than before the groups moved to the demand point, and SHALL be pinned at its head figure. No foreign route, hot route or hook SHALL load more files than on the base.

#### Scenario: The route pins

- **WHEN** `tests/cli/notes-routes.test.ts` traces the session submit, the session approve and the panel submit commands in fresh processes
- **THEN** they load at most 419, 415 and 415 files against 430 each before the policy groups moved to the demand point, and the applied note lifecycle move at most 680 against 711

### Requirement: The reach census follows policy operations

The lane-private partition reach census SHALL resolve a call `policy.<member>(` of a member of the policy handle's operation groups or of `RulePolicyPort` to the function the member stands for, as it resolves the claims operations, so a write reached through an operation the caller passes keeps its handler ancestors.

#### Scenario: The decision ledger append

- **WHEN** the reach census runs
- **THEN** the decision ledger append keeps every handler that reached it by an import, and the table holds 256 rows with no handler ancestor

#### Scenario: The rule switched off

- **WHEN** the fixture case "a policy operation called on the policy a caller passes is the edge of the import it replaces" runs without the rule
- **THEN** it fails, and it passes with the rule

### Requirement: Rules and claims operations arrive through the notes ports

A file of the module SHALL read an operation of `core/rules` or `core/claims` only as a member of the value its caller passes, typed by a port that names the members the function reads, and SHALL import no inner file of `core/rules`, `core/claims`, `core/brain/policy` or `core/brain/secrets`.

#### Scenario: The recorded edges of the module

- **WHEN** `boundaries/baseline/core/brain/notes.jsonl` is read
- **THEN** it holds no D1 entry whose file lies in the module

#### Scenario: A new inner import

- **WHEN** a file of the module imports `src/core/rules/signal.ts`, `src/core/claims/schema-pack.ts`, `src/core/brain/policy/load.ts` or `src/core/brain/secrets/store.ts`
- **THEN** `bun run boundaries:check` reports a D1 breach naming both files

### Requirement: The submit of a write session takes the schema pack from its caller

`submitToSession` SHALL read the vocabulary it validates an artifact against as the member `loadSchemaPack` of its `policy` value, typed `SessionSubmitPolicy` beside the write binding check, and SHALL refuse a value without either member with a `TypeError` naming it, before any read or write. No file of the module SHALL import an inner file of `core/claims`. The session command and tool SHALL take the operation from the `schemaPack` group of the claims handle.

#### Scenario: The session commands

- **WHEN** `brain session submit` runs
- **THEN** it reads the schema pack through the claims handle and stays within its pin of 419 files

#### Scenario: A value without the schema pack

- **WHEN** `submitToSession` is called with a value that lacks `loadSchemaPack`
- **THEN** it throws a `TypeError` naming that member, and the stored session is as before the call

### Requirement: Every entry refuses a missing rules or claims operation

Every entry of the module that reads a rules or claims operation from its caller, and every caller of one that collects failures or reports a failed part as empty, SHALL refuse a missing policy value and one without a member it reads with a `TypeError` naming the entry and the member, before any read or write.

#### Scenario: A partial value

- **WHEN** `mergePage`, `scanInline`, `applyPendingLane` or `buildTodayDashboard` is called with a value that lacks one member it reads
- **THEN** the call throws a `TypeError` naming that member, and every file under the temporary root is as before the call

#### Scenario: A batch that collects failures

- **WHEN** `applyDedupCandidates` or `retireDocumentCopies` is called without the page writers
- **THEN** the call throws, and no failure is collected for a page

### Requirement: An entry asks for what a writer behind its catch reads

Where a writer runs behind a catch that collects, counts or drops its failure, the entry SHALL ask for the members that writer reads as well, before its first early return. A failure such a catch absorbed before SHALL be absorbed as before.

#### Scenario: A member only the writer reads

- **WHEN** `scanInline`, `routeCaptureMarker`, `routeExtractedFacts`, `commitExtractedSignals`, `captureSessionLifecycleEvent`, `importSession`, `retireDocumentCopies` or `applyHygienePlan` is called with a value that lacks `appendDecisionLedger`
- **THEN** the call throws a `TypeError` naming that member, no error list or refusal count receives it, and nothing is written

#### Scenario: The owner gate with no owner named

- **WHEN** `noteOwnerGateVerdict` is called for a note without an `owner` and with a value that lacks `refuseCrossOwnerWrite`
- **THEN** it throws a `TypeError` naming that member

### Requirement: Owner protection stays branded

`requireOwnerProtection` SHALL take and return the branded type `OwnerProtection`, and SHALL refuse a missing value and a function without the warning channel of the host restriction.

#### Scenario: A plain function

- **WHEN** a caller passes `() => true` as the owner protection
- **THEN** the call does not type-check, and at run time it throws `owner protection is required`

### Requirement: The pending lanes read signals only for the signals lane

`listPendingLane` SHALL take the signal readers from its caller, `listPendingPages` SHALL list the notes or the ingest lane without them, and `applyPendingLane` and `rejectPendingLane` SHALL take the ledger append, and the signal state writer for a `sig-` id. A preview SHALL need neither. The file SHALL forward no name of `core/rules`.

#### Scenario: A lane of pages

- **WHEN** `brain pending list --lane notes` runs
- **THEN** it answers as before, loads neither the rules door nor a signal reader, and loads at most 401 files

#### Scenario: A page resolved and previewed

- **WHEN** `brain pending apply` or `reject` runs for a `note-` id, with and without `--dry-run`
- **THEN** it loads no rules door, and the preview does not load the decision ledger

### Requirement: The declarations and the catalogue follow the edges

The `module.json` files of `core/claims` and `core/rules` SHALL name no exception for `src/core/brain/pending.ts`. In both catalogue forms the rows `core/repairs` and `core/serving` SHALL allow `core/text`, and the row `core/serving` SHALL NOT allow `core/install`.

#### Scenario: The declarations

- **WHEN** `bun run boundaries:check` runs
- **THEN** it reports no edge from `core/claims` or `core/rules` to `src/core/brain/pending.ts` and no stale exception for it

#### Scenario: The catalogue

- **WHEN** `bun run boundaries:catalogue` compares the rows with the tree
- **THEN** it passes for both forms, with the three changed entries

### Requirement: The write approval lane is read from the policy value

`routeExtractedFacts` and `commitExtractedSignals` SHALL read `resolveWriteApprovalLane` from the policy value they take, and the claims door SHALL NOT load `src/core/brain/pending.ts` or the pending lanes.

#### Scenario: The closure of the claims door

- **WHEN** the load set of `src/core/claims/index.ts` is measured
- **THEN** it holds neither `src/core/brain/pending.ts` nor `src/core/brain/notes/pending/pending-lanes.ts`

#### Scenario: A value without the lane read

- **WHEN** either function is called with a policy value that lacks `resolveWriteApprovalLane`
- **THEN** it throws a `TypeError` naming the member, and the approval is not read as off

### Requirement: Demand points of rules operations grow no other route

No hook and no route of another module SHALL load more files than before its operations moved to the demand point. `brain pending apply` SHALL load no file more for a `sig-` id or a page, and `brain scan-inline`, `brain apply-markers`, `brain pending list` and `brain page-dedup --apply` SHALL be pinned at their measured figures.

#### Scenario: The pins

- **WHEN** `tests/cli/notes-routes.test.ts` traces those commands in fresh processes
- **THEN** `pending apply` of a `sig-` id, `scan-inline`, `apply-markers`, `pending list` and `page-dedup --apply` load at most 419, 471, 420, 414 and 393 files, against 430, 535, 512, 430 and 402 before

#### Scenario: An operation that reads none of the values

- **WHEN** `tests/mcp/notes-caller-routes.test.ts` traces `brain_trigger` with `list`, `history` and `dismiss`, and `brain_hygiene` with `archive_get`, `scan` and `refresh`
- **THEN** none loads the rules handle, and none loads more files than before

### Requirement: The prompt prefix metric takes its operations from the caller

`packContext` SHALL take the prompt prefix operations as the value of its opt-in `promptPrefix`, typed `NotesPromptPrefixGroup`, instead of a flag. A value without an operation the metric reads SHALL be refused with a `TypeError` naming it, before the pack reads the vault. An absent value or `false` SHALL leave the metric off, and the pack SHALL load no notes file for it.

#### Scenario: The metric is on

- **WHEN** a pack is assembled with the group `promptPrefix` of the notes handle as the value
- **THEN** the pack is the one the flag gave, and the metric row is written

#### Scenario: A partial value

- **WHEN** the value lacks one of `canonicalSegment`, `deterministicPrefix`, `emitPromptPrefixMetric` and `summarizePrefixPass`
- **THEN** the call throws a `TypeError` naming `packContext` and that member, and no metric row is written

### Requirement: Facts of notes that other modules read leave the module

A pure fact that lay in a notes file and that other modules read SHALL be defined in an existing file that every load point of the old file already loads, with the same value and behaviour, and the old file SHALL be deleted without a forwarding file. The change `notes-kernel-facts` names those of the kernel.

#### Scenario: The facts outside the kernel

- **WHEN** their importers are compiled
- **THEN** the page confidence reader comes from `src/core/brain/types.ts`, the content class stamp from `src/core/origin-channel.ts`, the page stub from `src/core/brain/wikilink.ts`, the link candidate manifest from `src/core/vault.ts`, the manual template code from `src/core/brain/manifest.ts` and the count of drifted tiers from `src/core/brain/doctor/store-integrity.ts`

#### Scenario: The deleted files

- **WHEN** the files under `src/core/brain/notes/` are listed
- **THEN** `templates.ts`, `managed-block-read.ts`, `content-class-stamp.ts`, `link-candidates.ts`, `stub-render.ts`, `hardcoded-path-scan.ts`, `frontmatter-tiers.ts` and, under `page-meta/`, `tier.ts`, `lifecycle.ts` and `confidence.ts` are not among them, and no load point gains a file

#### Scenario: The manual

- **WHEN** the manual is rendered with the default configuration
- **THEN** it is read from `src/core/brain/notes/templates/` and has the recorded hash

### Requirement: Session import takes the marker scan through the door

`importSession` SHALL take the inline marker operations from the notes handle at the point of use. The declaration of `core/brain/sessions` and its catalogue row SHALL allow `core/brain/notes` and SHALL carry no exception for a notes file.

#### Scenario: The declaration of the sessions module

- **WHEN** `bun run boundaries:check` and `bun run boundaries:catalogue` run
- **THEN** both pass, and `src/core/brain/sessions/module.json` names no path under `src/core/brain/notes/`

### Requirement: The corpus probe closes the policy handle it opens

`probeRetrievalCorpus` SHALL close the policy handle it opens on every path. A value it composes without an operation the note roots read SHALL surface as a `TypeError` naming the member. Every other failure of the probe SHALL be reported as an unknown corpus, as before.

#### Scenario: A failed read

- **WHEN** a policy operation throws while the note roots are read
- **THEN** the verdict names the coverage as unavailable, and the handle was closed once

#### Scenario: A missing operation

- **WHEN** the policy value lacks `loadNotesConfigSafe`
- **THEN** the probe throws a `TypeError` naming `probeRetrievalCorpus` and that member, and the handle was closed once

### Requirement: The censuses follow the notes door

The visibility census and the lane-private partition reach census SHALL read the forms of the notes opener through the recogniser they share for the rules and the claims door, following and refusing the same forms. The reach census SHALL follow the files of a notes group once a module reachable from the server loads that group, and none of a group no such module loads. The census table and the populations of the real tree SHALL not change.

#### Scenario: The real tree

- **WHEN** both censuses run on the repository
- **THEN** the reach table holds the same rows with 256 rows without a handler ancestor, and the visibility population holds the same 89 tools

#### Scenario: A group no reachable module loads

- **WHEN** a fixture handler loads one group of a notes handle that has two
- **THEN** the search lists the writes of that group alone, and with the rule removed it lists those of both

### Requirement: The reach census follows the notes ports

The lane-private partition reach census SHALL resolve a member of `policy` that a port of `note-walk.ts` picks from a rules group or from a claims group to the function the opener of that door forwards, whether the member is called or passed on as a value. It SHALL refuse a picked member its opener does not forward, and a group or the module of either door named there in any other form than a `Pick` of literal names.

#### Scenario: The handlers of the real tree

- **WHEN** the census runs on the repository
- **THEN** every write keeps the handlers it had when the module imported the operations, and 256 rows have no handler ancestor

#### Scenario: The rule switched off

- **WHEN** the fixture case "a rules or claims operation named by the notes ports is the function its door forwards" runs without the rule
- **THEN** it fails, and it passes with the rule

### Requirement: Store remainder rows do not expire at the declaration

Each row of the store remainder inventory that names `core/brain/notes` SHALL be re-owned to `core/store-engine` when storage itself imports its file, and SHALL otherwise keep its owner with the predicate `file-gone`, except the row of `src/core/vault-adapter/index.ts`, which SHALL keep its `symbols-gone` predicate, so that no row fails the inventory test at the declaration.

#### Scenario: The inventory test at the declaration

- **WHEN** the store door inventory test runs after the module is declared
- **THEN** it passes without a change to the test

### Requirement: Surfaces and stored data stay as they were

Claiming and declaring the module SHALL NOT change any command, tool, profile, resource, plugin record, shipped file content, stored byte or supported upgrade of Open Second Brain, except that `brain_write_session` approves under the configuration the server was started with, as "A session commit reads the caller's binding and configuration" states.

#### Scenario: Compatibility evidence

- **WHEN** the surface snapshots, the startup smoke test, the store golden archive and the released-store upgrades are checked
- **THEN** each passes without a snapshot, fixture or exclusion being changed
