# Proposal

## Why

Once `decouple-store-and-diagnostics`, `relocate-serving-and-migration` and `decouple-storage-and-diagnostics` merge, the planned modules of Open Second Brain still form one large import cycle. While it lasts, modules cannot be declared bottom-up and the initialisation order of their members stays undefined. The tracked cut list `boundaries/cycle-cuts.jsonl` names the imports against the planned order inside that cycle. The gate only lets the list shrink and does not reject a new cycle.

## What Changes

- Cut every closing edge: an import against the planned order whose target module reaches the importing module through imports that follow the order. Each cut moves a shared fact down, hands a result or an operation named for its subject to the lower module, splits the configuration as the catalogue plans or passes a lazily loaded operation back to its caller. The other listed entries leave the list on their own once the cycles they belonged to end.
- Land the work in six cut pull requests grouped by importing module in catalogue order, then one mechanical pull request that removes the two dormant relocation shims whose forwarding edges point up the order.
- Add a permanent assertion that rejects any cycle edge outside its named, dated exceptions. Each pull request adds its modules to the assertion.
- Keep the imports from the storage row to `core/machine` as named exceptions. The store door's follow-up, the separate move of the command bridge and the host lock and owner-protection injection end them. No whole-file relocation, catalogue reordering or new baseline allowance.

## Capabilities

### Modified Capabilities

- `dependency-direction` adds that planned modules form no import cycle beyond named exceptions, that cuts keep the planned direction, and that portable code receives its host inputs explicitly.

## Impact

This change lands after the three decoupling changes and runs beside `store-door`. On the projected starting tree the lane holds 445 closing edges in 245 importing files. These are 428 module edges and 17 file-level entries. Another 40 storage-to-machine edges in 34 files become named exceptions. The split gives six pull requests of an estimated 55 to 90 changed files each, plus a mechanical pull request of under 15 files. Design Decision 4 holds the split and the acceptance of each pull request.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
