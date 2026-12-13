# Proposal

## Why

Open Second Brain cannot enforce its planned module order while the launcher check loads the CLI, commands load another entry unit, storage imports the features whose records it keeps, and features load the checks that inspect them. These dependencies meet in the same status reports, repair paths and serving commands. Cutting one by passing it through another would leave the cycle in place.

## What Changes

1. Separate launcher inspection, shared serving and feature operations from entry assembly.
2. Let storage own record facts and write invariants. Supply feature decisions at the operation that needs them.
3. Assemble ordered checks explicitly. Give consumers results, narrow operations and shared facts without loading diagnostics.
4. Prove the cuts on the resolved graph and the unchanged behaviour on both entry surfaces and stored data.

## Capabilities

### New Capabilities

- `dependency-direction` covers the permitted imports and registration boundaries of composition, storage and diagnostics.

## Impact

One structural change covers F2, F3 and F5. The design identifies affected source files, shared records and generated outputs. No command, tool, protocol, dependency, persisted format or supported upgrade changes. No version bump, release heading or line under `[Unreleased]` in `CHANGELOG.md` is due because there is no user-visible change.
