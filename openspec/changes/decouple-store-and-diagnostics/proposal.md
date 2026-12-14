# Proposal

## Why

The installation check loaded the command line and several entries loaded each other for facts and feature reads. Open Second Brain needs to keep those dependencies out while the transports and the state resolver still occupy their original paths.

## What Changes

- Keep the launcher inspection, shared feature operations, vault-path disclosure and lightweight serving host unit already on this branch.
- Prepare transport injection at the old paths. Separate reusable diagnostic facts and the read-only location used by state inventory. Give storage the four migration directory names and preserve automatic settlement there. Preserve operational status under delivery.
- Protect the removed pairs and inventory the remaining work for `relocate-serving-and-migration` and then `decouple-storage-and-diagnostics`. No whole-file moves, migration implementation or final storage and provider gate here.

## Capabilities

### New Capabilities

- `dependency-direction` establishes the first entry restrictions and compatibility guarantees.

## Impact

PR 1 of 3. Estimate 175 to 205 changed files. The branch already differs from its base in 142 files, including 77 source and 47 test files. The inventory assigns 21 diagnostic pairs across 27 distinct diagnostic endpoints and two separate state layout pairs to this change. Transport preparation, the inventory lookup and tests bring the estimate above the 70 to 90 target. Count each path once and exclude the two later changes from the implementation diff.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
