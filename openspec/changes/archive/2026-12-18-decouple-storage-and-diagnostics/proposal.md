# Proposal

## Why

Once `relocate-serving-and-migration` merges, Open Second Brain can finish separating entry assembly, storage decisions and diagnostic providers. Direct callers must keep their write protections and every eligible check must still run in order.

## What Changes

- Finish the serving door and enforce the exact temporary dispatch list across all production routes.
- Remove storage imports of domain operations, preserve automatic settlement in storage, bound lock and ACL access, require write enforcement and topic contributions, and assemble status above storage.
- Supply ordered diagnostic passes, readiness and repair explicitly. Verify both ownership mappings, unchanged public surfaces, stored data and upgrades.
- Cut the seven rows the first change handed over: lower the doctor sweep reads, record readers and orphan predicates, relocate the stance table with its primitives, move the write-time advisory and the finding reference projection, and correct the owner of the lexical near-duplicate scorer.
- Deliver the work as three pull requests of this one change, in a fixed order, each with its own tasks and acceptance. The last one archives the change.

## Capabilities

### Modified Capabilities

- `dependency-direction` adds the final entry, storage and diagnostic contracts to the earlier guarantees.
- `kernel-doors` adds the sweep reads and the uncertainty stream to the public inventory of `core/integrity`.

## Impact

PR 3 of 3, delivered as three pull requests in this order: Part 1, shared doctor helpers and registered diagnostics; Part 2, entry and host; Part 3, storage operations, which archives the change. The earlier estimate of 170 to 215 changed files does not survive a recount on `main`. By the import graph and the test imports alone, the seven handed-over rows reach 77 paths and the liveness split 52. Design Decision 7 estimates about 110 to 125, 90 to 110 and 75 to 110 changed files for the three parts, above the 70 to 90 target on average, and each part measures its scope again at its start. The checkpoint assigned 68 original pairs across 86 distinct endpoints to this change, including conditional bindings. With the seven handed-over rows it holds 75 pairs across 95 distinct endpoints. Some endpoints stay unchanged. Direct callers, entry bindings, tests and generated records bring each part above the bare pair count.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
