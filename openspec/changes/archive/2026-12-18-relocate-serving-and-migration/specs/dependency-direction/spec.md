# Spec Delta

## ADDED Requirements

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
