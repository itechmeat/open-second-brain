# Proposal

## Why

A session start does two jobs badly.

It does not say where the work stopped. The start text carries the rules, the pulse board, the topics and the memory digest. It says nothing about the repository the session is opened in: not its newest commits, not the last handoff or digest of the project, not what a session that ended without either was doing, and not whether the checkout moved since the last digest was written. The owner explains it again, or the agent spends its first tool calls on finding out. An agent whose note was staged for review never learns whether the note was published or rejected.

It costs too much on a large or old brain. Measured on a synthetic store of 685 MB, the hooks of a warm session start take 4.3 to 5.2 s of processor time together, and the memory hook alone spends 3.3 s of it on reading. On a vault of day files the search for the last dream digest lists the log folder once per day of history: 774 ms at 720 day files against 23 ms at 72. The hook that renders the human view spends 11.5 s of processor time once an hour on a store of that size and writes no page, because its limit covers only the writing.

A host with mixed work cannot turn the prompt side of the memory off for one process: a benchmark, or a worker that must not receive the memory text, has to uninstall the plugin or accept the text.

## What Changes

1. **Where the project stands.** A new start hook, `session-resume`, gives a new session opened in a project one block of at most 1200 characters: the newest record of earlier work (a handoff or a session digest) with what moved in the checkout since, or, when the newest session left neither, the newest log lines of that session; then the newest commit subjects. It is on by default and has one off switch. It says nothing outside a project.
2. **Digests and handoffs carry the state of the checkout.** A session digest and a handoff written from a repository record the repository, the branch, the commit and the device. The branch is stored as a fingerprint and the remote is not stored, because these records reach the owner's other devices. A record written outside a repository carries none of these fields.
3. **Notes and decisions name their session.** The log event of a note and of a decision carries the stamp of the session that wrote it, where the host names one, so the lines of one session can be told from those of another.
4. **One switch for the prompt side.** `OPEN_SECOND_BRAIN_PROMPT_MEMORY=deferred` keeps every memory text out of the prompts of one process: the start text, the per-turn lanes and the handshake instructions. The tools stay registered and the maintenance at a session start goes on. The operator's own rule files stay.
5. **A report when a staged write settles.** With `write_approval.report_settled` on (default off), the agent whose note or source page was staged for review is told once, at its next session start on that device after the write settles, whether it was applied or rejected and why.
6. **A cheaper start.** The search for the last dream digest lists the log folder once. The store reads of a session start skip work that cannot change their result. The hourly view rendering runs beside the start in a process of its own, bounded as a whole, so a large store gets its pages and no start waits for them.

## Impact

- New hook script `hooks/session-resume.ts`, registered on `SessionStart` for `startup`, `resume` and `clear`; the Codex mirror, the feature catalogue, the plugin surface snapshot and the hook load pins follow.
- New group `resume` behind the door of `core/project-history` and new group `settlement` behind the door of `core/brain/notes`.
- No change of any tool name, tool list or tool schema.
- No existing hook loads more files than before. No text that a session start carries today is shortened to make room.
- Out of scope: closing or summarizing silent sessions, reading transcripts, a report for staged signals, a report on a remote server, the prompt switch for hosts that do not run the hooks.
