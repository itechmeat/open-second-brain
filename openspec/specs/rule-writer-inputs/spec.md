# rule-writer-inputs Specification

## Purpose

Define how the rule writers of Open Second Brain receive the claims operations they use, so that loading the rules door loads no claims code, and what the change binds at the doors, the policy handle, the hook entries, the catalogue and the load pins.

## Requirements

### Requirement: Rule writers take claims operations from their caller

The files of `core/rules` SHALL read every claims operation they use from the context their functions already take as `policy`, and SHALL import the claims door by type only. The rules door SHALL export, as types only, `RuleClaimsPort`, whose read-only members are each typed as the member of that name of a claims group (`Claims<Name>Group["<member>"]`), and `RuleCallerPort`, the intersection of `RulePolicyPort` and `RuleClaimsPort`.

#### Scenario: No value import of the claims door

- **WHEN** the imports of every file under `src/core/rules/` are listed
- **THEN** no file has a value import of the claims door or of a claims file
- **AND** the pure claims facts that functions without a context read come from the `core/text` and `core/paths` doors

#### Scenario: The port is a type

- **WHEN** a caller imports `RuleClaimsPort` or `RuleCallerPort` from the rules door
- **THEN** the import is a whole-statement type import, the rules door inventory lists both as types, and the import loads no claims code

#### Scenario: The port members

- **WHEN** the members of `RuleClaimsPort` are listed
- **THEN** they are exactly `loadSchemaPack`, `listDeadEnds`, `buildEntityIndex`, `guardEntityMerge`, `mergeFrontmatterTiered`, `FrontmatterTierConflictError`, `buildClaimGraph`, `whatContests`, `whatReplaced`, `readClaimEvents`, `appendClaimEvent`, `ClaimWindowRefusal`, `correctionEndState` and `isValidityPoint`, each typed as the member of that name of its claims group

### Requirement: Writers refuse a partial caller port

`writePreference` and `mergePreferences` SHALL check, before any read or write, that every member of the caller port they read, directly or through the writers they call, is a function, and SHALL refuse a policy that lacks one with a `TypeError` that names the writer and the member. A missing member SHALL never reach the fallback that reads an unreadable entity registry as an empty entity list or a failing tier merge as the plain write.

#### Scenario: A preference write with a member missing

- **WHEN** `writePreference` is called with a policy that lacks one of `loadIntegrityConfigForWrite`, `loadIntegrityConfigSafe`, `loadPermissionsDocumentFor`, `appendDecisionLedger`, `loadSchemaPack`, `mergeFrontmatterTiered` and `FrontmatterTierConflictError`
- **THEN** it throws a `TypeError` naming `writePreference` and that member, and no file under the vault or the store changes

#### Scenario: A merge with a member missing

- **WHEN** `mergePreferences` is called for two active preferences with a policy in which one of `buildEntityIndex`, `guardEntityMerge`, the seven members of `writePreference`, `loadBrainConfig` and `loadGuardrailsConfigSafe` is not a function
- **THEN** it throws a `TypeError` naming `mergePreferences` and that member, both preferences stay active, and no file under the vault or the store changes

### Requirement: Loading the rules door loads no claims code

Loading the rules door SHALL load no file of the claims module. A route that writes rules SHALL load the claims door at its demand point, where its caller composes the operations: `openRulePolicy()` of the command and tool helpers loads the policy door and the claims door by literal dynamic import and returns `RuleCallerPort`.

#### Scenario: brain note

- **WHEN** `brain note` runs in a fresh process under the resolve tracer
- **THEN** it loads at most its pinned figure of 507 source files, below the 516 of the base

#### Scenario: brain_note

- **WHEN** the `brain_note` tool is called in a fresh process under the resolve tracer
- **THEN** it loads at most its pinned figure of 1671 source files, below the 1689 of the base

#### Scenario: The rules door closure

- **WHEN** the static value closure of `src/core/rules/index.ts` is listed
- **THEN** it holds no file under `src/core/claims/`

### Requirement: Owned rules routes stay within their pins

Every command and tool route owned by the rules module SHALL load at most its pinned figure, and each pin SHALL equal the figure measured on the tree that sets it and SHALL never exceed the pin it replaces.

#### Scenario: A command route

- **WHEN** an owned command such as `brain feedback` runs in a fresh process under the resolve tracer against the store of the captured outputs
- **THEN** its output equals its captured fixture and it loads at most its pin in `tests/cli/rules-door.test.ts`

#### Scenario: A tool route

- **WHEN** an owned tool such as `brain_feedback` is called in a fresh process under the resolve tracer
- **THEN** its result equals its captured fixture and it loads at most its pin in `tests/mcp/rules-door.test.ts`

### Requirement: The policy handle carries the members of later modules

The policy handle SHALL add the members that the notes, link graph and portability modules take from it, as contract additions that load with their group at the demand point. `RulePolicyPort` SHALL not widen. Each defining file a group did not load before SHALL be loaded by a literal dynamic import inside that group's loader.

#### Scenario: A group exposes its new members

- **WHEN** a caller loads the settings, scope, binding or protection group of a policy handle
- **THEN** settings carries `loadNotesConfigSafe`, `BRAIN_HEALTH_DEFAULTS`, `BrainConfigError`, `REVIEW_LANE`, `resolveLinkGraph` and `BRAIN_LINK_GRAPH_DEFAULTS`, scope carries `matchScope`, `mayDescend` and `pathCovers`, binding carries `checkWriteBinding` and `GovernedPathWriteRefusedError`, and protection carries `guardBrainContextSnippet`, each bound to the defining file the policy door test names

#### Scenario: The loaders grow no route

- **WHEN** the load points of the tree are compared with the saved base
- **THEN** the loaders of `blocks/health.ts`, `blocks/link-graph.ts`, `errors.ts`, `safety/context-guard.ts` and `vault-scope/defaults.ts` each print one `route` line, the comparison reports no finding, and no traced route loads more files than before the loaders

### Requirement: The claims door exports only names the claims module declares

The claims door and the groups of its handle SHALL hold no name declared outside the claims module. The claims module SHALL hold no file that only forwards names from another module, apart from `schema-vocab.ts`, which stays for its recorded importers outside the module and which no file of the module imports. Every name lowered to the kernel SHALL be taken by every importer from the `core/paths` or `core/text` door that declares it.

#### Scenario: The claims door inventory

- **WHEN** the claims door inventory test compares the door and the groups with their pinned lists
- **THEN** the groups that are no read groups hold 143 members and the door 37 inventory types, each declared by the claims file it is pinned to
- **AND** none of them is `isPreferenceVisible`, `preferenceOwner`, `LIFECYCLE_STATUS_KEY`, `LIFECYCLE_STATUS_KEY_NORMALIZED`, `TOMBSTONED_AT_KEY`, `TOMBSTONE_REASON_KEY`, `isTombstoned`, `readLifecycleState`, `chainVerdict`, `couplingVerdict`, `provenanceLevelOf`, `sortByProvenanceTrust`, `LifecycleState`, `ChainResolution`, `CouplingInput` or `CouplingVerdict`, nor the topic key and its quote folds, the contamination marker predicate, the chain walk names, the provenance level and the validity window

#### Scenario: The forwards that predate this change

- **WHEN** the members of the groups are read
- **THEN** none is `readLabels`, `normalizeSchemaToken`, `SCHEMA_VOCAB_CATEGORIES` or `isKnownSchemaToken`, and the door exports no type `BrainSchemaVocabulary`

#### Scenario: An importer of the owner check

- **WHEN** a command, a tool or a module reads `preferenceOwner` or `isPreferenceVisible`
- **THEN** it imports the name from `core/paths/index.ts`, and no file named `owner-scoped-facts.ts` exists under `src/core/claims/`

### Requirement: Catalogue rows follow the imports

The rows of `docs/module-catalogue.json` and the tables of `docs/module-catalogue.md` SHALL list as allowed exactly the planned modules the scan finds for each undeclared row. The row of `core/brain/portability` SHALL drop `core/claims` and add `core/text`, and the row of `core/dream` SHALL drop `core/claims`.

#### Scenario: The catalogue check

- **WHEN** `bun run boundaries:catalogue` runs on the tree
- **THEN** it reports `RESULT pass` for the JSON file and for the tables

### Requirement: Memory hook entries pass the dead-ends reader

`assembleActiveContext` of the hook library SHALL stay synchronous and SHALL take the dead-ends reader as its `listDeadEnds` option. The two memory hook entries SHALL load the claims door by literal dynamic import on their memory path and pass its reader. A lessons digest rendered on demand without the reader SHALL be refused with `MissingDeadEndsReaderError`, never skipped as an unreadable digest.

#### Scenario: The entry passes the reader

- **WHEN** `hooks/active-inject.ts` or `hooks/subagent-inject.ts` assembles the memory context
- **THEN** it passes the `listDeadEnds` of the claims door it loaded at that point, and its static closure holds no claims door file

#### Scenario: A render on demand without the reader

- **WHEN** `assembleActiveContext` reaches a lessons digest rendered on demand with no `listDeadEnds` option
- **THEN** the render throws `MissingDeadEndsReaderError` naming the missing option, the lessons body read does not swallow it, and the entry fails open: `active-inject` degrades to its last good context and `subagent-inject` sends its rules and pulse lanes with an empty memory block

### Requirement: Hook entries keep their traced load pins

Each of the 23 hook entries SHALL run, in a fresh process against a copy of the rules output fixture with the minimal payload of its event, with exit code 0 and at most its pinned number of resolved source files. A pin SHALL equal the measured figure of the tree that sets it and SHALL never be raised.

#### Scenario: A hook grows

- **WHEN** a change makes a hook entry such as `active-inject` resolve more source files than its pin in `tests/hooks/hook-load-pins.test.ts`
- **THEN** the hook load pin test fails for that entry

#### Scenario: A memory entry stops before its memory path

- **WHEN** `hooks/active-inject.ts`, or `hooks/subagent-inject.ts` with a `SubagentStart` payload that carries an `agent_id`, returns before it loads the claims door
- **THEN** the hook load pin test fails for that entry even though it resolves fewer files than its pin

### Requirement: The lane census reads port calls

The lane census of durable writes SHALL resolve a call of a `RuleClaimsPort` member, declared `readonly <name>: Claims<Name>Group["<name>"]`, on the `policy` a function receives to the function the claims opener forwards under that name, so the decision reads of the rule writers stay listed. A member the opener does not forward, and one declared in any other form, SHALL fail the census.

#### Scenario: A port call and a static import

- **WHEN** the census scans a fixture that reads `listEnds` once through `opts.policy.listEnds(...)` and once through a static import of its file
- **THEN** both resolve to the same claims read

#### Scenario: A member the opener lacks

- **WHEN** a fixture port names a member the claims opener does not forward, or declares one in another form
- **THEN** the census fails naming the member, whether a function calls it or not

### Requirement: The test policy carries the claims operations

`testRulePolicy` of the test helpers SHALL carry the policy operations and the claims operations together, typed `RuleCallerPort`, so every test that passes it to a rule writer keeps passing one value.

#### Scenario: A test passes the test policy to a writer

- **WHEN** a test passes `policy: testRulePolicy` to a rule writer that reads a claims operation
- **THEN** the writer finds the operation on the policy it received and the test needs no other change
