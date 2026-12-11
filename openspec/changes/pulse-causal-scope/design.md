# Design

## Decisions

### D1. The invariant: one cause, one change, at the cause's own scope

A change of the change command has exactly one cause: a record, by its id, or a time boundary. It is made at the scope of that cause and at most once. A record that names an item (`pulse-raise`, `pulse-transition`, `pulse-move`, `pulse-renumber`, `pulse-archive-2`, and the 2.2.0 kinds that name an item) makes at most one change of that item. A record of a project or of the board (`pulse-rename`, `pulse-adopt`, `pulse-project`, `pulse-checkpoint-declared`, the 2.2.0 `pulse-checkpoint`, the settings `pulse.project_names` and `pulse.project_order`) makes at most one project change, or none. Work lines keep their one line change per session block. The test of the invariant enumerates the record kinds from the product's own lists, so a kind added later fails it until it is classified.

### D2. Project changes come from project state, never from items

The snapshot holds `projects`: every project of the fold, empty ones included, with its letters and the 2.2.0 groups bound to it. `letters_changed` and `group_adopted` are the difference of that state between two snapshots, with the record the fold names as the last one that set it. Grouping the items' changes by record id is not used: a project with no item would make none, an item whose ten recent changes rotated would lose it, and a deduplication after the expansion would keep an arbitrary item's change, with its summary spoken. A snapshot of an earlier release holds no `projects`: its project groups stand for the letters, and a 2.2.0 group it still showed under its old label stands for an adoption not yet made.

### D3. Derived effects stay in the item's history

The fold keeps writing `renamed`, `adopted` and the replacement's `withdrawn` entries into each item's recent changes; the page and the reply resolver keep reading them (former letters stay spellings of the item). The diff never reports them as changes of the item: an item whose letters alone changed, or which an adoption carried, makes none, while an edit made in the same step is still reported.

### D4. What is over

An item first seen closed or withdrawn makes no change. A renumber of a closed or withdrawn item makes none. A notice withdrawn by its successor's `replaces` makes none: the successor's own change tells of it. An item archived by a reached checkpoint makes none: the fold marks such an archive (the declaration itself, or an archive record whose `reason` is `checkpoint`). Every archive is silent: it takes off an item already over.

### D5. Time boundaries

Every open item an agent raised in a group turns stale at one instant, three days after the agent's last board record there. The cause is the agent's silence in the group, and it is told once: one `agent_stale` per agent and group in which at least one open item, matched by its immutable id, was not stale in the previous snapshot and its boundary passed after that snapshot was built, silent, with `at` the earliest stale instant. A boundary is a time boundary: items already stale that only changed group (an adoption, a move) make none, and an item a record made stale at once (a reopen, a move into a group its agent went silent in, an old raise a sync brings) is told by that record's change alone. Matching by group and agent, as first built, counted an adoption of a group with three silent agents as three new silences (found in review). A retention end stays one silent `archived` change of its item: each item's retention is its own.

### D6. Silence

`letters_changed` and `group_adopted` carry `spoken` `null`, whoever made them (the owner's decision on this change: the system knows the letters changed and does not try to notify of it again). A `renumbered` change carries `spoken` `null`: the board's own repair of a collision.

### D7. The contract stays schema 2

`project_changes` is added to the document and to the queue; a queue without it is read with an empty list. A strict consumer is given the field list before release.

### D8. Compaction of a queue before it is sent

The dispatcher compacts the queue it takes by the same rules: an earlier release's `renamed`, `adopted` and `stale` changes become one project change per record (or per agent's silence); a `withdrawn` change that shares its record with another item's change and a `renumbered` change of an item over are left out; an `archived` and a `renumbered` change lose their spoken sentence; an item with a `raised` change whose last change in the queue leaves it closed, withdrawn or archived is over before sending and none of its changes goes; it goes by the item's last state, so an item a later reopen brought back keeps every change, the reopen that carries the ask included (the first build dropped it once any close followed the raise; found in review). A queue left with nothing sends nothing.

### D9. Every suppression is logged

A rebuild that left a change out writes one line in `pulse/trigger.log` with the count per reason; the dispatcher writes one line for each compaction. No line is written on a machine without a command.

### D10. No limiter

No cap, digest or budget is built. Where many genuine item records arrive together (a sync of two machines' logs), each keeps its change; the only rules that apply there are D4 and the compaction of an item raised and ended before sending.

One item, two records in one step (a sync, or a write and the renumber the board owes after it) still make one change of the item. It is chosen by rank: an end of the item in the step wins outright (no ask stands on an item that is over); otherwise the first of `reopened`, `answered`, `edited`, `moved`, `renumbered` whose record of this step is spoken, else the first that holds. A silent op (a renumber, the owner's move, the owner's own reopen or answer) so never hides an agent's words; the change carries the spoken record's op, id and words with the token the item holds now and the one it held before. The first build ranked the renumber and the move above the edit, so a renumber in the same step silenced an edit (found in review). An item first seen is told by its own words, never by a move. The table is in `snapshot.ts` (`itemOps`) and `docs/brain-store.md`.
