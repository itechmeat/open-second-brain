# Proposal

## Why

Once `relocate-serving-and-migration` merges, Open Second Brain can finish separating entry assembly, storage decisions and diagnostic providers. Direct callers must keep their write protections and every eligible check must still run in order.

## What Changes

- Finish the serving door and enforce the exact temporary dispatch list across all production routes.
- Remove storage imports of domain operations, preserve automatic settlement in storage, bound lock and ACL access, require write enforcement and topic contributions, and assemble status above storage.
- Supply ordered diagnostic passes, readiness and repair explicitly. Verify both ownership mappings, unchanged public surfaces, stored data and upgrades.

## Capabilities

### Modified Capabilities

- `dependency-direction` adds the final entry, storage and diagnostic contracts to the earlier guarantees.

## Impact

PR 3 of 3. Estimate 110 to 145 changed files. The checkpoint assigns 68 original pairs across 86 distinct endpoints to this change, including conditional bindings. Some endpoints stay unchanged. Direct callers, entry bindings, tests and generated records bring the estimate above the 70 to 90 target. Remeasure on the merged relocation base.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
