# Brainstorm

## Problem

How can unrelated features change their registrations and fold timings independently while the same commands and tools appear in the same order?

## Related work

The module catalogue groups subjects differently from the existing MCP arrays. The contract snapshots record ordered output. Start-up smoke checks loading and assembly against the current tree. The two timing wrappers already share a fold.

## Doubts

- The children of a single command can belong to different modules. What holds their order when one owner appears several times?
- A profile can list tools in a different order from the order in which it advertises them.
- Two folds may measure almost every path in common. Even disjoint additions may occupy adjacent lines in sorted JSON.

## Approaches considered

1. Keep a central list of names. Every addition would still touch it.
2. Concatenate whole modules. This loses interleaving within `brain` and within the tool table.
3. Store positions with registrations and keep the current public entry files. The existing records can detect an incorrect reconstruction.
4. Recompute a single timing map during each merge. This requires access to old artifacts and still produces textual conflicts.
5. Keep the measurements separately. Replaying them in a defined order costs space and makes the inputs available on a fresh clone.

## Decision

Use local positions and independent run files. The two orders and their proofs are defined in `design.md` and the spec delta.

## Rejected

A custom Git merge driver needs local setup and cannot be assumed on the merge host. Replacing the snapshots would discard the independent evidence of compatibility.
