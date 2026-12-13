# Spec Delta

## Purpose

Keep composition, storage and diagnostic checks independently usable as Open Second Brain changes its internal module boundaries.

## ADDED Requirements

### Requirement: Entry units are independent

No source file under core SHALL import an entry unit. No entry unit SHALL import another entry unit. This applies to all import kinds, including types, re-exports and literal dynamic imports. Shared serving code SHALL accept the required operations without loading server assembly or registering tools.

#### Scenario: Launcher inspection

- **WHEN** installation checks inspect a working pointer and a stale pointer with supplied launcher facts
- **THEN** each returns its established finding without loading CLI code

#### Scenario: Two ways to serve

- **WHEN** the command line starts a server or probes a selected tool scope
- **THEN** MCP composition supplies the same tool set, admission decisions and transport behaviour without an import between entry units

#### Scenario: Launch from a wrapper

- **WHEN** a published launcher selects `mcp` or `tool-call`, including a shared server start or fallback
- **THEN** it targets MCP assembly directly without a CLI relay, and each shared connection resolves its own arguments under the serving process lock

#### Scenario: Direct CLI invocation

- **WHEN** the CLI entry itself receives `mcp` or `tool-call`
- **THEN** it forwards the original arguments, streams, signals and exit status to the MCP entry, or invokes the supplied in-process runner in the harness

#### Scenario: A tool is called from the shell

- **WHEN** a shell invocation supplies a malformed argument or a valid tool request
- **THEN** argument errors precede server construction and a valid request retains CLI origin, reach, output and exit behaviour

#### Scenario: A type crosses the boundary

- **WHEN** an entry uses only a type from another entry or a host re-exports a command
- **THEN** verification fails and identifies both source paths

### Requirement: Storage has no feature imports

All files assigned to storage by the module catalogue SHALL be free of imports of domain modules, including undeclared units and claimed flat-root files. Storage SHALL preserve write refusal, visibility, ordering, recovery and fold semantics for every caller.

#### Scenario: A feature is behind a door

- **WHEN** a storage file imports a domain door, a domain type or a forwarding file for a domain operation
- **THEN** verification rejects the dependency even if the general boundary baseline has no entry for it

#### Scenario: A batch contains a blocked record

- **WHEN** one record in a batch violates an applicable write requirement
- **THEN** the same refusal is returned and no part of the batch is appended

#### Scenario: A direct caller writes

- **WHEN** a caller invokes append without entry assembly
- **THEN** storage reads the device requirements and enforces the same exemptions and refusals before any write, with no optional bypass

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

### Requirement: The cut is observable and durable

Verification SHALL reject a returning forbidden pair independently of the baseline, any new tolerated violation and any new cycle forbidden by the cycle policy. The CLI and MCP surfaces, start-up behaviour, stored fixtures and upgrades from supported releases SHALL remain compatible.

#### Scenario: A replacement edge hides in the totals

- **WHEN** a change removes a recorded edge and adds a different forbidden edge
- **THEN** verification rejects the added pair even when the total falls

#### Scenario: A compatible tree

- **WHEN** the production graph satisfies the cuts and the existing surface, start-up and compatibility suites run
- **THEN** they pass with the original snapshots, exclusions, golden data and upgrade expectations
