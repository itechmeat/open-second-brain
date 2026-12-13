# Brainstorm

## Problem

How can independent domains change their registrations and fold timings while preserving the existing command and tool surfaces?

## Related work

The module catalogue groups subjects differently from existing command namespaces and MCP definition arrays. The surface snapshots record ordered output. The start-up smoke test checks loading and assembly against an independent inventory of the current tree. Both timing wrappers already share a fold script.

## Doubts

- A command namespace can contain children from several owners. One owner can occur several times in the same sequence.
- A profile can list tools in a different order from their table order.
- Two timing folds can measure almost every test in common. Even disjoint additions can occupy adjacent lines in a sorted map.

## Approaches considered

1. Keep a central list of names. Each addition would still edit the shared list.
2. Concatenate whole modules. This loses interleaving within command namespaces and the tool table.
3. Store positions with registrations. The original order can be reconstructed independently of import order.
4. Recompute the timing maps during each merge. This still requires coordinated edits and access to earlier measurements.
5. Store measurements separately and replay them in a defined order. This costs space and keeps every input available from the repository.

## Decision

Use local positions and independent run files. The ownership cut and composition rules are in `design.md`.

## Rejected

A custom Git merge driver requires configuration on every merge host. Regenerating the surface snapshots would discard independent evidence of compatibility.
