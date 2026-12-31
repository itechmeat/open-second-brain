# Proposal

## Why

An agent pays for Open Second Brain with context it does not need and with waiting it does not notice, and nothing in the repository can say whether a cheaper text makes the agent worse. This change adds that measurement and uses it to make the product lighter and faster.

## What Changes

**Benchmark**
- A root folder `benchmarks/` measures quality, cost and time in one result format. It is part of the repository and not of the published package. A free level needs no model; a paid level runs live sessions by hand, isolated, with a ceiling per session, never in CI.
- Each scenario is classed before the baseline as regression, new behaviour or timing. A comparison names every regression and says what its sample can and cannot show. The pulse accepts no loss.

**Waiting**
- A subagent start reads the history as a session start does: once, and trusting what this machine verified before.
- Two hooks whose features are off no longer start Bun on every tool call.
- The daily spend and the dream digest line are read from a device-local memory of what a verified prefix of the history already yielded, plus the bytes after it.
- The end of a turn no longer waits for the record of the quote check.
- `brain_context` reads the log once.

**Context**
- A declared child session (`OPEN_SECOND_BRAIN_SESSION_ROLE=child`) gets the rules it needs, one line on where its findings go, a small tool list and matching instructions. An undeclared session is as before.
- A subagent gets no edit reminder, and after a compaction its own text instead of the main session's.
- The texts Open Second Brain gives a subagent or a child do not name the pulse board. The refusal of their writes stays.
- Rules are chosen by project and receiver before the budget, and the text names what was left out. `brain_context` answers for the project and returns everything on request.
- The pinned note belongs to one project and has an end date. The note of an earlier version goes to no session and stays readable.
- On Claude Code each server's text ends before the host's cut. The core and the guards of the pulse rule stand in both texts, everything else in one.
- A new tool profile `working` lists the tools the texts and skills name. It is a choice, not the default.

**Pulse**
- The end-of-turn guard counts a board write and a decision that were recorded.
- A write that replaces a notice the owner already ended is recorded instead of refused.
- The session that reads a report is accountable for telling the owner its outcome. Who starts a child arranges that reader.
- The per-turn reminder keeps its text.

**What an existing user loses**
- A machine that is not on the brain store takes no new pinned note until it is moved there; `Brain/pinned.md` stays readable. One file cannot keep projects apart.
- The old pinned note is no longer delivered. It is shown on request and copied by a normal write. Only the earlier version can clear it, and after a return to that one it is delivered again.

**Repository tool**
- `scripts/pulse-shot.ts`, which takes a picture of the pulse page with made-up data, is already on this branch and is released with it.

No data is migrated and the store format keeps its version. Every cut under Context and Pulse has its own guard and is left out of the release when quality or the pulse gets worse. All of it is one pull request and one release, the benchmark included.

## Capabilities

### New Capabilities
- `internal-benchmark`: the benchmark's place, its dimensions, its levels, its isolation and its comparison.
- `hook-waiting-cost`: what a hook, a server start and a tool call may read before they answer.
- `delegated-sessions`: what a subagent and a declared child session receive, and who reports their outcomes.
- `server-text-budget`: what the server instructions and the tool lists cost, and what must stand before a host's cut.
- `project-rule-delivery`: which rules reach which receiver, and how the rest is named.
- `project-pinned-notes`: the pinned note of a project, its end date, and the note of earlier versions.

### Modified Capabilities
- `agent-context`: the start digest of a child, and the pinned note of the session's own project.
- `lane-entry-fidelity`: the pinned register below local reach, which has no project there.
- `board-capture`, `board-reminders`, `vault-purpose`: where the texts for Claude Code hold the task board contract, the digest announcement and the purpose.
- `pulse-board`: the instructions of a child's server, reads of a child session, ended predecessors in `replaces`.
- `pulse-session`: the block and the reminder in a child session, a subagent's line, the start after a compaction inside a subagent.
- `pulse-owner-asks`: what the end-of-turn guard counts, and the folder the shell bridge passes.

## Impact

- **Code:** `hooks/` and `hooks/lib/`, `scripts/o2b-hook`, `scripts/o2b-hook.cmd`, `src/mcp/`, `src/core/` (`pulse`, `delivery`, `rules`, `decision-model`, `store`, `serving`, `search/brain-store`), `src/cli/` for one command group and the shell bridge, `plugins/hermes/` for vendored texts and schemas.
- **Repository:** `benchmarks/`, `tests/benchmarks/`, `tsconfig.json`, the forbidden list of the package.
- **Surfaces:** `brain_context` and `brain_pinned_context` gain optional fields; one tool profile and `o2b brain pinned-note` are new. The snapshots of the tools, the commands, the plugin and the golden store change.
- **Stored data:** two new record kinds in the `events` stream. An older version keeps them and does not deliver them.
- **Dependencies:** none.
- **CI:** no new job and no live run. The free level adds about 30 seconds of tests to the Linux shards.
