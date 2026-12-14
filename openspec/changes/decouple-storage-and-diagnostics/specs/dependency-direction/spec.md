# Spec Delta

## ADDED Requirements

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

All files assigned to storage by the module catalogue SHALL be free of imports of domain modules, including undeclared units and claimed flat-root files, except the two temporary pairs listed below, each only until its end condition holds. Storage SHALL preserve write refusal, visibility, ordering, recovery and fold semantics for every caller.

#### Scenario: Temporary storage imports

- **WHEN** verification checks the storage imports of domain modules under corrected ownership
- **THEN** only the following pairs may remain, each exactly as listed
- **AND** any other pair, including a different importer, target or imported name, fails

| Pair relative to `src/core/` | End condition | Removed by |
| --- | --- | --- |
| `store/appender.ts` to `repairs/requirement-gate.ts`, for the mandatory batch check of append | The kernel text door admits the version comparison and its parser, so storage can own the requirements reader and the refusal | `kernel-door-sweep` |
| `store/partition-leave.ts` to `board/session-paths.ts`, for the purge of a lost board page | The cycle between the board and the dream is cut, so the dream owner gate can take the board's cleanup from the board | `cut-remaining-cycles` |

#### Scenario: A temporary storage import outlives its condition

- **WHEN** the end condition of a listed pair holds
- **THEN** the same change removes the import, its list entry and its cycle cut line, and a listed pair that is gone while its entry remains fails verification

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
