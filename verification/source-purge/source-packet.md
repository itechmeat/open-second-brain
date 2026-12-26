# Source packet of the folder forget

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
folder forget model of Open Second Brain. The invariant of `invariants.md` is
written from the clauses quoted here and from the public types named at the end,
never from the implementation or its tests.

All clauses are of the document
`openspec/changes/restore-and-forget-folders/specs/source-purge/spec.md`.

## S1. Two steps

Requirement "A folder is forgotten in two steps".

> The preview SHALL write nothing and SHALL give the counts for each kind, what stays and why, its count, and a hash of the plan. The confirmation SHALL need that hash, trace again and refuse when the plan is another one.

## S2. A write in between

The same requirement, scenario "A write in between".

> WHEN a signal that cites the folder arrives after the preview THEN the confirmation is refused, nothing is removed, and a new preview lists the signal

## S3. Another set of the same size

The same requirement, scenario "Another set of the same size".

> WHEN one entry left and another came THEN the confirmation is refused

## S4. A source taken in again

The same requirement, scenario "A source taken in again".

> WHEN a file of the folder is taken in again after the preview THEN the confirmation is refused

## S5. A crash

The same requirement, scenario "A crash".

> WHEN the process dies while it removes THEN each entry is either whole or removed, and the next preview holds exactly the rest

## S6. The order of the write

Requirement "A forget is one write".

> A confirmed forget SHALL append its removals together, first the archived texts no other page cites, then the signals and pages, then the rules whose signals went, with one append for each partition in each step, and SHALL then read back what is left.

## Public types

`SourceCleanupPlan` (`derived` is what goes, `deleted` what went, `failed` what
did not), its `FolderPurge` (the hash of the plan and what is still found after
the write), `DeleteBySourceOptions` (`scope`, `confirm`, `expectHash`) and
`SourceFolderError`, with which another set is refused, all of
`src/core/sources/source-cleanup.ts`.

## Open questions

None is modelled. What the sentence leaves out is listed in `decisions.md`,
"Outside the model".
