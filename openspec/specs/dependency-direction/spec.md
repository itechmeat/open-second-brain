# dependency-direction Specification

## Purpose

The planned modules of Open Second Brain form no import cycle beyond named, dated exceptions, and the files planned for `core/search` form none among themselves. The cuts keep the planned order, portable code receives its host inputs explicitly, and observable behaviour, search ranking included, is unchanged.

## Requirements

### Requirement: Completed owners hold no closing edge

Verification SHALL reject every closing edge and every file-level cycle proposal whose importing file belongs to an owner whose cuts are complete, unless a named exception covers it. A closing edge is an import from an earlier to a later planned module whose target reaches the importer through imports that follow the planned order. Verification SHALL check listed and unlisted proposals alike and SHALL NOT depend on the listed total.

#### Scenario: A kernel file imports a rules file

- **WHEN** a change adds a type-only import from a file of `core/paths` to a file of `core/rules` that imports that same `core/paths` file
- **THEN** verification fails and names the importing file and the target, even when the same change removes other listed entries

#### Scenario: An import that follows the order turns another import closing

- **WHEN** a change adds an import that follows the planned order and thereby makes an existing import of a completed owner closing
- **THEN** verification fails and names that existing import

### Requirement: Residual cycles of completed owners are cut

Verification SHALL remove every closing edge and every exception edge from the graph and SHALL reject each module cycle that remains whose lowest module is a completed owner. On the graph without every closing edge that is not an exception, verification SHALL reject a proposal of a completed owner that stops being one once the exception edges are removed as well, unless it is recorded as held by a relocation shim exception.

#### Scenario: Two upward edges close a cycle together

- **WHEN** two imports against the order, neither of them closing, form a cycle with imports that follow the order, and the lowest module of that cycle is a completed owner
- **THEN** verification fails and names the edges of that module in the cycle

#### Scenario: A storage exception holds an edge of a completed owner

- **WHEN** an import of a completed owner stays a proposal only because an exception from the storage row to `core/machine` keeps its cycle alive
- **THEN** verification fails and names that import

### Requirement: The lane ends with no cycle beyond named exceptions

Once every owner is complete, the proposals of the cycle report SHALL be only the named exceptions and the proposals that relocation shim exceptions hold. With the exception edges removed, the graph SHALL have no module cycle and no file cycle in any edge set, type-only edges included. Every unit cycle of that graph SHALL lie inside one planned module.

#### Scenario: A cycle ends

- **WHEN** the last closing edge of a cycle is cut
- **THEN** the other entries of that cycle stop being proposals, and the update removes them from the cut list without adding any line

#### Scenario: Two units of one planned module import each other

- **WHEN** two units that feed the same planned module still import each other at the end of the lane
- **THEN** verification accepts the unit cycle because it lies inside one planned module

#### Scenario: A type-only back reference keeps a file cycle

- **WHEN** two files import each other and one of the two imports is type-only
- **THEN** the final form of verification fails on that file cycle

### Requirement: Cuts follow the planned order

Each cut SHALL either remove the import, move the shared fact to the importing module or to an earlier module, or hand the importing module a result or an operation named for its subject. A cut SHALL add no import against the planned order, no closing edge, no proposal, no direction fault, no baseline entry, no `exceptions` entry of a module declaration, no new flat-root file and no file relocation.

#### Scenario: An extracted fact lands too high

- **WHEN** a shared type moves into a module later than its importer
- **THEN** verification fails on the new import against the order

### Requirement: The planned order and ownership stay stable

The relative order of the catalogue rows SHALL stay as it was when the permanent assertion was first written, while cycles are cut. The storage row SHALL be identified by its layer, not by its name. An ownership correction SHALL concern a flat-root file only, SHALL record its evidence in both catalogue forms and SHALL add no closing edge under either mapping.

#### Scenario: Catalogue rows are reordered

- **WHEN** a change swaps two catalogue rows, whether or not an import runs between them
- **THEN** verification fails and names the rows whose relative order changed

#### Scenario: The storage row is renamed

- **WHEN** the storage row takes a new working name at the same position
- **THEN** verification still finds the storage row by its layer and checks its exceptions

#### Scenario: A flat-root file is reassigned

- **WHEN** an ownership correction assigns a flat-root file to another planned module
- **THEN** both catalogue forms record it with evidence, the catalogue checks pass and no closing edge appears

### Requirement: Portable code receives host inputs explicitly

When a cut removes an import of a host module from portable code, the value SHALL arrive as a required input supplied by host or entry code, and an effect SHALL arrive as an interface named for its subject. No portable path SHALL fall back to reading the process environment, the home directory or another process-global value. Settings SHALL resolve as before, including environment overrides.

#### Scenario: Settings arrive resolved

- **WHEN** a command or tool runs an operation that formerly read the configuration file itself
- **THEN** the entry resolves the configuration, and the operation sees the same agent, device, directories and setting values as before, environment overrides included

#### Scenario: A host resolver leaves a portable module

- **WHEN** a function that reads the environment or the configuration file moves out of a portable module into host code
- **THEN** every portable caller receives the resolved value as a required input and imports no host module

### Requirement: Missing host inputs fail safely

A portable operation called without a required host input SHALL fail before any write or effect. Owner protection, liveness probes and detached launches SHALL behave as before on every supported platform.

#### Scenario: An input is missing

- **WHEN** a caller invokes a portable operation without a required host input
- **THEN** the operation refuses before any write, and no fallback reads the process environment

#### Scenario: Owner protection is supplied

- **WHEN** a portable operation that protected a path for its owner runs after the cut
- **THEN** the supplied protection runs at the same point with the same warning behaviour, and the operation cannot run without it

### Requirement: Cycle exceptions are named and dated

Every exception SHALL name its importing file, its target, its kind, the date it was recorded and one condition that ends it from a closed list. Its kind SHALL be either the forwarding edge of a validated relocation shim whose target is a later module, or an import from the storage row to `core/machine`. Every import from the storage row to `core/machine` SHALL be an exception from the first pull request of the lane on.

#### Scenario: A new storage import of the machine module

- **WHEN** a change adds an import from a storage file to a file of `core/machine`
- **THEN** verification fails because no exception names it

#### Scenario: An end condition outside the list

- **WHEN** an exception names an end condition that is not on the closed list
- **THEN** verification fails and names the exception

### Requirement: Proposals outside the cut list are recorded

Every proposal of the cycle report that the cut list does not hold SHALL be an exception, a proposal recorded as held by a relocation shim exception, or a proposal recorded as unlisted when the permanent assertion was first written or when the shim that held it was removed. Held and unlisted proposals SHALL be recorded by level, importing file and target, the identity the cut list gives a proposal. Verification SHALL fail on a recorded held or unlisted proposal that is no longer one.

#### Scenario: A new import is held by a shim

- **WHEN** a change adds an import against the order that is a proposal only while a relocation shim exception exists
- **THEN** verification fails because no record names that held proposal

#### Scenario: A recorded pair becomes a proposal at its second level

- **WHEN** a change makes a pair recorded as held or unlisted at one level a proposal at the other level as well
- **THEN** verification fails because no record names that level

#### Scenario: A new unlisted proposal

- **WHEN** a change adds an import that becomes a proposal and the cut list does not hold it
- **THEN** verification fails and names the import

### Requirement: Cycle exceptions only shrink

Verification SHALL fail on an exception that is no longer an edge or no longer a proposal. After an exception is first recorded, the list SHALL only shrink. A relocation MAY record the forwarding edge of a shim it creates.

#### Scenario: A shim is removed

- **WHEN** the last importer of a dormant upward shim is gone and the shim is removed under R3
- **THEN** the same change removes its exception, and the proposals it held stop being held proposals

#### Scenario: A shim is removed before the owners that keep its held proposals are complete

- **WHEN** a shim is removed while closing edges of owners not yet complete keep a pair it held a proposal
- **THEN** the same change removes that pair from the held records, the cut list keeps it when it lists it, the unlisted records take it otherwise, and verification fails on it once it is no longer a proposal

#### Scenario: A storage import of the machine module is cut

- **WHEN** a later change removes a storage import of `core/machine` that an exception names
- **THEN** verification fails until that exception is removed

### Requirement: The cut list holds the storage exceptions it lists

A storage exception SHALL be an entry of the cut list unless it was recorded as unlisted when the permanent assertion was first written, so that the cut list gate, which rejects an entry its base does not hold, rejects an added one. For storage exceptions recorded as unlisted and for shim exceptions, shrinking is a review rule: verification does not compare the list with its base.

#### Scenario: An added storage exception

- **WHEN** a change adds a storage import of `core/machine` and names it as an exception without a cut list entry
- **THEN** verification fails, and adding the cut list entry makes the cut list gate fail instead

### Requirement: Cutting cycles preserves behaviour

The command line, MCP and plugin surfaces, start-up, lazy loading demand points, stored bytes and upgrades from supported releases SHALL remain compatible while cycles are cut.

#### Scenario: A lazy load is turned around

- **WHEN** a lazily loaded module stops loading its caller and receives the operation from it
- **THEN** fresh-process traces load the same modules at the same demand points, and the start-up smoke passes

#### Scenario: A compatible tree

- **WHEN** the surface, start-up, golden store and released upgrade suites run after a cut
- **THEN** they pass with the original snapshots, exclusions, golden data and upgrade expectations

### Requirement: Planned search files form no import cycle among themselves

Verification SHALL reject every strongly connected component of more than one file among the files the module catalogue assigns to `core/search`, over the import edges between those files of every kind: value, dynamic and type-only, including `import("x").T` in type position. Verification SHALL name the member files and the edges of the component that have no value kind. Verification SHALL fail when it finds fewer files or fewer edges among them than its floors.

#### Scenario: A type-only back reference closes a loop

- **WHEN** a change appends `export type {} from "./search.ts";` to `src/core/search/feedback.ts`
- **THEN** verification fails and names `src/core/search/feedback.ts` and `src/core/search/search.ts`, although no run-time cycle exists

#### Scenario: A lazy back reference returns

- **WHEN** a change adds a lazy import of `src/core/search/self-heal.ts` to `src/core/search/indexer.ts`
- **THEN** verification fails and names both files, the permanent assertion fails on a file-level proposal of a completed owner, and the cycle report shows one more unlisted proposal

#### Scenario: The input is lost

- **WHEN** the catalogue row or the graph yields fewer files or edges than the floors
- **THEN** verification fails instead of reporting no cycle

### Requirement: Search cuts keep search behaviour identical

The cuts inside `core/search` SHALL keep byte-identical the ordered path and score results over the committed benchmark corpus, the recall benchmark figures, the recorded recall-feedback event and the learned weights folded from it, the index status and upgrade decisions, and the decision whether a search starts the background build.

#### Scenario: The pinned score window

- **WHEN** the search cuts are in place
- **THEN** `tests/core/search/score-stability.test.ts` and `tests/core/search/recall-benchmark.test.ts` pass with their pinned values unchanged

#### Scenario: A recall-feedback verdict

- **WHEN** a verdict is captured for a judged result
- **THEN** the event, its contributions and the folded weights equal those of the old implementation for the same vault, query, reach and clock

### Requirement: Search cuts keep names and type-only edges

The cuts inside `core/search` SHALL keep every exported name of `src/core/search/search-config.ts` and `src/core/search/self-heal.ts`. A type-only edge inside the search cycle that lies on no cycle once the dynamic edges are cut SHALL NOT be cut.

#### Scenario: An importer of the self-heal file

- **WHEN** a file imports `openReadWithUpgrade` or `planIndexRepair` from `src/core/search/self-heal.ts`
- **THEN** the import resolves and behaves as before

#### Scenario: The type-only edges of the search cycle

- **WHEN** the three dynamic back references inside `core/search` are cut
- **THEN** the planned search files hold no cycle in any edge set, and the type-only imports of `src/core/search/pipeline/assemble.ts` and `src/core/search/pipeline/outcome.ts` are unchanged

### Requirement: Search cuts keep lazy demand points

Every lazy demand point of the search cuts SHALL stay at the same call site, as a lazy load or as a call of a host-supplied operation that loads its module lazily when first called, and SHALL load no module earlier than before. Fresh-process traces SHALL show the same modules at the same demand points, apart from the new search files that load through a re-export and the modules a lazy load no longer needs.

#### Scenario: A lazy load becomes a host-supplied operation

- **WHEN** a search file calls a host-supplied operation where it loaded a module lazily before
- **THEN** the operation loads that module only when first called, and fresh-process traces show it loaded at the same demand point as before

### Requirement: Searches receive the reindex-start input from entry code

Every search that may start the background build SHALL receive the reindex-start input as a required search option. Each portable caller of such a search SHALL forward the input from its own caller, up to the host or entry code that builds it.

#### Scenario: A portable caller runs a search

- **WHEN** a portable operation runs a search that may start the background build
- **THEN** it passes the input it received from its caller and imports no host module to build one

### Requirement: The background build receives the child configuration from host code

A search file SHALL NOT read process state or load the search index file to learn the configuration that a started reindex child resolves. It SHALL receive that resolution as a required member of the reindex-start input that host code supplies. A missing member SHALL fail before any start. There SHALL be no default that reads process state and no catch that turns the absence into a skipped step.

#### Scenario: The member is missing

- **WHEN** a search reaches the background build with an input that lacks the child resolution
- **THEN** it fails before any child starts

#### Scenario: The child resolution throws

- **WHEN** the child resolution throws
- **THEN** the search builds the index itself, as it did before the cut

#### Scenario: Own overrides change the index shape

- **WHEN** the caller's own overrides give an index shape that the child would not resolve
- **THEN** no child starts and the search builds the index itself

### Requirement: Shared entry operations stay below the entries

Core SHALL import no entry unit. MCP and OpenClaw SHALL import no other entry unit. The CLI SHALL keep the retired CLI-to-MCP pairs absent in every import form and SHALL introduce no new pair. Verification SHALL identify both endpoints even for type imports and forwarding exports.

#### Scenario: Launcher inspection

- **WHEN** installation checks inspect a working pointer and a stale pointer with supplied launcher facts
- **THEN** each returns its established finding without loading CLI code

#### Scenario: The same operation runs through either entry

- **WHEN** CLI and MCP request batch plans, changes, storage or truth with identical inputs
- **THEN** both use the shared feature operation with the original reach, refusal, paging, provenance and time bounds

#### Scenario: A retired pair returns

- **WHEN** a command imports the old tool implementation for a shared read, even as a type
- **THEN** the pair fails independently of changes to other records or the total

#### Scenario: A vault path is requested

- **WHEN** a host permits, withholds or cannot resolve a path, or the vault is absent
- **THEN** OpenClaw and MCP preserve their previous disclosure and opaque references without OpenClaw loading MCP or serving

### Requirement: Serving facts preserve lazy entry behaviour

The serving door SHALL expose lightweight shared facts by name. Transports SHALL receive construction and response operations without importing MCP assembly. Production SHALL preserve the existing demand points and routes.

#### Scenario: A probe and a transport start

- **WHEN** dispatch probes the default scope or starts stdio
- **THEN** the probe evaluates the actual selected tools without a transport or drain installation and stdio completes a handshake without HTTP
- **AND** missing operations cannot produce a successful probe or an empty substitute server

#### Scenario: Harness invocation

- **WHEN** the harness supplies CLI or MCP entry runners
- **THEN** it invokes them independently in process and disposes of each invocation's state

#### Scenario: A tool is called from the shell

- **WHEN** a shell invocation supplies a malformed argument or a valid tool request
- **THEN** argument errors precede server construction and a valid request retains CLI origin, reach, output and exit behaviour

### Requirement: Shared diagnostic facts preserve meaning

Signal descriptions, finding codes and consent vocabulary SHALL be usable independently of repair execution. Operational status SHALL retain its single delivery implementation and outputs.

#### Scenario: An issue is explained

- **WHEN** next steps, notes or installation read a code or signal
- **THEN** the description, action and exit coverage are preserved without invoking the repair driver

#### Scenario: Operational status is queried

- **WHEN** a client requests `brain_context`, `second_brain_status` or `o2b://status`
- **THEN** the original exports, reach and output remain available without a direct status import of a diagnostic implementation

#### Scenario: Inventory reads state location

- **WHEN** the inventory peeks at a fresh or switched location with pending files
- **THEN** it observes the original destination without adoption, seed, backup restoration or marker writes

#### Scenario: State layout is shared

- **WHEN** ordinary lookup and migration resolve the local and backup directories
- **THEN** both use the same four storage-owned directory names and ordinary lookup settles state without importing migration code

### Requirement: The cut is observable and durable

Verification SHALL reject a returning forbidden pair independently of the baseline, any new tolerated violation and any new cycle forbidden by the cycle policy. The CLI and MCP surfaces, start-up behaviour, stored fixtures and upgrades from supported releases SHALL remain compatible.

#### Scenario: A replacement edge hides in the totals

- **WHEN** a change removes a recorded edge and adds a different forbidden edge
- **THEN** verification rejects the added pair even when the total falls

#### Scenario: A compatible tree

- **WHEN** the production graph satisfies the cuts and the existing surface, start-up and compatibility suites run
- **THEN** they pass with the original snapshots, exclusions, golden data and upgrade expectations

### Requirement: Relocated operations preserve their callers

A former source path SHALL forward the original exports directly to the single relocated implementation until no source, test or open pull request imports it. The serving operations SHALL preserve demand loading, process ownership and results at both paths.

#### Scenario: A caller still uses the original path

- **WHEN** an existing static, dynamic or type importer uses the old path after the move
- **THEN** the same exports resolve through one recognised shim and value consumers share the same implementation and state

#### Scenario: The importers follow the move

- **WHEN** the second step rewrites the tree
- **THEN** no ordinary source or auxiliary importer still targets a moved shim and the original paths remain available to outstanding branches
- **AND** a new importer of a shim fails verification

#### Scenario: A shared connection starts

- **WHEN** the relocated listener admits a connection or refuses an unsupported launch
- **THEN** lock ownership, per-connection resolution, authentication, isolation, drain and exit behaviour match the previous layout without loading an entry from core

#### Scenario: A common interpretation moves

- **WHEN** a date-only watermark, invalid timestamp, prerelease, incomparable version or preference edit is read
- **THEN** UTC interpretation, validity, version ordering and edit history match the original result

### Requirement: The command line chooses a tool profile without MCP

The command line SHALL resolve the tool profile choice through the serving door without importing an MCP file. The profile windows SHALL remain built from the MCP tool registrations and SHALL be applied where the tool surface is evaluated. A named window that reaches capability evaluation without its expansion SHALL be refused.

#### Scenario: A profile is named

- **WHEN** `o2b mcp` names a profile, an unknown or inherited name, or explicit scope and window flags beside a profile, in its own process or on a shared connection
- **THEN** the scope, the tools served, the capability report, the refusal text and the exit code match the previous layout
- **AND** the command line has no import of `src/mcp/profiles.ts`

#### Scenario: A profile is refused

- **WHEN** `o2b mcp` refuses an unknown or inherited profile name
- **THEN** the refusal loads none of `src/mcp/profiles.ts`, the tool registrations, the tool table or the server

#### Scenario: A named window is not expanded

- **WHEN** a window that names a registered window and lists no allowed tools reaches capability evaluation
- **THEN** the evaluation fails instead of serving the full surface

### Requirement: Machine-state lookup preserves automatic settlement

Storage SHALL retain layout, automatic adoption, one-time seeding and backup restoration for every settling lookup, including direct callers. Neither layout nor settlement SHALL depend on migration orchestration through any import, forwarding path or shim. The state migration command SHALL remain separate from the storage publication primitives.

#### Scenario: A settling lookup has pending state

- **WHEN** a fresh vault gains a store or switches, or device-local state predates the store
- **THEN** the same sources are adopted in order, a newer destination survives, differing bytes are kept aside and missing legacy or backed-up files are restored under the original rules
- **AND** the returned root and marker contents match the previous layout

#### Scenario: An inventory only peeks

- **WHEN** inventory, state status or migration planning requests the location
- **THEN** the result names the same root without creating, moving, restoring or removing any file, directory or marker

#### Scenario: A publication is interrupted or contested

- **WHEN** another writer wins or a copy fails before completion
- **THEN** writer exclusion, complete publication, source retention, conflict preservation and retry follow the existing protocol and completed markers prevent resurrection after deletion

#### Scenario: Protected state is published

- **WHEN** storage publishes a protected file or directory
- **THEN** the relocated host ACL operation and original failure reporting run at the same points, including on Windows, without an ACL callback in portable layout code

### Requirement: Entry units are independent

Core SHALL import no entry. Cross-entry imports SHALL match exactly the active subset of the three literal dynamic imports from `src/cli/dispatch.ts` below. Verification SHALL reject eager use and all other import kinds. Assess removal conditions across every production route. Shared serving SHALL accept operations without loading server assembly or registering tools.

#### Scenario: Temporary CLI imports

- **WHEN** verification checks entry imports of every kind
- **THEN** core-to-entry and OpenClaw-to-MCP pairs are absent and only the following CLI-to-MCP pairs with their original Y2 records may remain
- **AND** a different importer or target, a replacement, a static import, a type import or a re-export fails even alongside a permitted import

| Target | Permitted use and removal condition |
| --- | --- |
| `src/mcp/dream-executor.ts` | A dynamic import of `DREAM_EXECUTOR_PROFILE` and `serveDreamExecutor` to check the explicit profile and run the isolated executor. Remove when the profile and live-run executor are supplied at the same flag check. |
| `src/mcp/tools.ts` | A dynamic import of `evaluateToolSurface` to probe the selected surface. Remove when the probe can run in process after vault resolution without loading a server or transport. |
| `src/mcp/server.ts` | Dynamic imports of `MCP_ASSEMBLY` through `loadMcpAssembly` for the selected transports and the shared start after its lock, and of `MCPServer` for validated tool calls. Remove when those operations are supplied at the same points, including held watch and bootstrap starts. |

#### Scenario: A temporary import outlives its use

- **WHEN** an independent in-process supplier meets a listed removal condition on every existing route at the same load point without a process or start-up change
- **THEN** the same change removes the import, its active list entry and its Y2 record

#### Scenario: Two ways to serve

- **WHEN** the command line starts a server or probes a selected tool scope
- **THEN** MCP composition supplies the same tool set, admission decisions and transport behaviour using only the permitted entry imports

#### Scenario: Launch from a wrapper

- **WHEN** a published launcher selects `mcp` or `tool-call`, including a shared server start or fallback
- **THEN** the published launchers and native forwarder preserve their existing routes to `src/cli/main.ts`, process counts, pre-start environments, arguments, streams, signals and exit status without a new entry or relay
- **AND** each shared connection resolves its own arguments under the serving process lock

#### Scenario: Direct CLI invocation

- **WHEN** `mcp` or `tool-call` runs directly through `src/cli/main.ts` or through dependency bootstrap
- **THEN** the CLI dispatches in process without a relay, preserving the caller's environment, arguments, streams, signals and exit status, and bootstrap installs missing dependencies before loading the CLI

#### Scenario: Watch process identity

- **WHEN** a watch starts through a package launcher, installed shell service or detached spawn
- **THEN** the existing CLI entry, process count and route-specific environment before Bun starts are unchanged, with no relay
- **AND** the package child owns its watch PID, the installed shell service manager and state file identify the same resident Bun process, and a single successful new detached spawn returns the live watch PID recorded in state, socket status and the start event where applicable

#### Scenario: Harness invocation

- **WHEN** the harness supplies CLI or MCP entry runners
- **THEN** it invokes them independently in process and disposes of each invocation's state

#### Scenario: A tool is called from the shell

- **WHEN** a shell invocation supplies a malformed argument or a valid tool request
- **THEN** argument errors precede server construction and a valid request retains CLI origin, reach, output and exit behaviour

#### Scenario: A type crosses the boundary

- **WHEN** an entry uses only a type from another entry or a host re-exports a command
- **THEN** verification fails and identifies both source paths

#### Scenario: OpenClaw loads host code

- **WHEN** verification traces OpenClaw run-time imports and inspects the rebuilt Node bundle
- **THEN** both exclude serving and `bun:ffi` and each rejects any additional child-process source, path or caller against its own inventory

### Requirement: Storage has no feature imports

All files assigned to storage by the module catalogue SHALL be free of imports of domain modules, including undeclared units and claimed flat-root files. Storage SHALL preserve write refusal, visibility, ordering, recovery and fold semantics for every caller.

#### Scenario: Storage imports

- **WHEN** verification checks the storage imports of domain modules under corrected ownership
- **THEN** no pair remains, and any pair, including a different importer, target or imported name, fails

#### Scenario: The temporary storage pairs have ended

- **WHEN** verification checks `store/appender.ts` and `store/partition-leave.ts` under `src/core/`
- **THEN** neither imports `repairs/requirement-gate.ts` or `board/session-paths.ts`, storage owning the requirement gate and the purge of a lost board page

#### Scenario: A feature is behind a door

- **WHEN** a storage file imports a domain door, a domain type or a forwarding file for a domain operation
- **THEN** verification rejects the dependency even if the general boundary baseline has no entry for it

#### Scenario: A batch contains a blocked record

- **WHEN** one record in a batch violates an applicable write requirement
- **THEN** the same refusal is returned and no part of the batch is appended

#### Scenario: A direct caller writes

- **WHEN** a caller invokes append without entry assembly
- **THEN** storage reads the device requirements and enforces the same exemptions and refusals before any write, with no optional bypass

#### Scenario: A freeze marker is pending

- **WHEN** a direct write encounters a freeze marker pending adoption, seeding or backup restoration
- **THEN** storage settles the location before reading the marker and refuses the write without publishing any part of the batch

#### Scenario: A host operation changes owner

- **WHEN** verification follows lock observations and protected state publication to their host implementations
- **THEN** any additional caller or observation fails and the transferred dependencies must disappear on host injection before storage declaration

#### Scenario: The topic contribution is unavailable

- **WHEN** digest construction lacks its required topic contribution
- **THEN** construction fails before publication and no partial digest is recorded

#### Scenario: A stored projection is rebuilt

- **WHEN** a store is reopened with a voided repair, topic records and restricted data
- **THEN** the folds, digest at the same cut and results visible at each reach match the previous implementation

### Requirement: Diagnostic checks are registered

Production consumers SHALL have no import of the diagnostics implementation. Only entry composition MAY bind the public check and repair operations. Shared signal facts and operational status SHALL be usable without loading either implementation. Lower modules SHALL receive findings or a narrowly scoped operation. Each pass SHALL use explicit registrations with the established membership, order, admission and failure policy.

#### Scenario: A consumer takes a shortcut

- **WHEN** a feature takes a report type from the doctor implementation or reaches a check through a re-export
- **THEN** verification fails even if the dependency has no run-time effect

#### Scenario: A feature shares a helper with a check

- **WHEN** orphan repair, page lint, stale dependency, observed use, tensions, write advice or the brief view needs a sweep read, record reader, session predicate, stance primitive, write-time advisory or finding reference projection
- **THEN** it takes that operation from a module that comes before it in the catalogue order, with the same results, and verification reports no import of the doctor implementation from it

#### Scenario: The stance table moves

- **WHEN** the stance table and its primitives leave the contradiction checks
- **THEN** the allowed list of the naming guard names their new file with the same rule, count and reason, and a naming hit in any other file still fails the guard

#### Scenario: The pass runs twice

- **WHEN** the same entry is assembled twice for different temporary stores
- **THEN** each eligible check runs once per pass in its established position and neither pass receives state or findings from the other

#### Scenario: A check fails

- **WHEN** a check marked fail-soft throws
- **THEN** subsequent checks still run and prior findings survive

#### Scenario: A structural check fails

- **WHEN** a non-fail-soft check throws
- **THEN** the error propagates and the pass does not report a clean result

#### Scenario: The vault is absent

- **WHEN** a store-only invocation has no vault
- **THEN** the store-side registrations run with the original reach and no vault-only check runs

#### Scenario: An archived tree is inspected

- **WHEN** the archived-tree pass is selected
- **THEN** store record checks, archive vault checks, store-side checks and the migration check run in that order without a log scan or semantic-health pass

#### Scenario: Repair is requested

- **WHEN** CLI or MCP requests repair
- **THEN** the bound operations preserve the visible findings, preview, consent, refusal and application effects, and a missing binding cannot yield success

#### Scenario: An operational status read follows policy

- **WHEN** `brain_context`, `second_brain_status` or `o2b://status` resolves operational status including embedding policy
- **THEN** the single delivery implementation preserves results without loading doctor, health checks or the repair driver

#### Scenario: Readiness is requested

- **WHEN** the bound lessons readiness operation examines managed files
- **THEN** only approved targets appear in the established order and a damaged ledger yields no rows

#### Scenario: A supplied finding is repaired

- **WHEN** a repair request supplies findings for preview or application
- **THEN** the operation avoids another scan and preserves identity, consent, reach, refusal and verification

#### Scenario: A private binding shares a permitted target

- **WHEN** composition imports another symbol from a permitted provider or repair target
- **THEN** verification rejects the binding even if the importer and target already form a permitted pair

### Requirement: Page files are imported only by host and entry code

No file of the task board, the pulse board or the human view SHALL import a file of the task board's HTML page or of the pulse board's page service, by any kind of import edge or by a literal alternate loader. The page operations those modules use SHALL reach them as explicit inputs built by host or entry code.

#### Scenario: A board action opens the page

- **WHEN** the board command or the board tool runs an action that publishes or opens the HTML page
- **THEN** the action calls the page operations it was given, and its answer is the answer of the earlier tree

#### Scenario: The board imports a page file again

- **WHEN** a change adds an import of the opener to a board file that is no page file
- **THEN** the seam check fails and names the importing file and the page file

#### Scenario: A lazy load of the publisher in the view

- **WHEN** a view file loads the publisher of the board page by a literal `require()` or a dynamic import
- **THEN** the seam check fails, whatever the kind of the edge

#### Scenario: A pulse writer wakes the page

- **WHEN** a pulse command changes the board while the page service runs
- **THEN** the writer pokes the wake signal through a file of the board, and the page service is woken as before

#### Scenario: A session start

- **WHEN** an automatic view pass runs at a session start
- **THEN** it receives no board page step and loads no publisher

### Requirement: Page inputs keep the output byte-identical

The session block of the pulse board SHALL read the served address through a reader it is given, with the store it opens itself, and the vault page of the pulse board SHALL read the served address and the count of outdated servers through a page host it is given. Both outputs SHALL equal those of the earlier tree, byte for byte.

#### Scenario: No page service runs

- **WHEN** the session block is built and no served address is recorded
- **THEN** the block is the block of the earlier tree without an address, and no second store is opened

#### Scenario: The reader fails

- **WHEN** the reader of the served address throws
- **THEN** the session block is empty, as when the read failed in the earlier tree

#### Scenario: An outdated server

- **WHEN** the vault page is rendered while one recorded server is outdated and its process is gone
- **THEN** the page counts it as the earlier tree did, with the probes supplied by host code

### Requirement: Files that leave the migration import nothing above their destination

The two migration files planned for storage SHALL import only kernel and storage files and each other. The owner-only copy SHALL import no host file and SHALL receive owner protection as a required operation. The device configuration file SHALL keep its three importers in the migration unit and SHALL have no importer outside it; moving it to the host row adds no direction proposal, and the three imports from the domain row are removed before the store migration module is declared.

#### Scenario: The removal marker path

- **WHEN** the removal marker is read for a store
- **THEN** the writer in storage and the reader in the rules compute the same path, one per vault
- **AND** the single file of earlier releases is read for the vault it names

#### Scenario: A copy without owner protection

- **WHEN** the owner-only copy is called without the protection operation
- **THEN** it fails before any byte is copied and never falls back to an unprotected copy

#### Scenario: The marker imports the rules file again

- **WHEN** a change restores the import of the legacy archive file of the rules in the removal marker file
- **THEN** the seam check fails and names both files

### Requirement: Preparatory cuts keep behaviour

The cuts SHALL leave unchanged the command, tool and plugin surfaces, the golden store scenario, the upgrades from every released version, the recorded reports of the migration commands with their shard and tree digests, the bytes of the board page and of the vault pages, and the model, traces and fault patches of the pulse protocol. They SHALL relocate no file and end no source file.

#### Scenario: A rollback after the cut

- **WHEN** a rollback runs on a released-store fixture
- **THEN** its report and the digests of the restored tree equal the recorded ones

#### Scenario: The pulse protocol

- **WHEN** the model checks of the pulse protocol run on the head
- **THEN** every check has its expected word and the protocol folder is byte for byte that of the base

#### Scenario: A file moved in the cut

- **WHEN** the pull request of the cuts renames a source file
- **THEN** its acceptance fails, since a relocation and a behaviour-preserving cut never share a pull request

### Requirement: The cut files can be relocated without a forbidden import

With the cuts in place, a direct relocation of the twenty-two files to their planned roots SHALL turn no existing import against the planned order, add no member to a module cycle and leave every load set equal.

#### Scenario: The trial move on the head

- **WHEN** the twenty-two files are relocated in a disposable copy and each tree is read with its own catalogue
- **THEN** the comparison of directions reports no finding and the load sets are equal

#### Scenario: The trial move on the base

- **WHEN** the same relocation is made on the tree before the cuts
- **THEN** the comparison of directions reports the imports the cuts remove and exits 1

### Requirement: Placing a file adds no closing import

When a file of a flat root gets an owner, no import SHALL newly run against the catalogue order inside a cycle of planned modules, and no planned module SHALL join a cycle. An import that would do so SHALL be removed before the owner is recorded, by handing over a required input, by lowering a fact or by splitting a file by subject. It SHALL NOT be recorded instead.

#### Scenario: A cut is taken back

- **WHEN** one removed import returns once the owners are recorded
- **THEN** the test of module cycles fails and names the importer and its target

#### Scenario: The snapshot inventory

- **WHEN** the code that lists the files of a snapshot is looked up
- **THEN** it lies in the unit of snapshots, beside the rule for transient files it reads

#### Scenario: The code of a refused destination

- **WHEN** the diagnostic code of the write binding is missing from the registry
- **THEN** loading the binding fails with the same message as before

### Requirement: A handed-over input cannot be forgotten

An input that a cut hands over SHALL be required in its type, and `undefined` SHALL be refused by the name of the input before any write. A value that was read on one branch only SHALL be handed over as a reader and read on that branch only. "No device id" SHALL be the explicit answer `null`, and an empty string SHALL be refused.

#### Scenario: A device without an id

- **WHEN** the reader answers `null` on a machine that writes to the store only
- **THEN** the record gets the name without a device tag, as before

#### Scenario: A caller that forgets the reader

- **WHEN** a signal is written, or a write session is opened, without the reader
- **THEN** the call is refused by the name of the input, with a vault or without one, and nothing is written

#### Scenario: A vault that still holds files

- **WHEN** a signal is written where records are files
- **THEN** the reader is not called

#### Scenario: An upgrade without the settings file of a new vault

- **WHEN** an upgrade is planned, or runs without a plan, and the caller left that text out
- **THEN** it is refused by the name of the input and nothing is written

### Requirement: An event trace states its visibility rule

The operation that reads event traces SHALL take the visibility rule as a required input. The command `o2b brain event-trace` SHALL state the unfiltered rule by name, and the tool SHALL state the rule of its caller. The answers of both SHALL stay as they were.

#### Scenario: The command and a hidden page

- **WHEN** the command reads a day whose event names a page an owner scope hides
- **THEN** its output has the bytes it had before the cut, the event included

#### Scenario: The tool and a hidden page

- **WHEN** the tool reads the same day for a caller who may not read that page
- **THEN** the event is left out as before, and nothing names the page

#### Scenario: A caller without a rule

- **WHEN** the operation is called without the rule
- **THEN** it is refused by the name of the input and no log is read
