# Proposal

## Why

Once `decouple-store-and-diagnostics`, `relocate-serving-and-migration` and `decouple-storage-and-diagnostics` merge, the planned modules of Open Second Brain still form one large import cycle. While it lasts, modules cannot be declared bottom-up and the initialisation order of their members stays undefined. The tracked cut list `boundaries/cycle-cuts.jsonl` names the imports against the planned order inside that cycle. The gate only lets the list shrink and does not reject a new cycle.

## What Changes

- Cut every closing edge: an import against the planned order whose target module reaches the importing module through imports that follow the order. Each cut moves a shared fact down, hands a result or an operation named for its subject to the lower module, splits the configuration as the catalogue plans or passes a lazily loaded operation back to its caller. Where two imports against the order close a cycle together while neither is closing, cut the upward imports of the cycle's lowest module. The other listed entries leave the list on their own once the cycles they belonged to end.
- Land the work in six cut groups by importing module in catalogue order, each as one or more pull requests near 70 to 90 changed files with their own acceptance. Then one mechanical pull request removes the two dormant relocation shims whose forwarding edges point up the order.
- Add a permanent assertion that rejects any cycle edge outside its named, dated exceptions. It pins the catalogue order and records the proposals that shims hold or that the cut list does not hold. Each pull request adds its completed modules to the assertion.
- Keep the imports from the storage row to `core/machine` as named exceptions, recorded in the first pull request. The store door's follow-up and its inventory owners, the separate move of the command bridge and the host lock and owner-protection injection end them. No whole-file relocation, catalogue reordering or new baseline allowance.

## Capabilities

### Modified Capabilities

- `dependency-direction` adds that planned modules form no import cycle beyond named exceptions, that cuts keep the planned direction, and that portable code receives its host inputs explicitly.

## Impact

This change lands after the three decoupling changes and after `store-door`, because the first group edits two storage files that the store door rewrites. On the projected starting tree, the lane holds 445 closing entries in 243 distinct importing files: 428 module entries and 17 file-level entries. One edge is an entry at both levels. Another 40 storage-to-machine edges in 34 files become named exceptions. The projection leaves out up to 4 lock-probe edges that the third change adds. The projection is indicative only, and each pull request measures its own start. At the assumed ratio of changed to importing files, the six groups need six or seven pull requests. At the one measured ratio they need about thirteen. Either way the mechanical pull request has under 15 files. Design Decision 4 holds the groups, the rule that cuts them into pull requests and the acceptance of each.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
