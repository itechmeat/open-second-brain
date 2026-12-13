# Proposal

## Why

After `decouple-store-and-diagnostics` merges, reusable transports can leave MCP. Storage can continue settling state for direct callers while the migration command and owner protection move to their respective units.

## What Changes

- Apply the single `moves.json` plan with the repository relocation tool. Keep move and importer rewrite as two ordered steps and retain the old-path shims.
- Relocate serving mechanics and their dependencies, the state migration command, host ACL enforcement, time and version parsing and edit history.
- Cut the `cli/dispatch.ts` to `mcp/profiles.ts` pair: the command line chooses the tool profile below the entry units and the windows built from the tool registrations stay in MCP. `src/mcp/profiles.ts` does not move.
- Verify automatic settlement, read-only peeks, owner protection, graph succession and unchanged routes. Supply the merged prerequisite for `decouple-storage-and-diagnostics`.

## Capabilities

### Modified Capabilities

- `dependency-direction` adds guarantees for compatibility through forwarding paths and automatic machine-state settlement.

## Impact

PR 2 of 3. A read-only plan check on the preparation branch, after it took in the per-module registrations, gives 133 distinct paths across 18 destinations, 50 edited paths and 75 importer files after accounting for overlap. The profile cut adds five paths, 138 in all before regeneration. This exceeds the 70 to 90 target. Repeat the count on the merged base. The R3 exception for grouping the two verified steps and the R1 exception for the profile cut end when PR 2 merges.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
