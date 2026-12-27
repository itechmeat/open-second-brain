# Proposal

## Why

One rename of a project's letters (`osb` to `o2b`) made one change of the change command per item the project ever had, 53 of them, closed and archived items included, each with a sentence for the ear; a voice consumer spoke 31 paid alerts before its queue was emptied by hand. The cause is general: the diff of two snapshots reports a change for every item whose state differs, whatever made it differ, so one record of a project or of the board (a rename, an adoption, a declared checkpoint), one time boundary (an agent's three days of silence) and one record that ends other items (a notice that replaces older ones) each became as many changes as the items they touched.

## What Changes

1. Every change has one cause and is made at the scope of that cause, once. A record that names an item makes at most one change, of that item. A record of a project or of the board makes at most one project change, taken from the project state of the two snapshots, and none per item: a rename of letters is one `letters_changed`, an adoption one `group_adopted`; a declared checkpoint, a new project, a display name and the order of the projects make none. What the cause did to the items stays in each item's recent changes and on the page.
2. A time boundary makes one change of its own scope: an agent's three days of silence in a project is one `agent_stale` project change, never one `stale` change per item, made only when time passes over the boundary of an item already live there. The board's housekeeping makes no change at all: an item leaving the board by its retention end, an archive record from another machine or a reached checkpoint is not something the owner must learn (a replay showed one document of 41 archives).
3. What is over makes no change by another's cause: an item first seen already closed or withdrawn, a renumber of a closed or withdrawn item, the notices a successor's `replaces` ended, and the archives a reached checkpoint made.
4. Nothing a voice says for what needs no action: a `letters_changed` and a `group_adopted` carry `spoken` `null` whoever made them, and so does every `renumbered` change.
5. The document gains `project_changes`, always present. The schema stays 2: the field and its three ops are additive.
6. A queue is compacted to its causes before it is sent: a queue an earlier release left with one `renamed` change per item is sent as one `letters_changed`, and an item raised in the queue and ended at its end is sent as nothing (a later reopen keeps it). Every change left out or made is named in one line of the trigger log.
7. No cap, no digest and no budget: no rule counts or collapses a step by its size.

## Capabilities

### Modified Capabilities

- `pulse-trigger`: the changes of a rebuild (the causal scope), the project changes and their fields, that an archive makes no change, what a voice says for a renumber, the compaction of a queue before it is sent, the trigger log lines.

## Impact

1. Change command document and queue: `project_changes` added (additive, schema 2). Item changes of ops `renamed`, `adopted` and `stale` are no longer made; the ops stay valid in a queue an earlier release left.
2. Snapshot (`pulse/board.json`): `projects` added, every project with its letters and its adopted 2.2.0 groups. A snapshot of an earlier release stays a usable previous snapshot; its project groups stand for the state.
3. No record kind, no stored record and no tool input changes.
4. Documentation: `docs/brain-store.md`, `src/core/store/FORMAT.md`, `CHANGELOG.md`.
5. Tests: `tests/core/pulse/causal-scope.test.ts`, `tests/core/pulse/causal-scope-queue.test.ts` (new, with the board fixture `fixtures/burst-board.ts`); the existing tests that pinned one change per item for a rename, an adoption, a stale mark, a checkpoint archive, an item first seen closed, and the renumber-then-rename pair.
