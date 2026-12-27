# rule-lifecycle-module Specification

## Purpose

Define how Open Second Brain exposes the rule lifecycle (signals, rules and their evidence, retirement, merge, supersession, expiry, subjects and strikes) as one declared module of tier 2: the boundary, the host inputs, the entry points, the results that must not change and the model that checks the protocol.

## Requirements

### Requirement: One declared domain module owns the rule lifecycle

`core/rules` SHALL be a domain module of tier 2 rooted at `src/core/rules/`, holding its catalogue row's files with `lifecycle/edit-history.ts` and `shared-namespace.ts`, each at the path `combined-relocation` gave it. `allow` SHALL list exactly the declared modules it imports, `exceptions` one entry per other imported source file with its `until` in the M1 form of its target, and both catalogue forms SHALL agree with the declaration in layer, tier and `allow`.

#### Scenario: The file set

- **WHEN** the declared tree is listed
- **THEN** `src/core/rules/` holds the files of the units `lifecycle`, `gates` and `trust` in `lifecycle/`, `gates/` and `trust/`, apart from any that a preceding change already gave to another owner, and the flat-root files of the row's seventeen groups and `shared-namespace.ts` at its root

#### Scenario: The declaration

- **WHEN** the gate compares the tree of the declaration with its base
- **THEN** there is one more declared module, both catalogue forms agree with it, no forwarding file targets a file of the module, and no cycle or unlisted proposal is added

#### Scenario: A dependency is omitted

- **WHEN** a file of the module imports a file in no declared module that `exceptions` does not list
- **THEN** the gate rejects the declaration under M2 and names the file

#### Scenario: The tier is lowered

- **WHEN** the declaration states tier 1 while the catalogue states tier 2
- **THEN** the gate reports that the declaration and the catalogue row disagree

### Requirement: The change reaches the level declared

The change SHALL name declared as the level of `core/rules` and SHALL list each unmet condition of graduation with its count, as the module measurement prints it on the declared tree.

#### Scenario: The level after the declaration

- **WHEN** the boundaries report and the module measurement run on the declared tree
- **THEN** the module is at the level declared, and the measurement names as unmet, with their counts, the conditions of graduation that `exceptions` is not empty and that the baseline still records an entry of a module file (the carried L1 entry); it names as met that every planned file lies under the root, that no shim targets a module file and that the contract page has no exception

#### Scenario: A condition in the wrong form

- **WHEN** an `exceptions` entry of the module names a file the catalogue plans for `core/audit` with an `until` other than `core/audit claims this file and the import uses its door`
- **THEN** the gate fails and names the entry and the expected form

### Requirement: The correction writers stay with their protocol and each rule has one implementation

The correction and temporal replacement writers SHALL stay in the module, because they write through its tombstone and supersede protocol. Each binding of the window rule and the chain walk SHALL have exactly one declaration: in this module while a file of this module declares it, otherwise in the module that declares it, from whose door this module and every importer that took it through a file of this module SHALL import it, and which this door SHALL never re-export.

#### Scenario: The catalogue records the outcome

- **WHEN** the declaration lands
- **THEN** catalogue item 7 states which correction and rule files stay with `core/rules` and which went elsewhere, and the row carries no `hypothesis` mark

#### Scenario: A second implementation of the window rule

- **WHEN** the merged base declares a binding of the window rule both in this module and in claims
- **THEN** the base task stops and reports the copy as a defect of the cut

#### Scenario: A fact the cut moved down

- **WHEN** the cut moved `TemporalReplaceError` into claims and `lifecycle/validity.ts` still forwards it
- **THEN** the door of this module does not export it, the MCP lifecycle tools and the temporal replacement test take it from the claims door, and an error that `temporalReplace` throws is an instance of that class

#### Scenario: The window rule stays here

- **WHEN** `lifecycle/validity.ts` declares `isValidAt` and `TemporalReplaceError` on the merged base
- **THEN** `lifecycle/temporal-replace.ts` forwards exactly these two names by name, holds no `export *`, and every importer that took either through it keeps working with the same binding

### Requirement: The folds stay in storage

The preference and signal folds SHALL stay in storage, which folds them itself, and their store remainder rows SHALL name the storage row `core/store-engine` as owner with the removal predicate the store inventory requires.

#### Scenario: The remainder rows after the declaration

- **WHEN** the declaration lands
- **THEN** the remainder rows of the two folds and their typed reads name `core/store-engine` as owner, with `file-gone` for a whole file and `symbols-gone` for a mixed row and a note saying why storage folds the file, no row names `core/store`, and no row expires at the declaration

### Requirement: The door is the only public entry

`src/core/rules/index.ts` SHALL hold only the opener `openRules` and whole type re-exports, the inventory the requirement "The door holds the opener and the types" of the capability `rules-light-door` states; every value the door exported on the merged base SHALL be a member of exactly one group of the rules handle. A file outside the module SHALL reach any other module file only through an edge recorded at the declaration.

#### Scenario: The inventory is checked

- **WHEN** the value and type exports of the door and the members of the groups are compared with the pinned inventory
- **THEN** the only value is `openRules`, every type name and every group member matches its source binding, and names that only tests use are neither exported nor members

#### Scenario: An importer bypasses the door

- **WHEN** a command handler imports `mergePreferences` from `src/core/rules/merge.ts` after the declaration
- **THEN** the gate fails under D1 for that importer and target

### Requirement: Exceptions of declared modules that name a rule file are resolved by the door

Each exception of another declared module that names a file of the rule lifecycle module SHALL be resolved at the declaration by an import of the door, any file it adds at an existing load point being an accepted load the design lists.

#### Scenario: A declared module named a rule file by exception

- **WHEN** the sessions module lists `brain/signal.ts` among its exceptions and the rule lifecycle is declared
- **THEN** its importing files use the door by type import or by a dynamic import that opens the groups they read at the point of use, its `allow` lists `core/rules`, the exception is gone, and the comparison of load points reports no finding

#### Scenario: A sessions file loads the door at a hook

- **WHEN** a sessions file that a top-level hook reaches imports the door statically and the design lists no accepted load for that hook
- **THEN** the comparison of load points reports the files of the module the hook gains and fails

### Requirement: Policy is reached through its door

The module SHALL import the policy module only through its door. A name in an inner policy file SHALL be added to the policy door before the declaration as a contract addition, unless the configuration split moved it to `core/paths`. The warning sink of the permissions loaders SHALL arrive from the caller, and the module SHALL import no host file for it.

#### Scenario: The forms of an added name

- **WHEN** the policy door gains a name this module takes
- **THEN** a static value comes from a policy leaf with no imports, a type by a whole type statement, and an operation from such a leaf when it needs no import, otherwise from the `openPolicy` handle through a caller that passes the resolved value into the synchronous function of this module

#### Scenario: Lessons defaults

- **WHEN** lesson promotion needs the lessons defaults, the configuration key and the scope resolver of the policy module
- **THEN** it imports the defaults and the key from the policy door, which re-exports them from a policy leaf with no imports, the resolver takes the settings its caller resolved, the policy door test lists every added name, and every existing load point that loads the policy door gains that leaf only, listed as an accepted load, and no other file

#### Scenario: The host warning writer is imported

- **WHEN** the preference file imports the warning writer of the host unit instead of taking the sink from its caller
- **THEN** the module listing prints a `host` line for that edge and the declaration is refused

#### Scenario: An inner policy import

- **WHEN** a file of the module imports `src/core/brain/policy/blocks/lessons.ts` directly
- **THEN** the gate fails under D1, and no exception can permit it

#### Scenario: An exception on an inner policy file

- **WHEN** the declaration lists an exception for the write gate file of the declared policy module
- **THEN** the gate gives an M2 finding for that entry, because an exception names no file of a declared module

### Requirement: Host values arrive explicitly

The module SHALL contain no use that C2 or C3 names. The environment overrides of the durability gate and lesson promotion SHALL arrive in the settings input the caller resolves, environment before file, and a malformed scope value SHALL still be refused. The prefilter's provider SHALL arrive as a required provider or `null`, and its environment as a required parameter. An omitted input SHALL fail before any write; `null` SHALL keep the unfiltered plan.

#### Scenario: An environment read is added

- **WHEN** a file of the module reads `process.env`
- **THEN** the gate fails under C2 for that file

#### Scenario: The prefilter runs

- **WHEN** `brain extract-signals` or `brain_extract_signals` runs with the prefilter disabled, enabled without an available provider, and enabled with a provider
- **THEN** the caller passes `null`, `null` and the provider it built from the decision model's door, the module holds no run-time import of the provider file, and the plans and verdicts equal those of the base in all three cases

### Requirement: Commands and tools reach the door at the point of use

Handlers of the module's commands and tools SHALL take the module from the door by a literal dynamic import where they need it. Registrations, positions, flags, schemas, profiles and output SHALL not change. An owned route SHALL load no more than its pinned figure, at most 600 files over the base. No existing load point SHALL gain a file other than a door of a declared module or a file of a declared kernel module, apart from an accepted load the design lists.

#### Scenario: A route reaches the door

- **WHEN** the commands `brain feedback`, `apply-evidence`, `retention`, `reject`, `merge`, `audit`, `lifecycle`, `expire`, `rules`, `standing-rules`, `extract-signals`, `signal`, `lessons`, and the tools `brain_feedback`, `brain_apply_evidence`, `brain_expire`, `brain_retention`, `brain_audit`, `brain_extract_signals`, `brain_lifecycle` and `brain_rules` each run in process against the store of the captured outputs
- **THEN** each resolves the door, its output and exit code equal the captured ones, its traced load stays within its pinned figure, and the command manifest and tool table hold each route once at its position

#### Scenario: A route loads more than its pin

- **WHEN** a handler gains an import of a file outside the door's closure that its run loads
- **THEN** the route test fails on the pinned load of that route

#### Scenario: An unrelated request

- **WHEN** the command line, the MCP server, openclaw and every top-level hook start, or `brain note` runs, or `brain_note` runs beside `brain_apply_evidence` in the same handler file
- **THEN** the comparison of load points reports no finding, and the traced loads of `brain note` and `brain_note` equal their base figures

#### Scenario: The dispatcher imports the door

- **WHEN** `src/cli/brain.ts` imports the door statically
- **THEN** the comparison of load points reports the files the load point `src/cli/brain.ts` gains, and the pinned load of `brain note` fails

### Requirement: Retiring keeps the rule and keeps it retired

No retirement, merge, supersede, tombstone or expiry the module writes SHALL remove a rule's words or evidence; only a forget or a create over the retired rule SHALL remove them. A retired rule SHALL become non-retired on a device only through a later write of the owner; or, for a rule retired at agent or model authority, through a write issued by a device that had not folded that retirement, or through a create of its slug, which starts a new life with none of the old life's fields.

#### Scenario: A reject keeps the words

- **WHEN** the owner rejects a confirmed rule
- **THEN** the rule folds as `retired` with `user-rejected`, and its principle and evidence remain readable on every device

#### Scenario: A merge into a retired rule

- **WHEN** a device that has folded the retirement of a rule asks to merge another rule into it
- **THEN** the merge is refused with `keep-not-found` and the rule stays retired

#### Scenario: A create over a rule the pass retired

- **WHEN** an agent creates a rule with the slug of a rule the pass retired as stale
- **THEN** the rule folds as a new life with the created status and words and no retirement field of the old life

#### Scenario: A create over a rule the owner rejected

- **WHEN** an agent creates a rule with the slug of a rule the owner rejected
- **THEN** the rule stays retired, and the record that wins its status is the owner's

### Requirement: The owner's decision stands

On every device that folds the owner's record of a rule's status, subject or words, no write of the module at agent or model authority to the same incarnation of that rule SHALL change what that device folds for that field, in any delivery order.

#### Scenario: The owner's reject outlives a late automatic retirement

- **WHEN** the owner rejects a rule on one device and the pass of another device, which had not seen it, retires the rule as stale at a later clock, and the records arrive in either order
- **THEN** every device that folds both records folds the rule as `retired` with `user-rejected`, and the record that wins its status is the owner's

#### Scenario: Without the owner's reject

- **WHEN** the same stale retirement arrives and the owner never rejected the rule
- **THEN** every device folds the rule as `retired` with `stale-no-evidence`, and the record that wins its status is the pass's

#### Scenario: The owner's words and subject

- **WHEN** the owner writes a rule's principle and classifies it, and an agent on another device, which had not seen either, writes a new principle and another classification at a later clock, and the records arrive in either order
- **THEN** every device that folds both folds the owner's principle and the owner's subject, facet, project, record and authority

### Requirement: A merge counts each evidence record once on the device that writes it

On the device that writes a merge, interrupted and retried there, no two copies that device wrote SHALL name the same `merged_from` record at any point; and while that device folds no merge of the same pair written by another device, each evidence record it folded for the dropped rule when its completing attempt copied the evidence SHALL count exactly once on the kept rule from the point it wrote the retirement. A merge SHALL never retire a pinned rule into an unpinned one.

#### Scenario: An interrupted merge is retried

- **WHEN** a merge stops after copying the shared one of a shared and a private evidence record and is run again on the same device
- **THEN** the kept rule counts both records once, each `merged_from` identity appears once, and the dropped rule is retired with `merged-into` and a pointer to the kept rule

#### Scenario: A pinned rule is dropped into an unpinned one

- **WHEN** a merge names a pinned rule as the one to drop and an unpinned rule as the one to keep
- **THEN** it is refused with `pin-parity` and writes nothing

### Requirement: The accepted limits are stated with witnesses

Concurrent merges of one pair on two devices, evidence appended to a dropped rule by a device that had not folded the merge, a merge by a device that had not folded an automatic retirement, and a merge whose retirement loses to the owner's status SHALL be stated on the contract page as accepted limits, each with a witness of the model and a committed trace.

#### Scenario: Two devices merge the same pair

- **WHEN** two devices merge the same pair before either folds the other's merge, and both merges are delivered
- **THEN** the kept rule counts each evidence record twice, and the limit's witness reports `FAIL`, showing the situation is reached

### Requirement: State records and chain walks never revive or misname a rule

A state record SHALL carry no words, SHALL never make a rule exist or bring back one a removal ended on any device, whatever partitions it reads, and SHALL lose to the record it comes from wherever both are read. A chain walk SHALL report a resolved live tip only for a rule the walking device folds unsuperseded, `resolvedAll` false for a dangling successor, and `cycle` true with `resolvedAll` true for a cycle or an exhausted depth.

#### Scenario: A state record after a removal

- **WHEN** a device that holds `shared` only folds a removal of a rule and then a state record of the same rule
- **THEN** the rule does not exist on that device

#### Scenario: Both partitions read

- **WHEN** a shown rule's full update lands in `private` with its state record in `shared`, and a device reads both
- **THEN** the record that wins the rule's status is the update, and the state record holds no field outside the state fields

#### Scenario: A successor has not arrived

- **WHEN** a device folds a rule superseded by a successor whose record has not arrived
- **THEN** the chain walk reports `resolvedAll` false and does not name a resolved tip

#### Scenario: A cycle or an exhausted depth

- **WHEN** the supersede writer makes A superseded by B and B by A and a walk starts at A, or makes A superseded by B and a walk starts at A with a depth limit of one
- **THEN** each walk reports B as tip after one step with `cycle` true and `resolvedAll` true

### Requirement: The strike gate behaves as before

An agent's rule about the person whose words the owner did not write SHALL be refused by the strike gate exactly when its strike identity holds at least `rules.strike_limit` strikes stamped from 30 days before to one day after the write, both ends included, and the write carries no sentence of the owner. The owner's own writes, the owner's existing classifications and a classification equal to the one the device folds SHALL never be refused or counted.

#### Scenario: Strikes age out

- **WHEN** the limit is 2 and an agent holds two strikes 31 days old and writes a rule about the person without the owner's sentence
- **THEN** the rule is accepted, and the same write with the strikes exactly 30 days old is refused with `person_rule_gated` and the gate's remedy, and no strike is added by the refusal

#### Scenario: A strike stamped one day ahead

- **WHEN** the limit is 2 and an agent holds one strike 29 days old and one stamped exactly one day after the write
- **THEN** both count and the write is refused

#### Scenario: A fabricated owner sentence

- **WHEN** the agent at its limit passes on a feedback write raw text that the session's owner quote contradicts
- **THEN** the write is refused with `person_rule_gated`, and the remedy is the gate's remedy followed by a sentence that names the owner's quote

#### Scenario: A classification at the limit

- **WHEN** the agent at its limit classifies a rule about the person, and separately repeats a classification the device already folds
- **THEN** the first is answered `refused` with the gate's remedy alone, and the second `unchanged`, without a refusal or a strike

#### Scenario: The strike identity

- **WHEN** a feedback write names an agent other than its authenticated strike identity
- **THEN** the strikes counted and added are those of the strike identity

### Requirement: The rules output behaves as before

The output of every route of the module, the rules page and About me, and every record the module writes, SHALL equal those of the base for the same store.

#### Scenario: Captured outputs

- **WHEN** the deterministic store captured before the seams are changed renders the rules page and About me and answers every route of the module on the result
- **THEN** both pages and every output are byte-equal to the captured ones, and a changed line fails the comparison

#### Scenario: Compatibility suites

- **WHEN** the existing rule, signal, lifecycle, merge, strike, subject and rule page tests, the surface snapshots, the start-up smoke test, the store golden files and the released-store upgrade tests run
- **THEN** they pass with assertions, snapshots, fixtures and exclusions unchanged

### Requirement: The lifecycle protocol is model-checked

The protocol SHALL have a model under `verification/rule-lifecycle/` with the invariants `retireKeeps`, `retiredStays`, `ownerWins`, `mergeOnce`, `chainTip`, `stateOnly` and `strikeGate`, one row file each, each with a source, a paired example, a control and a witness at its own bound, a seeded fault and asserted counters, and traces derived from the model and replayed against the code through the door.

#### Scenario: The checks report their words

- **WHEN** the model checks run at the stated bound
- **THEN** each invariant reports `PASS`, and its control, its witness, each limit witness and the witness of a create over a rule the pass retired report `FAIL`

#### Scenario: A fault that keeps a retired keep

- **WHEN** the patch that lets a merge read a retired keep and rewrite it is applied in the fault gate's copy of the tree
- **THEN** the conformance test reports the keep as `confirmed` where the model refuses the merge with `keep-not-found`

### Requirement: The verification job gates every check

The verification job SHALL run the model checks, their self-test, the trace re-derivation, the conformance and property tests and the fault gate as separate failing steps. The warm time of this protocol's checks and trace re-derivation SHALL stay within half of the timeout of the leg that runs it, as `relocation-rules` defines the legs, and no bound SHALL be lowered to fit.

#### Scenario: A seeded fault

- **WHEN** the patch that makes the store-only retirement write a removal is applied in the fault gate's copy of the tree
- **THEN** the conformance test reports the rule as gone where the model keeps it retired, and a patch that no test catches fails the gate

#### Scenario: A committed trace is edited

- **WHEN** a committed trace no longer equals the trace the model derives for its schedule
- **THEN** the trace re-derivation fails

#### Scenario: The leg overruns

- **WHEN** the measured warm time of the rule-lifecycle checks and trace re-derivation exceeds half of the timeout of its leg
- **THEN** acceptance fails, and the bounds of the model stay as they are

#### Scenario: A protocol is skipped

- **WHEN** discovery does not reach the rule-lifecycle checks
- **THEN** the real-tree discovery case of the model check runner fails

### Requirement: Vaults do not affect each other

Operations of the module on two vaults in one process SHALL not affect each other: signals, rules, evidence, subjects, strikes and standing rules of one vault SHALL be invisible to and unchanged by operations on the other.

#### Scenario: Two vaults interleaved

- **WHEN** a test interleaves feedback, evidence, a merge, a reject, a classification and a strike on two temporary vaults with separate stores
- **THEN** each vault's results equal those of the same operations run on it alone

### Requirement: No file moves and no shim appears

This change SHALL move no source file and SHALL create no relocation shim. Every file of the row SHALL stay at the path `combined-relocation` gave it, and files the change adds SHALL be new files under the module root or under the unit that owns their subject.

#### Scenario: The diff holds no rename and no copy

- **WHEN** the renames and copies of the change under `src` and `hooks` are listed against the merged base, with rename and copy detection on, and the forwarding files of the tree are counted on the base and on the result
- **THEN** no rename and no copy is listed, and the two counts are equal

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

- **WHEN** the acceptance evidence holds no saved output of a listing command for `core/rules`
- **THEN** acceptance fails, because the recorded edges, exceptions and level cannot be compared with the base

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL fail when the behaviour it names is removed. The change SHALL record, for each, one run in a disposable copy in which that behaviour is disabled, with the command, the assertion that failed and the restored result. A run that fails on a missing import or an unrelated error SHALL NOT count.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence file records the failing run of the rewritten test

#### Scenario: A guard without a recorded run

- **WHEN** the evidence file lacks the row of one promise, of the inventory test, of the load comparison, of the output comparison, of a pinned route load, of one invariant's fault patch or of the trace rederivation
- **THEN** acceptance fails and names the missing row

### Requirement: The rules door does not export the session codec

The `core/rules` door SHALL NOT export `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` or `expand`, and no group of the rules handle SHALL hold them. These names SHALL be declared by the `core/text` kernel door, and the rules files that compress and expand signal prose and read the codec version of the memory pages SHALL take them from that door. The bytes the rules module writes and reads SHALL NOT change.

#### Scenario: The rules inventory leaves the codec out

- **WHEN** the exports of `src/core/rules/index.ts` and the members of every group of the rules handle are compared with the inventory the rules door test pins
- **THEN** none of the five codec names is exported or a member of a group, and the door test checks that each of them is exported by the `core/text` door instead

#### Scenario: A rules file reaches the codec

- **WHEN** a file of `core/rules` needs `compress`, `expand` or `CODEC_VERSION`
- **THEN** it imports them from `src/core/text/index.ts`, and no file of the module holds or forwards the codec

#### Scenario: Signal and memory page bytes stay

- **WHEN** a signal is written and its memory page is read on the tree that moved the codec
- **THEN** the stored signal body and the page text equal those of the base
