# Tasks: pulse-causal-scope

## 1. Tests first

- [x] 1.1 A board of one hundred items in several projects, open, answered, closed, withdrawn and archived, as fixture records (`tests/core/pulse/fixtures/burst-board.ts`).
- [x] 1.2 Every record kind the board folds, and the two shared settings it applies, appended alone: at most one change each; the list of kinds is the product's own (`tests/core/pulse/causal-scope.test.ts`).
- [x] 1.3 The exact changes of each project-level record, of a stale tick, and of a rename over 0, 1 and 100 items with either authority.
- [x] 1.4 A sync step with items already over and live asks; a queue an earlier release left with 53 `renamed` changes; an item raised and withdrawn before sending; the page and the history after a rename (`tests/core/pulse/causal-scope-queue.test.ts`).

- [x] 1.6 Second review: the stale boundary between the previous snapshot's `built_at` and now for a reopen, a move, an old raise and a late raise of a told silence, and time alone (`tests/core/pulse/stale-boundary.test.ts`); every stale case asserts its item's state; both orders of every pair, the same op twice and a round the step closed; moves, renumbers and a return from the archive in the queue property; an archive makes no change on every path.

- [x] 1.7 Third review (`tests/core/pulse/causal-scope-edges.test.ts`): a notice replaced while its raise waits in the queue, and its reopen before sending; an edit whose only act is a replacement, told once; an empty project's first rename after an upgrade, with the unchanged upgrade, a rename already shown and a new project; an adoption a sync moves to another project; a boundary that passed while the item was closed, and a live item of the same agent beside it; a first sight after ten moves; an old queue's rename row of an ended item and its silences of items that left the board. The two 2.2.0 cases of the single-record property run on claims the baseline holds and assert the item appears or its number changes; the owner's end after an agent's relayed answer, close or withdrawal joins the pairs.

- [x] 1.5 After review: a queue's coalescing by each item's last state, pinned on the named sequences and as a property over random lifecycles (`tests/core/pulse/queue-lifecycle.test.ts`); every pair of a silent op with a spoken one in one step (`tests/core/pulse/op-precedence.test.ts`); the single-record property on a board with a past (stale items, an adopted group), with an adoption and a move of stale items, a reopen that makes an item stale, and an old raise a sync brings.

## 2. Code

- [x] 2.1 The fold names the record that set each project's letters and each adoption, and whether a checkpoint archived an item.
- [x] 2.2 The snapshot holds `projects`.
- [x] 2.3 The diff makes item changes at the item's scope only, project changes from project state, and counts what it left out.
- [x] 2.4 The queue and the document carry `project_changes`; the dispatcher compacts a queue before it sends it; the trigger log names every suppression.

- [x] 2.5 After review: the queue goes by each item's last state; one change per item per step chosen by the rank table, a spoken record over a silent one; a first sight never told by a move; an `agent_stale` only for a boundary that passed in the step, by item id.

- [x] 2.6 Second review: an `agent_stale` only when time passed over the boundary of an item already live, not stale and in the project, never twice for one silence; the op chosen from the item's live round, every record of an op counted; the board's housekeeping makes no change, and a queue's `archived` changes are left out.

- [x] 2.7 Third review: the queue leaves out an item raised in it that a successor ended; a replacement made by an edit is that edit's change; the fold keeps each project's first clock and its renames, and each item's newest change that is no placement; an adoption told again when a sync moves it; an `agent_stale` only for an item live at its boundary; an old queue's project causes taken before its ended items' rows are dropped, and its silences named from the board's records.

## 3. Documentation

- [x] 3.1 `docs/brain-store.md`, `src/core/store/FORMAT.md`, `CHANGELOG.md`.
