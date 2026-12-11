# Tasks: pulse-causal-scope

## 1. Tests first

- [x] 1.1 A board of one hundred items in several projects, open, answered, closed, withdrawn and archived, as fixture records (`tests/core/pulse/fixtures/burst-board.ts`).
- [x] 1.2 Every record kind the board folds, and the two shared settings it applies, appended alone: at most one change each; the list of kinds is the product's own (`tests/core/pulse/causal-scope.test.ts`).
- [x] 1.3 The exact changes of each project-level record, of a stale tick, and of a rename over 0, 1 and 100 items with either authority.
- [x] 1.4 A sync step with items already over and live asks; a queue an earlier release left with 53 `renamed` changes; an item raised and withdrawn before sending; the page and the history after a rename (`tests/core/pulse/causal-scope-queue.test.ts`).

## 2. Code

- [x] 2.1 The fold names the record that set each project's letters and each adoption, and whether a checkpoint archived an item.
- [x] 2.2 The snapshot holds `projects`.
- [x] 2.3 The diff makes item changes at the item's scope only, project changes from project state, and counts what it left out.
- [x] 2.4 The queue and the document carry `project_changes`; the dispatcher compacts a queue before it sends it; the trigger log names every suppression.

## 3. Documentation

- [x] 3.1 `docs/brain-store.md`, `src/core/store/FORMAT.md`, `CHANGELOG.md`.
