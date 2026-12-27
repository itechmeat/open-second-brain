# Tasks: pulse-spoken-text

Read the root `CLAUDE.md` first, then this change folder: `proposal.md`, `design.md` (decisions D1 to D9), the two spec deltas under `specs/`. Work in order, one section at a time; before a section, read the decision and the spec requirements it names. Tick each box (`- [x]`) as soon as it is done, so an interrupted run can resume from the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right, finish the rest. Change no file a task does not name, except where a pinned test, fixture or count fails only because of an addition this change lists; name every such update in the report. All of it ships as one pull request with one version, 2.5.0.

For every behaviour: write the failing test first, run it and see it fail, then write the code.

## Environment and rules

- The shell: the user's own `bun` (`export PATH="$HOME/.bun/bin:$PATH"`); anything that must not land in the checkout goes under the system temp dir or a scratch folder that is deleted before the report. CI pins Bun 1.4.4.
- Work only in this checkout. Never read or write real user state: not the machine config, not a vault, not the real state directory. Never call a `brain_*` tool, run `o2b` or `scripts/o2b` against a real store, or send a request to the port of the pulse page. Tests make their own temporary stores.
- Never stop a process you did not start; start no subagent; leave no background process running.
- Do not commit, push, open a pull request, tag or publish anything.
- English only in code, docs, tests and comments. No exclamation marks in docs. The product is written "Open Second Brain" in public texts. No real host name, domain, e-mail address or personal data: `example.org`, `example.com`.
- Find code with `zg "<meaning>"` or `zg --rg -F "<text>"` before opening a file.
- During a section run only the test files it names. The gate runs once, in section 6. An acceptance row that seems wrong is not changed: the report names it, and the rule passes the table as written.

## 0. Preconditions

- [x] 0.1 The tree is `main` at 2.4.0 (commit `a1e7c53d4`): `package.json` says 2.4.0, `PULSE_CHANGE_TEXT_MAX` is 200 in `src/core/pulse/constants.ts`, and `lines` of `src/mcp/brain/pulse-tools.ts` takes `now`, `recent` and `next` only. Baseline: `bun test tests/core/pulse` and `bun test tests/mcp` pass on it.

## 1. The rule of the ear (D1, D2, D3, D7)

- [x] 1.1 Tests first: `tests/core/pulse/spoken-text.test.ts` (new). The refusal table (24 rows) and the passing table (14 rows), one case per row, through `changeTextProblem(text, "ru", tokens)` with the tokens `osb4` and `bc15`; a refusal names the field, the category, the fragment and what to write in words, and one message per text by a fixed order; today's checks keep their order and their messages; the limit (140 pass, 141 refused naming the limit); a token is a whole word, any case, and a number 2.2.0 gave is none; a text stored with 180 code points still folds.
- [x] 1.2 Code: `src/core/pulse/constants.ts` (`PULSE_CHANGE_TEXT_MAX` 140), `src/core/pulse/text-shape.ts` (the ordered table, `changeTextProblem(value, language, tokens, field)`, `NO_TOKENS`), `src/core/pulse/tokens.ts` (`boardTokens`), `src/core/pulse/outcomes.ts` (`changeTextOf` passes `boardTokens(ctx.view)`). Verify: `bun test tests/core/pulse/spoken-text.test.ts tests/core/pulse/change-text.test.ts tests/core/pulse/line-breaks.test.ts`.
- [x] 1.3 The tests that pass no tokens or pin the old limit are brought to the new contract, never weakened: `tests/core/pulse/line-breaks.test.ts` (passes `NO_TOKENS`), `tests/core/pulse/change-text.test.ts` (the rows of the limit at 140), `tests/core/pulse/fixtures/change-text.ts` (`withChangeText` fills `lines.change_text`; `LINES_CHANGE_TEXT`).

## 2. The sentence of a write that changes the work lines (D4)

- [x] 2.1 Tests first (`tests/core/pulse/spoken-text.test.ts`): lines without a sentence are refused `invalid` naming `lines.change_text` with `index` `null` and nothing is written, a valid change of the same call included; a block already on the board; a write that clears the block; a good sentence is stored trimmed as `text`; a bad sentence; lines equal to the block answer `already_recorded` with or without a sentence, and a bad sentence with them is refused; a host with no session identity is refused naming `session` first. Through the tool: `tests/mcp/brain-pulse.test.ts`, the group "the sentence of a write that changes the work lines".
- [x] 2.2 Code: `src/core/pulse/outcomes.ts` (`planLines`), `src/core/pulse/text-shape.ts` (`LinesInput.change_text`), `src/core/pulse/records.ts` (optional `text` on the session-lines record), `src/core/pulse/fold.ts` (`FoldedBlock.text`), `src/core/pulse/types.ts` (`SnapshotSession.text`), `src/core/pulse/snapshot.ts` (the block's `text`; the same lines are judged by the lines alone), `src/mcp/brain/pulse-tools.ts` (`lines.change_text`), `tests/core/pulse/fixtures/records.ts` (`sessionLinesRec`).
- [x] 2.3 The tests that write work lines without a sentence or expect a line change without `text` are brought to the new contract: under `tests/core/pulse/` the files `collision.test.ts`, `handler-write.test.ts`, `diff.test.ts`, `snapshot.test.ts`, `trigger.test.ts`, `watch-loop.test.ts`, `web-board.test.ts`, `web-wake.test.ts`, `board-write-store.test.ts`, and `tests/cli/tool-call-pulse.test.ts` (the bridge refuses without a sentence and records `text` with one). Verify: `bun test tests/core/pulse tests/mcp/brain-pulse.test.ts tests/cli/tool-call-pulse.test.ts`.

## 3. The sentence reaches the change command; what earlier releases read (D5, D6)

- [x] 3.1 Tests first (`tests/core/pulse/spoken-text.test.ts`): the queue and the document carry `text`, and the keys of a line change of schema 2 are the nine named; a change appended to an open queue keeps its own sentence; a queue whose line changes carry no `text` is delivered with `text` `null`, also with a change of this release queued behind it; a write that clears a block queues no line change; a record without `text` folds with `text` `null`; a snapshot 2.4.0 built is read (a block without `text` reads `null`, the first rebuild reports no line change, a block whose lines then change carries the new sentence); a record 2.5.0 wrote passes the frozen check of 2.4.0.
- [x] 3.2 Code: `src/core/pulse/types.ts` (`PulseLineChange.text`), `src/core/pulse/trigger.ts` (the `spoken` step of `namedQueueChanges`; `carriedLineChange` gives `text` `null`), `tests/core/pulse/fixtures/lines-record-240-reader.ts` (new, frozen). Verify: `bun test tests/core/pulse/spoken-text.test.ts tests/core/pulse/trigger.test.ts tests/core/pulse/snapshot.test.ts`.

## 4. The texts and the documentation (D8, D9)

- [x] 4.1 Tests first: `tests/mcp/brain-pulse.test.ts` (the description of `change_text` names "read aloud", "a raise's gist", "max 140" and "no addresses, files, tokens, ids, code"; `lines.change_text` names the board language and what it is; `lines` says a write that changes them needs `change_text`; the description caps hold), `tests/mcp/instruction-segments.test.ts` (the kept rules pin the new core sentence and the tail sentence), `tests/mcp/pulse-instruction-offsets.test.ts` (the measured offsets and the fragment a host's cut leaves).
- [x] 4.2 Code: `src/mcp/brain/pulse-tools.ts` (the descriptions of `change_text`, `lines` and `lines.change_text`), `src/mcp/pulse-instructions.ts` (the core sentence and the tail sentence), `tests/mcp/pulse-instruction-fixture.ts`, and the byte fixtures `tests/fixtures/instruction-bodies/full.txt`, `writer.txt` and `catalog.txt` recaptured from the render. The offsets are measured by rendering the three scopes for agent names of 9 and 64 characters, never guessed; the table is D8 of `design.md`. Verify: `bun test tests/mcp/brain-pulse.test.ts tests/mcp/instruction-segments.test.ts tests/mcp/pulse-instruction-offsets.test.ts`.
- [x] 4.3 Documentation: `docs/mcp.md` ("Writing the board", "The change text", the values, the refusals), `docs/brain-store.md` ("The change command's payload", the record kinds), `src/core/store/FORMAT.md` (the session-lines body, the change text, the queue), the offsets table of D2 in `openspec/changes/pulse-notices/design.md`, the comment on `SnapshotDiffEntry` in `src/core/pulse/types.ts`. Verify: `bun test tests/core/pulse/notice-rule.test.ts tests/core/store/format-doc-board.test.ts`, and `git diff` shows no exclamation mark and no real host name in the added lines.

## 5. The release, 2.5.0

- [x] 5.1 `CHANGELOG.md`: the entry `## [2.5.0] - 2026-12-05` with `### Added` and `### Changed`, and its compare link at the bottom.
- [x] 5.2 `package.json` says 2.5.0; then `bun run scripts/sync-version.ts`. Never a mirrored manifest by hand.
- [x] 5.3 `bun run build:openclaw`: the bundle embeds the version and CI diffs it against a rebuild; the difference from the committed bundle is the version line alone.
- [x] 5.4 No catalog and no plugin mirror change: no tool, skill or hook is added or renamed (`bun run catalog:check` and `bun run sync-plugin-mirrors:check` pass unchanged).

## 6. The gate

- [x] 6.1 Each on its own, the last lines reported: `bun test tests/core/pulse`; `bun test tests/mcp`; `bun run typecheck`; `bun run lint`; `bun run fmt`, then `bun run fmt:check`; `bun run scripts/sync-version.ts --check`; `bun run catalog:check`; `bun run sync-plugin-mirrors:check`; `bun run check:paths`. The whole suite is not run here; the orchestrator runs it.

## 7. Report

- [x] 7.1 Every box ticked or why not; the decisions the executor took and why (the patterns and their order, where the token set comes from, where the sentences went and the measured offsets); the counts of each command of the gate; anything in the brief that did not match the code or the tree.

## Workflow follow-up

- Independent code review rounds, then archive the change inside its pull request; `openspec validate pulse-spoken-text --strict` where the `openspec` binary exists (it is on no PATH the executor was given).
