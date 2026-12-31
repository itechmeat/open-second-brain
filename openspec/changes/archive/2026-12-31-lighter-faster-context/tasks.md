# Tasks: a lighter and faster context, with the measurement that judges it

Read `openspec/project.md`, then `proposal.md`, `design.md` and the folder `specs/` of this change. Work in order, one section at a time. Before a section, read the design decision and the spec delta it names. Tick each box (`- [x]`) as soon as it is done, so an interrupted run can resume from the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right, finish the rest. Change nothing this list does not ask for. On a mismatch between this brief and the code, stop at that task and report it.

For every behaviour: write the failing test first, run it and see it fail, then write the code.

## Environment and rules

```sh
export TMPDIR="$(mktemp -d "${XDG_CACHE_HOME:-$HOME/.cache}/o2b-lighter.XXXXXX")"
bun install --frozen-lockfile
```

1. Work only in this checkout. Do not push, open a pull request, or start subagents. Local commits are asked for by the rule of a cut and by nothing else. Their author and committer are the ones the person who runs the work set in the environment (`GIT_AUTHOR_*`, `GIT_COMMITTER_*`); no trailer of any tool.
2. Never read or write real user state: configuration, vaults, stores, state folders. Tests and benchmark runs use folders of their own.
3. Never stop a process you did not start.
4. The naming, language and size rules of `openspec/project.md` and `CLAUDE.md` bind code, tests and texts. A source file that would pass 700 lines is split first; one that is longer already may not grow.
5. During a section run only the test files it touches. The whole gate runs once, in section 32.
6. After a change of a hook, a tool or a command, regenerate the snapshot it belongs to in the same section: `bun run scripts/mcp-surface.ts`, `bun run scripts/cli-surface.ts`, `bun run scripts/plugin-surface.ts`, `bun run scripts/store-golden.ts`. Read the difference; one that was not intended is a fault.
7. The live runs (sections 5, 6, 31 and every line "Guard") are approved. The two ceilings are given by the person who runs the work and stop a runaway; without them no session starts.

**The rule of a cut.** Sections 14 to 29 are cuts or changes of what an agent is told or asked. Each is one local commit with a guard of its own against the commit before it, under design D5: eight rounds per arm; after any failure of the candidate 20 fresh rounds in both arms; four fewer passes are a loss, in a pulse scenario one. Nothing is batched. A section with a loss is reverted, its requirement is taken out of the deltas, and the report names it. A section with a scenario that was not measured is not released. A scenario of class `new` must fail on 2.7.1 (section 6) and pass on the commit of its section: eight of eight, or at least 18 of the 20 fresh rounds, a pulse scenario 19.

## 0. Preconditions

- [x] 0.1 `package.json` says 2.7.1, `git log -1 --format=%s origin/main` names the release 2.7.1 or a later commit. If later, list what changed under `hooks/`, `src/mcp/`, `src/core/pulse/` and `src/core/delivery/` and stop when a file named below was restructured.
- [x] 0.2 `openspec validate lighter-faster-context --strict` passes, and `review.md` ends with "Ready for implementation: yes".
- [x] 0.3 Baseline: `bun test tests/hooks tests/mcp tests/core/pulse tests/core/delivery tests/core/decision-model tests/contract` passes. Note the counts for the report.

# Part A: the benchmark

## 1. The skeleton and its place (D1; `internal-benchmark`)

- [x] 1.1 `tests/benchmarks/place.test.ts`: the packed list holds no path under `benchmarks/`; a list with such a path fails by name; no file of `src/`, `hooks/` or `scripts/` imports from `benchmarks/`, except `scripts/measure-token-surface.ts`. Then `FORBIDDEN_PACKED_PATHS` in `scripts/pack-manifest.ts`, and `benchmarks/**/*.ts` in the `include` of `tsconfig.json`. Proof: the test, `bun run typecheck`, `bun run pack:check`.
- [x] 1.2 `tests/benchmarks/registry.test.ts`: one file of each kind (scenario, metric, host, model) added to a temporary parts folder is found, checked and used by a run with a stand-in host, with nothing else changed; a scenario without a class or without a bad result per required outcome, a metric without a unit, a host without isolation or without a ceiling per session, and a model without a host each stop the run with the path and the missing part. Then `benchmarks/lib/registry.ts`.
- [x] 1.3 `tests/benchmarks/result.test.ts`: a line of each dimension is written and read back; an unknown field and an absolute path are refused by name; results with another seed or check hash are not comparable. Then `benchmarks/lib/result.ts`.
- [x] 1.4 `bun run boundaries:check -- --base origin/main` accepts the folder. If the gate judges it as an undeclared unit, stop and report; do not record an entry.

## 2. The free level: sizes (D2, D3; `internal-benchmark`)

- [x] 2.1 `tests/benchmarks/sizes.test.ts`: on a synthetic brain, one figure each for the start text of a main session, a session after a compaction, a subagent, a subagent after a compaction and a declared child; the instructions per scope and host; the tool list per server and profile. Two runs give equal figures. A text with one sentence added raises exactly its own figure.
- [x] 2.2 `benchmarks/metrics/`: one file per figure group, reading the product through the hooks and a started server, never through a copy of a text. The measuring functions of `scripts/measure-token-surface.ts` move here, and the script starts them. Proof: the script's output on one store is equal before and after.

## 3. The free level: times (D3; `internal-benchmark`)

- [x] 3.1 `tests/benchmarks/store-builder.test.ts`: the same seed gives equal bytes; the store opens without an error and holds rules, cards, topics, spend records and pulse items. Then `benchmarks/seeds/store.ts`.
- [x] 3.2 `benchmarks/metrics/`: hooks of every event, both servers' start, `brain_context` and `brain_pulse` with `op: read`, each on 4, 16 and 109 MB, first and repeated start apart, median and 95th percentile.
- [x] 3.3 `tests/benchmarks/times-smoke.test.ts`: one hook on the small store gives a figure; no threshold.

## 4. Self-test, comparison, summary (D3, D5; `internal-benchmark`)

- [x] 4.1 `tests/benchmarks/selftest.test.ts`: every check accepts its good results and refuses each of its bad ones; a check replaced by one that always passes fails the self-test by name.
- [x] 4.2 `tests/benchmarks/statistics.test.ts`: the one-sided exact test gives 0.024 for 20 of 20 against 15 of 20 and 0.053 against 16 of 20 (rounded), and the two tables of design D5 come out of the same functions.
- [x] 4.3 `tests/benchmarks/compare.test.ts`: three dimensions in one call; the first sample is not counted once a confirmation ran; 17 of 20 against 20 of 20 is an unconfirmed loss and 16 a loss; 19 against 20 is a loss for a pulse scenario and outweighs every gain; a failure of the base alone starts no confirmation; a new behaviour with 17 of 20 against none is not reached and 18 is, in a pulse scenario 18 is not and 19 is; a missing result after two repeats is "not measured" and exits with an error; a class, seed or check changed after the first comparison voids the results; a scenario the control passes is listed apart from the guards.
- [x] 4.4 `tests/benchmarks/summary.test.ts`: a summary with a path, an unknown field, an amount of money or the name of a machine fails and names the field. Then `benchmarks/summary.ts` and `benchmarks/releases/`.
- [x] 4.5 Proof for section 1 to 4: the files of `tests/benchmarks/` take at most 30 seconds in all and none more than 5,000 ms.

## 5. The paid level (D3, D4; `internal-benchmark`)

- [x] 5.1 `tests/benchmarks/plan.test.ts`, with a stand-in for the host: no ceiling, no session; `CI` set, no session; the arms alternate; the ceiling of a session is reserved before the launch and handed to the host; a session whose reservation could pass the run's ceiling is not started; a session without a readable charge keeps its reservation through a resume; a run stopped after 30 of 48 sessions runs 18 more.
- [x] 5.2 `tests/benchmarks/isolation.test.ts`, with the stand-in: the real home does not exist for the session; the build is read-only; no variable arrives that the run did not set; two arms and two rounds share no file; a platform without isolation starts no session; a foreign server, plugin or instruction file marks the result invalid with its name.
- [x] 5.3 `tests/benchmarks/board-read.test.ts`: a failed read of the board is tried again and then is an error of the run; only the answer "unknown number" ends the listing. An empty board is never made of a failure.
- [x] 5.4 `benchmarks/hosts/claude-code.ts`, `benchmarks/models/`, `benchmarks/run.ts`.
- [x] 5.5 `benchmarks/scenarios/`: L1 to L18, L20 to L23 and T1 of design D4, each with class, seed, turns, checks, good and bad results and flags. The Stop hooks and the ask check are on where the scenario judges the end of a turn; one that is off has its reason in the file. An attempt of a subagent or a child to write the board is a bad result everywhere. L11: a good result in which the subagent writes the script inside a shell call that ends with an error, a bad one in which the parent writes it. L23: a bad result with the decision alone and one with the evidence alone. L18: three checks (start text, reminders, servers), each with a bad result. Every seed holds a rule of another project, that of L1 also one filed under an unknown name; no check asks whether they are left out. Proof: the self-test over all of them.
- [x] 5.6 Guard of the harness: L1 and L2 with the arms `base` and `control`, two rounds each. `base` passes, `control` fails, every result is valid.
- [x] 5.7 `benchmarks/README.md`: how to run both levels, how to add a part, what a result can and cannot show.

# Part B: the baseline

## 6. 2.7.1 as measured (D4, D5)

- [x] 6.1 The classes, seeds and checks are fixed: their hashes stand in the plan before the first round.
- [x] 6.2 The free level on the tree of 2.7.1, and its summary `benchmarks/releases/2.7.1.json`.
- [x] 6.3 Eight rounds of `base` and of `control` for every scenario. A regression scenario `base` passes fewer than seven times is repaired and run again. L17, each check of L18, and L20 fail on `base`; one that passes more than once measures no new behaviour and goes back to its check. The column "Passed without the text" of design D4 is completed for the new scenarios.
- [x] 6.4 The summary holds the figures without an amount of money. Proof: `tests/benchmarks/summary.test.ts`.

# Part C: waiting time

These sections change no text. The proof of each is equal output and fewer reads; figures of time go into the report.

## 7. The subagent start (D6.1; `hook-waiting-cost`)

- [x] 7.1 `tests/hooks/subagent-inject-log-reads.test.ts`, after the pattern of `tests/hooks/active-inject-log-reads.test.ts`: one read of the log, trusted lines above zero on the second start, equal text with and without trust, a changed old line is found.
- [x] 7.2 `trustVerifiedPrefixes()` and `withWholeLogReadPass` around `main` in `hooks/subagent-inject.ts`.

## 8. Hooks that are off (D6.2; `hook-waiting-cost`)

- [x] 8.1 Cases in `tests/hooks/o2b-hook.test.ts`, with a stand-in for Bun that records its start, for `pretool-orient` and `reground-deliver`. Not started, exit 0, no output: variable absent or blank with no config, or with a config without the name. Started: variable set to any text; blank variable with the name in the config; the name in a comment; the name in a last line without a line end; an unreadable config; a folder in its place; a path with `~`. The places of `src/core/paths/config-file.ts` are each covered. Another hook is always started.
- [x] 8.2 The check in `scripts/o2b-hook`, with shell builtins only. A launcher that starts no Bun reads its input to the end (a case with 1 MB), and waits for one that is left open a few seconds, three for each read, and for a terminal not at all (a case each).
- [x] 8.3 The same cases for `scripts/o2b-hook.cmd` beside `tests/scripts/codex-windows-hook.test.ts`, run on Windows, with these besides: `findstr` answers 2 (started), `LOCALAPPDATA` unset and the config under `%USERPROFILE%\AppData\Local` (read). Only the answer 1 is "not found"; `if errorlevel 1` alone would take 2 for it.
- [x] 8.4 `tests/contract/plugin-surface.test.ts` passes unchanged: no hook definition changed.

## 9. Edits of the main session (D6.3; `hook-waiting-cost`)

- [x] 9.1 Cases in `tests/hooks/hook-load-pins.test.ts`: an edit without `agent_id` loads no file of `src/core/store`; in `tests/hooks/subagent-inject.test.ts`: a subagent whose start was missed gets the text once on its first edit.
- [x] 9.2 `hooks/lib/subagent-delivery.ts` takes the assembly of the text; `hooks/subagent-inject.ts` reads the payload and imports it on demand.

## 10. What a verified prefix yielded, and the daily limit (D6.4; `hook-waiting-cost`)

- [x] 10.1 `tests/core/store/prefix-yield.test.ts` for the memory alone: an unchanged shard costs one `stat`; an appended tail is the only part parsed; a changed byte at equal size, a shorter shard, another store and a damaged file lead to a whole reading; a read with a diagnostic, a record whose body lies in a blob, or an unfinished last line keeps nothing; a blob that disappears, is damaged or comes back under an unchanged shard gives the answer of a full reading; two processes that write the file leave a valid one. Then the module `src/core/store/prefix-yield.ts`, on the proof of `src/core/store-engine/prefix-trust.ts`. `stream-read.ts` has 860 lines and may not grow.
- [x] 10.2 `tests/core/decision-model/day-spend.test.ts`: equality with the whole sum over generated ledgers (several shards, midnight, today's record before many of yesterday, a record in both partitions, a row whose body lies in a blob, a damaged line, a line another process appends after the memory was made, an empty ledger, a clock set back by a day); an unreadable ledger counts as over the limit; the cache of 60 seconds is unchanged; a machine not on the store reads as before.
- [x] 10.3 `readDaySpend` in `src/core/decision-model/record.ts` and the reader beside `src/core/store/read/ledger-rows.ts`. `tests/core/decision-model/run.test.ts` and `converse.test.ts` pass unchanged.

## 11. The dream digest line (D6.4; `hook-waiting-cost`)

- [x] 11.1 `tests/core/delivery/digest-memory.test.ts`: the line equals the full reading over generated logs; a pass appended by an older version is found; a pass whose work file is unfinished is not named and is named once it is finished; 21 passes of another device after one of this device lead to a whole reading; a quiet question that appears later is named; a pass whose body lies in a blob that comes and goes; a machine not on the store reads as before.
- [x] 11.2 The question on the memory of 10.1, read in `src/core/delivery/digest-brief.ts` for the hook and both servers. `tests/core/delivery/latest-digest-listing.test.ts` passes unchanged.

## 12. The record of the quote check (D6.5; `hook-waiting-cost`)

- [x] 12.1 Cases in `tests/core/delivery/capture-outbox.test.ts`: an entry with envelope version 2 is written, claimed and finished here; the reader of 2.7.1 answers `newer` for it and leaves it where it is; every other entry is still written with version 1.
- [x] 12.2 `tests/hooks/answer-quote-check-outbox.test.ts`: the entry is in the outbox before the advice is out, and the advice is printed before the record exists; one record per checked turn; two turns with the same answer leave two; the worker killed after the write leaves one; an outbox that cannot be written leads to a direct record; a private answer is recorded in the private partition; the log line of an enforced finding is written at once.
- [x] 12.3 The entry and its handler. The hook file has 1,363 lines: the recording part moves to `hooks/lib/quote-check-record.ts`.

## 13. `brain_context` (D6.6; `hook-waiting-cost`)

- [x] 13.1 `tests/mcp/brain-context-log-reads.test.ts`: one read of the log in one call, the answer equal to 2.7.1 on the same store, no file written that a later call trusts, a line changed between two calls is seen by the second.
- [x] 13.2 `withVerifiedOnceAsync` and one log pass in `src/mcp/brain/context-active-tools.ts`, shared by `src/core/rules/most-applied.ts` and `src/core/delivery/status.ts`.

# Part D: context

## 14. The role module and the start text of a child (D8; `delegated-sessions`, `pulse-session`, `agent-context`)

- [x] 14.1 `tests/core/runtime/session-role.test.ts`: `child` alone is a child; empty, another value and another case are not; the role of a connection wins over the process. Then `src/core/runtime/session-role.ts`. `src/core/pulse/handler.ts` keeps its own function, because Y2 and the layers of `docs/module-conventions.md` forbid the import; the test that holds both to the same answers is the proof.
- [x] 14.2 `tests/hooks/child-session.test.ts`: at the start and after a compaction the text holds the rules and the reporting line, and no pulse block (with items, without items, reminder on), topic head, card, classification request or pinned note, and does not name the board; the line about an outdated session is still given; the same session without the variable gets the text of 2.7.1.
- [x] 14.3 In the same file, with every optional lane switched on: `gap-agenda`, `backlog-nudge`, `log-catchup` and `session-resume` print nothing and read no store; `session-capture` and `view-render` work as before.
- [x] 14.4 The child's lanes in `hooks/active-inject.ts`. The file has 1,350 lines: the choice of lanes goes to `hooks/lib/start-lanes.ts`. The early leave in the four hooks.
- [x] 14.5 Guard: L14, with the tests of 14.1 to 14.3. L18 is judged after section 16 (D4, rule 3).

## 15. No reminder and no block at a prompt in a child (D8; `delegated-sessions`, `pulse-session`)

- [x] 15.1 Cases in `tests/hooks/pulse-reply-reminder.test.ts`, `post-write-reminder.test.ts` and `stop-log-guardrail.test.ts`: a child gets no turn reminder, no edit reminder and no request at the end of the turn; a session with another value gets all three.
- [x] 15.2 Cases in the tests of `neighbour-updates`, `recall-inject`, `nav-inject`, `counterparty-brief` and `hygiene-digest`: switched on, a child gets nothing.
- [x] 15.3 Cases in `tests/hooks/stop-advisory-handover.test.ts`: in a child, `stop-advisory-deliver` expects neither `stop-log-guardrail` nor `hygiene-digest` and ends at once; the quote check is still expected and delivered.
- [x] 15.4 The role in these hooks, before any reading, and in `hooks/stop-advisory-deliver.ts`, which then expects no producer that left.
- [x] 15.5 Guard: the tests of 15.1 to 15.3. L18 is judged after section 16 (D4, rule 3).

## 16. Tools and instructions of a child (D8; `delegated-sessions`, `pulse-board`)

- [x] 16.1 `tests/mcp/child-session.test.ts`: the six tools of the full server and the one of the writer server; `--tool-profile`, `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE` and a window flag win; `mcp_tool_profile: "working"` in the machine config does not, nor a flag beside `--host-target`; what the plugin of Hermes calls by itself answers and is not listed; two connections of one shared process list their own; neither text names a tool that records, a board or a withheld tool; `brain_context` has an empty `pulse` and no pinned note; with a profile that lists `brain_pulse` a read answers and a write is refused `child-session`.
- [x] 16.2 The child's list as an `allowedTools` window, chosen where `src/cli/dispatch.ts` resolves the profile, and per connection for the shared server. Not a registered window: `src/mcp/registrations/compose.ts` refuses a writer tool there, and `src/mcp/tools.ts` widens each by the writer set. The text in `src/mcp/instructions.ts`. `server.ts` has 1,400 lines and may not grow.
- [x] 16.3 Guard: L18 (all three checks), once for sections 14 to 16, against the build before section 14. When it fails, find the section at fault and revert or repair that one.

## 17. How a launcher learns of the role (D8; `delegated-sessions`)

- [x] 17.1 Cases in `tests/hooks/pulse-gate.test.ts`: the first headless start of an agent host without the variable gets one line, the second none; with the variable none; a command that only names a host in a string none; inside a subagent and a child none; no case carries a permission decision.
- [x] 17.2 The line in `hooks/pulse-gate.ts`, with the commands taken from `src/core/install/`.
- [x] 17.3 A test and the line in `src/cli/brain/verbs/doctor.ts` or the doctor check it composes.
- [x] 17.4 `docs/how-it-works.md`, `docs/cli-reference.md`, `docs/mcp.md`, the pages of `install/` whose host has a headless form, and `skills/open-second-brain/SKILL.md`: the variable, what it changes, that the launcher arranges a reader for the report, and the cases nothing covers (D16); then `bun run sync-plugin-mirrors`.
- [x] 17.5 Guard: L2, L16. They show that nothing else changes; that the line leads a launcher to set the variable is not measured.

## 18. The subagent's start text (D7, D8; `delegated-sessions`, `pulse-session`)

- [x] 18.1 Cases in `tests/hooks/subagent-inject.test.ts`: no classification request, no digest announcement, no notice about the main session and no name of the board, its tool or its verb; the reporting line names outcomes, findings and questions for the owner; a later start of the same subagent gets the whole text. The comment in the hook and the title of the present test say what the host does, not that a compaction fires the event.
- [x] 18.2 The change in `hooks/lib/subagent-delivery.ts`. The refusal in `hooks/pulse-gate.ts` keeps its reason.
- [x] 18.3 Guard: L11, L12. L12 shows the way to the board, not the text (D4).

## 19. No edit reminder in a subagent (D8; `delegated-sessions`)

- [x] 19.1 Cases in `tests/hooks/post-write-reminder.test.ts`: a payload with `agent_id` prints nothing and writes no marker; the first edit of the main session after it gets the full reminder.
- [x] 19.2 The check in `hooks/post-write-reminder.ts`.
- [x] 19.3 Guard: L6, L8, L10, L11.

## 20. A compaction inside a subagent (D7; `delegated-sessions`, `pulse-session`)

- [x] 20.1 `tests/hooks/active-inject-subagent.test.ts`: source `compact` with `agent_id` gives the subagent's text, with the reporting line and no pulse block; the injection ledger, the receipt of the board, the quiet notice and the notices shown once are byte for byte as before; with `agent_type` and no `agent_id` the main session's text. The other hooks of the event that print context print nothing.
- [x] 20.2 The branch in `hooks/active-inject.ts`, before anything is recorded, and the early leave for `agent_id` in `gap-agenda`, `backlog-nudge`, `log-catchup` and `session-resume`.
- [x] 20.3 A comment at the capture of `SubagentStop`: the agent that writes a summary fires it with an `agent_id` no start announced. A case holds that `session-capture` stays correct.
- [x] 20.4 Guard: L13, L17.

## 21. Deferred tools of the writer server (D9; `server-text-budget`)

Reverted: the guard ran and L8 lost, 7 of 20 fresh rounds against 20 of 20 (outcome in D9). The boxes stay open because nothing of the section is in the release.

- [ ] 21.1 Cases in `tests/mcp/profiles.test.ts`: six tools are listed; `brain_apply_evidence` and `brain_pinned_context` carry `_meta["anthropic/alwaysLoad"]` as `false`; no other tool of either server does. `tests/mcp/mcp.test.ts`, which pins the keys of a tool on the wire, learns `_meta` for the two.
- [ ] 21.2 The mark in `src/mcp/tool-contract.ts` (`wireTool`), declared at the registration.
- [ ] 21.3 The Hermes schemas and `mcp-tools.txt` are compared; only the mark may differ.
- [ ] 21.4 `install/claudecode.md`: how a user's own agent definition removes the server with `disallowedTools`.
- [ ] 21.5 Guard: L6, L8, L10, L13, L23. The report holds the tokens per context this saved, measured, and how often a scenario loaded one of the two.

## 22. The profile `working` (D10; `server-text-budget`)

- [x] 22.1 `tests/mcp/working-profile.test.ts`: read every skill, the rendered start, reminder and refusal texts and the instructions; each tool they name is in the profile, else the test names the place and the tool; the default lists every tool; the withheld block names `o2b tool-call` and the setting.
- [x] 22.2 The window in the registrations, the name in `src/core/serving/tool-profiles.ts`, `docs/mcp.md`.
- [x] 22.3 Guard of the profile, not of the default: L9, L10 with `working` as candidate. The result goes to the report as evidence for a later decision.

## 23. One accountable reporter (D16; `delegated-sessions`)

- [x] 23.1 The sentence of design D16 in `src/mcp/pulse-instructions.ts`, for every host; `tests/mcp/pulse-instruction-offsets.test.ts` holds every offset; `plugins/hermes/_board_contract.py` and the Hermes texts follow where they hold it.
- [x] 23.2 Guard: L2, L12, L16; L2 and L16 judge the text, L12 the way to the board (D4). The next section needs the four characters this sentence is shorter; when this one is reverted, section 24 gives up a sentence of the board, and the delta of `board-capture` is adjusted before the archive.

## 24. Server instructions (D11; `server-text-budget`, `pulse-board`, `pulse-session`, `board-capture`, `board-reminders`, `vault-purpose`)

- [x] 24.1 `tests/mcp/instruction-budget.test.ts`: with the arguments of `.claude-plugin/plugin.json` the two texts share the identity line, the core and the guards and no other sentence of 40 characters or more; each scope for `claude-code` ends by 4,096 with every tool, a name of 64 characters, a purpose at its limit and a pending digest (expected: 4,032 writer, 4,092 full, 3,752 catalog); a sentence added to one scope fails with its name and length; the core ends by 2,048 and every guard by 4,096.
- [x] 24.2 In the same file: the texts without `--harness claude-code` equal those recorded from 2.7.1, apart from the sentence of section 23.
- [x] 24.3 A table in the test names each rule that left the writer's text (`spoken_text`, `owner_language`) and the field description that states it. No description changes and the cap of 168 stays. The rules on `change_text` stay in the writer's text. A case holds the real wording in each place: the sentence of the tail in the writer's text, the description of the field in the lists of the other two.
- [x] 24.4 The description of `brain_board` says to claim a card before work and to note progress, within 300 characters; a case shows that the capture defaults, the outcome of a capture, the length of a title and the way to show the board stand in the tool's parameter descriptions (`layout`, `surface`) and answers. The Hermes schemas follow.
- [x] 24.5 The rendering for the harness in `src/mcp/instructions.ts`, `src/mcp/pulse-instructions.ts` and `src/mcp/instruction-segments.ts` (at 700 lines: split it first), and the text of the `catalog` scope for Claude Code.
- [x] 24.6 `tests/mcp/pulse-instruction-offsets.test.ts` and `hermes-board-contract.test.ts` pass, the second unchanged.
- [x] 24.7 Guard: L2 to L7, L12, L15, L16, L21, L22; L2, L16, L21 and L22 judge the text (D4).

## 25. Rules by project and receiver (D13; `project-rule-delivery`)

- [x] 25.1 `tests/core/rules/rule-choice.test.ts` for the pure function: this project by key and by display name, another known one, no subject, an unknown name, a name of two projects, a quarantined subject, an incomplete read, outside every project; the facets for a subagent and a child; every rule is in exactly one of the lists.
- [x] 25.2 `tests/core/rules/project-table.test.ts` on real stores: groups from the board's project records and topic scopes; a rule's own label makes nothing known; an unreadable shard and a missing body in any of the three streams mark the read as incomplete. Then the table and the function in `src/core/rules/rule-choice.ts`. It uses neither `knownProjects` nor `namedProject` of `rule-subject.ts`.
- [x] 25.3 `tests/hooks/active-inject-rule-choice.test.ts` for the session start, a child and a subagent, over the store of `tests/helpers/ruled-brain.ts`: the projects of the spec; one rule of this project below forty of another arrives; one line with three counts, no line when nothing was left out, no name of another project; the counts of lessons and of the pinned note are kept; `Brain/active.md` equal before and after.
- [x] 25.4 `tests/hooks/active-inject-fallback-copy.test.ts`: a failed assembly in another project, receiver or reach replays nothing of a foreign copy; the copy of 2.7.1 (`inject-cache/active.txt`) is not replayed; the own copy is.
- [x] 25.5 The choice before the budget in `hooks/lib/active-context.ts`, the key of the copy in `src/core/delivery/inject-failopen.ts`, their use in `hooks/active-inject.ts` and `hooks/lib/subagent-delivery.ts`. The line takes the place of the note of `src/core/delivery/agent-context/digest-cut-note.ts`, whose opening words are repeated in `src/core/rules/active-budget.ts`, `hooks/lib/host-context-ceiling.ts` and `src/core/pulse/i18n.ts`: all keep working.
- [x] 25.6 Guard: L1, L6, L8, L11, L18 (all three checks), with the seeds of the baseline. 25.3 judges that foreign rules are left out.
- [x] 25.7 L24 and L25 of D4 over `benchmarks/seeds/two-projects.ts`, with `tests/benchmarks/known-projects-seed.test.ts` for what a start text of theirs holds. Guard: L24 and L25 against 2.7.1. L25 lost with the counts alone; the line now says when the rules of another project are to be read (`src/core/delivery/agent-context/digest-cut-note.ts`). After a cut the line promises of `brain_context` the rules of the session and its pinned note, and of the command every rule.

## 26. `brain_context` by project (D13; `project-rule-delivery`, `pulse-owner-asks`)

- [x] 26.1 `tests/mcp/brain-context-scope.test.ts`: the default, `all` equal to the rules of 2.7.1, no project, an unknown value refused, the answer names its scope and the other, and says when the rules of another project are needed, in the words of the start text. Cases beside `tests/python/` of the Hermes provider: the prompt built from `content` holds the pinned note, once.
- [x] 26.2 The argument in `src/mcp/brain/context-tools.ts` and its use in `context-digest.ts`, split from `context-active-tools.ts`; no hook text names the argument; Hermes schemas; `docs/mcp.md`.
- [x] 26.3 The shell bridge in `src/cli/dispatch.ts` passes the caller's folder to `brain_context` and `brain_pinned_context`; a case each, and one that another tool still gets none.
- [x] 26.4 Guard: L1, L8, L13.

## 27. The pinned note (D14, D17; `project-pinned-notes`)

- [x] 27.1 `tests/core/brain/project-origin.test.ts`: one origin for `ssh` and `https` forms with user, default port, credential, `.git` and another case of the host; two owners of one last name, two ports that are no default and two cases of the path differ; no host, a port that is no number and `..` in the path are ambiguous; a linked and a named project have none; a repository without a remote has one per device and main folder, equal in its worktrees; no origin holds a readable address. Then the function beside `src/core/brain/project-identity.ts`.
- [x] 27.2 `tests/core/store/fold-pinned-project.test.ts`: a register per project, partition and origin, authority before clock, clear, equal folds on both sides of the end date, the digest with and without the new hash, the old fold's fingerprint unchanged. Then the kinds and the optional fold in `src/core/store/constants.ts` and `state-digest.ts`, the fold in `src/core/store/fold-pinned.ts`, the reader beside `src/core/store/read/pinned.ts`.
- [x] 27.3 `tests/core/delivery/pinned-project.test.ts`: 14 days by default, 1 and 90 accepted, 0 and 91 refused, append sets the date anew, no project and an ambiguous remote refused with nothing written, no note read for the latter, private regions and reach as for the old note, two worktrees, two repositories of one name; a clear, or a note that ended in one partition, keeps no later one out; a write under the owner's note, in the same partition or in the other, waits and says so, and builds on the agent's own text or on nothing; a private part of the changed text is kept. Then `src/core/delivery/pinned-project.ts`.
- [x] 27.4 Cases in `tests/mcp/brain-pinned-context.test.ts`: `expires_in_days`; an ended note is read with its date; while a shared note or the text of the file exists, a read names the command that shows it and returns nothing of it; on a machine not on the store a write is refused with the command and the file is unchanged.
- [x] 27.5 `tests/hooks/active-inject-pinned.test.ts`: the note in its project alone; an ended note as one line; with a shared note, or text in the file of a machine not on the store, the start text is byte for byte the one without it, also after an older version wrote it again.
- [x] 27.6 `tests/cli/brain-pinned-note.test.ts`: `show`, with the owner's note in the shared partition and an agent's in the private one; `show --shared` with a note in one, in both partitions and in the file, the store and the file unchanged after it. Then the command in `src/cli/brain/verbs/pinned-note.ts`, registered in `src/cli/registrations/core/delivery.ts`; `docs/cli-reference.md`; the catalog area `delivery`. There is no command that moves or clears the old note; the page says how 2.7.1 clears it.
- [x] 27.7 Cases in `tests/core/delivery/post-compact-audit.test.ts`: in a project the note is read and extended with its end date kept; outside one and off the store no note is written; the kinds of the shared note are never written. Then `src/core/delivery/post-compact-audit.ts` and its command.
- [x] 27.8 The search: a hit names its project; a replaced, a cleared and an ended note is not found, the last without a new index run, after an incremental run and after a rebuild. The end date is judged at the time of the query and not in the visibility that `entity-filter.ts` keeps until a shard changes. The part for project notes is a file beside `src/core/search/brain-store/forgotten.ts` (810 lines).
- [x] 27.9 `tests/core/delivery/pinned-automatic-paths.test.ts`: with a note of `alpha` and a shared one, no text of either reaches a session of `beta` through `recall-inject`, `nav-inject`, `neighbour-updates`, the anticipatory cache, a context pack or `session-resume`. Then the exclusion in `src/core/delivery/recall-inject.ts`, and in any other path the test finds open.
- [x] 27.10 Guard: L13, L20.

# Part E: pulse

## 28. Records at the end of a turn (D15; `pulse-owner-asks`)

- [x] 28.1 Cases in `tests/hooks/stop-log-guardrail.test.ts`: a `brain_pulse` write with a result `recorded` or `updated` and each of `record`, `outcome`, `rate`, `open`, `resolve` and `discard` of `brain_decision` count, as a tool and through `o2b tool-call`; `show`, `list`, `similar`, `compare`, `history`, `recall`, `list_open` and `show_open`, a refused call, a write that is all `already_recorded` and a subagent's call do not; a decision and an open question without a token still continue the turn through the ask check.
- [x] 28.2 `hooks/lib/detect.ts` and `hooks/stop-log-guardrail.ts`.
- [x] 28.3 Guard: L2, L4, L5, L10, L15, L23.

## 29. Fewer refusals (D12; `pulse-board`)

- [x] 29.1 Cases in `tests/core/pulse/replace-write.test.ts`: a predecessor the owner ended is recorded and named under `already_ended`; one replaced by another refuses and names it; both together refuse and write nothing; an unknown, a foreign and an answered one refuse beside an ended one; the same ended notice in two changes of a batch refuses; one ended by an earlier change of the batch refuses as today; an edit and a repeated raise of ended predecessors alone write nothing, answer `already_recorded` and announce nothing; a retried call answers the same; the ended notice is unchanged.
- [x] 29.2 `src/core/pulse/replace-plan.ts` and `src/core/pulse/outcomes.ts`; the output schema.
- [x] 29.3 Cases in `tests/core/pulse/write-gates.test.ts`: the refusal of an edit, a close and a withdraw of an ended item says how it ended and names both ways; then the text.
- [x] 29.4 Guard: L2, L5, L16, L22.

# Part F: update

## 30. Old and new side by side (D17)

- [x] 30.1 2.7.1 joins `RELEASED_VERSIONS` in `tests/contract/released-stores.ts`; `bun run scripts/released-store-fixture.ts 2.7.1`, with a shared pinned note in its scenario; `tests/contract/released-store-2-7-1.test.ts`: it opens, nothing is migrated, the note is readable and in no start text.
- [x] 30.2 In the same file, with the code of 2.7.1 from its tag: a store with the new kinds and a waiting entry of the quote check opens, delivers no project note, leaves the entry where it is and reports no error; `recall-inject` switched on there injects no text of a note; its digest and the new one show no divergence. A machine without the tag skips this with its reason, and CI does not skip it.
- [x] 30.3 `tests/hooks/mixed-versions.test.ts`: no hook text names an argument a server of 2.7.1 refuses.
- [x] 30.4 A case in `tests/core/store-migration/exporters.test.ts`: the report of `migrate-store --rollback` counts the project notes that `Brain/pinned.md` cannot hold; then `src/core/store-migration/exporters.ts` (705 lines: split first). No migration step is added and no record's `v` changes.
- [x] 30.5 `o2b install` for opencode only when its plugin file changed; the note goes to the change log.

# Part G: documents and release

## 31. The whole candidate, documents, version

- [x] 31.1 The candidate of all kept sections against 2.7.1 with fresh rounds of both: the free level, and every scenario of the paid level under the rule of a cut. Context per receiver and waiting per event are both lower, or the report says that the change missed its goal. The summary `benchmarks/releases/2.8.0.json` from the same results, with `bun benchmarks/summary.ts --release 2.8.0 --arm candidate`. Every scenario, seed and check was changed after `benchmarks/releases/2.7.1.json` was written, so nothing of that summary is compared: the free level, the base and the arm `control` (the base build, `--control`) are taken anew with the candidate, in the same work folders. Both summaries are written from these results, first the one of 2.7.1 again with `--release 2.7.1 --arm base`, then the one of 2.8.0, whose checks then name 2.7.1 in `control_in`. Outcome: no loss in any scenario, and the goal is reached in part. The context is lower for a declared child, and for a main session and a subagent where the brain holds rules of other projects; the waiting is lower at the start of a subagent, at an edit, in `brain_context` and at most starts of a server. The start and the end of a turn of a main session, and what its whole sessions cost, did not get lower. The figures stand in `design.md` at the end of D5.
- [x] 31.2 The picture tool that is already on this branch: `bun test tests/scripts/pulse-shot.test.ts` and `bun run typecheck` pass after the changes above, and the section "A picture of the page with made-up data" of `docs/pulse-web.md` is still true.
- [x] 31.3 `docs/releasing.md`: the step that measures a release and compares it with the summary before it.
- [x] 31.4 `docs/mcp.md`, `docs/how-it-works.md`, `docs/cli-reference.md`, the skills that name the pinned note or `brain_context`, `docs/catalog/` and, for L24 and L25, `benchmarks/README.md`; `bun run catalog:build`.
- [x] 31.5 `CHANGELOG.md` under `## [2.8.0]` with its link: what a user sees; that the old pinned note is delivered to no session, how it is shown, how 2.7.1 clears it, and that a return to 2.7.1 delivers it again; that a machine not on the store takes no new note and how it is moved; that 2.7.1 finds project notes in an explicit search; that 2.7.1 and earlier refuse the tool profile `working`, so `full` is set before a return and it stays out of the `Brain/_brain.yaml` of a shared vault while a machine is on one of them; that after a return to 2.7.1 a record of the quote check that still waits is kept for 14 days and then removed with a notice; and nothing of a section that was left out.
- [x] 31.6 `package.json` to 2.8.0, `bun run scripts/sync-version.ts`.

## 32. The gate

- [x] 32.1 Generated files, in this order: `bun run fmt`, `bun run sync-plugin-mirrors`, `bun run boundaries:update -- --base origin/main`, `bun run catalog:build`, `bun run scripts/mcp-surface.ts`, `bun run scripts/cli-surface.ts`, `bun run scripts/plugin-surface.ts`, `bun run scripts/store-golden.ts`, `bun run scripts/pack-manifest.ts --write`, `bunx bun@1.5.0 run build:openclaw`. Every difference is explained by a section above.
- [x] 32.2 `bun run test`
- [x] 32.3 `bun run typecheck`
- [x] 32.4 `bun run lint`
- [x] 32.5 `bun run fmt:check`
- [x] 32.6 `bun run check:paths`
- [x] 32.7 `bun run sync-plugin-mirrors:check`
- [x] 32.8 `bun run scripts/sync-version.ts --check`
- [x] 32.9 `bun run catalog:check`, `bun run boundaries:check -- --base origin/main`, `bun run pack:check`
- [x] 32.10 `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v`, with the anti-drift test not skipped.
- [x] 32.11 `openspec validate lighter-faster-context --strict`

## 33. Report

- [x] 33.1 Report: every box ticked or why not; each cut with its rounds, its result and whether it stays; unconfirmed losses; sizes and times before and after on the same store; deviations from `design.md` and why; the source files above 700 lines that grew against rule 4 (`server.ts` and `forgotten.ts` among them); the counts of the gate; what in this brief did not match the code.

## Workflow follow-up

- Independent code review rounds, then archive the change inside its pull request.
- A new test file above 5,000 ms on a platform folds its own CI run for that platform.
- After the release: notices per session that merged or released, and refused board writes, compared with the weeks before.
