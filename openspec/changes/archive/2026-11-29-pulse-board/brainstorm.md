# Brainstorm

## Problem

The request describes a person who works with many agent sessions at once: orchestrating sessions that direct child sessions and subagents, plus single sessions visited rarely. A session's chat fills with exchanges and decisions faster than it is read, so the thread of a project is lost and, above all, the questions put to the person, or the fact that an action is required of them at all, go unseen.

He asked for one compact place, kept by the agents through a tool, that shows per project what is being worked on and what needs his attention: numbered items he can answer by number, a short and a longer description in plain words in his language, done marks that both he and the agent can set, retention decided by the agent, and a trigger on every change so that outside tooling can re-render the document or announce the change. His working name was Focus.

## Related work

1. Open decisions, proactive triggers, topics with their open questions, current intentions, pinned context, obligations and pledges all sit near this feature. None is a channel from an agent to the owner with a short number, a reply and a short life. Proactive triggers, despite the name, run no command and emit no event.
2. Nothing in the product runs a command or pushes an event when stored data changes. The one precedent for calling out is the judgment command: a JSON document on standard input of an operator-configured command.
3. The human view already renders Markdown pages into a vault folder from one machine (the view writer), and an edit of a rendered page is read back as a human correction.
4. The words "focus" are taken twice: the session focus of recall tuning and the free focus blocks of the calendar tool.
5. No concept of an orchestrator or a child session exists. A hook payload marks a subagent; the MCP server cannot tell a subagent call from a main-thread call.

## Doubts

Put to the partners in one round, as a neutral packet of twelve questions with the facts above and no preference of the author:

1. Whether this is a new feature or an extension of an existing one.
2. Where the truth lives: one mutable file, store records with a projection, or one page per item.
3. The item model: types, states, who may make each transition, whether work is blocked.
4. The identifier and the `=<number>` reply syntax, allocation across devices, and the path of a reply to the agent that asked.
5. The write protocol with the fewest calls and tokens, and what is injected into a session.
6. How "an orchestrator or a solo session writes, a child does not, a subagent cannot" is expressed when the server cannot tell them apart.
7. How an item is marked done, reopened, kept and cleaned up.
8. The change trigger: mechanism, payload, several machines, bursts, failure.
9. The owner's language and the text rules.
10. The name.
11. The first release, acceptance, and wrong implementations that would pass it.
12. What the request missed.

## Approaches considered

### Storage

1. Owner's sketch: one structured file (JSON or YAML) that agents update only through a tool.
2. All three partners: the tool-only rule protects one machine, not several. Machines share a brain through a file syncer, so one mutable file written on two machines conflicts or is silently overwritten. Truth belongs in append-only records of the store, where each device writes only its own shards and the current state is a fold by authority and clock. The compact document the owner wants is a projection.
3. Projection, three views: a Markdown page in the human view written by the view writer; a device-local JSON snapshot plus an optional Markdown page; a device-local Markdown file by default because of private project names.

### One model or two

All three partners, independently: the request describes two things with different lives. Items that need the owner (asked, answered, closed, removed) and the state of work per project (now, recently, next), which nobody answers. One model would make every status line something to mark as seen.

### Whether work waits

All three partners added a field the request does not have: whether the agent stopped and waits for the owner, or continues on a stated assumption. They consider it the field that answers "he does not see that an action is required".

### Identifier and reply

1. All three keep `=<number>` at the start of a line.
2. Numbering: per project with the smallest free number and renumbering on collision (one partner); global with one permanent slot per device, never reused (one); global in blocks of one hundred per device, reused thirty days after archive (one).
3. Reply path: a prompt hook that injects a signal and lets the agent write (one); a hook that writes the answer itself with human authority (one); a trusted owner-input adapter, with an agent-reported quote on hosts that cannot prove a human typed the line (one). Two partners model "answered, not yet picked up by the agent" as a state of its own.
4. Owner: do not build the expensive part now. It is enough that the reply is understood by the agent that already holds the context in which it asked.

### Tool surface

One tool with operations (all three). On the always-loaded writer server (two partners: a deferred tool is a tool a busy orchestrator forgets) or on the full server with an advertisement in the session context (one: keep the always-loaded set small).

### Who may write

1. Convention plus a role variable in the child's environment that makes write operations refuse (one).
2. The same, plus a pre-tool hook that denies a subagent's write on hosts with hooks (one).
3. Publishing rights as a scope-bound credential given at launch (one).
4. Owner, in the request: a hard ban is probably not needed; subagents must not be able to write.

### Limits and retention

1. Short text 120 to 160 characters, long text 1200 to 1500 (partners). Owner: he gave no such limit for the short text; at least 400.
2. Done items kept 48 hours or 7 days by default (partners). Owner: the agent decides how long; a number is acceptable only as the default when the agent says nothing.
3. A cap on open items per project, 10 or 15, refusing the next one (two partners); no hard cap, because a refusal can hide the one blocking question (one).

### Trigger

An operator-configured command that receives a JSON document on standard input, batched over a short window, isolated from the write (all three). Fired on one designated machine (two) or on every machine where the operator configured a command (one). Owner: each machine may have its own handler, and what the handler does is outside this feature.

### Name

Pulse (two partners), Desk (one). Owner: Pulse for now, although the word is long; not Desk.

## Decision

Working name: **Pulse** (`brain_pulse`, `o2b brain pulse`). The owner may replace it with a shorter word before the release; nothing else depends on it.

### What it is

1. A new feature, not an extension of decisions, triggers, topics or intentions. It reuses the store (records, fold, authority, clock, locks, idempotency), the project and agent identity the server already derives, the session hooks and the human view.
2. One board with two parts per project:
   1. **Work lines**: what is being done now (one line), what was finished recently and what comes next (up to three lines each). No numbers, no done mark, replaced by the agent in the same call that changes items.
   2. **Items**: what needs the owner. Only items have a number, a state and retention.
3. A group is a project. A folder linked to the vault is its linked project. A folder that is not linked needs no setup: its group is the name of the repository folder the session works in (the main repository for a worktree), or the name of the working directory outside any repository. Every group is in the shared partition and on the page; a board that showed only linked projects would be empty on a machine where nothing is linked, and the rarely visited single sessions the feature is meant for would stay invisible.

### Storage and the document

1. Truth is append-only records in the store, in a stream of its own, folded per item. A machine that is not on the store does not get the feature.
2. Every machine keeps a compact JSON snapshot of the folded board in its device-local state, replaced atomically after each local change and when a change that arrived by sync is noticed.
3. A Markdown page is rendered from that snapshot into the human view by the view writer machine alone, after every change it sees. The page is protected: written read-only, marked as generated, excluded from the reader of human corrections, and any edit is overwritten by the next render and never read as data.
4. Nothing writes the board except the tool and the command-line verb, which share one handler.

### Item

1. Kinds, a closed list: `question` (words needed from the owner), `approval` (yes or no to a concrete proposal), `action` (something only the owner can do), `notice` (a fact he must see).
2. Texts: a summary of up to 400 characters in one paragraph, and optional details of up to 1500 characters with paragraphs, lists, bold, inline code, a short code block and a small table; no headings, images or HTML. The tool checks sizes and shape only; plain wording is a rule for the agent, not a check, because a check would need a model call on every write.
3. Waiting, required for every kind except `notice`: `blocked` (the agent stopped this line of work) or `continuing` with a line that says what it does meanwhile and on which assumption.
4. Optional deadline. No priority scale: the board orders by blocked first, then deadline, then age.
5. Stamped by the server, never taken from the caller: project, agent, device, session when the host exposes one.
6. States: `open`, `answered` (the owner replied outside the asking chat, the agent has not picked it up), `done`, `withdrawn`. Archived items leave the board and stay readable by number.
7. The owner may close, answer and reopen any item. The author agent, or a later session of the same project, may edit, close, withdraw and reopen. An agent may reopen an item the owner closed, with a reason, once per close; each reopening starts a new round so that an old answer cannot settle a new question.

### Number and reply

1. Numbers are global in the brain and never reused. The first device issues `1, 2, 3`; another device issues `2.1, 2.2` under a slot it claims once. A number in an old chat therefore never points at a newer item.
2. A reply is a line that starts with `=` and the number. It is meant for the chat of the agent that raised the item: that agent holds the context, acts on the reply, records it on the item and closes it. No routing of replies between chats in this release.
3. On hosts with hooks, the prompt hook recognises such a line, looks the item up and injects one line with its summary and its project. It writes nothing. An item of another project is reported to the owner as such and left untouched.
4. On hosts without hooks the same rule is an instruction, and the agent reads the item through the tool.
5. From a terminal the owner answers and closes with the command-line verb, with human authority. The agent of that project sees it in the next tool response and at its next session start.

### Write protocol

1. One tool on the always-loaded writer server, with a read operation and one write operation that takes a batch: new work lines and item changes (raise, edit, close, withdraw, reopen) for the caller's project.
2. No read is needed before a write. The session start context carries a block of at most about 400 characters for the session's project (counts, numbers, kinds, truncated summaries, the board language; nothing when the project has no items), and every write returns the compact current list of the project with the replies not yet picked up.
3. An optional project-scoped key makes a repeated raise update the same item; an identical summary answers `already_recorded` with the existing number. No fuzzy matching decides anything.
4. No cap refuses an item. The board shows how many open items each agent holds.

### Who writes

1. Any main session may write by default, so a solo session works with no setup.
2. A child session started with the role marker in its environment gets a refusal on every write and may read. Its questions for the owner go into its report, and the orchestrator decides what reaches the board. Setting the marker is the launcher's job, outside the product.
3. A subagent's write is denied by a pre-tool hook on hosts that have hooks; the subagent start context says the same in one line. Elsewhere it is a rule in the instructions.
4. A stray write costs one extra item with its author on it, which is why nothing stricter is built.

### Retention

1. The agent decides how long a closed item stays: a date, a named checkpoint, or both. A checkpoint is a short label shown on the board that an agent later declares reached; the product evaluates no free text.
2. Seven days apply only when the agent gave neither. No ceiling limits what the agent gives.
3. An item past its date leaves the board at the next fold without waiting for any agent. Leaving the board is an archive record, never a deletion.
4. An open item never closes by itself. One whose author has been silent for long is marked as stale on the board and in the project's session start block.

### Trigger

1. A command set in the machine's own configuration by the operator, never by an agent and never synced.
2. After a change the command receives one JSON document on standard input: the list of changes (operation, number, kind, project, summary, waiting), the time of the previous change and the seconds since it, the path of the snapshot and the counts. Work-line changes are listed separately from item changes.
3. Changes within a short window make one call. The command runs detached with a time limit; its failure is logged on the device and never reaches the write.
4. It fires on every machine that has a command, for local changes at once and for synced changes when that machine next notices them. What the command does is outside this feature.

### Language

A shared setting for the board language, falling back to the language of the human view. The session start block and every tool response name it.

## Acceptance

Proposed, none run yet:

1. Two devices raise items with no sync between them; after sync in either order both boards are identical, every number is distinct, no conflict file exists.
2. An agent raises, edits one field and closes in single calls without reading first; a retried call adds no record.
3. The owner closes an item; a stale agent write does not reopen it; a reopen with a reason does, once; a second reopen without a new close is refused.
4. A line `=12 ...` at the start of a prompt in the asking project injects the item line; `x=12`, `= 12`, a quoted or fenced `=12` do nothing; in another project the item is named and left untouched.
5. A write with the child role marker is refused and writes no record; a read works. The pre-tool hook denies a subagent's write and allows its read.
6. A failing or hanging trigger command leaves the write successful and fast; four writes in a burst make one call with four changes and a correct previous-change time; a shard that arrives by sync refreshes the snapshot and fires the command.
7. The page changes after every board change on the view writer; an edit of the page is gone after the next render and produces no correction record.
8. A closed item with a date in the past is off the board with no session running; a closed item with a checkpoint stays until an agent declares the checkpoint reached.
9. The session start block stays within its budget with many long items and is empty for a project with none.
10. A summary of 401 characters, a summary with a line break and details with a heading are refused; details with a small table are accepted.

Wrong implementations these must catch: a counter or a file shared between devices; a fold that takes the latest whole item and loses the owner's close; a role check that only a cooperative agent passes; a loose match of `=12` anywhere in a prompt; a trigger run inside the write; cleanup that needs a live session; a caller-supplied project.

## Rejected

1. One mutable file as the truth: unsafe between machines even when only a tool writes it.
2. Status lines as numbered items: every status becomes something to acknowledge.
3. Numbers per project: the board shows all projects, and the same number twice on one board is ambiguous when read or spoken.
4. Reuse of numbers after a cooldown: a number in an old chat or transcript would point at a new item.
5. Answering from any chat with routing to the asking agent, and a hook that writes the answer: the owner does not want the expensive path now.
6. Publishing rights as launch credentials: the owner asked for no hard ban, and solo sessions would need setup.
7. A hard cap on open items: a refusal can hide the one question that blocks work.
8. A model check of plain wording on write: a model call per update.
9. One designated machine for the trigger: each machine may have its own handler.
10. A ceiling on retention and a fixed lifetime: the owner wants the agent to decide.
11. The names Focus and Desk.

## Later

Replies from any chat and from a phone, an editable page, snoozing, a watcher that notices synced changes at once, applying a stated default when a deadline passes, promotion of an item into a decision record. The renderer and the speech handler behind the trigger are outside the product.

## Open questions

1. For the owner, not blocking: a shorter name than Pulse.
2. For the design: the exact shape of the device slot claim; whether the pre-tool hook can match one MCP tool on every hooked host.

## Process

Three partners of three different model families answered the same neutral packet independently, read-only, in one round; the author's preferences were not in the packet. The owner then decided the points above that the partners left to him or that differed from his request. No reconciliation round was run: the remaining differences were engineering choices settled by the author with the reasons recorded under Rejected.
