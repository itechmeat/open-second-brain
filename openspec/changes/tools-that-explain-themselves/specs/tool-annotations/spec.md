# Spec Delta: tool-annotations

## Purpose

What the tool list tells a host about each tool before it is called: whether it only reads, whether it can replace or delete, and whether it can start a program outside the product.

## ADDED Requirements

### Requirement: A read-only mark is true

Every tool in the `tools/list` of the server a client connects to SHALL carry `annotations.readOnlyHint`, and it SHALL be `true` exactly when the tool's declared kind is `read`. A tool of that kind changes no content of the brain. The product's own records of a call, its daily upkeep, and a record the caller asks for in the call are not counted.

#### Scenario: A tool that only reads

- **WHEN** a client lists the tools
- **THEN** `brain_query` has `readOnlyHint: true` and no `destructiveHint`

#### Scenario: A search that stores what was opened

- **WHEN** a client lists the tools
- **THEN** `brain_search` has `readOnlyHint: false` and `destructiveHint: false`

### Requirement: A writing tool says whether it replaces or deletes

Every tool of kind `write` SHALL carry `annotations.destructiveHint`. It SHALL be `true` when any form of the tool can delete or replace content that the product does not keep readable. A view, an index, a cache or a snapshot of the same day that the product derives itself is no such content. A writing tool that does not state this SHALL fail the tests by name.

#### Scenario: A tool that deletes

- **WHEN** a client lists the tools
- **THEN** `brain_delete_by_source` and `brain_note_lifecycle` have `destructiveHint: true`

#### Scenario: A tool that only adds

- **WHEN** a client lists the tools
- **THEN** `brain_note` has `destructiveHint: false`

#### Scenario: One harmful form among harmless ones

- **WHEN** a tool can list, add and remove
- **THEN** it has `destructiveHint: true`

### Requirement: The open world is named

Every tool SHALL carry `annotations.openWorldHint`. It SHALL be `true` exactly for a tool that can start a program outside the product, reading ones included. A process of the product itself, an endpoint the owner configured, and a tool of the system that packs, protects or watches the files of the product SHALL not count.

#### Scenario: The secrets tool

- **WHEN** a client lists the tools
- **THEN** `brain_secrets` has `openWorldHint: true` and `brain_search` has `openWorldHint: false`

#### Scenario: A dream that starts the agent of the owner

- **WHEN** a client lists the tools
- **THEN** `brain_dream` has `openWorldHint: true`

### Requirement: Marks change no right

The marks SHALL be the same for every caller and every tool profile that lists the tool, and no check of rights SHALL read them.

#### Scenario: A token that may only read

- **WHEN** a client with such a token lists the tools and calls one marked as writing
- **THEN** the marks are those every client gets, and the call is refused or served by the rules of the token as before
