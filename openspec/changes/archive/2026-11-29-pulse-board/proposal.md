# Proposal

## Why

A person who works with many agent sessions at once, orchestrating sessions with child sessions and subagents under them, gets chats that grow faster than they can be read. The thread of a project is lost and, above all, the questions put to the person and the actions only they can take are missed. Nothing in Open Second Brain is a channel from an agent to the owner with a short number, a reply and a short life (`brainstorm.md`, Problem and Related work). This change builds that channel, the pulse board, with the decisions settled in `brainstorm.md`.

## What Changes

1. A board kept in the brain store as append-only records in a stream of its own, `pulse`, in the `shared` partition only, folded per item by authority and clock. A machine that is not on the store does not get the feature and is told so. Only a board write appends records; reads and hooks never do.
2. A group is a project and needs no setup: the folder linked to the vault, else the git repository's root folder (the main repository's for a worktree, found by reading files, with no process started), else the working directory's name, all under one key rule. Every group is in `shared` and on the page.
3. Two parts per group: work lines (now, recently, next; no number, replaced whole) and items that need the owner (kinds `question`, `approval`, `action`, `notice`; states `open`, `answered`, `done`, `withdrawn`; archived items stay readable by number).
4. Item numbers global in the brain and never reused: the first device issues `1, 2, 3`, every other device issues `<slot>.<n>` under a slot it claims once; an item displaced by an offline collision is addressed as `<number>@<device>` until its device renumbers it at its next board write.
5. One MCP tool, `brain_pulse`, on the always-loaded writer server, with a read operation and one batched write operation; the same handler behind the command-line verb `o2b brain pulse` with human authority for the owner.
6. A write gate: a child session started with a role marker in its environment may read and gets a refusal on every write, through the tool and the verb alike; a subagent's write is denied by a pre-tool hook on the hosts whose hooks can do it, and is a rule in the instructions elsewhere. The verb's writes carry the owner's authority and the verb cannot tell the owner's terminal from an agent's shell, so the same hook denies an agent's shell run of them where it sees shell calls, and the instructions forbid it everywhere.
7. Retention decided by the agent (a date, a checkpoint label, or both; seven days when it gives neither), applied at fold time with no session running; leaving the board is an archive record, never a deletion. Open items never close by themselves; a long-silent author's item is marked stale.
8. Session surfaces: a block of about 400 characters at session start for the session's group, the same block in `brain_context` for hosts without hooks, a prompt hook that recognises a reply line `=<number>` and injects the item's summary, and the reply rule in the instructions of every server scope.
9. A device-local JSON snapshot of the folded board on every machine, and a protected Markdown page in the human view written by the view writer machine alone.
10. An operator-configured change command per machine that receives one JSON document on standard input per batch of changes, run detached with a time limit, never part of the write; the command, its time limit and its batching window are machine configuration keys.
11. A shared board-language setting that falls back to the language of the human view.

The change ships as one pull request with one version bump and one changelog entry, and the change folder is archived inside it. The work inside it is cut into three ordered stages, the board, the hooks and the page, the trigger, each with its own tests and evidence (design.md, "Delivery").

## Capabilities

### New Capabilities

- `pulse-board`: the board itself: records, items and work lines, groups and how a session's group is found, states and who may move them, numbering across devices, the fold, retention, the `brain_pulse` tool and the `o2b brain pulse` verb, the write gate, the board language.
- `pulse-session`: what an agent session sees of the board and how the owner's reply reaches it: the session start block, its equivalent in `brain_context`, the `=<number>` reply hook, the subagent start line and the pre-tool hook that denies a subagent's write.
- `pulse-page`: the device-local snapshot of the board and the read-only page rendered from it into the human view, and what happens to a hand edit of that page.
- `pulse-trigger`: the operator's per-machine change command: configuration, payload, batching, detached execution, time limit and failure logging.

### Modified Capabilities

None. The capability inventory (`openspec list --specs`) holds `held-partitions`, `lane-entry-fidelity`, `okf-export`, `remote-log-reads` and `store-shard-gaps`; no capability covers the session start context, the writer tool set or the human view, and the board's records are not lane entries or log events, so no existing requirement changes. Every board record is in `shared`, so `pulse-board` states that a caller below local reach reads and writes like a local caller.

## Impact

1. Store: a new stream `pulse`, written in `shared` only, registered in `STORE_STREAMS`, documented in `src/core/store/FORMAT.md` with its record kinds, and seen by every enumeration that walks the stream list (digest cut, doctor trust walk, device-state scan, search shard scan without ingestion, `o2b store shard`). No migration: a store without these records has an empty board.
2. New module family `src/core/pulse/` (records, fold, numbering, groups, snapshot, trigger, handler), a file-only repository root reader in `src/core/brain/git/`, a page writer in the human view, a new MCP handler module, a CLI verb, three hook entry points (session start block inside the existing session start hook, a prompt hook, a pre-tool hook) with their Codex, grok and opencode mirrors, three machine configuration keys, a shared setting.
3. MCP surface: the always-loaded writer server grows from five tools to six; the instructions of every scope, `docs/mcp.md`, the tool ceiling, probe, parity and listing tests and the instruction fixtures change with it.
4. Human view: one more generated page in the view folder, written in the render pass, excluded from the reader of human corrections and refused to the note tools.
5. Documentation and catalog: `docs/mcp.md`, `docs/cli-reference.md`, `docs/brain-store.md`, `hooks/README.md`, the feature catalog, one changelog entry and one minor version bump.
6. Not in this change: replies from any chat or a phone, routing a reply to another chat, an editable page, snoozing, a file watcher, a stated default applied at a deadline, promotion into a decision record, and anything the operator's command does.
