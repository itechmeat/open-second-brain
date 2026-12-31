# Brainstorm

## Problem

Open Second Brain spends an agent's context and waiting time on things that do not help the agent that pays for them: the same duties for a session that works, a session that was delegated to and a session that answers to the owner; rules of every project in every project; a history that is verified again at each subagent start. The change must lower context and waiting while the agent does not get worse, the pulse board gets better or stays equal, and an update breaks nothing. "Not worse" needs a measurement, and the repository has none for agent behaviour.

## Related work

1. The change `says-what-it-removed` is complete and its code is released in 2.7.1, but it is not archived. It carries a delta for `pulse-owner-asks`. This change modifies another requirement of that capability, so the two do not overlap; archiving it first keeps the main specs true.
2. One pull request is open (a lock timeout of the Hermes bridge on Windows). It touches `plugins/hermes/`. This change touches the vendored schemas there and no bridge code.
3. The last five commits on `main` are the release 2.7.1 and the four changes in it. The false refusals of the pulse guard were repaired in 2.7.0, so they are not work of this change.
4. Archived changes this one builds on: `pulse-notices` (the order of the instructions and the offsets test), `session-start-context` (one read of the log per start, `prompt-memory-switch`), `one-shared-server-process` (the environment of a connection).

## Doubts

1. **A proxy that lies.** Fewer characters and a shorter wait are easy to show; a rule that is no longer obeyed is not. Every cut needs a scenario that fails when the text it removes is absent.
2. **Three roles in one text.** An agent can remember, execute, and answer to the owner. Today one text serves all three.
3. **Inherited context.** A subagent does not only receive its own start text. What else reaches it, and when?
4. **Production without a successor.** A child is told to report to its parent. Who tells the owner when the parent is gone? This change answers it with a duty of the launcher and not with a mechanism.
5. **A silent loss.** A pinned note that stops being delivered is a behavioural migration, also when no record is migrated.
6. **Attention.** A duty that arrives after the point where a host cuts the text is worse than a missing duty: the author believes it was told.
7. **Conflicting authority.** The end-of-turn guard asks for a record although the turn wrote one with `brain_pulse` or `brain_decision`; and a private record must never stand in for a notice the owner needs.
8. **Old and new side by side.** A server that started before the update meets hooks that came with it, and the reverse.

## Approaches considered

1. **Shorten all texts evenly** (author). Cheap and unmeasurable: each sentence is somebody's duty, and a loss cannot be traced to a sentence. The measured part is against it: without the turn reminder a notice was raised in eight of eight first turns and two of eight second turns.
2. **One switch that turns memory off for delegated work** (author). It exists already (`OPEN_SECOND_BRAIN_PROMPT_MEMORY=deferred`). In the pilot it failed the scenarios on rules, notices, asks and subagents. It is the control arm, not the solution.
3. **Give each receiver its own text, and measure every cut alone** (partner's three roles, author's harness). Evidence in the code: the child role exists and is honoured by the board, the gate and the resume block, but not by the start text, the turn reminder, the edit reminder or the server instructions.
4. **Hide rarely used tools behind the two-pass profile `catalog`** (author). A live probe shows that the host answers "No such tool available" for a tool the list does not hold. The rule "a hidden tool stays callable" is true at the server and false for the agent.
5. **Move tools between the two servers** (author). A tool's full name contains the server's name, so permission rules and agent files of users stop matching.
6. **Mark single tools as deferred on the server that is always loaded** (author, found in the host's documentation). `_meta` of a tool may hold `anthropic/alwaysLoad: false`; the name and the server stay. A host that does not know the mark behaves as today. A live probe confirmed it: with three tools marked a context held 1,059 tokens fewer, and a use cost one more request.

## Decision

Approach 3, with approach 6 for the tools, inside one change that starts with an internal benchmark. Every cut is its own task with the scenarios that guard it, is measured alone against the commit before it, and is left out of the release when quality or the pulse gets worse. The waiting time fixes come before the cuts, because they change no text. The per-turn reminder keeps its text.

Three findings of the verification changed the first plan:

1. **The host already removes the repeated subagent text.** Its documentation says so, and transcripts agree: of 983 later starts of a subagent whose context still held the first copy, none got the text again, and of 303 later starts after a compaction 296 did. A deduplication of our own would add a way to lose the rules and save no context.
2. **A compacted subagent is told it is the main session.** After a compaction inside a subagent the host does not fire the subagent start; it fires the session start with source `compact`, in 1017 of 1017 cases examined. The hook answers with the text of the main session: about 8,700 characters with the board block and its duties, and without the sentence that a subagent never writes the board. No earlier report named this. It costs context, contradicts the board's rule and is repaired here. A live probe proved that the event names the subagent in `agent_id`.
3. **Most refused board writes name an item that had already ended.** 94 of about 160 readable refusals. The answer is a rule for that case, not longer messages.

## Rejected

1. A deduplication of the subagent text in the hook: the host does it, and only the host knows what the context still holds.
2. The profile `catalog` on Claude Code: a hidden tool cannot be called there.
3. A narrower default tool list in a minor release: it takes 88 callable tools away from existing sessions.
4. Asynchronous start hooks: the text would arrive late or never.
5. One process for all hooks of an event: they already run side by side, and one crash would silence all.
6. An index on the search database for new identities: no gain for an established one, and it changes a large file.
7. A stored daily total, a ledger read backwards until the day ends, and a digest line written by the dream pass: an older process or a clock that was set back makes each of them wrong. A memory bound to a verified prefix is exact.
8. An agent definition written by the installer: it would reach only the agent types it defines, not the ones users start.
9. Moving the pinned text of 2.7.1 into a project, by itself or by a command: nothing in the record says which one it belongs to, and two machines could give it to two.
10. Shorter descriptions of `brain_pulse`: they are the only place of some rules for the text of a change.
11. A flag that tells one server about the other, and a field that returns the duties of a missing one: the core and the guards of the pulse rule are short enough to stand in both texts.
12. A fallback for a child whose parent is gone: three of the facts it needs are not recorded today.
13. A shorter answer to a board write: the gain is small, and an outside reader of its field `lines` cannot be excluded.
14. A pinned note as a file per project on machines not on the store: a second lock, a second expiry and new synced files.
15. A command that clears the old shared note: its tombstone names no record, so it could remove a newer note of another machine, and this version delivers the note to nobody.
16. Deferring `brain_context`: it is the way back when no hook ran.

## Open questions

1. Should the working tool list become the default on Claude Code in a later release?
2. Does a model think of a deferred tool without being told? The scenarios on evidence and on the pinned note will show it.

## Process

The partner of the first round was an agent of a different model family, read-only, given the plan and the summaries of three measurements. It contributed the three roles, the rule of one accountable reporter, the separation of what may be retrieved from what is injected, the reading of the pinned note as a behavioural migration, and three scenarios: a child that finds a critical fact while its parent ends, two workers that conflict and a retry, and an old pinned decision needed after a compaction.

In the second round two reviewers read the finished artifacts and the code independently (`review.md`). Both found the same faults in the choice of rules by project, in the settling of the old pinned note, in the fallback for a gone parent and in a baseline that had to pass scenarios of behaviour it does not have. Between the rounds a live probe answered two questions the first version had left open (the payload after a compaction, the mark for deferred tools), and a pilot gave the baseline of 2.7.1. The second version is smaller where the reviewers asked for it (the fallback, the flag between the servers, the shorter write answer and the command that assigned the old note are gone) and stricter in what it checks.

The same reviewers then read the second version. One agreed with three small points, the other left five objections. The third version answers them (`review.md`).
