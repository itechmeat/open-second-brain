# Brainstorm

## Problem

Which unit above the kernel can become the first declared feature module, and what must the first declaration fix so that later modules can repeat it step by step? The module must keep every command, tool and stored byte as it is.

## Related work

The four kernel modules were declared with their doors and the first baseline. Commands and tools are registered by owning module. The catalogue plans `core/brain/sessions` as a host module fed by this unit, two other units and six flat-root groups, and it already holds the ceiling of 38 modules below composition. The cycle cut list names the imports of `core/board`, `core/delivery` and `core/machine` into the unit as edges to remove.

## Doubts

- A door re-exports whole files, so a light importer that moves to it can load the whole import pipeline.
- A move to the door can rewrite a listed cycle cut instead of removing an edge.
- An exception condition that names a declared owner can never come true.
- A promise test that may use only the door cannot reach a file whose path the door keeps private.
- A pilot that declares without claiming leaves the claim step of the template untried.

## Approaches considered

1. Claim all 55 files of the planned row, then declare. A relocation of size L, mixed with behaviour changes that R1 keeps apart.
2. Split the formats into a portable module first. The cleanest dependencies, but it needs a 39th module below composition and the move of `src/core/board/regular-file.ts` into the kernel.
3. Declare the unit in place with its imports as listed exceptions, move only the importers that meet a stated rule, and record the rest with the way each ends.

## Decision

Choose the third approach. It needs no relocation and no catalogue decision, every figure can be measured on the base, and the rule for importers carries over to later modules. The claim of the module's own flat-root files follows as a relocation pull request of its own. The details are in `design.md`.

## Rejected

Measuring load by counts alone would hide a file swapped for another. Moving test files to the door would rewrite recorded edges merely to conform (D5).
