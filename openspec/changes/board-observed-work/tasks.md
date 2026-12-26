# Tasks

The model of slice 4 comes before its code. Slices 1, 2 and 3 can be built side by side. 4 needs all three. 5 needs 4.

## 1. The rule in the table (side by side with 2 and 3)

- [x] 1.1 Test first: the permission tests under `tests/core/board/`: every transition for the new rule, allowed and refused, own card and foreign card, each record kind of the rule well-formed, after a move by a person and by an agent, after an undo.
- [x] 1.2 Test first: the present release's refusal of an unknown rule name, held as a fixture: the older fold leaves the card out and reads every other card as before.
- [x] 1.3 `src/core/board/constants.ts`, `permissions.ts`, `records.ts`, `fold-card.ts` for the fact "whose move was the last".

## 2. What git knows (side by side with 1 and 3)

- [x] 2.1 Test first: beside `tests/contract/project-history-door.test.ts` and `tests/contract/project-history-promises.test.ts`: commits since a time with their paths on branches, amended, rebased, a foreign older commit brought in by a rebase, a session in a subfolder, a name outside ASCII, on another branch, in a linked working tree, no repository, a git that does not answer in time, paths with uncommitted changes, a file system that ignores case, a checkout behind a link.
- [x] 2.2 `src/core/project-history/git/reader.ts`, the group `repository` in `open.ts`, the module page and door test.

## 3. What the transcript shows (side by side with 1 and 2)

- [x] 3.1 Test first: `tests/core/board/observed-turns.test.ts`: typed turn, edit with an error, without one and without an answer, commit command, notification, headless, reading on from a position, a rewritten file, a file larger than the limit of one look.
- [x] 3.2 `src/core/board/observed-turns.ts`: pure, over the turns the session door reads; the marks for failed tool calls in `src/core/paths/session-adapter.ts` and `src/core/brain/sessions/claude.ts`, and the reading on from a position in the sessions door.

## 4. The board from observed work

- [x] 4.1 Test first: `tests/core/board/observed-work.test.ts` for each scenario; a property test over generated orders of events of two sessions with repeated and late events: never two open cards of one session, those another hand opened again aside, never Done without a commit, never a move after another hand. `tests/core/board/observed-privacy.test.ts`: no private region and no secret in a card or a device record.
- [x] 4.2 Model `verification/observed-work/` with the files the verification page asks for: `oneOpenCard`, `doneIsCommitted`, `handsOff`, each with a control and a witness, faults and traces.
- [x] 4.3 `src/core/board/observed-work.ts`, its device record in `observed-record.ts`, the group `observed` in `open.ts`, `index.ts`, `tests/helpers/board-groups.ts`, `tests/contract/board-door.test.ts`, `docs/modules/core/board.md`.
- [x] 4.4 `hooks/session-capture.ts`: the worker opens the group after a capture. The short route's figure stays; `hook-load-pins.test.ts` shows it. A capture inside the hook does not look, because a host waits for it. The worker loads the board only for an event that names a transcript, and at the end of a session only when a person typed a request in it, so its figures without a look stay as well.
- [x] 4.5 `src/core/board/capture-health.ts`: cards of the rule count, hosts without the mark are named.

## 5. Records and acceptance

- [x] 5.1 `docs/board.md` (the table, "Nothing closes by itself", "Capture is the agent's call"), `src/core/install/ownership.ts`, `docs/catalog/planning.json`, `CHANGELOG.md` under Unreleased, the generated records as in change 1.
- [x] 5.2 In a scratch home with a scratch repository: a typed request, an edit and a commit give one card in Done; a killed session gives a card in To do; a question gives none; the board of an agent that calls the tool is unchanged.
