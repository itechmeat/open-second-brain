# rules-light-door Specification

## Purpose

Define the shape of the door of `core/rules` in Open Second Brain: an opener and types, with every rule
operation a member of a group loaded on demand.

## Requirements

### Requirement: The door holds the opener and the types

`src/core/rules/index.ts` SHALL export the value `openRules` and type names only: the opener types `RulesHandle`, `RulesGroups`, `RulesGroupName`, `RulesGroupsOf`, the 35 group interfaces and the 78 other type names of the pinned inventory, each forwarded from the file that declares it. No value the rule lifecycle door exported SHALL be an export of the door. Loading the door SHALL load the door and `src/core/rules/open.ts` and no other source file.

#### Scenario: The inventory is checked

- **WHEN** the exports of the door are compared with the pinned inventory
- **THEN** the only value is `openRules` and every type name is forwarded from the file that declares it

#### Scenario: A value returns to the door

- **WHEN** a value re-export such as `appendApplyEvidence` is added to the door
- **THEN** the door test fails on the inventory of values

#### Scenario: The door is loaded

- **WHEN** the static closure of the door is computed
- **THEN** it holds `src/core/rules/index.ts` and `src/core/rules/open.ts`

### Requirement: Lowered type names stay out of the rules door

The types `MergePointerLookup`, `PageLifecycle` and `RulesBlockId` SHALL be exports of the `core/paths` door and the type `MirrorOutcome` an export of `src/core/brain/log.ts`, never of this door.

#### Scenario: A lowered type

- **WHEN** the type inventory of the door is read
- **THEN** it holds none of `MergePointerLookup`, `PageLifecycle`, `RulesBlockId` and `MirrorOutcome`

### Requirement: The handle has its pinned groups

The handle `openRules()` returns SHALL have the method `groups` and one method per group, 35 in all, each typed by the group interface of its name. Twenty of them hold the operations: `facts`, `signals`, `preferencePages`, `preferences`, `pages`, `pageRecords`, `gates`, `checks`, `vaultMap`, `subjects`, `evidence`, `lifecycle`, `expiry`, `digests`, `capture`, `extraction`, `standing`, `trust`, `mirror` and `prefilter`.

#### Scenario: The handle is opened

- **WHEN** `openRules()` returns
- **THEN** its keys are the 35 group names and `groups`, each a function

### Requirement: The rules handle has fifteen read groups

The groups `retrieval`, `recordReads`, `documentDeny`, `editHistory`, `pinnedRead`, `preferenceText`, `personRules`, `dreamPass`, `dreamScan`, `upkeepScan`, `upkeepRecords`, `upkeepWork`, `upkeepRecovery`, `diagnosticReads` and `diagnosticWork` SHALL be read groups: each member SHALL repeat the identical binding of a member of another group or of a file the design names, so that a reader loads fewer files.

#### Scenario: The rules about the person alone

- **WHEN** the group `personRules` resolves in a fresh process
- **THEN** it holds `foldRuleSubjects`, `heldBackFromAboutMe` and `PERSON_FACETS`, identical to those of `subjects`, and the door exports its type

#### Scenario: The retrieval gate alone

- **WHEN** the group `retrieval` resolves in a fresh process
- **THEN** the only files its method imports are `trust/retrieval-gate.ts` and `trust/retrieval-receipts.ts`, and its shared members are identical to those of `trust` and `facts`

### Requirement: Small rules groups load one file

`vaultMap` SHALL load `gates/role-tokens.ts` alone and `pageRecords` SHALL load `memory-page-records.ts` alone.

#### Scenario: Groups of one file

- **WHEN** the groups `vaultMap`, `pageRecords` and `personRules` resolve
- **THEN** their methods import `gates/role-tokens.ts`, `memory-page-records.ts` and `rule-subject.ts` alone

### Requirement: Every rule operation is a member of one group

Each group method SHALL load exactly the files pinned for its group and return their members, each the identical binding its file declares. Each value the rule lifecycle door exported and `storeSignal` of `signal-state.ts` SHALL be a member of exactly one of the 20 groups that are no read groups, 282 members in all, except the 41 that left the module. `groups` SHALL return the members of the named groups in one object.

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for its files, each identical to the export of its file

#### Scenario: The added member

- **WHEN** the group `signals` resolves
- **THEN** it holds `storeSignal`, identical to the export of `signal-state.ts`

#### Scenario: Two groups are loaded together

- **WHEN** `groups("signals", "gates")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

#### Scenario: The guard still knows every page

- **WHEN** a note tool names a page of the view inside the vault
- **THEN** the guard of the group `gates` refuses it with the message it had before

#### Scenario: A lowered name

- **WHEN** the groups `facts` and `mirror` resolve
- **THEN** `facts` holds 17 members of 11 files and `mirror` holds `mirrorSignal` and `resolveSharedNamespace` only

#### Scenario: The write refusal and the owner gate key

- **WHEN** the group `gates` resolves
- **THEN** it holds 8 members, and neither `WriteRefusedError` nor `OWNER_SCOPE_WRITES_KEY` is among them

### Requirement: Lowered names are members of no rules group

No group SHALL hold any of the 41 names that left the module. Seventeen of them are the page axes, the block markers, `WriteRefusedError` and `OWNER_SCOPE_WRITES_KEY`, the note mirror and the session codec that earlier changes moved to kernel doors or to `src/core/brain/log.ts`. Nineteen are the page names and page path checks of the view, which the `core/paths` door exports.

#### Scenario: The names that left earlier

- **WHEN** all groups resolve
- **THEN** none holds one of these names that left before: the page axes, the block markers, `WriteRefusedError`, `OWNER_SCOPE_WRITES_KEY`, the note mirror, the session codec, and `SEARCH_TRUST_GATE_MODE`, `SEARCH_TRUST_GATE_MODE_CONFIG`, `SEARCH_TRUST_GATE_MODE_ENV`, `isSearchTrustGateMode` and `resolveSearchTrustGateLegacyEnabled`, which `src/core/search/trust-gate-mode.ts` declares

#### Scenario: The view page names

- **WHEN** the group `facts` resolves
- **THEN** it holds 17 members of 11 files, and none of the 19 page names and page path checks of the view, which the `core/paths` door exports

### Requirement: The trust gate vocabulary is no rules member

No group SHALL hold the mode vocabulary of the search trust gate, which `src/core/search/trust-gate-mode.ts` declares: `SEARCH_TRUST_GATE_MODE`, `SEARCH_TRUST_GATE_MODE_CONFIG`, `SEARCH_TRUST_GATE_MODE_ENV`, `isSearchTrustGateMode` and `resolveSearchTrustGateLegacyEnabled`.

#### Scenario: The search trust gate

- **WHEN** all groups of the rules handle resolve
- **THEN** none holds one of the five names

### Requirement: Opening the handle loads no file

`src/core/rules/open.ts` SHALL hold no static value import. Every import it makes SHALL be a literal
relative dynamic import of a module file inside a group method, never of the door or the opener, and each
group method SHALL import exactly the files pinned for its group, so that `openRules()` resolves no file.

#### Scenario: The load test

- **WHEN** `tests/contract/rules-loads.test.ts` reads the opener
- **THEN** it finds no static value import, no import outside a group method, and per method exactly its pinned files

#### Scenario: A static import in the opener

- **WHEN** a static import of `./signal.ts` is added to `open.ts`
- **THEN** the load test fails on the opener's static value imports

### Requirement: The load points change only by the opener's targets

The comparison of load points against the base SHALL report the door's own point with `open.ts` gained
and 413 files lost, an accepted load, and 79 new load points, one per file the opener imports that was no
load point before, and no finding. `src/core/rules/scoped-rules.ts`, the 80th file the opener imports, SHALL
keep its load set of 228 files. No other load point SHALL change.

#### Scenario: The comparison

- **WHEN** `bun run boundaries:measure -- --compare <base> --accept openspec/changes/rules-light-door/accepted-loads.json` runs
- **THEN** it prints `load points 386 added 79 removed 0 findings 0` and one `route` line per file the opener imports

### Requirement: Routes load only the groups they read

A handler that loads the rules door SHALL load only the groups whose members it reads, at the point where
it needs them, never passing a bound group on whole. No route, hook or load point SHALL gain a
file other than `src/core/rules/open.ts`, and outputs, exit codes, registrations, schemas and stored bytes
SHALL not change.

#### Scenario: An unrelated route

- **WHEN** `brain note` or `brain_note` runs under the resolve tracer
- **THEN** it loads no more than 507 and 1671 source files, its figures on the base

#### Scenario: A hook

- **WHEN** any top-level hook runs
- **THEN** its traced load equals its base figure

### Requirement: Owned routes stay within their pins

Each owned route SHALL load no more source files than its pin, measured in a fresh process under the
resolve tracer, and its output and exit code SHALL equal the captured ones.

#### Scenario: The owned commands

- **WHEN** the CLI commands `brain feedback`, `apply-evidence`, `retention`, `reject`, `merge`, `audit`, `lifecycle`, `expire`, `rules`, `standing-rules`, `extract-signals`, `signal` and `lessons` run against the route fixture
- **THEN** they load no more than 423, 313, 339, 425, 411, 313, 413, 407, 284, 360, 410, 342 and 405 source files

#### Scenario: The owned tools

- **WHEN** the MCP tools `brain_feedback`, `brain_apply_evidence`, `brain_expire`, `brain_retention`, `brain_audit`, `brain_extract_signals`, `brain_lifecycle` and `brain_rules` run in a fresh server process
- **THEN** they load no more than 1041, 1035, 1033, 1025, 1027, 1040, 1034 and 1025 source files

#### Scenario: A route loads more than its pin

- **WHEN** a handler gains a file its run loads beyond its pin
- **THEN** the route test of that route fails

### Requirement: The censuses follow every followed form of the opener

The census of durable writes reachable from the MCP tool handlers and the visibility census SHALL follow a
rules member to the file that defines it through every followed form: a group bound to a name, members
destructured from a loaded group, the door or the opener bound first under any name, a handle bound first,
and a member called inline on a loaded group. The census table and population of the real tree SHALL not
change.

#### Scenario: A followed form

- **WHEN** a fixture handler reads a rules member through a group bound with `let` and a type annotation from several groups, a destructuring in the binding or in a second statement, a namespace import of the door, an aliased opener or a handle bound first
- **THEN** the census of durable writes lists the handler above the write of that member's file, and the visibility census finds the producer read

#### Scenario: The real tree

- **WHEN** both censuses run on the repository
- **THEN** no file uses a refused form and the census table and population equal those of the base

### Requirement: The censuses refuse every other form

Every other use of the opener, a literal dynamic import of the door outside a followed form that is no
type reference, and a bound group, handle, door or opener read as a whole value SHALL fail each census
with a message naming the file and the line.

#### Scenario: A refused form

- **WHEN** a fixture handler passes a bound group to a call, spreads it, returns a handle, chains a group load, reads the opener by a computed key or reaches it through a module the census does not bind
- **THEN** each census fails with a message naming the file and the line of that use

#### Scenario: A rule is removed

- **WHEN** any one rule of the shared reading of the opener forms or of either census's reading of the rules handle is removed
- **THEN** at least one fixture case of the census tests fails

### Requirement: The census reads the opener's members

The census of durable writes SHALL resolve an opener member written `name: module.member`, on one line or
wrapped on two, of a module the opener loads by a literal dynamic import, as the function that module
defines. Any other line of a member block, and an inline member the opener does not define, SHALL fail the
census naming the file and the line.

#### Scenario: A wrapped member

- **WHEN** the formatter wraps a member of the fixture opener onto two lines
- **THEN** the census lists the handler above the write of that member's file

#### Scenario: A member of another shape

- **WHEN** a member of the fixture opener is written with a computed key
- **THEN** the census fails naming the line of that member

### Requirement: The lifecycle evidence stays valid

The model, its checks, traces and fault patches SHALL stay unchanged and the replay SHALL reach the
same bindings through the groups.

#### Scenario: A fault patch

- **WHEN** a fault patch of `verification/rule-lifecycle/faults/` is applied
- **THEN** it applies without change and its replay fails

### Requirement: The daily pass has two read groups

The group `dreamPass` SHALL hold the values of rules that a daily pass uses, and the group `dreamScan` those that its scan uses, each the identical binding its file declares. Their methods SHALL import only files of the module that a pass, or a scan, loaded before the groups existed. The door SHALL export the types `RulesDreamPassGroup` and `RulesDreamScanGroup`.

#### Scenario: A scan alone

- **WHEN** a caller loads the group `dreamScan` in a fresh process
- **THEN** no writer of a rule and no file of the digests is loaded for it

#### Scenario: A repeated member

- **WHEN** the groups `preferences` and `dreamPass` resolve
- **THEN** the members they share are identical

### Requirement: The preference bodies have a read group

The group `preferenceText` SHALL be a read group that holds `preferencePageBody` and `withPreferenceProse`, each the identical binding `preference-body.ts` declares, and its method SHALL import that file alone. The door SHALL export the type `RulesPreferenceTextGroup`.

#### Scenario: A legacy page is written back

- **WHEN** a caller loads the group `preferenceText` in a fresh process
- **THEN** `preference.ts` is not loaded for it, and both members are identical to those of the group that held them before

### Requirement: The rules handle has read groups for upkeep and diagnostics

The rules handle SHALL have the further groups `upkeepScan`, `upkeepRecords`, `upkeepWork`, `upkeepRecovery`, `diagnosticReads` and `diagnosticWork`, which hold the members the design lists. `upkeepScan` and `upkeepRecords` SHALL load neither `merge.ts` nor `extract-signals.ts`. Every member the handle had before SHALL stay in its group.

#### Scenario: The lint command

- **WHEN** `o2b brain lint --consolidate` opens the existing group `preferencePages`
- **THEN** `merge.ts` and `extract-signals.ts` are not loaded

#### Scenario: The hygiene hook

- **WHEN** the hook opens `upkeepScan` past its gates
- **THEN** neither the merge nor the extraction is loaded, and its traced total is not above the base

#### Scenario: Identical members

- **WHEN** the groups resolve
- **THEN** each member is identical to the export of its file
