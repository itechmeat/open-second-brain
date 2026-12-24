# claims-light-door Specification

## Purpose

Define the shape of the door of `core/claims` in Open Second Brain: an opener and types, with every claims operation a member of a group loaded on demand.

## Requirements

### Requirement: The claims door holds the opener and the types

`src/core/claims/index.ts` SHALL export the value `openClaims` and type names only: `ClaimsHandle`, `ClaimsGroups`, `ClaimsGroupName`, `ClaimsGroupsOf`, the 27 group interfaces and the 37 type names of the pinned inventory, each forwarded from the file that declares it. Loading the door SHALL load the door and `src/core/claims/open.ts` and no other source file.

#### Scenario: The inventory is checked

- **WHEN** the exports of the door are compared with the pinned inventory
- **THEN** the only value is `openClaims` and every type name is forwarded from the file that declares it

#### Scenario: A value returns to the door

- **WHEN** a value re-export such as `loadSchemaPack` is added to the door
- **THEN** the door test fails on the inventory of values

#### Scenario: The door is loaded

- **WHEN** the static closure of the door is computed
- **THEN** it holds `src/core/claims/index.ts` and `src/core/claims/open.ts`

### Requirement: Every claims operation is a member of one group

The handle `openClaims()` returns SHALL have the method `groups` and one method for each of its 27 groups. Each group method SHALL load exactly the files pinned for its group and return their members, each member the identical binding its file declares. Each of the 143 members of the 23 groups that are no read groups SHALL be in exactly one of them. `groups` SHALL return the members of the named groups in one object.

#### Scenario: The handle is opened

- **WHEN** `openClaims()` returns
- **THEN** its keys are `groups` and the group names `schemaPack`, `schemaAdmin`, `deadEnds`, `attributes`, `labels`, `labelSuggest`, `derivedFacts`, `designNotes`, `claimGraph`, `tensions`, `tensionVerdicts`, `ledger`, `truth`, `guards`, `entityNames`, `entityScope`, `entityIndex`, `entityLexicon`, `entities`, `entityMerge`, `extraction`, `decomposition`, `beliefs`, `entityReads`, `upkeepScan`, `upkeepReads` and `diagnosticReads`, each a function

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for its files, each identical to the export of its file

#### Scenario: Two groups are loaded together

- **WHEN** `groups("ledger", "guards")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

### Requirement: The claims read groups repeat members

The group `entityReads` is a read group: it SHALL repeat the bindings a search reads, `listEntities`, `resolvePersonDerivedIndex`, `ENTITY_STATUS_SCOPE`, `entityStatusInScope`, `normalizeEntityName`, `derivePersonNameVariants`, `isPersonCategory` and `personNameComparisonForm`, without loading `entities/page-scope.ts`.

#### Scenario: A search reads entities

- **WHEN** the group `entityReads` resolves
- **THEN** its eight members are identical to those the other groups hold, and `entities/page-scope.ts` is not loaded for it

### Requirement: Kernel facts are not claims members

A name that a kernel door declares SHALL be neither an export of the claims door nor a member of a group. `readLabels` and `normalizeSchemaToken` SHALL be imported from the door of `core/text`, and `SCHEMA_VOCAB_CATEGORIES`, `isKnownSchemaToken` and the type `BrainSchemaVocabulary` from the door of `core/paths`.

#### Scenario: A former forward

- **WHEN** the door test reads the members of every group and the two kernel doors
- **THEN** the four values are exports of their kernel door and members of no group, and the door exports no type `BrainSchemaVocabulary`

### Requirement: Opening the claims handle loads no file

`src/core/claims/open.ts` SHALL hold no static value import. Every import it makes SHALL be a literal relative dynamic import of a module file inside a group method, never of the door or the opener.

#### Scenario: The load test

- **WHEN** `tests/contract/claims-loads.test.ts` reads the opener
- **THEN** it finds no static value import, no import outside a group method, and per method exactly its pinned files

#### Scenario: The comparison of load points

- **WHEN** `bun run boundaries:measure -- --compare <base> --accept openspec/changes/claims-light-door/accepted-loads.json` runs
- **THEN** it reports 43 added load points, no removed one and no finding

### Requirement: Claims routes load only the groups they read

A handler that loads the claims door SHALL load only the groups whose members it reads, at the point where it needs them, and SHALL pass no bound group on whole. The tension command and tool and `brain_claims`, whose operations share one group (`tensions` and `claimGraph`), MAY load that group before they check the operation name; a `verify` of tensions SHALL load `tensionVerdicts` in its own branch. A composer that answers a port naming every member up front SHALL load the groups of that port.

#### Scenario: The owned commands and tools

- **WHEN** `tests/cli/claims-routes.test.ts` and `tests/mcp/claims-routes.test.ts` run each command and tool in a fresh process
- **THEN** each loads no more files than its pin, which is below its figure on the base, and each but the read of a note's labels loads the opener

#### Scenario: An operation of the truth ledger

- **WHEN** `brain_truth` runs with `ingest`, `slots`, `conflicts`, `aggregate`, `collisions` or `state`
- **THEN** it loads no file of the group `deadEnds`, and `brain truth ingest` and `sweep` load no file of the group `truth` alone

#### Scenario: A read of labels

- **WHEN** `brain label --show` or `brain_labels` with `show` runs
- **THEN** it opens no claims handle

#### Scenario: A bridge accept

- **WHEN** `brain bridges accept` runs under the resolve tracer
- **THEN** it loads no more than 636 source files, against 686 on the base

#### Scenario: A submit through the server

- **WHEN** `brain_write_session` runs with `submit`
- **THEN** it loads no more than 1656 source files, the figure on the base

### Requirement: The claims groups add no load and change no output

No route and no hook SHALL load more source files than on the base, and outputs, exit codes, registrations, schemas and stored bytes SHALL not change.

#### Scenario: A memory hook

- **WHEN** `active-inject`, or `subagent-inject` at a sub-agent start, reads the dead ends
- **THEN** it loads the group `deadEnds` alone and no more than 942 or 677 source files, against 975 and 714 on the base

### Requirement: The submit of a write session takes the schema pack from its caller

`submitToSession` and `dispatchSubmit` SHALL read `loadSchemaPack` from the `policy` value they take, and SHALL refuse a missing value, or one without `loadSchemaPack` or `checkWriteBinding`, with a `TypeError` naming the member before any read or write. The validation of a write session's artifact against the vocabulary SHALL be reached through these two functions alone. The command and the tool that submit SHALL load the operation from the group `schemaPack` where they run.

#### Scenario: A value without the schema pack

- **WHEN** either function is called with a policy value that lacks `loadSchemaPack`
- **THEN** it throws a `TypeError` naming `loadSchemaPack`, and every file under the temporary root is as before the call

#### Scenario: The session commands

- **WHEN** `brain session submit`, `brain session approve` and `brain panel submit` run in fresh processes
- **THEN** they load no more than 427, 423 and 423 source files, against 427 each on the base

### Requirement: One recogniser reads the forms of every light door

The census of durable writes and the visibility census SHALL read the opener forms of the rules door and of the claims door through one recogniser, following and refusing the same forms for each. A name that one file binds through two doors, the module of a door included, SHALL be refused with the file and the line, and so SHALL one local name that stands for two members of a door. The census table and the populations of the real tree SHALL not change.

#### Scenario: A form of either door

- **WHEN** the fixture cases of both censuses run
- **THEN** every followed form reaches the member's file and every other form fails naming the file and the line, for the rules door and for the claims door

#### Scenario: A name shared by two doors

- **WHEN** one function of a fixture file binds `ops` to a group, a handle, a member, the opener or the module of the rules door and another binds `ops` to that of the claims door
- **THEN** each census fails naming the line of the later door's binding

#### Scenario: A door destructured in a second statement

- **WHEN** a fixture file binds the claims door to a name and destructures that name in a second statement
- **THEN** the visibility census fails naming the line of the destructuring

#### Scenario: An opener is no caller

- **WHEN** an opener forwards a lane reader and a lane writer of its module
- **THEN** the census of durable writes lists no read of the opener above the write

### Requirement: The claims handle has read groups for upkeep and diagnostics

The claims handle SHALL have the further groups `upkeepScan`, `upkeepReads` and `diagnosticReads`, which hold the members the design lists. Each SHALL load only files its first route loads on the base. Every member the handle had before SHALL stay in its group.

#### Scenario: A hygiene scan

- **WHEN** the scan opens `upkeepScan`
- **THEN** the traced total is not above the base

#### Scenario: Identical members

- **WHEN** the groups resolve
- **THEN** each member is identical to the export of its file
