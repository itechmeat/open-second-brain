# Brainstorm

## Problem

Name the imports that have to go for the cycles to end, as a list that is exact, that many pull requests can shorten in parallel, and that the gate can hold to the tree. A list computed by a search over the graph changes when anything in the graph changes; this one must not.

## Related work

1. `fileCycles(graph, set)` and `unitCycles(graph, set, options)` return the cycles as maximal strongly connected components over the three edge sets `all`, `runTime` and `value`. The report prints their sizes.
2. The change that added the graph fixed what a cut list must satisfy: an entry names one resolved file edge and the edge set it belongs to, never a component number or a position; the list is sorted by edge set and paths; adding an unrelated cycle leaves every existing entry byte for byte the same.
3. `docs/module-catalogue.json` gives every planned module a place in one order in which a module may depend only on modules before it, and says which units and which flat-root files feed each module.
4. The gate of `boundaries-gate` gives the update, the base, the successor relation and the record of recording moments.

## Doubts

1. Which edges of a cycle to propose. A smallest set of edges that breaks a cycle is expensive to find, is not unique, and changes as a whole when one edge elsewhere changes.
2. Units are not the level at which the plan speaks. The catalogue feeds one module from several units and from groups of flat-root files, and cycles among units of one planned module do not need cutting.
3. Flat-root files that no group claims have no planned module and so no direction.
4. The file cycles at run time: no cycle exists over value edges alone today, so every run-time file cycle is closed by dynamic imports without a value kind.
5. Whether a new import inside a cycle should fail the gate. The conventions bind undeclared code by a fixed list of rules, and cycles are not among them.
6. Whether an entry stays listed when its edge still exists but the cycle around it is gone.

## Approaches considered

1. **A minimum feedback arc set per component.** Rejected for doubt 1.
2. **Unit level, without the catalogue.** No direction is known, so nothing can be proposed but a search result. Rejected.
3. **Planned-module level with the catalogue order.** An edge is proposed when it lies inside a cycle of planned modules and runs against the planned order. Cutting every such edge leaves the planned modules acyclic, and whether an edge is proposed depends only on its two ends, the catalogue and the membership of their modules in one cycle. Chosen.
4. **File level, run-time cycles: the dynamic edges without a value kind.** With no value cycle inside, removing them ends the cycle. Decided per edge. Chosen.
5. **A list that mirrors the proposals at all times.** It would grow when a new import appears, and a list that grows is no scope. Rejected: the list is made once and only shrinks; proposals that are not listed are counted in the report.
6. **Keeping an entry while its edge exists.** Rejected for doubt 6: the list would never reach zero for imports that are harmless once the cycle is gone. An entry is valid while it is a proposal.

## Decision

The form `--cycles` prints members and proposals. The cut list is the proposals at the moment it is first made, at two levels: `module`, edges against the planned order inside a cycle of planned modules, and `file`, dynamic edges without a value kind inside a run-time file cycle. Each entry carries the narrowest edge set its edge belongs to. The gate fails on an entry that is no longer a proposal and, with a base, on a removed recording line or an added entry without a predecessor; a new proposal is reported and never gated.

## Rejected

1. A searched minimum cut: unstable and not unique.
2. Proposals at unit level: the units carry no direction.
3. A gate on new imports inside a cycle: not a rule of the conventions.
4. A second recording when the catalogue changes: the list would stop being a scope that only shrinks.
5. A line in `CHANGELOG.md`: nothing a user can observe changes.
