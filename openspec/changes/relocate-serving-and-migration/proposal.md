# Proposal

## Why

After `decouple-store-and-diagnostics` merges, reusable transports can leave MCP. Storage can continue settling state for direct callers while the migration command and owner protection move to their respective units.

## What Changes

- Apply the single `moves.json` plan with the repository relocation tool. Keep move and importer rewrite as two ordered steps and retain the old-path shims.
- Relocate serving mechanics and their dependencies, the state migration command, host ACL enforcement, time and version parsing and edit history.
- Verify automatic settlement, read-only peeks, owner protection, graph succession and unchanged routes. Supply the merged prerequisite for `decouple-storage-and-diagnostics`.

## Capabilities

### Modified Capabilities

- `dependency-direction` adds guarantees for compatibility through forwarding paths and automatic machine-state settlement.

## Impact

PR 2 of 3. The preparation branch preview gives 147 distinct paths across 19 destinations, 51 edited paths and 88 importer files after accounting for overlap. This exceeds the 70 to 90 target before regeneration and the remaining preparation. Repeat the count on the merged base. The R3 exception for grouping the two verified steps ends when PR 2 merges.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
