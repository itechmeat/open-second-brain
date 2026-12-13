# Spec Delta

## Purpose

Keep Open Second Brain entry units, storage and diagnostics independently usable while preserving launch behaviour, machine-state settlement, stored data and diagnostic results.

## ADDED Requirements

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
