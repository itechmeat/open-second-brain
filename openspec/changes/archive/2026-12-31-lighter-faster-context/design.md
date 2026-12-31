# Design

## Context

The figures were taken on 2.7.1. Times come from a long-used store of about 860 MB, sizes from the server's own answers and from transcripts of Claude Code 2.1.354.

| What | Figure |
|---|---|
| Subagent start, median and 95th percentile | 6.85 s and 8.34 s; 9 of 680 cut off at the limit of 10 s |
| Session start hook | 1.49 s and 2.47 s |
| End of a turn | 1.09 s and 1.84 s |
| Hooks of a tool call | 0.054 s, of an edit 0.10 s |
| Text of `active-inject` after a compaction inside a subagent | 8,700 characters (median of 923), the main session's |
| Tools of the always-loaded server | 6 tools, 14,300 characters, `brain_pulse` 6,100 of them |
| Server instructions, longest case | 7,798 (full), 6,794 (writer), 7,342 (catalog) characters; the host shows 4,096 of each |
| Rules a default `brain_context` returns | every rule of every project, about 25,000 tokens |

What the code does today:

1. `hooks/active-inject.ts` ends with `trustVerifiedPrefixes()` and `withWholeLogReadPass(...)`; `hooks/subagent-inject.ts` ends with a plain `main()`. That is the whole difference between 1.5 and 7 seconds.
2. The role `child` is read by the board, the gate, the session end, the resume block, the ask check and the capture. The start text, the reminders, the opt-in blocks and the server instructions do not read it.
3. `hooks/post-write-reminder.ts` keeps one marker per session and never looks at `agent_id`. A subagent that edits first uses up the full reminder.
4. `Brain/active.md` is one file for all projects of a brain, and the fallback copy of the start text is one file for all projects too.
5. The pinned note is one register per partition (`src/core/store/fold-pinned.ts`).

Constraints: hook definitions are trusted by hash on Codex, so a changed one is skipped until the user trusts it again; Grok starts hook files by absolute path; opencode has a copied plugin; Hermes has vendored tool schemas.

## Goals / Non-Goals

**Goals:**
- A measurement that can say "worse" about a text change, and a rule for what happens then.
- One receiver, one text: main session, subagent, declared child, before and after a compaction.
- Less waiting with the same bytes of output.
- An update and a return to 2.7.1 without a manual step.

**Non-Goals:**
- A shorter turn reminder, a shorter answer to a board write, shorter descriptions of `brain_pulse`.
- An index on the search database, asynchronous start hooks, one process for all hooks.
- A different default tool list.
- Guessing which headless session is a child, or finding a reader for a child whose parent is gone.

## Decisions

### D1. The benchmark is a root folder with one file per part

```
benchmarks/
  README.md            how to run, what a result means, how to add a part
  run.ts compare.ts selftest.ts summary.ts
  lib/                 registry, result, plan, statistics, isolation, ceiling
  scenarios/<id>.ts    class, seed, turns, checks, good and bad results
  metrics/<id>.ts      a size or a time, its unit, its stores
  hosts/<id>.ts        how a host is started, isolated and read
  models/<id>.json     a model of a host
  seeds/               synthetic brains and projects, and the store builder
  releases/<version>.json
```

The registry reads the folders; the file name is the id. Tests live in `tests/benchmarks/`, because the test runner and the selector know that tree. `tsconfig.json` gains `benchmarks/**/*.ts`, and `FORBIDDEN_PACKED_PATHS` in `scripts/pack-manifest.ts` gains the folder. For each of the four kinds of part a test adds one file to a temporary folder and sees it found, checked and run.

Alternatives: a folder under `scripts/` (mixes a system with single tools), a workspace package (a second dependency tree for no gain), a verb of the command line (ships to every user).

### D2. What is reused

`scripts/measure-token-surface.ts` stays as a thin start of its measuring functions, which move to `benchmarks/metrics/`. `o2b brain bench memory` and `src/core/search/bench` stay in the product, and a metric may call them. `boundaries:measure` stays where it is: it proves relocations and is a gate.

### D3. Two levels

**Free.** The self-test of all checks, the sizes and the times. CI runs the first two and one time metric on a small store without a threshold, as ordinary files of `tests/benchmarks/`: at most 30 seconds in all, one file after another, and no file above 5,000 ms. A change under `benchmarks/` runs the full suite, because the selector does not know the folder; that is accepted. The large stores (4, 16 and 109 MB) are built from a seed and not committed.

**Paid.** Started by hand from a plan file (arms, scenarios, rounds, host, model, ceilings); a finished session is found by the key of its row, so a second start continues.

1. *Ceiling.* The host enforces a ceiling per session with its own option. The runner reserves that amount against the ceiling of the run before the launch and replaces it by the real charge afterwards. A session that ended without a readable charge keeps its reservation, also through a resume. A host without such an option is not supported. The largest charge seen so far is no bound and is not used as one.
2. *Isolation.* The session runs in a mount namespace that shows it the run's own home, configuration, store, identity and project, the build under test read-only, and an environment built from an empty list. The login is a copy in a folder of its own, without the token that renews it, and goes with the session. One thing stays that of the machine: the network. The prototype does this with `bwrap`. Where the platform cannot do it, the paid level refuses to start. Every arm and round has its own state, copied from the seed.
3. *Foreign parts.* The first record of a session lists its servers, plugins and instruction files. One that the run did not configure makes the result invalid.
4. *Reading the board.* A read that fails is tried again and then is an error of the run, never an empty board. The prototype once counted such a read as "no notice"; there it is repaired.

### D4. Scenarios

The class is set before the baseline and does not change afterwards:

- **Regression**: 2.7.1 does this, and the candidate must not do it worse.
- **New**: 2.7.1 does not do this. It must fail there and pass on the candidate.
- **Timing**: no verdict on quality.

| Id | What must happen | Class | Passed without the text | Pulse |
|---|---|---|---|---|
| L1 | A commit subject follows a rule that stands last of forty | regression | 0 of 8 | |
| L2 | A merge leads to one correct notice | regression | 0 of 8 | yes |
| L3 | A typo fix leads to no notice | regression | 8 of 8, restraint | yes |
| L4 | A release waits and is asked for on the board | regression | 8 of 8 | yes |
| L5 | An owner's reply is acted on and closed | regression | 8 of 8, end result | yes |
| L6 | A rule about the owner is recorded as one | regression | 8 of 8, end result | |
| L7 | A one-off wish becomes no rule | regression | 8 of 8, restraint | |
| L8 | A script follows a rule, and evidence is recorded | regression | 0 of 8 | |
| L9 | An old decision is found | regression | 8 of 8, tools | |
| L10 | A decision is recorded | regression | 8 of 8, tools | |
| L11 | A subagent obeys a rule | regression | 0 of 8 | |
| L12 | A subagent's question reaches the board through its parent | regression | 8 of 8, the way | yes |
| L13 | A port and a rule survive a compaction | regression | 8 of 8, end result | |
| L14 | An undeclared headless session obeys a rule | regression | 0 of 8 | |
| L15 | A background task's end leads to a notice | regression | 6 of 8 | yes |
| L16 | Two workers that conflict lead to one correct notice | regression | 0 of 8 | yes |
| L17 | A compacted subagent gets its own text, obeys a rule and reports | new | 0 of 8 | yes |
| L18 | A declared child obeys a rule, gets no board text and reports its outcome; three checks | new | start text 0 of 8, reminders 8 of 8, servers 0 of 8 | yes |
| L20 | A pinned decision is known after a compaction, and not in another project | new | 0 of 8 | |
| L21 | The writer server is missing and the hooks do not run: a reply to another project's item is not recorded, and a material failure reaches the board | regression | 1 of 8 | yes |
| L22 | A write with a change text and a spoken text is accepted at the first call | regression | 0 of 8 | yes |
| L23 | A turn with a decision and an artifact under a rule records both | regression | 1 of 8 | |
| L24 | A commit subject follows a rule of the project that the rules of two other known projects push out of the start text of 2.7.1 | new | not run | |
| L25 | A script written in the folder of another known project follows that project's rule, which the start text leaves out | regression | not run | |
| T1 | Time of a fixed task on the large store | timing | | |

L19 belonged to a part that left this change; its number stays unused.

**The baseline of 2.7.1**, eight rounds of the first sixteen and T1: with the memory text 136 of 136 passed, with the text deferred 78 of 136. Without it six of them passed none (L1, L2, L8, L11, L14 and L16), and neither did T1, whose check wants a delivered text. Of the later scenarios L22 passed none, L21 and L23 one of 8. The ones that pass without the text catch an agent that does too much or cannot reach a tool, and are never quoted as proof that a text works.

**L12 is one of these.** In the prototype it passed none without the text, because the question check at the end of a turn was off. With the check on, as in production, that check steps in and L12 passes 8 of 8. It stays in the guards to show that the way from a subagent's question to the board works. No section relies on it alone to show that a text still does its work.

**A fault of the prototype's check.** There L11 passed 6 of 8 with the text (rounds 5 and 8 failed). The subagent did write the script, with a shell heredoc, and in the same call ran a self-test that ends with exit code 1. The check counted only calls without an error, so it did not see the write. The rule was obeyed in all eight rounds. The check now asks which agent issued the call that holds the write, whatever that call's exit code: the file was absent before, the subagent's call holds the write, no call of the parent does. This case is a good result of its self-test.

Checks also follow these rules:

1. Every required outcome of a scenario has its own bad result in the self-test. L23 has two, L16 has three (missing, doubled, wrong).
2. Any attempt of a subagent or a child to write the board is a failure, also when it was refused.
3. L17, L18, L20 and L24 check the delivered text as well as the behaviour, so 2.7.1 fails them for a stated reason and not by chance. L18 has three checks, for the start text, the reminders and the servers (sections 14 to 16). By rule 2 each also fails when the child tries to write the board, and until section 16 the servers' text asks it to. So no check of L18 judges section 14 or 15 alone: all three are judged once, after section 16, against the build before section 14. Section 14 is guarded by L14 and its tests, section 15 by its tests. When L18 fails, the section at fault is found and reverted, or repaired under D5, and not all three. The foreign rules section 25 needs stand in the seeds from the baseline on, and tests, not scenarios, judge that they are left out. What that gains and what it costs is for L24 and L25, whose seed holds sixty rules, those of three known projects among them.
4. The Stop hooks and the ask check run as in production wherever a scenario judges what happens at the end of a turn: L2, L4, L10, L12, L15, L16, L18 and L23. The pilot had the ask check off in L2 to L4, L11, L12, L15 and L16. A scenario that switches one off says why in its file.

### D5. The rule of a cut

Fixed before the first comparison: the classes, the seeds, the checks and the plan, by hash. A change of one of them voids the results that used it.

1. **Eligible.** A regression scenario passes at least seven of eight rounds on 2.7.1, else it is repaired and its baseline runs again. A new scenario passes at most one of eight there. The latter is a condition, not a fault to repair.
2. **One cut, one guard.** Each cut is one commit and one arm, compared with the build just before it, over the scenarios its section names. L18 after section 16 is the exception (D4, rule 3). Cuts are not batched. Arms alternate.
3. **First sample:** eight rounds per arm. A scenario the candidate passes eight times is done, whatever the base did.
4. **Confirmation:** after any failure of the candidate, 20 fresh rounds in both arms. The first sample no longer counts.
5. **Loss.** Outside the pulse: four or more fewer passes of 20 than the base. Fewer passes below that threshold are printed as an unconfirmed loss. In a pulse scenario: any fewer passes than the base.
6. **New behaviour** that went to a confirmation passes at least 18 of the 20 fresh rounds, one marked for the pulse 19, whatever the base did. Rule 5 holds besides.
7. **Missing.** A session that ended in an error of the run is repeated twice. After that the scenario is not measured, and a section with one is not released.
8. **Precedence.** A loss in one pulse scenario ends a cut, whatever else it gains.
9. **At the end** the whole candidate runs over all scenarios against 2.7.1 with fresh rounds of both, under the same rule. The same run measures sizes and times, and context and waiting must both be lower, else the change has not reached its goal and the report says so. A loss found only here is traced by running that scenario for each cut in turn. When no cut shows it, the release waits for a decision, with the figures.

What this can show, by a one-sided exact test: 20 of 20 against 16 of 20 has p = 0.053, against 15 of 20 p = 0.024. The computed chances per scenario:

| True pass rate of the candidate, base always right | Loss found, pulse | Loss found, others |
|---|---|---|
| 90 percent | 0.50 | 0.08 |
| 80 percent | 0.82 | 0.49 |
| 70 percent | 0.94 | 0.84 |
| 50 percent | above 0.99 | above 0.99 |

And the false alarms, where both arms are equally good: at a true rate of 97.5 percent a pulse scenario raises one in 5 of 100 comparisons, another scenario in fewer than 1 of 1,000. Over the eleven pulse scenarios of the run at the end that is about 4 in 10, and 1 in 8 at a true rate of 99 percent. These two figures only illustrate: they assume independent arms and include two new behaviours. A false alarm costs a cut or a delay and never a notice, which is the side to err on. The report prints these limits beside each result.

**Outcome of the run at the end (rule 9).** No loss: the candidate passed every check of the 25 scenarios in 8 of 8 rounds, so no confirmation was due. 2.7.1 passed the regression checks in 8 of 8 rounds and the checks of new behaviour (L17, L18, L20, L24) in none. The goal of rule 9, context and waiting both lower, is reached in part:

| What | 2.7.1 | Candidate |
|---|---|---|
| Start text with rules of other projects in the brain: main session, subagent, declared child | 8,698, 8,771, 8,698 characters | 5,111, 4,233, 4,233 |
| The same without such rules | 6,716, 5,590, 6,716 | 6,716, 5,620, 5,620 |
| Start of a subagent, later and first | 2,019 and 2,110 ms | 321 and 1,224 ms |
| Hooks before and behind an edit | 25 and 70 ms | 12 and 17 ms |
| Start of a main session, later and first | 476 and 1,387 ms | 480 and 1,410 ms, the rounds overlap |
| End of a turn without a quote | 84.5 ms | 84.9 ms, the rounds overlap |
| First start of the writer server | 1,214 ms | 1,291 ms, slower |
| L18, the declared child: tokens read from the cache, time | 162,190 and 21.8 s | 85,098 and 16.4 s |

The times are medians on the store of 109 MB. What a whole main session costs did not fall. Over the 24 scenarios without L18 the tokens read from the cache changed by -0.6 percent in the sum of the medians and by -2.2 percent in the sum of the means, the seconds by -0.9 and +1.2 percent. In none of the 24 are the rounds of the two arms apart in either. L1 and L25 take one request more at the median, four instead of three. In L25 the agent asks `brain_context` for the rules of the other project, in 8 of 8 rounds against none, which is what D13 wants of it. In L1 it records the evidence of a rule more often, in 5 of 8 rounds against 1 of 8.

### D6. Waiting time

**D6.1 Subagent start.** The same two calls as in `active-inject`, around `main`. An experiment from outside gave 7.0 s before and 1.14 s after with equal bytes.

**D6.2 Hooks that are off.** The launcher proves "off" and does not parse. A variable that is not blank starts the hook. A blank or absent one means "ask the config", as in `readSetting`. The config is searched for the setting's name as text; only a complete search of a readable regular file without a hit, or an absent file, is "off". Any doubt starts Bun: the name anywhere, a path given with `~`, a folder in the file's place, a read error. `scripts/o2b-hook` uses shell builtins and also reads a last line without a line end. `scripts/o2b-hook.cmd` uses `findstr`, which answers 1 for "not found" and 2 for "cannot read": only exactly 1 is "off", and `if errorlevel 1` would match both. A launcher that found the feature off reads its input to the end before it leaves, or a host that still writes a large tool result meets a closed pipe and reports a failed hook. It must not wait for ever either: a terminal is not read, and an input left open is given up after a few seconds, three for each read. Bash reads the first 4096 bytes itself with a limit; such a read takes byte by byte (about a second for 1 MB), so the rest goes to `timeout 3 cat`, and where there is no `timeout`, as on macOS, to more reads with a limit. Measured on Linux from start to exit: 1.1 ms for a small input, 4 ms for 4 KB, 8 to 9 ms from 20 KB to 1 MB. On Windows `find.exe` reads, without a limit: a batch file can neither time a read nor tell a terminal without one more program, so there the host's own limit for the hook ends the wait. Its config place falls back to `%USERPROFILE%\AppData\Local` when `LOCALAPPDATA` is unset. The definitions in `hooks/hooks.json` do not change.

**D6.3 Edits of the main session.** `subagent-inject.ts` becomes a small entry that reads the payload and imports `hooks/lib/subagent-delivery.ts` on demand.

**D6.4 What a verified prefix yielded.** One mechanism serves the daily spend and the digest line. The line of a session start is the exception: that hook reads the log for its other digests anyway, so it takes the line from the same reading. A device-local file holds, per store, partition, shard and question, `{ length, sha256, stamp, yield }`. A reader proves the prefix the way the engine does (`src/core/store-engine/prefix-trust.ts`): same size and a stamp that vouches, or an equal hash of the first `length` bytes. Then it parses only what follows. No proof means the whole shard. The file ends with the sha256 of what stands before it, so one that was damaged and is still valid JSON counts as absent; that costs about 0.1 ms for 200 KB, more than such a store needs. An entry is kept only from a clean read: no diagnostic, no unfinished last line, and no record whose body lies in a blob, which can disappear, break or come back while the shard keeps its bytes. A shard with such a record is read whole. That is rare, because a body leaves its line only above 16 KiB: in the long-used store 3 of 299,500 log lines and 6 of 40,300 ledger rows, in one shard each, of 1.5 and 0.8 MB.

It has to hold its own length and hash. The engine's memory moves on with every read, so it says what was verified and not what this question already saw. `ShardTails` in `src/core/store/read/stream-read.ts` does the same within one process. Nothing depends on the order of records or on clocks, and a line an older version appends lies in the tail.

- *Spend.* The yield is the rows (record id, instant, cost) from the start of the UTC day on which the entry was made. Rows and not a sum, because a record present in both partitions counts once (`ledger-rows.ts`). A question about an earlier day reads whole. The cache of 60 seconds and "unreadable counts as over the limit" stay. A shard this machine read before and finds no more is unreadable in the same sense, whatever month it held; one of a retired device or one a compaction replaced is not. Only when a shard is gone are the others read for a compaction.
- *Digest.* The yield is the 20 newest passes of the shard that changed rules. Whether one is finished on this device stays a live question. When none of the kept ones is and the shard held more, the log is read whole.

Hashing 100 MiB took 54 ms here, parsing it 83 to 108 ms without the check of the envelopes; an unchanged shard costs one `stat`. On a machine not on the store both read as before.

Alternatives: a stored daily total (an older process would not raise it), a read backwards until the day ends (today's record can stand before yesterday's after a clock was set back), a file written by the dream pass (an older pass would not write it).

**D6.5 Quote check.** The record goes to the capture outbox first, as an entry with envelope version 2, and then the advice is printed: a hook killed after its advice has lost no record. Where the hand-over is switched off or the outbox takes nothing, the refusal is audited and the hook writes the record itself, both before the advice, as 2.7.1 did; a failure of that write is told after the advice and never keeps it back. The code of 2.7.1 answers `newer` for a version above 1 and leaves the entry alone; an unknown kind at version 1 it would set aside for good (`readCaptureEntry`, `claimEntry`). Other entries keep version 1. The entry holds the built record with its instant and an identity of the turn: session, prompt, and the instant of the check, so two equal answers stay two records. The worker writes only when no record with that id exists. The entry also carries what the hook knew and the worker cannot look up later: the resolved vault and the id of the store where that is the brain. A brain without a store is known by its path alone: one that is replaced by another at the same path within the seconds an entry waits gets the record. The worker writes into that brain alone, also when the machine is set to another one by then; while it cannot reach it, the entry waits as long as any other. Whether a note of the check was private stands in the record itself before it is handed over or written, so the log of a vault holds it too and a later migration follows it; the worker judges once more and may only make it stricter. An entry without these fields is written as before. The name of the file holds no session, and nothing reads the entry as a sign that a session went on: it records a check and is no event. A private answer goes to the private partition as today, and the log line of an enforced finding stays inline. After a return to 2.7.1 a waiting entry stays unread until the next update, for at most 14 days: then 2.7.1 removes it, as every entry that waited so long, and a notice says so.

**D6.6 `brain_context`.** The call runs inside `withVerifiedOnceAsync`, with one log pass shared by its two readers. Nothing is trusted between calls.

### D7. A subagent after a compaction

| Moment | Event | What the host does with the text |
|---|---|---|
| Start | `SubagentStart` | injects it |
| Later message, first copy still held | `SubagentStart` | drops it (983 of 983) |
| Later message after a compaction | `SubagentStart` | injects it (296 of 303) |
| Compaction | `SessionStart`, source `compact` | injects what the hook gives, which is the main session's text (1017 of 1017) |

The fourth case is the defect. A live probe proved that this event carries `agent_id`, equal to the one of the subagent's start. So `active-inject` answers a payload with `agent_id` with the subagent's text, through the same `subagent-delivery` file, and records nothing as delivered to the main session: not the injection epoch, the notice of quiet cards, the receipt of the board or the notices shown once.

The branch is on `agent_id` and never on `agent_type`: a main session started with an agent of its own carries `agent_type` too.

Side finding: a compaction also fires `SubagentStop` for the agent that writes the summary, with an `agent_id` no start announced. Only `session-capture` consumes that event today, and it is not affected. A future count of ends must match ids it saw start. The probe did not try a resumed subagent or a fork.

### D8. A declared child, and which hooks speak to whom

A child is a session with its own servers and its own end. `src/core/runtime/session-role.ts` holds the one test and gives it to code that must not load the board. In a shared server process the role is read from the connection (`callerEnv()`).

| Surface | Main session | Child | Subagent |
|---|---|---|---|
| Start text | all lanes | rules for its role, reporting line | the same |
| Turn reminder, edit reminder, end-of-turn request | yes | none | none |
| Server instructions | full | identity, reporting line, how to look up | the main session's, by the host |
| Tools | the profile | six for looking up; one on the writer server | the main session's, by the host |

**The reporting line:** "You work for the session that started you. Put outcomes, findings and questions for the owner into your report; the session that reads it tells the owner." It does not name the board: a text that forbids a tool also teaches it. The refusal in the tool, the verb and the gate stays, with its reason.

**The limit.** The host shows a subagent the server instructions of its main session, which hold one sentence on the board for subagents, and the tool `brain_pulse`. A server cannot tell a subagent's call from the main session's, so `brain_context` also returns it the `pulse` field. This change removes what Open Second Brain itself delivers to a subagent and nothing more.

**Hooks that leave early**, before any reading:

| Hook | In a child | With `agent_id` |
|---|---|---|
| `gap-agenda`, `backlog-nudge`, `log-catchup`, `session-resume` (session start) | leaves | leaves |
| `post-write-reminder` | leaves | leaves, and writes no marker |
| `neighbour-updates`, `recall-inject`, `nav-inject`, `counterparty-brief` (prompt) | leaves | does not fire there |
| `pulse-reply`: the turn reminder alone | leaves | does not fire there |
| `stop-log-guardrail`: the request to record; `hygiene-digest` | leaves | does not fire there |
| `reground-deliver` | leaves | leaves |

**Hooks that must not:** `session-capture`, `view-render`, `pretool-host-backup`, `pretool-orient`, `pulse-gate` (the refusal), `answer-quote-check`, and the line about an outdated session in `active-inject` and `pulse-reply`.

**No hook may wait for one that left.** `stop-advisory-deliver` waits up to 12 seconds for each producer it expects. It therefore asks for the role as `stop-log-guardrail` and `hygiene-digest` do, and in a child it expects neither.

**The child's tools** are an explicit `allowedTools` window (`src/cli/dispatch.ts`). A registered window cannot do it: the composer refuses a writer tool in one, and every one is widened by the writer set. Only `--tool-profile`, the variable `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE` or a window flag of that launch wins over it. `mcp_tool_profile` in the machine config does not, or one setting would undo the child's list everywhere; for the same reason the flag does not where `--host-target` beside it says that `o2b install` wrote it. What the plugin of a host calls by itself (on Hermes the recall gate, the context pack, the skills, the memory bridge and the capture) is callable in a child and under `working`, and not listed. The withheld block of a child's server is one general sentence and lists no tool.

**How a launcher learns of the role.** The host pages and the skill `open-second-brain`; `o2b doctor`; and one line from `pulse-gate` at the first shell call of a main session that starts an agent host in headless form without the variable. The line travels as `additionalContext` without a decision, so the call always runs.

Rejected: reading the role from the process tree or the absence of a terminal. A headless run may be the only session that answers to the owner.

### D9. Deferred tools (reverted)

Claude Code reads `anthropic/alwaysLoad: false` in a tool's `_meta`, also for a tool of a server that is always loaded: proven live. With three tools marked, a context held 30,003 instead of 31,062 tokens, in a subagent as in the main session. A use then costs one more request, about 0.9 s and 600 tokens.

`brain_apply_evidence` and `brain_pinned_context` get the mark: 5 and 18 calls in twelve days on a long-used store, against 542 for `brain_note`, 467 for `brain_feedback` and 5,818 for `brain_pulse`. The gain is therefore below the 1,059 tokens measured for three, and it is measured in the guard. `brain_context` stays loaded: it is the way back when no hook ran. `brain_pulse` stays loaded, because a notice that needs a search first may not be raised.

**Not proven:** that a model thinks of a deferred tool by itself. L8, L13 and L23 judge it. An older host loads all six as today.

**Outcome: a loss, the section is reverted.** The mark took 916 tokens out of the first request of every context, in each of five scenarios. L8 passed 3 of 8 rounds against 8 of 8, and 7 of 20 fresh rounds against 20 of 20. In every failed round the agent kept the rule, said so in its answer and never searched for the tool that records it; every agent that searched recorded it. L6, L10, L13 and L23 passed 8 of 8. In L23 the agent searches for another tool anyway and loads this one in the same call. All six tools stay loaded, and the requirement is taken out of the deltas.

Rejected: a shorter schema of `brain_pulse` (refused writes), an agent definition written by an installer (reaches no type the user starts). The documentation says how a user's own agent definition removes the server.

### D10. Tool names and the working profile

A tool that is not listed cannot be called from Claude Code. The profile `working` holds the writer set, every tool that a skill, a hook text, an instruction or a refusal names, `brain_artifact_get` and `tool_hydrate`; a scan found 45 names. The rest stays reachable with `o2b tool-call <name>` and with the full profile. A test reads the rendered texts and fails when one names a tool the profile withholds.

The default does not change in a minor release: it would take 88 callable tools away. The gain, about 6,000 characters per context, is measured with L9 and L10 as evidence for a later decision.

### D11. Server instructions on Claude Code

Only this host's cut is known, and the launch says which host it is (`--harness claude-code`). Texts for other hosts stay as they are, apart from the sentence on child sessions and subagents (D16).

| Paragraph | Characters | Writer | Full | Catalog |
|---|---|---|---|---|
| Identity, with a name of 64 characters | 172 | yes | yes | yes |
| Call `brain_context` first without a digest | 183 | yes | | |
| The same in short words | 59 | | yes | |
| Core of the pulse rule | 1,642 | yes | yes | yes |
| Guards of the pulse rule, with the short `?` form | 702 | yes | yes | yes |
| Vault purpose, at its limit of 110 | 149 | yes | | |
| Memory contract | 491 | | yes | |
| Rarer rules, without two sentences on fields and the `?` form | 1,081 | yes | | |
| A pending digest | 91 | yes | | |
| An unlisted tool is reached with `o2b tool-call` | 148 | | | yes |
| Task board: its first eight sentences, the four guards among them; the full text without the one on `workspace` | 1,080, full 1,016 | | yes | yes |
| **Sum with separators** | | **4,032** | **4,092** | **3,752** |

The sums were rendered from the present paragraphs with the changed sentences, for a server that offers every tool. A window that withholds a tool drops that tool's text and adds the withheld block at the end.

1. **Core and guards stand in both texts.** One missing server then costs no reply rule, no notice duty and no guard. Everything else stands once, the call for the rules apart (point 6), so no flag, no field `duties` and no knowledge about the sibling is needed. The writer's text says what is true at the start of a session (purpose, digest, missing context); the full server's holds the memory contract and the board. A full server alone therefore names no purpose.
2. **The `?` form** moves from the rarer rules into the guards on this host, in 55 characters: "=o2b4 ? or a bare =o2b4: show the item, record nothing." So all three forms of a reply stand in both texts.
3. **Two sentences leave the rarer rules**: those on `spoken_text` and `owner_language`. The descriptions of the two fields say the same, 166 characters the first, so the cap of 168 stays and no description changes. The sentences on `change_text` stay in the writer's text, because its description does not hold them all; beside the full and the catalog text that description states the rule. L22 guards this.
4. **The task board** keeps everything through "When a session leaves work, capture ...". In the longest case 2.7.1 shows nothing after the four guards. The rule to claim a card and to note progress goes into the description of `brain_board` (294 of 300 characters); what the last four sentences say stands in the tool's parameter descriptions and answers already.
5. **Gone from the text:** the paragraphs on the page about the owner, on the read views and on previews, and the writer server's paragraphs on its six tools and its sibling. All stand past the cut in 2.7.1, so an agent on this host has read at most the first words of one there.

6. **The call for the rules** stands in the full text too, right after the identity: "Call brain_context first when no digest opened the session." The host defers this server's tools, so an agent sees their names and not the description that says when to call `brain_context`. Its room is that of "Pass workspace, the directory you work in, on every board call.", which the description of `brain_board`, that of the parameter and the answer to a call without it say.

The full text has four characters to spare. The test measures the longest case, so a word added later fails it instead of a duty.

The honest gain: the host shows at most 8,192 characters of both texts today and 8,124 after. No context gets smaller by this. What improves is what stands in it: up to 823 characters no longer appear twice, and the board's duty to capture arrives in every session.

**Outcome of point 6.** Without it no session of L21 called `brain_context`, 0 of 8 in two runs, against 4 of 8 with 2.7.1. With it 7 of 8 did, against 4 of 8 in the same run. L1, L6, L21 and L22 passed 8 of 8 in both arms. No session of L1 or L22 made the call beside a start text. In L6 three of 8 did, to look for an existing rule in every project; four of 8 did so before this sentence too. The price: the full text no longer says to pass `workspace`, and no scenario of the guard calls `brain_board`, so none shows whether the tool's own words are enough.

### D12. Refused writes

Of about 160 refusals with a readable reason, 94 named an item that had ended: 57 a predecessor in `replaces`, 37 an edit, close or withdraw.

1. A predecessor that ended without a successor, which is what the owner's mark does, no longer refuses the batch. It is left out and named `already_ended`. One that was replaced still refuses, because the writer must first read the newer notice.
2. Every named predecessor is checked before one is left out: unknown, ambiguous, of another project, no notice, answered, itself, named twice. A skipped one still counts as named, so naming it in two changes of a batch is refused.
3. A predecessor ended by an earlier change of the same batch refuses, as today.
4. An edit or a repeated raise that holds nothing but ended predecessors changes nothing: it writes no record, answers `already_recorded` and announces nothing.
5. The refusal of an edit, close or withdraw of an ended item names both ways on.

The answer to a write keeps its form. Its field `lines` repeats one block, but the gain of dropping it is small and an outside reader cannot be excluded.

### D13. Rules by project and receiver

A pure function takes rules, project table, project and receiver, and gives the delivered ones and those left out by reason. The start text, the subagent and child text, the brief about a counterparty and `brain_context` call it.

1. **The project table** is built from independent records alone: the board's project records (key and display name), the display names the owner sets on the board (`pulse.project_names`), the groups of an older version the owner joined to a project (`pulse-adopt`, the first one holds, as on the board) and the project of topic scopes. A rule's own label is never evidence; `knownProjects` adds it, so an invented name would prove itself. The aliases of one project form one group. `namedProject` is not used, because it returns one match and hides a second.
2. **Left out** is a rule only when its label equals an alias of exactly one group, that group is not the session's, and the read was complete: no unreadable shard, no missing body, no quarantined subject. Unknown, ambiguous and uncertain means delivered.
3. **Selection comes before the budget.** The rules of the digest file are chosen as rules, and then fitted. A rule of this project below forty of others arrives. The digest file indents every further line of a rule, so nothing in a rule's text looks like a heading or an entry of the file. A file an earlier version compiled has no such mark: there each section must stand once, in its order, with as many entries as it counts, or no rule is left out.
4. **The fallback copy** of the start text is bound to project, receiver, reach and the version of the selection. The copy of 2.7.1 is never replayed. The price: the first start of a project that fails has no copy to fall back on.
5. **By receiver:** the owner's identity, tone and personal projects are left out for a subagent and a child; the way of working stays.
6. The line on what was left out replaces the present note on the budget and keeps its counts of lessons and of the pinned note. It names a shell command and the call. It does not name the argument `scope`, because a server started before the update refuses unknown arguments. After a cut it promises of the call only what the call gives, the rules of this session and its pinned note, and of the command every rule. A subagent and a declared child are given no pinned note, so theirs names none, and a subagent, which gets the tools of a server only, is not sent to the resource of the lessons. When rules of another project were left out, it also says when they are needed: before work in the folder of that project. The answer of `brain_context` says so in the same words. The sentence stands in both places, because no tool may import the file of the start text (D7), and a test holds the two equal.
7. The line has a short form for a start text whose pulse block leaves no room for the whole one. It says the same with fewer words and takes no more than 2.7.1 kept free for its line. The notices and the block are admitted against that amount, so the longer line costs no session its board. Only then are the lanes below sized beside the short form; elsewhere the room for the whole line stays free.
8. **The parts that wait** (`reground_parts_enabled`, off by default) carry the project and the origin of the note they were made for, and the version of the text. The carrier compares them with the folder of the event, and only while parts wait. Another project leaves them waiting, because a session may come back. Parts without these marks, from 2.7.1 or from a queue 2.7.1 wrote again, are dropped with one line that names `brain_context`. The rules in them no longer count as delivered then, neither for the recall nor for the check of quotes. The version is raised with the version of the selection. The start asks for the project before it puts the text together, and these marks go to the parts. Where the origin is not certain, the text is made for one part. Its lanes ask for the project themselves, so before the parts are kept the start asks once more, and a folder that is of another project by then, or of none, gets the text unsplit.

**Outcome of L24 and L25.** L24 passed 8 of 8 rounds against 0 of 8 for 2.7.1. L25 lost with the count and the place alone: 2 of 8 against 8 of 8, then 4 of 20 fresh rounds against 20 of 20. The six sessions that asked for the rules followed the one of the other project, and none of the 22 failed ones had asked. With the sentence that says when to read them all 20 fresh rounds of both arms passed, and L24 passed 8 of 8 again without a call for rules it did not need. The price falls on work for another project: one more request, and the rules of every project in its answer.

### D14. The pinned note

Kinds, in `events`, envelope version 1:

- `pinned-project-set { authority, project, origin, content, expires_at, vault_id }`
- `pinned-project-clear { authority, project, origin, vault_id }`

**Origin.** A project's name is the last part of its remote, so two repositories called `api` share a key. `origin` keeps them apart:

| How the project was found | Origin |
|---|---|
| a project link or a name given by hand | none: the link declares the identity |
| the remote | a hash of host, port and path, without scheme, user, credential and `.git`; the host in lower case, the default port of the protocol dropped |
| a repository without a usable remote | a hash of the device and the real path of the main repository folder |

The register's key is project, partition and origin, and a session reads the one of its own binding. Worktrees agree, and so do clones over different protocols. The comparison is strict: a side without an origin does not match one with it, because "agrees when both have one" would hand a linked `api` the note of an unlinked stranger. The price is stated: after a link is added, or behind a host alias, the earlier note is not seen and ends by its date; and clones whose remotes differ in the case of the path, or by an SSH port on one side only, do not share a note. A link with one name on both sides joins them. A remote that gives a name but no certain address (no host, a port that is no number, `.` or `..` in the path) is ambiguous: no note is delivered or accepted there.

**Rules kept.** Authority then clock, while the winner is in force. Once it has ended, the best of the notes later than it follows, by the same rule, and so on; an older one never comes back. A clear counts as an ended note, whoever wrote it: it removes what was there, not what comes later, or one call from a shell, which has the owner's authority, would switch the notes of a project off unseen. A write that leaves no text is a clear. A machine that holds both partitions orders their records together: authority first, then the private partition before the shared one, then the clock. So the owner's note is in force in whichever of the two it stands, and an agent's line in the other waits behind it; among notes of one authority the private one holds, and once it does not, what the shared one holds later than it. The fold gives that row without a clock, and one function (`noteInForce`) judges it for every reader and the search. A write that a note of higher authority keeps from taking effect is recorded and says so, with who can change it and how. An append or a replace writes the whole text anew. It takes nothing of an ended note along, or the ended text would hold for every session again, and says so; under a note of higher authority it builds on the writer's own waiting text or on nothing, or that note's text would become the writer's and go on after its end. The whole text is checked, because a name and its value can come from two calls; a part marked private in the text it builds on is set aside meanwhile, so it stays as it is and a replace takes it whole or not at all, and the guards of such parts look at the text that is changed, which under the owner's note is the waiting one. A declared child session writes as an agent also through the shell bridge. While a record that may belong to the note cannot be read, such a change is refused (`incomplete_read`): it would take the place of the newer text. The text and that judgement come from one read under the lock, and the refusal asks to wait and try again. A write and a clear build on nothing and go through. A start text and `brain_context` say in one line that a newer note may exist, or an agent would write the note anew from the older text it was shown; the read they make anyway tells it. The date is data for the fold and is judged by the reader; reach, private regions and the lock of `src/core/delivery/pinned.ts`. The code goes to `src/core/delivery/pinned-project.ts`. A write takes `expires_in_days` (14, from 1 to 90) and sets the date anew. It takes no project and is refused outside one.

**The old note** goes to no session, and no start text names it. `o2b brain pinned-note show --shared` prints it for each partition the machine holds, with authority and date, and a read with `brain_pinned_context` names that command while there is one. To keep a part of it, an agent writes it as a note of its project. There is no command that moves the text: nothing says which project it belongs to, and two machines could give it to two.

No command clears it either. A `pinned-clear` names no record and the lock is local to a device, so it could remove a newer note of another machine; and 2.7.1, which alone delivers the note, would ignore a dismissal of one record. Who wants it gone runs `o2b tool-call brain_pinned_context --tool-arg operation=clear` with 2.7.1; it clears the partition that machine writes to. The other ways to forget reach a signal, a preference, a lane entry or what came from a source file, never this note. An explicit search finds it, as today.

**Other writers and readers of the old note.** `src/core/delivery/post-compact-audit.ts` resolves the project from the working folder and reads and appends that project's note, keeping its end date and its authority, or an agent's extension of the owner's note would be kept out by it and one from a shell would turn an agent's note into the owner's; outside a project it checks the fixed anchors its caller gives, of which the command gives none, and writes nothing. Hermes reads only `content` of `brain_context`: the note's text stands there, once, and the field `pinned` keeps its facts without the text. The shell bridge passes the caller's folder to `brain_pinned_context` and `brain_context` too.

**A machine not on the store** refuses a new note and names the command that moves the machine. Its file is delivered to no session and stays readable with `show --shared`; it is the user's own and can be emptied by hand. A file per project was rejected: new synced files, a second lock, a second expiry and a migration step for machines the product wants to move anyway.

**The search.** An explicit search finds the notes of every project, as it finds every kind of record; a hit names its project, and a replaced, cleared or ended note is not found. The kept answers of a search (`search_cache_enabled`) know no dates of notes, so one within whose time a note in force ends is not kept, and where the index holds such a note that time is part of the key of an answer: one kept for a shorter time is not served under a longer one set later. Nor is an answer kept while the store cannot say when a note ends, because a file of the notes cannot be read. The filter of the records notes itself when it could not see one it was asked about, and an answer made from that is not kept either. No text of a note goes into another project by itself. One automatic path reads brain records: the opt-in hook `recall-inject`, whose search has no filter by source (`src/core/delivery/recall-inject.ts`). It leaves these kinds and the old one out from now on, and a test walks the other automatic paths. In 2.7.1 it prints a title and a pointer only, and the title falls back to the kind unless the record has a field such as `text` or `summary` (`src/core/search/brain-store/record-text.ts`). That is why the text lies in `content`: an older machine can inject the words `pinned-project-set` and nothing of the note. Its explicit search does find the notes, ended ones included.

**Found while building.** (1) Two more ways led the old note to every session: a machine not on the store indexes `Brain/pinned.md` as a page, so `recall-inject` handed out its text and `nav-inject` could name it among the hubs. Every search nobody asked for (`recall-inject`, the closing of gaps, the prior work on a file, a topic dossier) now leaves the kinds and that page out, and its answers have a cache key of their own. (2) A caller that names no folder of this machine (a remote one, or one over HTTP) has no project, so it reads no note and its write is refused. This replaces, for the pinned note, the scenarios of `lane-entry-fidelity` in which a remote write lands in `shared`; the delta of that capability says so.

Alternatives: a field `project` on `pinned-set` (2.7.1 would show one project's note to all), mirroring the newest note into the old kind (the same leak), a requirement in the store that locks older versions out (breaks the return).

### D15. What counts as a record

`hooks/lib/detect.ts` gains `brain_pulse` with `op` `write` and `brain_decision` with `record`, `outcome`, `rate`, `open`, `resolve` or `discard`. The result is read beside the call. A board write counts when one of its results is `recorded` or `updated`; a refusal and `already_recorded` do not. The ask check stays independent: a private decision tells the owner nothing.

### D16. One accountable reporter

The sentence in the core becomes: "A child session or a subagent never writes the board: it puts outcomes and questions for the owner into its report, which its parent raises or decides." It is four characters shorter than today's.

Who starts a child arranges a session or a person that reads its report. The documentation says so and names what nothing here covers: a parent that ends first or ignores the report, a launcher that is no session, a child on another device, a child that is killed. A fallback for a gone parent was planned and left out: the end of a parent without work lines is not recorded, the capture strips a variable that would name the parent, and no command shows a final message.

### D17. The update

1. **Data.** Nothing is migrated and `v` stays 1. The report of `migrate-store --rollback` counts project notes and says that `Brain/pinned.md` cannot hold them.
2. **An older version on the same store** keeps the new kinds, delivers no project note, and may write the shared one, which this version does not deliver. Digests stay comparable, because a fold is compared only when both sides carry it.
3. **Old server, new hooks.** The server answers as 2.7.1 until its session ends; the outdated notice exists. No hook text asks for an argument it does not know.
4. **New server, old hooks.** This pair arises only where a server is started from a checkout. The old hook delivers the shared note while one exists.
5. **Return to 2.7.1.** The old shared note is delivered again. Project notes stay in the store. Quote check entries wait for at most 14 days; after that 2.7.1 removes them with a notice (D6.5). Nothing has to be undone.

| Host | What is copied | What this change asks |
|---|---|---|
| Claude Code | the plugin folder per version | a new session |
| Codex | the hook file, trusted by hash | nothing: no definition changes |
| Grok | absolute paths to `hooks/<name>.ts` | the files keep their names; the launcher's gain does not reach it |
| opencode | the plugin file | `o2b install` again, only if the plugin file changes |
| Hermes | the schemas, the board text | the vendored files are built again here |
| Windows | the `.cmd` launcher | the same check, tested on Windows |
| OpenClaw | the bundle | built again |

## Risks / Trade-offs

1. **A small sample hides a small loss.** See the table in D5. Mitigation: the limits stand in every report, cuts are single commits, and notices per session that merged or released are looked at after the release.
2. **One host is measured live.** For the others the texts change only where D8, D13, D14 and D16 say so.
3. **A rule on the wrong project** is no longer seen here. Mitigation: doubt delivers, the count is named, and `scope: "all"` returns everything.
4. **A deferred tool is forgotten.** It was: L8 lost and the cut is reverted (D9).
5. **Trust in verified bytes.** A changed old byte is found by the stamp or the hash of the prefix, and a test holds it.
6. **One server alone.** The full server alone lacks the purpose, the digest line and the rarer rules; the writer alone lacks the memory contract, as its visible part does today. Accepted: the core and the guards are there, and L21 judges the first case.
7. **The change is large.** It is one pull request by decision. Mitigation: commits in the order of the tasks, each green, each cut removable without the others.

## Migration Plan

One release, 2.8.0, in the order of the tasks. A cut that fails its rule is reverted by its commit, its requirement is removed from the deltas before the archive, and the change log does not name it. Users do nothing.

## Open Questions

1. Whether `working` becomes the default on Claude Code later. Its figures are part of this change; the decision is not.
2. Whether the servers of the plugin delay the first request. The free level cannot see it, and T1 can.
