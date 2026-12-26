# Source packet of the late answer

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
late answer model of Open Second Brain. Every invariant of `invariants.md` is
written from the clauses quoted here and from the public types named at the end,
never from the implementation or its tests.

## S1. An accepted answer is applied only to its own input

Document: `openspec/changes/repairs-lose-nothing/specs/dream-late-answers/spec.md`,
requirement "An accepted answer is applied only to its own input".

> Right before an accepted answer is written, its input SHALL be read again. When a source is gone from it, the item SHALL be closed and a waiting one over the present input left. An input of which nothing is left SHALL cancel the item. An input that cannot be read in full SHALL leave the item for the next pass. None of the three SHALL write a note.

## S2. A source that became private

Document: the same requirement, scenario "A source became private".

> WHEN a source becomes private after the answer was accepted THEN the note is written as private, also when an earlier pass had written it as shared and stopped before its record.

## S3. A crash after the note

Document: the same requirement, scenario "A crash after the note".

> WHEN the pass dies after the note and before its record, and the source is unchanged THEN the next pass leaves one note and one record.

## S4. When an accepted answer is applied

Document: `docs/dream.md`, "Drafts".

> `auto` (default): the next pass applies it. A rollup summary is written to its note under `Brain/rollups/` with `written_by`, `written_by_model` and `written_by_item` in the frontmatter.

## S5. The limit of the read

Document: `openspec/changes/repairs-lose-nothing/design.md`, "Decision 3. A late answer meets its source again".

> A removal does not take the lock of the queue. One that lands between the recheck and the write of the note, milliseconds apart, is not seen, and neither is one on another machine that has not arrived.

## Public types

`DreamWorkStateName` and `DreamWorkItem` (an item is waiting, leased, accepted,
awaiting review, finished, parked or closed, of which the model keeps waiting,
accepted, finished and closed; `applied` and `closed` are the records that end it;
`partition` is `shared` or `private`), `DreamWorkInput` (the input as the store
holds it now, `null` when nothing is left of it, `unavailable` when it cannot be
read in full, `partition` when it is more private) and `DreamQueuePass` (what one
pass did), all of the door of `core/dream`.

## Open questions

None is modelled. What the sentences leave out is listed in `decisions.md`,
"Outside the model".
