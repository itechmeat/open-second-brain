# secret-custody-module Specification

## Purpose

Open Second Brain exposes credential custody through a portable module while preserving the authority of each reader and the detection and redaction of secret material.

## Requirements

### Requirement: One declared custody boundary

The unit `src/core/brain/secrets/` SHALL declare `core/brain/secrets` as domain tier 2 and reach the level declared. Its only door SHALL be `index.ts` with explicit named re-exports of local bindings and separate type exports. Verification SHALL pin both inventories. The value inventory SHALL include `resolveNamedSecret` from the resolver file, and `copyOwnerOnly` and `ensureOwnerOnlyRoot` from `owner-copy.ts`, the file that defines them.

#### Scenario: The module is declared

- **WHEN** the module listing of the boundaries measurement runs on the result
- **THEN** it prints `level declared` with one `unmet` line for each condition of graduation the design expects, and no `inner`, `shim`, `host` or `later` line

#### Scenario: A new consumer reaches behind the door

- **WHEN** a command whose inner imports were removed imports `listSecrets` from `store.ts` again
- **THEN** the boundary gate rejects the new inner edge under D1

#### Scenario: A compatibility dependency ends

- **WHEN** a file becomes part of a declared dependency or its last import disappears
- **THEN** the file exception must disappear in the same change
- **AND** the dependency enters `allow` only if the unit imports its door

#### Scenario: The declaring change adds an inner edge

- **WHEN** the change that declares the module adds an import of an inner file, such as a type-only import of `envelope.ts` in `src/cli/bootstrap/run.ts`
- **THEN** the recorded D1 entries into the unit differ from the base inventory minus the removed pairs and acceptance fails naming the pair

#### Scenario: A private helper appears in the door

- **WHEN** a named export exposes `readStore` or `resolveSecretForExec`
- **THEN** the inventory check fails even though the export uses valid syntax

#### Scenario: The named resolve is taken through the door

- **WHEN** the handler of the `decision-model` command group needs the named resolve
- **THEN** it takes `resolveNamedSecret` from the door by a literal dynamic import at its demand point, the binding is the one the resolver file defines, and the door test lists the name

#### Scenario: The composer of the migration takes the owner-only copies

- **WHEN** the builder of the host record of the store migration or the applying form of the state move resolves
- **THEN** its `copyOwnerOnly` and `ensureOwnerOnlyRoot` are the bindings the door exports, the door test lists both names, no file of the store migration imports the door for them, and the door loads no file it did not load before

### Requirement: Declared dependencies and exceptions

The unit SHALL use declared dependencies through their doors and list exactly those modules in `allow`. It SHALL give each live undeclared source target one exception whose `until` takes the form rule M1 gives for the owner the catalogue plans. The declaration SHALL carry no exception that names a shim and none of the form `the import is removed`.

#### Scenario: An exception takes another form

- **WHEN** an exception of the declaration names its target's owner in a form rule M1 does not give for that target
- **THEN** the boundary gate reports an M1 finding naming the file and its planned owner

### Requirement: Explicit authority

Every custody operation reached through the owned handlers SHALL use explicit context. The module SHALL start no child itself and SHALL read no process environment except the passphrase offer and the carried reads of the two reference files. The keyfile wrap and the path-level token readers SHALL take the required owner-protection input. The token grace check SHALL read time from a required reader rather than a mutable clock.

#### Scenario: A required operation is missing

- **WHEN** an operation needs owner protection or a secret invocation and its required binding is absent
- **THEN** it fails before any write or invocation

### Requirement: No other process state

The module SHALL read or write no process-global state beyond the offer and the carried environment reads of the two reference files. The staging folder of an adoption SHALL take a per-attempt random name, and the module's warnings SHALL leave through the warning member of the required owner-protection input with their existing text.

#### Scenario: A warning leaves through the host input

- **WHEN** the owner-only mode of a copied store or keyfile cannot be applied again on read
- **THEN** the warning member of the owner-protection input receives the same text the base wrote to standard error, and the operation continues as before
- **AND** no file of the unit names `process.pid` or `process.stderr`

### Requirement: Bounded process state

The module's process-wide state SHALL be limited to the held keys keyed by resolved keyfile path, the one-shot offer and the token indexes keyed by the token map path their caller passes. The offer read and the entries of the two reference files SHALL remain the recorded entries of the baseline, at unchanged counts, and SHALL NOT be written on the contract page.

#### Scenario: Held authority follows its keyfile

- **WHEN** one process holds the unlocked custody key and an attestation keyfile is wrapped
- **THEN** the attestation key stays locked until its own unlock, and locking the custody store leaves any other held key in place
- **AND** an offer consumed by the first key operation on an attestation keyfile does not unlock the custody store

#### Scenario: A held key serves the read-only resolve

- **WHEN** an MCP server process with a wrapped store and a supplied offer runs `brain_secrets` run, which consumes the offer and holds the key
- **THEN** a later internal error naming the stored value leaves as `***REDACTED***`
- **AND** in a process whose offer belongs to a wrapped attestation key, a second signature succeeds without a second offer

### Requirement: Recorded exceptions for the holders

The held keys and the token indexes SHALL each be held under exceptions to S1 and S2 recorded on the module's contract page under `## Exceptions` and stated in the pull request. Each exception SHALL end when the handle it names holds the value and the resolver, attestation signing and the token source take the door through that handle.

#### Scenario: The page lists the holders

- **WHEN** the contract page of the module is read
- **THEN** its `## Exceptions` section holds one S1 and one S2 line for each holder, each naming its handle in the condition that ends it

### Requirement: Existing surfaces use the door

The owned CLI and MCP handlers SHALL use the door and the host invocation at demand, each by a literal dynamic import inside the handler. Registration ownership, positions, arguments, profiles, result shapes, exit codes and error identities SHALL remain unchanged. No unrelated entry, hook or lazy load SHALL acquire eager custody work.

#### Scenario: Loads are compared with the merged base

- **WHEN** the load comparison runs against the merged base with the change's accept file
- **THEN** no existing load point gains a file, and the route lines of the door and of the host invocation list exactly the files the design states
- **AND** a static import of the door in an entry file adds files at that entry and the comparison fails

#### Scenario: Inspect references

- **WHEN** `secrets list` or `secrets status` runs with a vault
- **THEN** the handler uses metadata through the door without decrypting values and preserves availability, invalid-reference reporting and exit status
- **AND** the same command without a vault consults only the existing environment provider for availability

#### Scenario: Use the registered commands and tool

- **WHEN** the command manifest and tool table are composed
- **THEN** `secrets` and, under `brain`, `secret` with its nine existing operations occupy the positions the surface snapshot of the base records
- **AND** `brain_secrets` occupies the position the surface snapshot of the base records, from `ADMIN_TOOLS`, with its existing brain membership and only list and run operations
- **AND** a request to set or retrieve a value through the tool is refused

### Requirement: Protected persistence and read-only resolution

The module SHALL preserve identity checks, writer exclusion, owner protection, encrypted bytes and metadata semantics. Availability and listing SHALL reveal no value. Named resolution SHALL preserve detection of malformed references, normalized store lookup, case-sensitive environment fallback and read-only access.

#### Scenario: Lookup and use differ

- **WHEN** a valid reference names both a stored secret and an environment value
- **THEN** resolution uses the store without changing last use or appending an execution audit
- **AND** an absent name permits the existing fallback while a locked entry or missing keyfile yields its named refusal without fallback or key creation

#### Scenario: Adoption is interrupted

- **WHEN** adoption fails before publishing the complete protected directory
- **THEN** the original files remain available for retry and no partial directory counts as completion

### Requirement: Key authority follows the keyfile

The first unlock SHALL serialize wrapping and verify before holding the key. The host offer SHALL be consumed at most once per process on demand. Lock and successful unwrap SHALL clear the held material. Refusals SHALL preserve the prior durable key.

#### Scenario: A wrapped store is locked

- **WHEN** a caller locks a wrapped store and attempts key use without another valid unlock
- **THEN** the store refuses use while metadata remains listable

#### Scenario: A passphrase is wrong

- **WHEN** a supplied offer fails verification or an unwrap uses a wrong passphrase
- **THEN** the keyfile remains byte-identical, no new authority is granted and a consumed offer cannot be reused

### Requirement: Unchanged redaction

Detection and redaction SHALL preserve the existing results for the same inputs and options, including known literals, token patterns, structured values, private regions and scan truncation. A protected result SHALL contain no supplied synthetic secret. Usage and audit records SHALL retain their current order, fields and scrubbing.

#### Scenario: A command echoes a synthetic value

- **WHEN** an allowed invocation echoes the stored synthetic value `CustodyCanary7042` in both streams beside harmless text
- **THEN** each returned stream contains `***REDACTED***` in its place and retains the harmless text
- **AND** the exit status is preserved and neither the CLI, MCP response nor persisted custody audit contains the value

### Requirement: Authorized invocation

An invocation SHALL require a usable key and a matching argument vector. The module SHALL pass the exact vector it matched to the host invocation operation, which SHALL capture only the caller directory. Only the existing minimal child environment and declared injection SHALL be supplied.

#### Scenario: The host binding runs what was checked

- **WHEN** the production host binding runs an allowed invocation of a child that prints its argument vector and environment
- **THEN** the child receives the matched vector and only the baseline variable names plus the one injected variable
- **AND** a binding that inherits the full parent environment or runs a vector other than the matched one fails the same assertions

#### Scenario: The command does not match

- **WHEN** the allowlist is empty or the requested argv does not match by element
- **THEN** no invocation occurs and the existing refusal and scrubbed denial record are produced

### Requirement: Bundles preserve authorized entries

Export SHALL apply the existing egress checks to metadata and authenticate the final metadata with its values. Import SHALL authenticate the complete input and enforce the collision policy before publishing entries.

#### Scenario: Round trip across vaults

- **WHEN** a valid bundle is imported into an empty destination
- **THEN** the restored names, injection names, approved patterns and usable values agree with the sealed entries

#### Scenario: Import is refused

- **WHEN** authentication fails or an existing name collides without replacement permission
- **THEN** no entry from the bundle is published

### Requirement: Token readers follow publication

Token readers SHALL follow the existing vault and device selection rule and observe changes without restart. Only active material or its immediately previous generation within the rotation grace period SHALL authenticate. Revoked or expired material SHALL confer no authority.

#### Scenario: Switch and revoke

- **WHEN** a switched writer publishes the device map and revokes a token
- **THEN** the next request rejects both generations even with a warm index
- **AND** a reader without a vault uses only the device map when present

#### Scenario: Grace expires

- **WHEN** the previous token is presented immediately before and exactly at the end of grace
- **THEN** it authenticates only before the deadline and the current active token still authenticates

### Requirement: Independent custody in one process

Vaults SHALL NOT affect each other: the module SHALL isolate independent vaults and keyfiles, including through the process-wide holders under their recorded exceptions, while preserving visibility of published changes to readers of the same store.

#### Scenario: Two vaults share names

- **WHEN** one process interleaves set, unlock, run, rotation and lock for two temporary vaults using distinct maps and equal names
- **THEN** each decision, output and audit belongs to its own vault and locking one leaves the other usable
- **AND** both stores end locked on completion or failure

### Requirement: Tier 2 evidence is enforceable

The custody model SHALL check invocation authority, protected results and token authority with controls and reachable witnesses at the stated bound. The evidence SHALL be complete in the pull request that declares the module, and the warm time of its checks and trace rederivation SHALL stay within half of the timeout of the leg that runs this protocol, as `relocation-rules` defines the legs.

#### Scenario: A result cannot establish the property

- **WHEN** an invariant lacks a passing check, a control or witness lacks the required counterexample, or a check is inconclusive
- **THEN** verification fails

#### Scenario: The checks overrun their budget

- **WHEN** the warm time of the custody checks and their trace rederivation exceeds half of the timeout of the leg that runs this protocol
- **THEN** the acceptance of the change fails and no bound is lowered to fit

### Requirement: Conformance and seeded faults

Traces SHALL be replayed through the door, and committed traces SHALL be rederived in CI on a backend that downloads nothing. Every property tied to code SHALL have an exercised counter and an isolated seeded fault that runs in a disposable copy of the tracked tree. Seeded faults in the production redaction path SHALL fail the named door suites.

#### Scenario: A replay differs only in the middle

- **WHEN** one observed decision differs from the recorded model step even though final states agree
- **THEN** conformance fails at that step

#### Scenario: A fault leaves the literals out of the stream redaction

- **WHEN** the stream redaction of an invocation runs without the stored literals in a disposable copy
- **THEN** the promise, CLI and MCP door suites fail on the stored synthetic value

### Requirement: Contract page

The module SHALL have a contract page of at most 80 lines that names its owned state under `## State`, six numbered promises of which the last is "Vaults do not affect each other", each tested through the door, and every exception to a Review rule under `## Exceptions`.

#### Scenario: The page records a Static rule

- **WHEN** an `## Exceptions` line of the contract page names C2 or another Static rule
- **THEN** the contract page test fails naming the page

### Requirement: The reference files follow their admission

The two reference files of the row SHALL be treated as `combined-relocation` left them: files of the module when they lie in the root, planned files with their recorded edges otherwise. The door SHALL forward a name of theirs only for an importer that moves to the door in this change. The installation of the named resolver SHALL stay in host or entry code, ahead of configuration use and launch resolution.

#### Scenario: The files were admitted

- **WHEN** the module listing of the base prints both files as `file` lines
- **THEN** the result has no exception between them and the store files, the resolver still reaches the store by a lazy load, the baseline carries for both files exactly the C2 and L1 entries it carried on the base, and the OpenClaw entry gains no custody file in its load set

#### Scenario: The store access becomes static

- **WHEN** the resolver imports the store file statically
- **THEN** the load comparison reports the store file and its closure as added at the OpenClaw entry and exits 1

#### Scenario: The files were not admitted

- **WHEN** the module listing of the base prints both files as `planned` lines
- **THEN** the result reports condition 1 of G2 unmet with their count and moves neither file

#### Scenario: The door forwards a reference name nobody moved for

- **WHEN** a name of a reference file is added to the door without an importer that takes it through the door
- **THEN** the inventory test fails and names the export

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

- **WHEN** the acceptance evidence holds no saved output of a listing command for `core/brain/secrets`
- **THEN** acceptance fails, because the recorded edges, exceptions and level cannot be compared with the base

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test, every guard and every property of the model SHALL fail when the behaviour it names is removed. The change SHALL record, for each, one run in a disposable copy in which that behaviour is disabled, with the command, the assertion that failed and the restored result. A run that fails on a missing import or an unrelated error SHALL NOT count.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence file records the failing run of the rewritten test

#### Scenario: A guard without a recorded run

- **WHEN** the evidence file lacks the row of one promise, of one pinned signature, of the load comparison, of one seeded redaction fault or of one fault patch of the model
- **THEN** acceptance fails and names the missing row

### Requirement: The named resolve through the door

The door of `core/brain/secrets` SHALL forward `resolveNamedSecret`, the read-only named resolve the resolver file defines, as a stated contract addition for the callers that pass it to the decision model as the required secret operation. The door SHALL also forward the type `OwnerProtection`, which the files of the decision model and claims take by whole type statements. The pinned inventories SHALL list both names.

#### Scenario: The named resolve is taken through the door

- **WHEN** the handler of the `decision-model` command group needs the named resolve
- **THEN** it takes `resolveNamedSecret` from the door by a literal dynamic import at its demand point, the binding is the one the resolver file defines, and the door test lists the name

#### Scenario: The hooks and the script take the named resolve

- **WHEN** `hooks/lib/pulse-ask-check.ts`, `hooks/lib/agent-context-blocks.ts`, `hooks/recall-inject.ts`, `hooks/neighbour-updates.ts` or `scripts/pulse-ask-closings.ts` resolves a decision-model configuration
- **THEN** it takes `resolveNamedSecret` from the door, each hook by a literal dynamic import at module scope and the script by a static import, and passes it as the required secret operation

#### Scenario: The forward leaves the door

- **WHEN** the forward of `resolveNamedSecret` is removed from the door
- **THEN** the inventory check of the door fails and names the missing export

#### Scenario: A declared module takes the owner protection type

- **WHEN** a file of `core/decision-model` or `core/claims` needs the owner protection operation type
- **THEN** it imports `OwnerProtection` from the door with a whole type statement, and the boundary gate records no inner edge into the owner protection file
