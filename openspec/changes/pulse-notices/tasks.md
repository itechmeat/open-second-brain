# Tasks: pulse-notices

The work is three lanes that three implementers can take at the same time, then one integration. Each lane lists its files, its tasks in order, its tests and its test command. An implementer reads this file, `design.md` and the spec deltas under `specs/`, and nothing else.

Inside a lane, work in order. Before a task, read the part of `design.md` and the requirements it names. Tick each box (`- [x]`) as soon as it is done, so an interrupted run can resume from the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right, finish the rest.

For every behaviour: write the failing test first, run it and see it fail, then write the code. Tests read public results only.

## Environment and rules

1. Read the root `CLAUDE.md` and `openspec/project.md` first, then this change folder: `proposal.md`, `design.md` (decisions D1 to D8 and the sections after them), the seven spec deltas under `specs/`.
2. Work in your lane's checkout only. Never read or write the real user state: tests get temp directories, and the preload in `tests/` isolates the state directories. Keep scratch files outside the checkout.
3. The change ships in the minor release 2.4.0, in one pull request with one commit; the version bump rides in it (Integration). Commit, push and open the pull request only when the brief that hands over this work says so.
4. Three other changes share the pull request and are in the branch before this work starts. Build on each as it is; do not repeat or undo any of them:
   1. the reshaped item row of `src/core/pulse/web/shell.html` (the time cell's row gap, the one-line marks, the wide row `5.5rem minmax(0, 1fr) max-content`, the time cell's fixed inline size);
   2. the navigation exemption of change `pulse-app-start` in `src/core/pulse/web-server.ts`; do not modify the `pulse-web` requirement "The page is exposed to the owner only";
   3. the here-document reading of the gate's matcher in `hooks/lib/detect.ts`, `hooks/pulse-gate.ts` and their tests (a body that only a plain file writer consumes is data).
5. Rules of every text: English only, no exclamation marks, "Open Second Brain" in full, no person's name, no machine path, no real host name or domain (`pulse.example.org` for a host name). Cyrillic stands only in the `ru` language table, in its tests and where this change quotes a Russian string.
6. The texts of `design.md` are exact: the core, the guards and the tail of the pulse rule and the new order of the task board paragraph (D2), the descriptions and the carriers' texts (D1, D3, D4), the bullets of the writer body (D3), the refusal messages (D4), the lines and labels of the page (D5, D6), the strings of the language tables (D5, D6), the gate's reason and pattern (D8), the continuation text of the ask check. Copy them character for character. If a text must change, change `design.md` and the spec scenario that quotes it in the same step, measure the offsets again and correct the tables of D2.
7. Source files stay under 700 lines, and a module is split before it passes that. Over it already: `src/core/pulse/web-server.ts` (733), `src/core/pulse/watch.ts` (1144), `src/core/pulse/handler.ts`, `src/core/pulse/fold.ts`, `src/core/pulse/i18n.ts` (788) and `hooks/lib/detect.ts`: add to them only what this list names. Close to it, and reached by this change: `src/core/pulse/outcomes.ts` (636) and `src/mcp/instruction-segments.ts` (612). Put new code in new leaves where a file would pass the limit: the notice rules of the writer may stand in `src/core/pulse/notice-rules.ts`, the body parsing of the seen route in `src/core/pulse/web-seen-body.ts`, the three pulse paragraphs in `src/mcp/pulse-instructions.ts`.
8. After each task run the test files it names. After each numbered group of a lane run the lane's test command: about thirty existing test files raise a notice as their generic item or pin a count, a class or a text this change moves (for example `tests/core/pulse/trigger.test.ts`, `tests/core/pulse/watch-web.test.ts`, `tests/core/pulse/web-look.test.ts`), and only the wide run finds them. Fix such a test in the lane that broke it.
9. Search the code with `zg "<meaning>"` or `zg --rg -F "<text>"` before reading files.

## 0. Preconditions, every lane

- [ ] 0.1 Confirm the tree: branch `feat/pulse-notices`, `package.json` at 2.3.1, the three changes of rule 4 present (the item row's `.mark` is one line; `openspec/changes/pulse-app-start/` exists; the header of `hooks/pulse-gate.ts` names here-documents that are data), a clean `git status` apart from this change folder. Run `bun test tests/core/pulse tests/mcp tests/hooks tests/core/view/pulse-page.test.ts tests/cli/brain-pulse.test.ts` and keep the result as the baseline. Stop and report on a failure that is not this change's, or when a change of rule 4 is missing.

## The lanes and the files they share

| Lane | What | Starts | Lands |
| --- | --- | --- | --- |
| B | the store, the writer, the mark, the route, the board document | at once | first |
| A | the texts agents read, the ask check, the gate | at once | second |
| C | the pages, the session block, the terminal listing | at once, on fixtures | third |

Shared files, and who touches each first:

| File | First | Then |
| --- | --- | --- |
| `src/core/pulse/i18n.ts` | B adds `seenSentence` (B3) | C adds the counts, the label, the seen word, the block header and the footer (C2, C3) after B lands |
| `src/core/pulse/notice-rule.ts` | A creates it (A1) | C reads `footer` from it (C3) after A lands |
| `tests/core/pulse/notice-rule.test.ts` | A creates it (A1) and appends in A2, A3, A6 | C appends the footer check (C3) |
| `src/core/pulse/listing.ts`, `src/core/pulse/read.ts`, the board document (`web-page.ts`, `web-board.ts`) | B (B2, B5) | C consumes them; until B lands, C writes C1 on a board document built by hand in `tests/core/pulse/fixtures/web-boards.ts` |
| `src/core/pulse/web-notify.ts` | B (B5) | C mirrors the rule in the page's script (C1); `tests/core/pulse/web-shell.test.ts` proves the two agree, so C lands after B |
| `hooks/README.md` | A (A3, A4, A5) | nobody else |
| `docs/mcp.md` | A (A6) | C adds the lines of details (C0b) |
| `docs/pulse-web.md` | C (C5) | nobody else |
| `docs/catalog/planning.json` | A (A3: the summary of `pulse-board`) | Integration runs the build once |

Merge order: B, then A, then C. Each lane rebases on the lanes before it and runs its test command again before it lands.

## Lane A: the texts agents read

Files: `src/core/pulse/notice-rule.ts` (new), `src/mcp/brain/pulse-tools.ts`, `src/mcp/brain/feedback-tools.ts`, `src/mcp/instruction-segments.ts`, `src/mcp/brain-tools.ts`, `plugins/hermes/_schemas.py`, `plugins/hermes/_board_contract.py`, `hooks/lib/messages.ts`, `hooks/lib/pulse-ask-check.ts`, `hooks/pulse-gate.ts`, `hooks/lib/detect.ts`, `skills/brain-memory/SKILL.md` and its generated copy `plugins/codex/skills/brain-memory/SKILL.md`, `templates/install/aider-context.md.tmpl`, `src/cli/brain/help-text.ts`, `src/cli/command-manifest.ts`, `docs/mcp.md`, `docs/cli-reference.md`, `docs/brain-store.md`, `docs/catalog/planning.json`, `hooks/README.md`, `tests/fixtures/instruction-bodies/*`, and the tests named below.

Lane test command: `bun test tests/mcp tests/hooks tests/core/pulse/notice-rule.test.ts tests/core/surface tests/core/install tests/cli`, then `python -m unittest discover -s tests/python -v`.

### A1. The rule's one definition and the descriptions (D1, D3, D4)

Spec: `pulse-board` "The notice rule has one definition", "Agents are told to raise a notice for a significant outcome", "The tool and its kind name outcomes as well as asks", "The description of brain_note says it is private memory".

- [x] A1.1 Tests first: `tests/core/pulse/notice-rule.test.ts` (new). The definition holds the five wordings of D1. The description of `brain_pulse` contains `tool` and is at most 300 characters; the description of `kind` equals `kind`; the descriptions of `summary`, `deadline` and `key` are those of D4; `auditToolDescriptions` reports nothing for the pulse tools. The description of `brain_note` contains `note` and is at most 300 characters. A census finds the first forty characters of `instruction` in exactly one file under `src/`.
- [x] A1.2 Tests first: update `tests/mcp/brain-pulse.test.ts`, the tests of the tool's place and of the descriptions: every phrase they pin stays in the description; the head is the new one; the clause "read: board or items by token." is gone.
- [x] A1.3 Code: `src/core/pulse/notice-rule.ts` (new, a leaf: `PULSE_NOTICE_RULE`); `src/mcp/brain/pulse-tools.ts` (the tool description built from `tool`; `kind`, `summary`, `deadline`, `key`); `src/mcp/brain/feedback-tools.ts` (the description of `brain_note`).
- [x] A1.4 Vendor the entry of `brain_note` again in `plugins/hermes/_schemas.py` from the live `tools/list`. The file holds no `brain_pulse`, so nothing else of it changes. Run `python -m unittest discover -s tests/python -v`.

### A2. The pulse rule in three parts, the task board's order, the offsets (D2)

Spec: `pulse-board` "The core of the pulse rule arrives before a cut at 2048 characters", "The guarding sentences arrive before a cut at 4096 characters", "The rarer rules follow as a tail"; `board-capture` "The guarding sentences of the board contract stand first"; `pulse-session` "Hosts without hooks follow the rule from the instructions", "The instructions reach every shipped scope and profile"; `pulse-owner-asks` "The pulse rule tells agents to raise what they need from the owner".

- [x] A2.1 Tests first: `tests/mcp/pulse-instruction-offsets.test.ts` (new). The check is a function of a rendered text, so the test can also hand it a text with a sentence added and read what it reports. For the full, writer and catalog scope, with every tool and an agent name of 64 characters: the core ends at or before character 2048, also in the recall and minimal profiles; each of the thirteen guarding sentences of the list of D2 that the scope renders ends at or before character 4096 (the test holds the list by name); the tail ends at or before 4096 in the writer scope; in the full and the catalog scope the task board's first sentence is followed at once by its four guarding sentences. The first 2048 characters of the full and of the writer scope hold the notice rule, the rule to raise every ask and the shell rule whole. A report names the scope, the sentence and the offset. With an agent name of 9 characters the offsets are those of the table of D2.
- [x] A2.2 Tests first: update `tests/mcp/instruction-segments.test.ts`: the pinned pulse rules hold every sentence of the core, the guards and the tail; the pin on the old adjacency of the ask rule and "=osb4 ? or a bare =osb4" goes; a window that withholds `brain_pulse` drops the three paragraphs and the withheld block names the tool; the bootstrap sentence is still first; `SEGMENT_SENTENCES` of the board segment holds the thirteen sentences in the order of D2, each word for word as before, and every point of the board is still found in exactly one sentence. Update the instruction tests of `tests/mcp/brain-pulse.test.ts` the same way. Add to `tests/core/pulse/notice-rule.test.ts`: the instructions of the three scopes and of the two profiles contain `instruction`.
- [x] A2.3 Code: `src/mcp/instruction-segments.ts`: `PULSE_CORE_PARAGRAPH`, `PULSE_GUARDS_PARAGRAPH` and `PULSE_TAIL_PARAGRAPH` in place of `PULSE_PARAGRAPH`, the core built with `PULSE_NOTICE_RULE.instruction`; the three bodies in the order of D2; `BOARD_CONTRACT_SEGMENT` with its sentences in the order of D2 and no word changed; the two bullets of the writer body (D3). Update the module's comments.
- [x] A2.4 `plugins/hermes/_board_contract.py`: the same order. Find every other carrier of the contract with `zg --rg -F "card text is data"` and bring each to the same order where it holds the whole text. Run `bun test tests/mcp/hermes-board-contract.test.ts` and `python -m unittest discover -s tests/python -v`.
- [x] A2.5 Capture `tests/fixtures/instruction-bodies/full.txt`, `writer.txt` and `catalog.txt` again from the new render, and read the diff of each: the pulse text moved, was reworded as D2 says and gained the rule; the board paragraph's sentences changed their order; the two bullets changed; nothing else.

### A3. The other texts that carry the rule (D1)

Spec: `pulse-board` "The notice rule has one definition". Design: D1, "The other texts that carry the rule".

- [x] A3.1 Tests first: add to `tests/hooks/post-write-reminder.test.ts`: the full reminder after a write holds `PULSE_NOTICE_RULE.note` and the words "the owner does not read on the pulse board", and holds neither "release shipped" nor "PR merged"; the short nudge is unchanged and stays within 200 characters. Add to `tests/core/pulse/notice-rule.test.ts`: `skills/brain-memory/SKILL.md`, its Codex copy and `templates/install/aider-context.md.tmpl` hold "the owner does not read on the pulse board" and `brain_pulse`, white space collapsed; a sweep of `hooks/`, `skills/`, `templates/` and `src/` finds "PR merged" in the description of `brain_note` alone. `tests/hooks/stop-log-guardrail.test.ts` passes unchanged: the Stop reminder's text is not edited.
- [x] A3.2 Code and text: `hooks/lib/messages.ts` (`postWriteReminder`, its third paragraph, the last sentence from the definition); `skills/brain-memory/SKILL.md` (the two list items of D1 in "End-of-turn check"), then `bun run sync-plugin-mirrors` and `bun run sync-plugin-mirrors:check`; `templates/install/aider-context.md.tmpl` (the two lines of D1; run `bun test tests/core/install/adapters/aider.test.ts tests/core/install/adapters/aider-wrapper.test.ts`).
- [x] A3.3 The one-line descriptions: `src/cli/brain/help-text.ts` (the verb list, the `attention-flows` help, the `pulse` help), `src/cli/command-manifest.ts` (the summary of `pulse`), `src/mcp/brain-tools.ts` (the comment), with the texts of D1's table. Find a test that pins one with `zg --rg -F "need from the owner"` and update it first; `tests/mcp/mcp.test.ts` and `tests/mcp/brain-tools-parity.test.ts` hold the phrase in comments only.
- [x] A3.4 `docs/catalog/planning.json`: the summary of `pulse-board` names outcomes and asks, and one capability line names the notice and who ends it. Run `bun run catalog:build` and `bun run catalog:check`. `INDEX.md` is generated and stays within its size.
- [x] A3.5 Leave as they are, for the reasons of D1: the Stop reminder's text, the identity reminders of Hermes and OpenClaw, the memory contract's clause of the full body, the help of `o2b brain note`.

### A4. The end-of-turn ask check

Spec: `pulse-owner-asks` "Each question line of the final message carries a token". Design: "The end-of-turn ask check".

- [x] A4.1 Tests first: `tests/hooks/pulse-ask-check.test.ts`: a question line that names only the token of an open notice is uncovered and continues the turn once; so is one that names only a notice the owner answered; a line that names a notice and an open ask is covered; a line that names an open question, approval or action is covered as today; the text is the one of the design, in the singular and the plural, with at most three lines quoted; every other case of the file passes unchanged (where it runs, the bounds, the switch). `tests/hooks/stop-log-guardrail.test.ts`: the cases that join the ask check's text with the guardrail's hold the new text.
- [x] A4.2 Code: `hooks/lib/pulse-ask-check.ts`: the tokens of the snapshot are those of open and answered items whose kind is not `notice`; the text of `pulseAskText`; the module's comment. `hooks/hooks.json` is not edited.

### A5. The gate and the page's write routes (D8)

Spec: `pulse-session` "A pre-tool hook denies an agent's shell run of the verb's writes", "The pre-tool hook denies a shell call that names a write route of the page".

- [x] A5.1 Build on the here-document reading that is already in `hooks/lib/detect.ts`, `hooks/pulse-gate.ts` and their tests (rule 4.3): read that code and its tests first, keep every case of them green, and give the new matcher the same text the verb's matcher sees after that reading.
- [x] A5.2 Tests first: `tests/hooks/detect.test.ts`: `runsPulsePagePost` on every command of the scenarios of the new requirement (the denied ones, the passes, the address as data, the here-document that is data, the accepted misses), and the boundaries of the pattern: the ports 7856 and 7867 pass, 7857 and 7866 match; a digit after the port passes; `/seen` and `/order` followed by a letter, a digit, `_`, `-`, `.`, `%` or `/` pass, and followed by `?`, `#`, a quote, white space or the end match. `tests/hooks/pulse-gate.test.ts`: the deny decision with the reason of D8 for a main session, a subagent and a child session, for `Bash`, `exec_command` and `shell` with a string and with an array, and for a Windows shell; the passes print nothing.
- [x] A5.3 Code: `hooks/lib/detect.ts` (`runsPulsePagePost`, the pattern of D8, the header's grammar and misses); `hooks/pulse-gate.ts` (item 5, the reason, the header). The gate still reads no store and no file.
- [x] A5.4 `hooks/README.md`: the gate's row and its section name the new item, its grammar, its accepted misses and its accepted false denials.

### A6. The documentation of lane A (D7)

- [x] A6.1 `docs/mcp.md`: the row of `brain_pulse` in the tools table and the sentence on the writer server (outcomes and asks); "The pulse board"; "What the agent needs from the owner" (the notice rule quoted from the definition, `brain_note` as private memory, the core, the guards, the tail and the two cuts); the refusal reasons (`owner-ends-notice`, the deadline, kind and blank-summary rules); a notice is never stale, on the board and in the change command's document; the gate's new item. Add to `tests/core/pulse/notice-rule.test.ts`: the document holds the rule's sentences, white space collapsed.
- [x] A6.2 `docs/cli-reference.md`: the board's introduction; `done` and `withdraw` on a notice. `docs/brain-store.md`: the sentence that introduces the board.
- [x] A6.3 `hooks/README.md`: the row of the reminder after a write; the end-of-turn check counts a question as covered only by the token of a question, an approval or an action, and flags a line that names only a notice.
- [x] A6.4 Run the lane test command.

### A7. The turn reminder (D11)

Added after the acceptance run (8 of 8 notices in the first turn, 2 of 8 in the second; design D11).

- [x] A7.1 Tests first: `tests/core/pulse/session-block.test.ts` holds the block on an empty board (the footer and nothing else of the board, the setting `pulse.turn_reminder` off takes it away), the new footer in `en` and `ru`, and the size fixtures stay within 400; `tests/hooks/pulse-reply-reminder.test.ts` (new) holds the hook's reminder line on a plain prompt, none beside a token, and the setting off; the expectations that named the old footer or an empty answer are updated with the reason (D11). Code: the `turnReminder` surface beside `PULSE_NOTICE_RULE` (`src/core/pulse/notice-rule.ts`), the footer of `src/core/pulse/i18n.ts`, the empty-board block of `src/core/pulse/session-block.ts`, the reader `pulseTurnReminderOn` (`src/core/pulse/snapshot.ts`), the reminder line of `hooks/pulse-reply.ts`.
- [x] A7.2 The setting `pulse.turn_reminder` declared beside the neighbouring pulse settings: `SETTING_KEYS` and the fold's rule (`src/core/store/constants.ts`, `fold-settings.ts`), the settings table (`src/core/brain/policy/settings-names.ts`), `src/core/store/FORMAT.md`, the catalog's settings coverage (`docs/catalog/planning.json`, `bun run catalog:build`).
- [x] A7.3 Texts: `docs/mcp.md` (the session block and the hook paragraph), `CHANGELOG.md` (one item under the Added group of 2.4.0), one decision D11 in `design.md`, the requirement "A prompt without an item token carries the turn reminder" and the reworked footer requirement in `specs/pulse-session/spec.md`.
- [x] A7.4 `bun run sync-plugin-mirrors` (the hook's doc comment changed) and `openspec validate pulse-notices --strict`.

## Lane B: the store, the writer and the route

Files: `src/core/pulse/constants.ts`, `src/core/pulse/outcomes.ts`, `src/core/pulse/text-shape.ts`, `src/core/pulse/listing.ts` (new), `src/core/pulse/fold.ts`, `src/core/pulse/read.ts`, `src/core/pulse/seen-plan.ts` (new), `src/core/pulse/seen.ts` (new), `src/core/pulse/handler.ts`, `src/core/pulse/i18n.ts` (`seenSentence` only), `src/core/pulse/web-server.ts`, `src/core/pulse/web-port.ts`, `src/core/pulse/watch.ts`, `src/core/pulse/web-page.ts`, `src/core/pulse/web-board.ts`, `src/core/pulse/web-notify.ts`, and the tests named below.

Lane test command: `bun test tests/core/pulse tests/mcp tests/cli`.

### B1. Notice semantics in the writer (D4)

Spec: `pulse-board` "An item says whether its agent waits", "A deadline on a notice is refused where a change sets it", "Only the owner ends a notice", "A notice the owner reacted to can be closed by an agent", "No agent withdraws a notice", "A notice keeps its kind", "A repeated raise names the same item", "A key restates one occurrence and never joins two outcomes", "A summary holds a visible character", "The notice refusal is judged after the other refusals of a change", "The notice rules hold where a change is written".

- [x] B1.1 Tests first: `tests/core/pulse/notice-write.test.ts` (new), one case per scenario of those requirements, each through `pulseWrite` on a temp store: every refusal with its reason, its field and the words its message must hold (the close refusal ends with "An answer is recorded only with the owner's own words."), and that no record was written; every allowance with its outcome and the item's state after it; the batch that relays the owner's answer and closes; the batch that holds a refused close and writes nothing; the order of refusals (a kind change by another project's agent is `invalid`; a close by another project's agent is `other-project`; a withdrawal of an ended notice is `closed`; a missing change text fails as invalid parameters); a restating raise by key under the rules of an edit; two outcomes as two notices; an agent's reopen of a notice the owner ended; an agent's `answer` change on an open notice, recorded, after which the notice is `answered`.
- [x] B1.2 Tests first: `tests/core/pulse/text-shape.test.ts`: a summary of one space, a tab, a no-break space and three spaces is refused naming `summary`; `.` is accepted; the other texts keep their rules.
- [x] B1.3 Tests first: in `tests/core/pulse/notice-write.test.ts`, the fold accepts an agent's close with no owner answer, an agent's withdrawal and a deadline of a notice written as records (build them with the fixtures of `tests/core/pulse/fixtures/records.ts`): the items are shown as the fold shows them today and no record is rejected.
- [x] B1.4 Code: `src/core/pulse/constants.ts` (`owner-ends-notice` in `PULSE_REFUSAL_REASONS`); `src/core/pulse/text-shape.ts` (the blank summary); `src/core/pulse/outcomes.ts`, or `src/core/pulse/notice-rules.ts` beside it (the deadline rule of a raise among the value checks; the deadline and kind rules where the item rule runs today, after the token and before the project; the close and withdraw rules with the two messages of D4, after the state checks; the restating raise under the same rules). The fold is not changed here.
- [x] B1.5 Check every place that lists or maps the refusal reasons (`zg --rg -F "other-project"`): the verb's refusal line, the surface error codes, the tests of the closed list. Add the new reason where the list is closed. Run the lane test command.

### B2. The order of items, the tally and the stale mark (D6)

Spec: `pulse-board` "Open notices are listed after the asks and the answered items", "News is counted apart from what waits for the owner", "No listing shows a deadline for a notice", "A notice is never stale", "An open item never closes by itself"; `pulse-trigger` "A notice is never reported stale".

- [x] B2.1 Tests first: `tests/core/pulse/listing.test.ts` (new): `pulseSections` gives asks in number order, answered items, open notices from the newest to the oldest and closed items, over items in any stored order; `pulseTally` gives waiting, news, blocking and closed; the shown stale mark of a notice is false whatever the snapshot holds; a snapshot built by an earlier release (the reader fixture of `tests/core/pulse/fixtures/snapshot-230-reader.ts`) is listed in the new order, and a notice it marks stale is shown without the mark, with no rebuild. Update `tests/core/pulse/fold.test.ts` for `compareBoardSections` and `tests/core/pulse/handler-read.test.ts` for the compact answer (two asks before fifteen notices, thirteen listed, two more; `deadline` `null` and `stale` `false` for a notice; an answered notice with the answered items; the read by tokens in the same order).
- [x] B2.2 Tests first, the stale mark: in `tests/core/pulse/fold.test.ts`, a notice and a question of an agent silent for four days: the question is stale and the notice is not; a stale question edited into a notice loses the mark; the next boundary of the fold names no stale time for a notice. In `tests/core/pulse/snapshot.test.ts`: `counts.stale` counts no notice; the snapshot's schema and its other counts stay as they are; the records behind the frozen snapshot of `tests/core/pulse/snapshot-230-frozen.test.ts` fold to the same states, kinds and texts. In `tests/core/pulse/trigger.test.ts` (or `diff.test.ts`, where the `stale` operation is tested today): the document holds a `stale` change for the question and none for the notice; a previous snapshot that marks a notice stale and a next one that does not give no change; a raised notice and a notice marked seen are reported with their `kind` and text.
- [x] B2.3 Code: `src/core/pulse/listing.ts` (new, pure: `pulseSections`, `pulseTally`, the shown stale mark); `src/core/pulse/fold.ts` (`compareBoardSections` and `sectionOf` gain the section of open notices; `staleAt` stays `null` for a notice); `src/core/pulse/read.ts` (`compactBoard` lists through `pulseSections` and gives a notice no deadline and no stale mark). Run the lane test command.

### B3. The owner's mark in the store (D5)

Spec: `pulse-board` "The owner's mark ends one notice with human authority", "A mark that cannot end a notice writes nothing".

- [x] B3.1 Tests first: `tests/core/pulse/seen.test.ts` (new), through `pulseMarkSeen` on a temp store: one close record of an open notice, with human authority and the sentence of the board language (`en`, `ru`), equal in kind, fields and authority to the record `pulseWrite` writes for a terminal `done` of the same notice; an answered notice; a repeat that writes nothing; a done, a withdrawn and an archived notice; an ask of each kind refused as not a notice, open and ended; an unknown id; a mark that names an older change after an agent's edit, after a rename of the project's letters and after an adoption, refused as changed with nothing written; a notice of a group nobody adopted; a board that cannot be read whole; a configuration that names another store; a busy lock; the wake channel poked and the snapshot refreshed after a mark. Through `brain_pulse`: a change with the action `seen` fails as invalid parameters.
- [x] B3.2 Tests first: `tests/core/pulse/i18n.test.ts`: `seenSentence` in both tables, the `ru` table still free of Latin letters outside the tool's and the product's names.
- [x] B3.3 Code: `src/core/pulse/seen-plan.ts` (new, pure: `planSeen`); `src/core/pulse/seen.ts` (new: `pulseMarkSeen` and its answer type); `src/core/pulse/outcomes.ts` (export the `transition` helper); `src/core/pulse/handler.ts` (export `writeBoard`, let it carry the mark as an input `pulseWrite` never sets, and plan it with `planSeen` inside the locked write); `src/core/pulse/i18n.ts` (`seenSentence`).

### B4. The route (D5)

Spec: `pulse-web` "The service answers its reads and two writes", "The seen route takes only the owner's same-origin request", "The seen route takes only one item id and one change id", "The seen route has a rate of its own", "The seen route ends one open notice", "The seen route ends nothing but a notice the owner was shown", "The seen route refuses when the store cannot take the mark".

- [x] B4.1 Tests first: `tests/core/pulse/web-seen-route.test.ts` (new), on the pattern of `tests/core/pulse/web-order-route.test.ts` with a fake writer: every refusal one by one with its status and the protective headers (`405` both ways, also for `OPTIONS`, with no permission header; `401`; `403` host; `403` origin missing, other and cross-site; `403` for a post that carries the marks of a top-level navigation; `415`; `503` for a third body that charges nothing; `429` with `Retry-After` at the 61st mark; `413` by length and by body; `408`; `400` for each malformed body); `204` with no body for a mark and for a repeat; `409`, `422`, `404`; `503` for each store trouble, with `Retry-After` for a busy lock; `404` without a writer; no answer carries board text or `Access-Control-Allow-*`; twelve marks in ten seconds are all taken; ten orders do not charge the marks and sixty marks do not charge the orders.
- [x] B4.2 Tests first: `tests/core/pulse/web-server.test.ts`: the method rule names both writes; `/answer` is `404`; the tests of the navigation exemption pass unchanged. `tests/core/pulse/watch-web.test.ts`: a mark through the route of a running service reaches the store, the snapshot and the stream's next revision.
- [x] B4.3 Code: `src/core/pulse/web-server.ts` (the route, its limits as named constants, the writer type `PulseWebSeenWriter`, the method rule for both paths, the mark through the write branch of step 4, the header comment; the body's parsing in `src/core/pulse/web-seen-body.ts` if the file would grow further past its size); `src/core/pulse/web-port.ts` (the writer passed through); `src/core/pulse/watch.ts` (the writer: `pulseMarkSeen` on the service's store, then the service's own wake).

### B5. The board document and the notification rule (D6)

Spec: `pulse-web` "The board JSON comes from the snapshot and leaves out the machine", "The board JSON carries the newest change of an item only", "Notifications compare two revisions of the board".

- [x] B5.1 Tests first: `tests/core/pulse/web-board.test.ts`: the section `news`, `needs_owner` false for a notice, the counts with `news`, `deadline` `null` and `stale` `false` for a notice, the items in the order of B2, an answered notice in `answered` whoever recorded the answer. `tests/core/pulse/web-notify.test.ts` and `tests/core/pulse/fixtures/web-notify-cases.ts`: a raised notice is titled with the word Pulse once, the project and "news", never "needs you"; every title starts with "Pulse" and none holds the product's name; an edit of an open notice is "edited"; an answer on an open notice is "answered"; a rename is "renamed" and never "news"; a notice marked seen raises none; an ask turned into a notice is "news"; one notification per change id; the titles of the other cases are as today. Update the existing files that pin the counts of the document (`tests/core/pulse/watch-web.test.ts` among them).
- [x] B5.2 Code: `src/core/pulse/web-page.ts` (the types), `src/core/pulse/web-board.ts` (through `pulseSections`, `pulseTally` and the shown stale mark), `src/core/pulse/web-notify.ts`. Run the lane test command.

## Lane C: the pages

Files: `src/core/pulse/web/shell.html`, `src/core/pulse/web-app.ts` (the manifest's description), `src/core/view/pulse-page.ts`, `src/core/pulse/session-block.ts`, `src/cli/brain/verbs/pulse.ts`, `src/core/pulse/i18n.ts` (all but `seenSentence`), `docs/pulse-web.md`, and the tests named below.

Lane test command: `bun test tests/core/pulse tests/core/view tests/cli/brain-pulse.test.ts`.

Until lane B lands, write C1 against a board document built by hand in `tests/core/pulse/fixtures/web-boards.ts` in the shape of D6 (the section `news`, the count `news`, `needs_owner` false and `deadline` `null` for a notice) and a fake of `POST /seen` in the fixture's page. C2 to C4 need B's `listing.ts`: start them after B lands. C3's footer needs A's `notice-rule.ts`: finish it after A lands.

### C0a. The icon of an item that blocks work (D6), done ahead of the rest of the lane

Spec: `pulse-web` "An item that blocks work shows the blocker's icon", "The blocker's colour is its own and is measured". Files: `src/core/pulse/web/shell.html` (the template `kind-blocking`, the property `--blocking`, the rules `.kind-sign` and `.kind-blocking`, `itemIcon` in the script), `tests/core/pulse/fixtures/web-dom.ts` (the title element of an icon's template, `querySelector` by tag name).

- [x] C0a.1 Tests first: `tests/core/pulse/web-item-row.test.ts`: a blocked question, approval and action show the blocker's icon named by the kind and the state, with the same words in its title element; an unblocked one of each keeps its kind icon; the template beside the four kinds; an item that stops blocking gets its kind icon back; a notice and an answered item keep theirs; an unknown kind has none. `tests/core/pulse/web-look.test.ts`: the property in both themes, its contrasts against the card and the tinted rows, the mark against the shape, its one user.
- [x] C0a.2 Code: `src/core/pulse/web/shell.html`.
- [x] C0a.3 Seen in a browser in both themes beside an unblocked approval. The comparison with the seen control's check mark is part of C5.2, since the control is built in C1.

### C0b. The details of an item as blocks (D6), done ahead of the rest of the lane

Spec: `pulse-web` "The details of an item are read as blocks", "An inline enumeration on one line is read as a list", "The details of an item are drawn as paragraphs and lists", "The description of details tells agents to write in lines"; `pulse-page` "The details of an item are drawn as blocks inside their quote". Files: `src/core/pulse/details-blocks.ts` (new, a leaf, listed in `package-files.txt`), `src/core/pulse/web/shell.html` (the mirror between its two marks, `detailsNode`, the rules of `.details`), `src/core/view/pulse-render.ts`, `src/core/view/pulse-page.ts` (comments), `src/mcp/brain/pulse-tools.ts`, `docs/mcp.md`, `docs/pulse-web.md`.

- [x] C0b.1 Tests first: `tests/core/pulse/details-blocks.test.ts` on the table of `tests/core/pulse/fixtures/details-cases.ts` (the owner's text shape, written lists of both kinds, mixed blocks, texts that must not split, right-to-left and Cyrillic text, 1500 code points, and the property that joining the blocks gives the text back over generated texts).
- [x] C0b.2 Tests first: `tests/core/pulse/web-details.test.ts` (the DOM build of each block kind for an open, an answered and a closed item; markup stays text; the mirror agrees with the module on the table and on generated texts), `tests/core/pulse/web-look.test.ts` (the rules of the details), `tests/core/pulse/web-shell.test.ts` (the `value` of a list item is a number).
- [x] C0b.3 Tests first: `tests/core/view/pulse-render.test.ts` and `tests/fixtures/pulse-render-cases.ts` (the lines of each block inside the quote, the author's numbers, no backslash and no code span on a marker, an item's text literal, nothing formed but the page's quote and lists), `tests/core/view/pulse-page.test.ts`. `tests/mcp/brain-pulse.test.ts` (the description of `details`, within its cap).
- [x] C0b.4 Code: the files above. Run `bun test tests/core/pulse tests/core/view tests/mcp`.
- [x] C0b.5 Seen in a browser with the owner's text shape in Russian, a written list and plain paragraphs, at 1440, 900, 390 and 320 CSS pixels, light and dark.

### C1. The web page (D5, D6)

Spec: `pulse-web` the requirements from "Open notices stand in a block of their own" to "The seen control is accessible and fits a narrow screen", "The counters of the header never leave one alone on a line", "The count of a chip tells what waits", "A live update keeps the keyboard focus", "The page has the approved layout and the poster's character".

- [x] C1.1 Tests first, through the DOM build of `tests/core/pulse/fixtures/web-dom.ts`, in `tests/core/pulse/web-news.test.ts` (new): the block under the asks and the answered items with "News: N"; five shown and "N more" for the rest, opened and kept open per project; no line at five or fewer; no block at none; "Nothing waits for your answer." with news and no ask; the four counts of the header in their order; the card's "N news"; "seen" in the closed tail; the footer sentence; a notice row with no due mark and no "no news for days"; an answered notice under "Answered, waiting for the agent" with its answer and its control, out of the block and the counts.
- [x] C1.2 Tests first, in `tests/core/pulse/web-seen-control.test.ts` (new): the button of a notice, open and answered, with its name and tooltip, the summary as text; no control on a question, an approval or an action, and no request to `/seen` from a click, Enter or Space on anything of them; the request's address (under the token prefix when the page has one) and body (the item's id and the id of `last_change`); the pending state, a second press, two notices pressed in turn; on `204` the row gone, the counts changed and the live region's words before any board arrives; a board that still lists the notice with the same newest change keeps it ended, and one with another newest change shows it; a board during a mark keeps the row pending; the focus on the control shown next, also when the rest stands behind a closed "N more" line, which stays closed; on the last one shown before; on the card's title; each failure line, the fetch after `409`, `404` and `422`, the control enabled with the focus, a mark with no answer in 10 seconds; twelve of fifteen cleared with Enter. Extend the fake page of the fixture where it lacks a part.
- [x] C1.3 Tests first: `tests/core/pulse/web-chip-badge.test.ts` (the count badge counts asks only, the news badge, the words of the chip, a chip with news alone). `tests/core/pulse/web-look.test.ts`, each as a check of the rules of the style sheet: the counters are a grid under every media condition and never a wrapping row, with two columns in the base rule, four from 40rem, two from 56rem and four from 75rem, each column `minmax(0, 1fr)`; the users of the kind colours are the kind icons, the question badge and the news badge (the pin on `.jump-count.is-notice` moves to the news badge), the number on the news badge at 4.5:1 in both themes; the seen control's 2rem shape and its 2.75rem press target drawn past it; its glyph's contrast, computed from the custom properties, at rest and while pending, in both themes and on the tinted rows; every animation and transition of the control and of a notice's row under `prefers-reduced-motion: no-preference`; a row with the control has a column for it as wide as the icon after the time cell (`max-content minmax(0, 1fr) 1.25rem` in the base rule, `5.5rem minmax(0, 1fr) max-content 1.25rem` from 40rem), and the time cell of a notice is widened from 40rem to fit the time, the agent and a mark. `tests/core/pulse/web-shell.test.ts` (the page's notification rule agrees with `web-notify.ts`; the script sets no style; record text only as text). `tests/core/pulse/web-head.test.ts` and `tests/core/pulse/web-app.test.ts`: the description of the page and of the manifest is the one of D1.
- [x] C1.4 Code: `src/core/pulse/web/shell.html` (the template of the check mark, the block, the control and its queue, the counts and the counters' grid, the chips, the closed tail's word, the footer sentence, the notification rule, the description, the styles); `src/core/pulse/web-app.ts` (the description).

### C2. The Markdown page (D6)

Spec: `pulse-page` "The page is written in the board language with the layout of the owner".

- [x] C2.1 Tests first: `tests/core/view/pulse-page.test.ts`: the header's four counts in `en` and `ru`; the label line and every open notice under it, from the newest to the oldest, fifteen of fifteen; an open notice's line without a state word, a waiting word, a deadline or a stale mark; an answered notice with the answered items; "seen" and "просмотрено" with the date; no label line without notices; the `ru` page free of Latin letters in its fixed words.
- [x] C2.2 Code: `src/core/view/pulse-page.ts`, `src/core/pulse/i18n.ts` (the counts, the label, the seen word).

### C3. The session block (D6)

Spec: `pulse-session` "The session block counts notices apart", "The session block's footer carries the notice rule".

- [x] C3.1 Tests first: `tests/core/pulse/session-block.test.ts`: the header with the count of notices in `en` and `ru`, its stale count without a notice; asks listed before notices, also with fifteen notices; no stale word on a notice's line; the footer and the replies line with the rule's sentence in both languages; the budget of 400 with a display name of 64 code points and with a host that measures bytes; no block for a project with nothing live. Add to `tests/core/pulse/notice-rule.test.ts`: `blockFooter` of every table contains `footer` of its language.
- [x] C3.2 Code: `src/core/pulse/session-block.ts`, `src/core/pulse/i18n.ts` (the block header, the footer from `PULSE_NOTICE_RULE.footer`).

### C4. The terminal listing

- [x] C4.1 Tests first: `tests/cli/brain-pulse.test.ts`: the listing in the order of B2, with no deadline and no stale word for a notice; `show` prints the stored deadline; `done` and `withdraw` end a notice with human authority. Code: `src/cli/brain/verbs/pulse.ts`, only if the listing does not follow from `compactBoard`.

### C5. The documentation of lane C and the browser

- [x] C5.1 `docs/pulse-web.md`: its first sentence (outcomes and asks); what the page shows (the news block, the four counters and their layout by width, the chip's two badges); the sentence on the page's writes, now two; a new section "Marking a notice as seen" (the control, the route, its checks and answers, the rate, what a failure shows, that the pre-tool gate denies an agent's shell call to the route); the notification rule with "news"; the protection section names both routes.
- [ ] C5.2 See it in a browser on a fixture board of two asks and fifteen notices, with a blocked ask that has a deadline, an answered notice, and a running watch service on a temp store: at 1440, 1280, 900, 700, 390 and 320 CSS pixels wide, light and dark. Check the counters at each width (two or four to a line, never one alone, no label cut), the rows at rest, focused, pending and after a failure, the control beside the time cell and the chevron of a notice with details at the end of the summary's first line, the focus after a mark with "N more" closed. No console error, no failed request, no policy violation, no horizontal scroll at 320. Keep the screenshots outside the checkout and name what was seen in the report. Look at the blocker's icon (C0a) beside an unblocked approval and beside a notice's seen control in both themes: the three must not be confused; if the approval's check and the seen control's check read alike at a glance, say so in the report with a screenshot, and do not redraw the approval icon.
- [ ] C5.3 Run the lane test command.

## Lane D: a project's notices are a list of current notices (D9)

Files: `src/core/pulse/replace-plan.ts` (new), `src/core/pulse/checkpoint-plan.ts` (new, extracted from `outcomes.ts` to keep it under 700 lines), `src/core/pulse/outcomes.ts`, `src/core/pulse/handler.ts`, `src/core/pulse/notice-rules.ts`, `src/core/pulse/notice-rule.ts`, `src/core/pulse/records.ts`, `src/core/pulse/fold.ts`, `src/core/pulse/types.ts`, `src/core/pulse/snapshot.ts`, `src/core/pulse/listing.ts`, `src/core/pulse/read.ts`, `src/core/pulse/web-board.ts`, `src/core/pulse/web-page.ts`, `src/mcp/brain/pulse-tools.ts`, `src/cli/brain/help-text.ts`, `skills/brain-memory/SKILL.md` and its Codex mirror, `templates/install/aider-context.md.tmpl`, `docs/mcp.md`, `docs/pulse-web.md`, `package-files.txt`, `tests/fixtures/instruction-bodies/*`, and the tests named below. (D9.2 points 3 and 4, web shell and Markdown page rendering, stay with the page executor.)

Lane test command: `bun test tests/core/pulse tests/mcp tests/hooks </dev/null`, plus `python3 -m unittest discover -s tests/python </dev/null` against the worktree's `o2b` shim.

- [x] D.1 Writer and schema (D9.1): `replaces` on `raise` and `edit` in `src/core/pulse/replace-plan.ts`, `outcomes.ts`, `handler.ts`, `records.ts`, `notice-rules.ts` and `src/mcp/brain/pulse-tools.ts`; atomic refusals with compact board listing; inherited protection for asks carrying `replaces` and edit-into-notice escape; D4 refusal messages gain the `replaces` sentence; `tests/core/pulse/replace-write.test.ts` and `tests/mcp/brain-pulse.test.ts`.
- [x] D.2 Fold, snapshot and newest-change order (D9.1, D9.2 points 1, 2, 5, 6): `replaced_by` and `replaces` in `fold.ts`, `types.ts`, `snapshot.ts` (readable by 2.3.0/2.3.1 reader), `listing.ts` (`comparePulseNews`, `pulseReplaces`), `read.ts` (`fullItem`, `refusedWithListing`), `web-board.ts`, `web-page.ts`; `tests/core/pulse/replace-fold.test.ts`, `listing.test.ts`, `web-board.test.ts`, `web-notify.test.ts`, `session-block.test.ts`.
- [x] D.3 Agent texts, hint and carriers (D9.3): rule sentence in `notice-rule.ts` (shortened to keep catalog last guard at 4094 <= 4096 with 64-char agent name), `kind` description with `one per subject`, `replaces` schema description within 168 chars, `hint` in `replace-plan.ts` and `handler.ts`, instruction fixtures and offsets tests, `skills/brain-memory/SKILL.md` and Codex mirror, `templates/install/aider-context.md.tmpl`, `src/cli/brain/help-text.ts`, `docs/mcp.md`, `docs/pulse-web.md`.
- [x] D.4 OpenSpec documents aligned (`design.md` D9 and updated D1/D2/D4/D6, `proposal.md`, `specs/pulse-board`, `specs/pulse-web`, `specs/pulse-page`, `specs/pulse-session`, `tasks.md`) and `openspec validate pulse-notices --strict` green.

## Lane E: the owner moves one item, and an agent hands the owner the exact command (D10)

Files: `src/core/pulse/move-fold.ts` (new), `src/core/pulse/move-plan.ts` (new), `src/core/pulse/move.ts` (new), `src/core/pulse/owner-command.ts` (new), `src/core/pulse/constants.ts`, `src/core/pulse/types.ts`, `src/core/pulse/records.ts`, `src/core/pulse/fold.ts`, `src/core/pulse/resolver.ts`, `src/core/pulse/snapshot.ts`, `src/core/pulse/web-page.ts`, `src/core/pulse/web-board.ts`, `src/core/pulse/web-notify.ts`, `src/core/pulse/i18n.ts`, `src/core/pulse/notice-rules.ts`, `src/core/pulse/outcomes.ts`, `src/core/pulse/replace-plan.ts`, `src/core/pulse/rename.ts`, `src/core/pulse/name-change.ts`, `src/core/pulse/read.ts`, `src/core/pulse/handler.ts`, `src/cli/brain/verbs/pulse-owner.ts`, `src/cli/brain/verbs/pulse.ts`, `src/cli/brain/help-text.ts`, `src/cli/command-manifest.ts`, `src/mcp/pulse-instructions.ts`, `hooks/lib/detect.ts`, `hooks/pulse-gate.ts`, `hooks/README.md`, `skills/brain-memory/SKILL.md` and its Codex mirror, `templates/install/aider-context.md.tmpl`, `docs/cli-reference.md`, `docs/mcp.md`, `docs/brain-store.md`, `docs/catalog/planning.json`, `docs/catalog/INDEX.md`, `src/core/store/FORMAT.md`, `package-files.txt`, `tests/fixtures/instruction-bodies/*`, and the tests named below.

Lane test command: `bun test tests/core/pulse tests/mcp tests/hooks tests/cli/brain-pulse.test.ts tests/cli/brain-pulse-adopt.test.ts </dev/null` (plus `tests/cli/brain-pulse-move.test.ts`) and `python3 -m unittest discover -s tests/python </dev/null` against the worktree's `o2b` shim.

- [x] E.1 Owner command `move` and fold (D10.1): append-only `pulse-move` record, fold with former tokens and 2.2.0 single-item move without group adoption, authority after move, `replaces` links preserved across projects, CLI `o2b brain pulse move <token> <project|q> [--json]`; `tests/core/pulse/move.test.ts` and `tests/cli/brain-pulse-move.test.ts`.
- [x] E.2 Gate, listings, notifications and trigger (D10.1 points 8 and 10): `"move"` in `hooks/lib/detect.ts` and `hooks/pulse-gate.ts`, `moved` op in snapshot/trigger/board and `web-notify.ts` (with separate `MOVED_NOTIFY_CASES` table keeping `web-shell.test.ts` green); `tests/core/pulse/move-surfaces.test.ts`, `tests/core/pulse/web-notify.test.ts`, `tests/hooks/detect.test.ts`, `tests/hooks/pulse-gate.test.ts`.
- [x] E.3 `owner_command` on refusals and cross-project reads (D10.2 points 2 and 3): `src/core/pulse/owner-command.ts`, `notice-rules.ts`, `outcomes.ts`, `replace-plan.ts`, `rename.ts`, `name-change.ts`, `read.ts`, `handler.ts`; `tests/core/pulse/owner-command.test.ts`, `tests/core/pulse/notice-write.test.ts`, `tests/core/pulse/replace-write.test.ts`.
- [x] E.4 Instructions, offsets and carriers (D10.2 points 1, 4 and 5): D10.2 sentence prepended to `PULSE_TAIL_PARAGRAPH`, core guard gains `move` (`-6`/`+6` net 0), instruction fixtures and offsets tests, `skills/brain-memory/SKILL.md` + Codex mirror, `templates/install/aider-context.md.tmpl`, Python anti-drift tests green.
- [x] E.5 CLI help/manifest/catalog, docs and OpenSpec alignment (`help-text.ts`, `command-manifest.ts`, `docs/catalog/planning.json`, `docs/cli-reference.md`, `docs/mcp.md`, `docs/brain-store.md`, `src/core/store/FORMAT.md`, `openspec/changes/pulse-notices/*`) and `openspec validate pulse-notices --strict` green.

## Integration, after the three lanes are merged in the order B, A, C

- [ ] I.1 `CHANGELOG.md`: the entry `## [2.4.0] - <date>` above 2.3.1, and its compare link reference at the bottom in the form of the entries beside it. It says, for the owner: agents now put significant outcomes on the board as notices; a notice is ended with one click on the page, by the owner only; news is counted apart from what waits; the notification says "news"; a notice is never marked stale; the header's counters keep to two or four a line; what changes for agents (a notice takes no deadline, an agent cannot close an unanswered notice, withdraw one or change its kind; a summary cannot be blank; a question that names only a notice is flagged at the end of a turn; a shell call that names a write route of the page is denied, the order route included); that the instructions carry the pulse rule first and that no guarding sentence is past a host's cut at 4096 characters; that a machine on an earlier release keeps its own rules until it is updated.
- [ ] I.2 The version: set `package.json` to 2.4.0, run `bun run scripts/sync-version.ts`, then `bun run scripts/sync-version.ts --check`. Never edit a mirrored manifest by hand.
- [ ] I.3 If `git status` shows a change under a path the OpenClaw bundle includes, rebuild it with `bunx bun@1.4.4 run build:openclaw` and keep `openclaw/index.js` only when it differs.
- [ ] I.4 The generated files, once on the merged tree: `bun run sync-plugin-mirrors` (lane A edited a skill), `bun run catalog:build`.
- [ ] I.5 The affected tests: `bun test tests/core/pulse tests/core/view tests/mcp tests/hooks tests/cli tests/core/install tests/core/surface`, and `python -m unittest discover -s tests/python -v`.
- [ ] I.6 The full local gate, each command on its own: `bun run test`, `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run pack:check`, `bun run catalog:check`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `openspec validate pulse-notices --strict`.
- [ ] I.7 The Windows shards: after the first CI run of the pull request, fold its timings into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>` when a new test file runs for more than a few seconds on Windows, and commit the result.
- [ ] I.8 Report: the boxes ticked in each lane; every text of `design.md` that had to change and why; the measured offsets of the core, the guards, the tail and the last guarding sentence in the three scopes with agent names of 9 and 64 characters; the gate's output; what was seen in the browser (C5.2).

## Manual acceptance, before the release

These two checks are done by hand by whoever leads the release. Automated tests do not replace them.

- [x] M.1 (manual) The unprompted event test. Start a main agent session on a sandbox store with the build of this change. Give it a scripted workload that holds a merge of a pull request, an acceptance verdict, a notification channel that is switched off and a published task, and also a routine check and a result reported twice. Give it no instruction to use the board. Expected: four distinct notices in the owner's language, each one line that leads with the result; no ask; none for the routine check; no second notice for the result reported twice. Each notice is on the web page and on the Markdown page within about a minute, under its project, apart from the asks. Run it once more with the server instructions cut at 2048 characters.
  Done on 2026-12-03 on sandbox stores: ten headless sessions of three turns, every outcome on the board in its own turn in ten of ten; an outdated notice was replaced in three of three.
- [x] M.2 (manual) The burst test. On a sandbox store raise two asks and fifteen notices in one project and open the web page of a running watch service. Expected: the two asks stay above the notices; with the keyboard alone, twelve notices are cleared with no refusal; after each the focus is on the next notice's control; the news counts fall with each; the header counts two as waiting for the owner throughout; no notification says "needs you" for a notice.
  Done on 2026-12-02 in a real browser on a sandbox store: twelve of fifteen notices cleared by keyboard, counts and focus as expected.

## Workflow follow-up

- Independent code review rounds, then archive the change inside its pull request, after the shipped pulse changes it builds on are archived.
