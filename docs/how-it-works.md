# How Open Second Brain Works

A working guide for engineers and agents to the mechanics of the
observing memory layer. Read this when you want to understand what the
system does, not what to configure. Installation is in
[`install.md`](../install.md); the capability overview is in
[`features.md`](features.md).

## Mental model

Open Second Brain carries what agents learn into future sessions. Four
responsibilities:

1. **Capture.** Agents and people record taste signals, notes, decisions
   and evidence through the MCP tools, the hooks, the CLI and `@o2b`
   markers. Every record names the agent that wrote it.
2. **Keep.** Records go to the **brain store**: append-only files outside
   the vault, in a `shared` and a `private` partition. A sync tool you
   choose can carry the partitions to other machines; Open Second Brain
   does not sync them itself ([`brain-store.md`](brain-store.md)).
3. **Consolidate.** The **dream** pass turns repeated signals into rules,
   confirms, quarantines and retires rules by their evidence, and keeps
   topics. It runs on one installation, the dream owner, and starts by
   itself at the first session of the day on that machine
   ([`dream.md`](dream.md)).
4. **Deliver.** The next session starts with a digest of the confirmed
   rules, with scope and confidence, recent retirements, the heads of the
   project's live topics and the pinned context. Search and the context
   tools answer the rest on demand.

People read and correct the brain through the **human view**: plain
Markdown pages one machine renders into a folder you choose. Editing a
rule there records a human correction, and human records win over what an
agent or a model recorded.

Counting, thresholds and state changes in dream are deterministic: the
same inputs give the same result. Work that needs judgment or wording (a
closed question such as "which topic does this record belong to", the
summary of a period, the title of a new topic) is never decided by a fixed
rule. It waits in the dream work queue until a decision model or your own
agent answers it, and every answer is recorded with its author.

```mermaid
flowchart LR
    Agent["Agent session"] -->|brain_feedback, notes, evidence| Store[("Brain store<br/>shared + private")]
    Store --> Dream["Dream pass<br/>on the dream owner's machine"]
    Dream -->|closed questions, wording| Queue["Dream work queue"]
    Queue -->|answers with their author| Dream
    Queue -.-> Exec["Decision model (optional)<br/>or your dream agent"]
    Exec -.-> Queue
    Dream -->|rules, topics| Store
    Store -->|session-start digest| Agent
    Store --> View["Human view<br/>plain Markdown pages"]
    View -->|your edits become human records| Store
```

The learning loop of one rule: signals become an unconfirmed rule,
applied evidence confirms it, the digest carries it into later sessions,
and violated, outdated or missing evidence quarantines or retires it. The
states are in [A preference's lifecycle](#a-preferences-lifecycle) below.

## Vault layout

A machine set up with 2.0 keeps its brain in the brain store, outside the
vault: the vault holds your notes and, if you choose, the folder of the
human view. The tree below is the **legacy layout** of a vault from 1.x
that has not moved to the store yet. Its names (`Brain/inbox/`,
`Brain/preferences/`, `Brain/log/`) are still how this guide refers to
the record kinds; after the move the same records are streams of the
store, and the automatic migration moves an existing tree
([`brain-store.md`](brain-store.md#automatic-migration)).

The agent owns one top-level directory for its own artefacts: `Brain/`.
Everything it generates unprompted lives there. The one surface that
writes user space is the note-lifecycle family, which acts on a path the
caller names and can move a note to a second top-level directory,
`Archive/` — see [architecture.md](architecture.md#vault-layout).

```text
<vault>/
├── Brain/                          # agent-writable
│   ├── _brain.yaml                 # schema, thresholds, retention, vault scope, notes.read_paths
│   ├── _BRAIN.md                   # operating manual for agents
│   ├── active.md                   # derived: confirmed + quarantine + recently retired
│   ├── inbox/                      # raw taste signals
│   │   ├── sig-<date>-<slug>.md
│   │   ├── processed/              # signals already folded into rules
│   │   └── archived/               # unconsumed signals past the contradiction window
│   ├── preferences/                # active rules
│   │   └── pref-<slug>.md          # status: unconfirmed | confirmed | quarantine
│   ├── retired/                    # archived rules
│   │   └── ret-<slug>.md           # retired_reason: stale-no-evidence | expired-unconfirmed | rebutted | user-rejected | quarantine-violated | superseded-by-context
│   ├── log/                        # daily event log
│   │   └── YYYY-MM-DD.md           # append-only, typed events
│   └── .snapshots/                 # pre-dream snapshots
│       └── dream-<run-id>.tar.zst
│
├── .open-second-brain/             # derived search index (rebuildable)
│   └── brain.sqlite                # SQLite + FTS5 + optional sqlite-vec
│
└── Daily/                          # OPERATOR-OWNED user notes (any folder name)
    └── 2026-05-14.md               # listed in notes.read_paths for @o2b scanning
```

`Brain/active.md` and `.open-second-brain/brain.sqlite` are **derived** —
both can be deleted and rebuilt at any time (`o2b brain dream` and
`o2b search reindex` respectively). They are excluded from the agent's
write contract.

```mermaid
flowchart LR
    Agent[Agent / MCP client]
    subgraph Vault
        Brain[Brain/]
        Notes[("Operator notes<br/>(any folder)")]
    end

    Agent -- "brain_* (read + write)" --> Brain
    Agent -- "scan-inline (read-only)" --> Notes
```

`Brain/` is the only area where the agent writes. User-authored notes
(daily journals, weekly notes, etc.) live in folders the operator
names — wherever they want them. List those folders under
`notes.read_paths` in `_brain.yaml` to opt the agent into scanning
them for `@o2b` markers.

## A preference's lifecycle

A preference moves between five states from first signal to retirement:

```mermaid
stateDiagram-v2
    [*] --> Inbox: brain_feedback
    Inbox --> Unconfirmed: dream (≥candidate_threshold<br/>same-sign signals on topic)
    Unconfirmed --> Confirmed: brain_apply_evidence applied<br/>(event time ≤ unconfirmed_until)
    Unconfirmed --> Retired_Expired: dream (now > unconfirmed_until,<br/>no qualifying applied evidence)
    Confirmed --> Quarantine: dream (violated_count ≥ applied_count<br/>AND applied_count > low_max_applied)
    Quarantine --> Confirmed: dream (applied_count > violated_count)
    Quarantine --> Retired_Quarantine: dream (one further violated)
    Confirmed --> Retired_Stale: dream (last use and last confirmation<br/>older than stale_evidence_days)
    Confirmed --> Retired_Rebutted: dream (≥candidate_threshold<br/>opposite-sign signals collected)
    Confirmed --> Retired_Superseded: dream (one apply-evidence with<br/>result: outdated)
    Quarantine --> Retired_Superseded: dream (one apply-evidence with<br/>result: outdated)
    Confirmed --> Retired_UserRejected: o2b brain reject
    Quarantine --> Retired_UserRejected: o2b brain reject
    Unconfirmed --> Retired_UserRejected: o2b brain reject
    Retired_Stale --> Confirmed: the owner, o2b brain rules restore --apply
    Retired_Stale --> Quarantine: the owner, o2b brain rules restore --apply<br/>(it was in quarantine)
    Retired_Expired --> Confirmed: the owner, o2b brain rules restore --apply
    Retired_Expired --> Unconfirmed: the owner, o2b brain rules restore --apply<br/>(the owner had moved its deadline)
    Retired_Expired --> [*]
    Retired_Stale --> [*]
    Retired_Rebutted --> [*]
    Retired_Quarantine --> [*]
    Retired_Superseded --> [*]
    Retired_UserRejected --> [*]

    note right of Confirmed
        Pinned preferences (pinned: true)
        skip the three "natural decay"
        retire transitions (stale,
        expired, rebutted) and the
        quarantine downgrade — dream
        emits retain-pinned instead.
        A context-driven outdated still
        retires a pinned pref; only
        o2b brain reject and outdated
        evidence can move it.
    end note
```

`Inbox` is not really a state of the preference — it is the staging
area for the signals that will eventually create one. The first real
state is `Unconfirmed`: the rule exists but has not yet been applied
in real work.

`Quarantine` (added in v0.9.1) is a probation state for confirmed rules
whose recent evidence has turned dominantly negative without yet
crossing the rebuttal threshold. A quarantined rule is still active —
the agent reads it — but one further `violated` retires it with
`quarantine-violated`, and recovery happens automatically when `applied`
events overtake the violated count.

## End-to-end signal → rule flow

A typical sequence from a user remark to a confirmed preference:

```mermaid
sequenceDiagram
    autonumber
    participant User
    participant Agent
    participant MCP as MCP layer
    participant Core as Brain core
    participant Vault

    User->>Agent: do not use internal abbreviations
    Agent->>MCP: brain_feedback (topic, signal negative, principle, agent)
    MCP->>Core: writeSignal
    Core->>Vault: atomic write Brain/inbox/sig file
    Core->>Vault: append Brain/log/today.md feedback event
    MCP-->>Agent: signal_path and signal_id
    Agent-->>User: confirmation

    Note over Vault: days pass and two more matching signals arrive on the same topic

    Note over Core: dream pass at the first session of the day on the dream owner's machine
    Core->>Vault: scan inbox, preferences, log
    Core->>Core: group signals by topic
    Core->>Vault: createSnapshot to .snapshots/dream-run.tar.zst
    Core->>Vault: write Brain/preferences/pref file status unconfirmed
    Core->>Vault: move inbox signals into inbox/processed
    Core->>Vault: append log dream event
    Core->>Vault: pruneSnapshots to retention_count

    Note over Agent,User: later the agent produces a blog draft

    Agent->>Agent: write durable artifact
    Agent->>MCP: brain_apply_evidence (pref_id, artifact, result applied, agent)
    MCP->>Core: appendApplyEvidence
    Core->>Vault: append log apply-evidence event
    MCP-->>Agent: logged_at and log_path

    Note over Core: next dream pass
    Core->>Vault: scan log and count applied or violated per pref
    Core->>Vault: pref file status unconfirmed becomes confirmed
    Core->>Vault: pref file applied_count plus one, last_evidence_at, confidence
    Core->>Vault: append log dream event with confirmed list
```

Two important properties of this flow:

- The `dream` pass is the **only** writer of state transitions
  (unconfirmed → confirmed, anything → retired). Signals and
  apply-evidence events are append-only side inputs.
- Every state change is durable on disk before `dream` returns. There
  is no in-memory buffer that could be lost on crash.

## Capture surfaces

Four independent paths land a signal in `Brain/inbox/`:

- **Live** - the agent calls `brain_feedback` (MCP) or `o2b brain feedback` (CLI) the moment the rule is formulated. This is the path the end-to-end sequence above documents.
- **Inline** - the user (or agent) writes an `@o2b` marker into a vault Markdown file outside `Brain/`. `o2b brain scan-inline` scans only the folders listed in `notes.read_paths` (in `_brain.yaml`, empty by default, so a bare run scans nothing) or named with `--path`, finds every marker there, creates the corresponding signal, and annotates the source file with `@o2b✓ [[sig-...]]` so a re-run is a no-op. Two marker shapes: a single line `@o2b feedback negative topic=... principle="..."` or a fenced ` ```o2b` block with YAML inside. What a marker makes has the visibility of its note, and is private inside a `<private>` region.
- **Session import** - `o2b brain import-session <path>` reads a Claude Code / Codex CLI / Hermes session JSONL and extracts both `@o2b` markers from message text and replays of `brain_feedback` tool-use calls. Useful when MCP was not available at recording time or the agent did not make the call live. Since v1.50.0 the same verb also sweeps the machine: `--status` reports per-runtime coverage over the session roots this build declares, `--discover` lists the logs that have never been imported, and `--discover --all` imports them through the same code path a named path takes. A content-digest ledger under `<vault>/.open-second-brain/` keeps a re-run from re-parsing a log whose bytes have not changed.
- **Lifecycle hook** - Claude Code / Codex hooks run `hooks/session-capture.ts` (`o2b-hook session-capture`), which writes the event into an outbox of this device and returns. A detached worker captures it a moment later through the same core entry point as the CLI bridge `o2b brain session-hook` (it does not start that verb): `UserPromptSubmit` prompt markers and `PostToolUse` `brain_feedback` inputs through the same signal dedup hash, SessionStart / Stop / SubagentStop / SessionEnd / PostCompact observations as lifecycle audit/log rows. See [How an event survives](#how-an-event-survives). The PostToolUse replay takes the tool under the name the host gives it (`brain_feedback`, or `mcp__<server>__brain_feedback` and `<server>__brain_feedback` for an MCP tool; the plugin's matcher is `(^|__)brain_feedback$`) and skips a call the host reports as failed. A payload creates a signal when its `tool_input` passes the `brain_feedback` validation (topic, a `positive` or `negative` sign, a principle that passes the quality gate) and the session is captured; it counts as deduped when a signal with the same hash (topic, sign, principle, scope) already exists in the inbox, processed or archived signals, on either layout.

Session capture is role-filterable (since v0.37.0): `session_capture_roles`
in the config (comma-separated subset of `user,assistant,system,tool,meta`)
supplies the default `--filter-role` set for `brain import-session`; an
explicit flag wins, an absent key captures every role, and an unknown role
name fails fast.

SessionEnd carries two more lifecycle duties (since v0.37.0). It clears the
ending session's bound search focus (`search-focus/<scope>.json`) so a
finished session's steering never leaks into the next one - cleanup runs
regardless of the capture boundary. And when `session_handoff` is `"true"`
(default off), it writes an operator-readable handoff note to
`Brain/handoffs/<date>-<scope>.md` - request, completed work, changed files,
learned context, next steps - extracted from the recorded transcript by
deterministic regex (`o2b brain handoff <session-file>` is the manual
equivalent; its session id is the one the log names, unless `--session-id`
says another). A handoff and a session digest written in a repository also
record the project and the state of the checkout: the repository as the
project's name with a short hash of its remote, the branch as a hash, the
commit id and the device. Neither a branch name nor a host, an owner or a
path of a remote is stored, the state of the checkout (not the project)
is part of neither the content hash nor the dedupe key of a digest and is
not shown in an answer about one, and below local reach none is recorded. A page
derived again keeps the state it was written with. Alongside the pinned note of a project, scoped
current-intention chains live at `Brain/intentions/<scope>.md`
(`o2b brain intention set|show|list|move`, MCP `brain_intention`): every
update bumps `version` and appends the superseded text to an in-file history
trail, and `move` retires the chain into `Brain/intentions/history/`.

All four paths share a normalised payload hash (topic, sign, principle, scope) so the same rule captured twice from different surfaces dedups automatically: the live call stamps the hash on the signal it writes, and a replay of that call by the lifecycle hook or a session import, or the same rule written as a marker, is counted as deduped instead of written again. The live path itself does not dedup: an explicit `brain_feedback` or `o2b brain feedback` call with the principle of an existing signal records one more signal, because each explicit call is one more observation of the rule (a retried call that carries the same `idempotency_key` is the exception and writes nothing). Pinned preferences are exempt from automatic retire (`stale-no-evidence`, `expired-unconfirmed`, `rebutted`); only `o2b brain reject` can retire them.

Session mining has a memory of its own (since v1.86.0). When `o2b brain extract-signals` (or the `brain_extract_signals` tool) commits a mine that ends with nothing written and nothing staged - an empty answer, every item already deduped, every item refused by the durability gate, or any mix - it records a zero-yield tombstone for the session in a mining ledger beside the import ledger, keyed on a SHA-256 of the mined turn material (turn id, text, timestamp). The next plan over that session returns the recorded breakdown instead of an envelope, so an unchanged transcript is never re-offered to the model; a re-import that changes the turns changes the hash and re-opens the session with no clearing step. Because removing a downstream preference does not change a session's turns, the tombstone never lifts on its own: `--force` (MCP `force`) bypasses the gate for exactly one plan call when the session should be re-proposed. A commit that succeeds but cannot record its tombstone still succeeds and names the failure, so a ledger that stopped being written is never a silent fact.

`o2b brain watchdog` is the recovery surface for this layout. It checks the
Brain config, required directories, and rebuildable search index, emits
exponential backoff metadata for schedulers, and writes an audit record. By
default it only reports a remediation plan; `--remediate` may create missing
Brain directories, but search repair remains a recommendation (`o2b search reindex`)
and snapshot restore is refused unless `--restore <run_id>` and `--force-restore`
are both explicit.

### Cross-project setup

When coding work happens in a project directory that is not the vault itself, add a pointer snippet to your project's `CLAUDE.md` or `AGENTS.md` so the agent knows where to read preferences from. The canonical snippet, the rules for multi-device Syncthing setups, and the `o2b brain set-primary` invocation are in [`cross-project-pointer.md`](cross-project-pointer.md).

A vault shared across hosts has one dream owner: one agent installation on one device, recorded in the brain store and shown by `o2b dream owner` (MCP `brain_dream_owner`). The installation that creates the brain becomes it; `o2b dream owner --here` moves it (on another device as a request the owner's device releases the next time it looks). On every other device a live dream pass is refused with `dream_not_owner` before anything is asked or written, and a dry run still answers. A brain from before the dream owner has no owner record and runs as before: a live pass from any device, with the non-fatal `non-primary-dream-run` warning when a declared `primary_agent` differs from the caller, until it is adopted with `o2b dream owner --here`. The walkthrough is in [`cross-project-pointer.md`](cross-project-pointer.md).

### Whose words are mined

Facts, and the markers and mentions of a user turn, are taken from what the person wrote. An import also reads the agent's own turns for markers and mentions, never for facts. Hosts put more into a user turn than the person's words: reminders, the output of a command, the text of a skill, notifications of background tasks, and the memory Open Second Brain itself injected. Such a block is recognised by its tag at the start of a line and is left out with its content, in an imported transcript, in a live prompt, in the capture of an interrupted session and in the handoff note. A turn that is a host's prompt as a whole, or the brief a session wrote for its sub-agent, gives nothing. The arguments you type behind a slash command and text you paste count as yours. A tag you mention inside a sentence changes nothing.

Credentials, one-time codes and login links are hidden before a user turn is mined, so a marker or fact that held one is stored without it. A fact whose own text is hidden, such as a link with a token, is no longer stored. The searchable record of a session keeps whole turns as before, with sign-in secrets hidden. Facts stored before this rule are not cleaned.

### How an event survives

The hook writes one file per event into `capture-outbox` in this device's state folder, starts a worker and returns, so no host has to wait for a capture. The file holds only what the capture reads, with credentials hidden before it is written, and the few settings that choose the brain and the session. [Words you declared](cli-reference.md#words-you-declare-to-be-hidden) are hidden in the rows a capture writes and stay in this file, because a rule keeps them. It is never synchronised, and it never holds the rest of your environment or the content of a file an agent wrote.

An event leaves the outbox when its capture is complete:

1. While the store is busy, read-only, full or out of reach, the event waits, and the next hook run tries again. So does an event of a vault the store is not bound to, while less than half of the outbox is taken; beyond that its capture counts as failed (step 3), and room stays for the events of the bound vault.
2. When a worker is killed, the next one repeats the event. Nothing is stored twice: facts and signals are recognised by their content, and the line in the log by the event's id.
3. An event whose capture failed three times is set aside in `parked`, with the kind of error and its time. `o2b brain doctor` and the next session start name how many there are, never their text. Doctor also says how old the oldest is, and names waiting events once one has waited for more than ten minutes, longer than any capture takes.
4. Waiting and parked events are kept for 14 days, 256 of each at most. When a worker cannot be started, the hook captures the event itself, and one the store refuses waits. When no file can be kept (the outbox is full, the event is larger than 1 MiB), the hook tries once: what the store refuses then is lost, and only a refused signal, fact or log line is counted as a skipped write.

The worker also writes the record of the quote check at the end of a turn (`answer-quote-check`), which names the notes and what became of them, never the answer. The hook leaves the finished record in the outbox and then prints its advice; the worker writes it once, also when it was stopped in between. Its file has a form of its own: after a return to 2.7.1 it waits there unread for up to 14 days; an update within that time records it, after it 2.7.1 removes the file and says so in a notice. When the outbox takes nothing or no worker starts, the hook writes the record itself.

At the end of a session the same worker writes the handoff note when it is on, ends the session's lines on the pulse board and promotes knowledge gaps when that is on. So a host that stops its end hooks early, as Codex does after 3 seconds, loses none of them once the event is written. A session that ends and is resumed at once keeps its lines. `OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0` turns the hand-over off: the hook then does all of it before it returns, with one try as above, and no card comes from the work itself, because a host would wait for git.

How long the first start of Bun takes on a Windows machine is outside of this. If that alone passes the host's limit, the line of the session's end is missing; the prompts were captured one by one before it.

## The dream pass in detail

A live dream pass runs on the dream owner's device only (see "Dream owner" below); a dry run runs anywhere.

### Windows: one pass after any silence

On a brain served from the brain store a live pass works in **windows** of one UTC day. It evaluates every day from the one after the last covered day through today, oldest first: a past day at its last millisecond, today at the real moment of the run. Every rule that reads the present (the contradiction window, expiry, the archive rule, trial deadlines, staleness and chain decay, confidence freshness, the guardrail's minimum age, the cross-topic allowance per day) reads the window's instant and day, and each window sees what the previous one left. So a machine that was off for three weeks ends where three weeks of daily passes would have ended: three matching signals on the first day of the silence are promoted on the day they met the threshold instead of being archived unconsidered, and a trial whose deadline passed in the silence retires on its deadline's day. A pass with no gap has one window, today's, and behaves as before.

A window's **inputs** are the signal captures and the applications of a rule below its boundary (the shard positions its admission froze) whose time is not after its instant; everything else (preferences, signal moves, retirements, settings) is read as it is now, so a rule a person retired during the silence is retired in every replayed window. A record that reaches the machine after its day was covered is **late**: it counts from the window that first sees it and reopens nothing (two signals already archived stay archived; a late application in time for a trial already retired is recorded as a reconciliation in the window's audit event and the digest, and the rule stays retired). A record dated ahead of the moment of admission is judged at that moment, as before.

Each window writes, in the `dream-replay` stream: its **admission** (the boundary and the late and clamped records), its **plan** (every effect with an effect id built from the window and the effect's subject, and the payloads frozen), the effects, its **audit** events (each carrying its window and effect id; none is written twice), then its **coverage**. A crash, a stop or a spent budget (`dream.replay_budget_ms`, one minute by default) leaves the window open, and the next pass finishes the same plan instead of planning it again. A source that cannot be read completely (a blob still syncing, a corrupt line) stops the replay at its window; after three days the window goes on without it and its records come in late once it reads. The first pass on an existing brain inventories its retained signals and starts at the oldest that can still change an outcome; the archived signals that may have missed a promotion are counted once. The heal enrichment, the digests, the topic pass and the view pass run once, after the last window.

Within one window the pass is a deterministic pipeline:

```mermaid
flowchart TD
    Start([o2b brain dream]) --> Load[Load _brain.yaml]
    Load --> Scan[Scan inbox/, preferences/, retired/, log/]
    Scan --> Intent[Build read-only intent_reviews<br/>for active signal clusters]
    Intent --> Plan[Plan transitions:<br/>new unconfirmed, promotions,<br/>quarantine in/out, retires, signal moves]
    Plan --> Changed{Any changes planned?}
    Changed -- no --> NoOp([regenerate active.md<br/>return changed: false])
    Changed -- yes --> Snap["createSnapshot to<br/>.snapshots/dream-RUNID.tar.zst"]
    Snap --> SnapErr{Snapshot OK?}
    SnapErr -- fail --> Abort([throw; no state changed])
    SnapErr -- ok --> Apply

    subgraph Apply [Apply transitions]
        direction TB
        A1[Per topic: signals → unconfirmed pref<br/>if threshold met] --> A2
        A2[Per pref: count log evidence,<br/>compute applied_count / violated_count]
        A2 --> A3{Unconfirmed with applied ≥ 1?}
        A3 -- yes --> A4[Promote to confirmed,<br/>stamp confirmed_at]
        A3 -- no --> A5
        A4 --> A5[Recompute confidence]
        A5 --> A6{outdated evidence?}
        A6 -- yes --> A6r[Move to retired/<br/>reason: superseded-by-context]
        A6 -- no --> A7{Pinned?}
        A7 -- yes --> A7l[Skip auto-retire + quarantine,<br/>log retain-pinned]
        A7 -- no --> A8{Quarantine conditions?}
        A8 -- enter --> A8q[status: quarantine]
        A8 -- exit --> A8c[status: confirmed]
        A8 -- already-quarantine + violated --> A8r[Move to retired/<br/>reason: quarantine-violated]
        A8 -- none --> A9{Retire conditions?}
        A9 -- stale --> A10[Move to retired/<br/>reason: stale-no-evidence]
        A9 -- expired --> A11[Move to retired/<br/>reason: expired-unconfirmed]
        A9 -- rebutted --> A12[Move to retired/<br/>reason: rebutted]
        A9 -- none --> A13[Leave in preferences/]
        A6r --> A14
        A7l --> A14
        A8q --> A14
        A8c --> A14
        A8r --> A14
        A10 --> A14
        A11 --> A14
        A12 --> A14
        A13 --> A14
        A14[Move consumed signals to processed/]
        A14 --> A15[Archive unconsumed signals older than the window to archived/]
    end

    Apply --> LogEvent["Append dream event to log/today.md"]
    LogEvent --> ActMd[regenerate Brain/active.md]
    ActMd --> Prune[pruneSnapshots to retention_count]
    Prune --> Done([return changed: true with summary])
```

Key rules baked into the pipeline:

- **Threshold by dominant sign.** New unconfirmed preferences are
  created only when `candidate_threshold` (default 3) **same-sign**
  signals on one topic appear within `contradiction_window_days`.
  Mixed signals cancel and the rule does not form.
- **Inbox archive.** A signal outside `contradiction_window_days` counts
  toward nothing, and never will again, so a signal the run did not
  consume and that is older than the window moves byte for byte to
  `Brain/inbox/archived/` (`archived_signals` in the summary and the log
  event; `--dry-run` previews it). A stale file stays in the inbox only
  when it is tombstoned, does not parse as a signal (including an
  unparseable `created_at`), or its name is already taken in `archived/`
  (a warning names it); a past `expiration_date` does not archive a
  signal still inside the window, because the pass still counts it. The
  rule runs against the earlier of `--now` and the real time, so a pass
  with a future `--now` archives nothing still inside the window today. A
  staged bundle does not treat newly archivable signals as drift.
  Archived signals stay readable: the pass reads them as history (a
  preference evidenced by one keeps its sign), and query, backlinks,
  sources, expiration, forget, the claim graph and the doctor record
  checks include them.
  They also stay in the capture dedup index, so re-importing an old
  session does not re-create them. `dream.archive_stale_signals: false`
  keeps them in the inbox; raising `contradiction_window_days` later does
  not bring archived signals back, move them by hand if that is wanted.
  `o2b brain doctor` reports `inbox-archivable` while a pass is due,
  counting the signals the pass selects for the archive (a `--dry-run`
  archives the same set less any signal it consumes instead).
- **Intent review is audit data.** Each run computes `intent_reviews`
  before mutation so operators can see topics that are ready, weak, or
  conflicted. The review is exposed by `dream`, `brain_review_candidates`,
  `o2b brain intent-review`, and `brain_intent_review`; it preserves the
  existing transition outcomes by default.
- **Pre-run snapshot before any mutation.** If snapshot fails, the run
  aborts without writing anything; safety net cannot be bypassed.
- **Idempotency.** A second dream run on unchanged inputs is a no-op:
  no snapshot, no log entry, no file modifications.
- **Corrupted YAML is tolerated.** A single unparseable signal or
  preference is logged as a `skip-corrupted-frontmatter` event; the
  rest of the run proceeds.

### Lifecycle suite (v0.21.0)

The same pipeline is named as five explicit ordered phases - **close**
(scan) -> **reconcile** (contradictions) -> **synthesize** (promote /
confirm) -> **heal** (auto-retire stale, optional enrichment) -> **log**

- each emitting a workrun checkpoint and a structured entry in
  `DreamRunSummary.phases`. The internals are unchanged; the phases are
  labels over the existing seams, so every invariant above still holds.

- **Reconcile classification.** Each contradiction is bucketed by
  structural signal shape (claims / entity / decisions / source-freshness).
  Only source-freshness with a decisive recency gap auto-resolves - and
  even then it is _recorded_ as a `reconcile` log event, never a
  sub-threshold state mutation. Everything else surfaces in
  `open_questions` for operator review rather than being force-merged.
- **Per-preference audit.** Every mutation (create / promote / update /
  retire / merge) appends one line to `Brain/log/pref-audit/<pref-id>.jsonl`
  with the agent, reason, and revision + content-hash before/after.
  Counter-only churn is suppressed, so a no-op run writes no audit line.
- **Temporal extraction.** On promotion an empty `valid_from` /
  `valid_until` is filled from the source signal - explicit bi-temporal
  fields first, else formal ISO-8601 tokens parsed from the signal text
  (no localized month/day names).
- **Heal enrichment** (opt-in via `dream.heal_enrich_enabled`, default
  off). The heal phase links exact title/alias mentions across user vault
  pages outside the Brain root. Disabled by default so the install stays
  byte-identical.
- **Salience gate** (opt-in via `dream.salience_threshold`, unset by
  default). The pass's only model delegation is the count-triggered
  rollup ladder, so the gate governs exactly one thing: which facts are
  counted into the ladder's fold set. The score is a deterministic
  weighted sum of the decayed outcome mass, the Wilson-bound confidence
  and the observed-reuse rate - no model, no cache. Unset, the gate is
  open, scores nothing, reads nothing, and the run is what it always was;
  set, every held-back fact is named with its score in the run summary.

### Vault portability + session economy (v0.22.0)

A `portability/` subsystem of deterministic primitives, all opt-in or
no-op by default:

- **Session codec.** A pure lossless `compress`/`expand` (`expand(compress(x))
  === x` for all input). Token savings come from reversibly collapsing
  whitespace/blank-line runs behind a Private-Use-Area marker; code and
  structured tokens are preserved byte-for-byte. Opt-in on the signal
  store (gated by a `_raw_codec` marker the reader keys off) and exposed as
  `o2b brain codec`.
- **Sources dashboard.** `o2b brain sources` / `brain_sources` aggregate
  the brain's signals by (agent, source_type) - a read-only projection.
- **Vault-map tokens.** `{{role}}` tokens resolve to user content folders
  via an optional vault map (the operator-only `vault_map.document` brain setting, which the migration fills from `Brain/_vault-map.yaml`; defaults otherwise), wired into
  scan-inline read paths and graph import. The fixed `Brain/*` layout is
  never routed through the resolver.
- **Multi-vault profiles.** A `profiles.json` registry beside the config;
  `resolveVault` prefers the active profile over the bare `vault` key.
  Activation is a pointer (no symlinks - they sync inconsistently).
- **Graph export/import.** A stable `graph.json` of the user's pages
  (wikilinks + typed relations) and an importer with skip/overwrite/merge
  modes, every write guarded by `ensureInsideVault`.

## Confidence formula

Confidence is computed for every active preference on every dream
pass:

```mermaid
flowchart LR
    Inputs[applied_count, violated_count,<br/>last_evidence_at] --> Value[confidence_value]
    Value --> Q1{value ≥ high_min?}
    Q1 -- yes --> High[high]
    Q1 -- no --> Q2{value ≥ medium_min?}
    Q2 -- yes --> Medium[medium]
    Q2 -- no --> Low[low]
```

Defaults from `_brain.yaml`:

- `medium_min: 0.40`, `high_min: 0.75` — the band thresholds on the
  numeric `confidence_value` (see below); nothing else sets the band.
- `stale_evidence_days: 90` (under `retire`) — the age of the last
  evidence at which freshness reaches `0`. The pass retires a confirmed
  rule as `stale-no-evidence` once that many days have gone by since the
  last use or the confirmation, whichever is later.
- `low_max_applied: 2` — does not set the band: a confirmed rule with
  two or fewer applications stays out of quarantine, and the doctor's
  `low-evidence-confirmed` warning lists it once it has been confirmed
  longer than `unconfirmed_window_days`.

All four are tunable per vault in `Brain/_brain.yaml`.

### Numeric `confidence_value`

Each preference also carries a continuous
`_confidence_value: 0.0–1.0` field, computed alongside the band on
every dream refresh. The value is the **Wilson 95% lower bound** on
`applied / (applied + violated)` modulated by **freshness decay**
that runs linearly from `1.0` at age 0 to `0.0` at
`stale_evidence_days`; no evidence at all, or no `last_evidence_at`,
gives `0`. The band is read from the value alone: `high` at or above
`high_min`, `medium` at or above `medium_min`, `low` below it. The digest's
`## Confidence shifts` section uses the value to spot drops between
runs; the MCP `brain_query` response and `Brain/active.md` both
expose the number alongside the band for inspection.

## Active preferences injection

A confirmed rule is useless if the agent does not see it during work.
Four cooperating surfaces close that gap (the first three since
v0.9.1, the fourth — `brain_context` — since v0.10.10), all derived
from the same source of truth (`Brain/preferences/`):

```mermaid
flowchart LR
    Dream[dream pass] -- regenerate --> Active[Brain/active.md]
    Pin[o2b brain pin / unpin] -- regenerate --> Active
    Active -- "SessionStart hook<br/>(startup | resume | clear | compact)" --> ClaudeStart["Claude Code / Codex<br/>session start + after /compact"]
    Active -- "o2b://preferences/active" --> MCPHost["MCP host (Hermes, others)"]
    Active -- "brain_context tool" --> PullRT["Aider / raw API<br/>(no SessionStart hook)"]
    Pinned[pinned note of the project] -- "brain_context tool" --> PullRT
```

- **`Brain/active.md`** is a derived Markdown digest: confirmed
  preferences (id, scope, confidence, principle), a
  `Most-applied (Nd)` section ranking confirmed/quarantine rules
  by `apply-evidence (result: applied)` events in the trailing
  window (defaults to 30 days / top-10; configurable via
  `active.most_applied_window_days`, `active.most_applied_limit`, and the
  SessionStart injection budget `active.inject_budget_chars`
  in `_brain.yaml`), quarantined preferences with their applied /
  violated counters, and the three most recently retired entries.
  The writer is idempotent — if the rendered body matches the file
  on disk, no I/O happens. The same window / limit drive a mirrored
  `Most-applied (Nd)` section in the digest (`brain_brief` with `view=digest`).
- **`Brain/lessons.md`** is a second derived digest that folds the
  positive-knowledge (preferences + their `apply-evidence applied`
  rows) and negative-knowledge (`violated` / `outdated` rows and
  `Brain/dead-ends/`) into ONE outcome-tagged corpus scored by a
  **signed, recency-decayed** weight (shared 30-day half-life from
  working-memory continuity; tunable via `lessons.half_life_days`).
  Each lesson lands in a tier: **preferred** (net-positive and
  corroborated by ≥N distinct results — `lessons.corroboration_min`,
  default 2), **tentative** (net-positive but under the corroboration
  floor), **contested** (both positive and negative recent evidence —
  the shown stance follows the sign of the decayed score, so recency
  wins), or **avoid** (dead-ends and rules whose recent evidence is
  net-negative). Rendered top-N (`lessons.limit`, default 20), ranked
  by decayed salience. Regenerated at the tail of every `dream` pass
  alongside `active.md`, with the same idempotent write.
- **`Brain/standing-rules.md`** is the one preamble lane the operator
  writes by hand. It is injected **first**, ahead of the runtime
  notices and every recalled body, under a header stating that it takes
  precedence over them. It is **exempt** from the injection budget and
  capped by its own `active.standing_rules_max_chars` (default 4,000);
  a capped block says how many lines and characters survived out of how
  many, and names the file. Because it is read outside the fail-open
  memory load it survives a memory-layer failure and is never written to
  the inject cache, so a stale copy can never be served in its place. If
  the file cannot be read, the block says so and states that no standing
  rules are in force - it never degrades to silence. Two mechanisms, not
  one, keep it out of an agent's reach, and the claim is exactly as wide
  as they are: the file sits under `Brain/`, whose first path segment the
  note-target resolver refuses for the four caller-named note-write tools
  (`brain_create_note`, `brain_update_note`, `brain_append_note`,
  `brain_write_batch`), and `brain_labels` - which takes a caller-named
  path but resolves it through the weaker containment-only resolver - is
  refused by a named guard that knows this one file (and, since v1.70.0,
  the `Brain/standing-rules/` directory beside it). Nothing generates or
  rewrites it. On a machine switched to the brain store the file and the
  scoped rule files are entries of the store's `standing-rule` lane,
  imported by the migration byte for byte, and every reader reads them
  there, also while a legacy `Brain/` is still on disk; the operator
  changes them with `o2b brain standing-rules set|clear` (CLI only, refused
  in an agent's shell, see
  [`brain-store.md`](brain-store.md)).
- **SessionStart hook** (`startup | resume | clear | compact`) injects
  the body as `additionalContext` so the agent sees current rules at
  the start of every session and again after `/compact` - the
  `compact` matcher replaced the former PostCompact injection, whose
  event no longer exists in current Claude Code. The rules are chosen
  first, for the session's project and for who reads them. A rule about
  another project is left out when that is certain: its project is known
  by the pulse board or by the scope of a topic, a group of an older version
  that the owner joined to a project counts as that project, the rule's name fits no
  second one, and every record the choice rests on was read. Outside every
  project the rules about known projects are left out. A subagent and a
  declared child session also go without the rules about the owner's
  identity, tone and personal projects; a rule about how the owner works
  reaches them. Everything else is delivered, a rule in doubt included,
  and `Brain/active.md` keeps the rules of all projects. What was left out
  is counted in the last line of the text, with a call and a command that
  show it. When rules about another project are among it, the line also asks
  to read them before work in the folder of that project. The last-good copy
  a failed assembly falls back to belongs to
  one project and one kind of reader. The chosen body is then
  budgeted (`active.inject_budget_chars`, default 8,000 chars):
  sections first degrade to headline tiers - a section below the
  keep-guard priority (the preamble and the confirmed rules are
  exempt) keeps its heading, its lead-in lines and its top three
  bullets, ranked by the inline application/confidence tags (a
  section whose lines carry none of the known tags keeps its first
  three in render order) - and then drop deterministically (recently
  retired first, then quarantine, then most-applied). A one-line
  notice names the sections that were reduced to headlines and the
  sections that were dropped, how many characters survived out of how
  many, and points the agent at `brain_context` for the rules of its
  session and at `o2b brain export --format llms-txt` for every rule.
  When `Brain/lessons.md` exists, its body is appended so the unified
  lessons corpus loads on the same surface; it takes what the active
  body leaves of the room the two share. Everything the hook emits in
  one run - the standing and scoped rules, the topic heads, the pinned
  context, the runtime notices and both bodies - stays under 9,000
  characters, because Claude Code replaces a hook's context past 10,000
  characters with a file path and a short preview (see "Host context
  limit" in [`cli-reference.md`](cli-reference.md)).
  Two more blocks ride the same digest between the scoped rules and
  the memory body, both charged against the same budget: the heads of
  the session's project topics (title, status, id, description and
  goal, at most `active.topic_heads_max` - default 12 - within
  `active.topic_heads_max_chars`, default 1600, whole lines lowest-ranked
  first, with a cut line naming how many more topics exist and the
  `o2b topic list` / `brain_topic` commands that show them) and the
  pinned note of the session's project (neutralised, capped by `active.pinned_max_chars`,
  default 1200; a cut is counted in the digest's one truncation note,
  whose `brain_context` call returns the whole note; a note that ended
  is one line that says when). Both
  ride the untrusted fence as stored, agent-authored text, and each
  block fits its cap whole - heading, fence and cut line included. The
  two together take at most half of what the budget leaves after the
  scoped rules (both caps shrink in proportion when they would take
  more), so the confirmed preferences always keep the other half and say
  when they were cut; a heads block always shows at least one head. Both
  fail open: without a brain store, a project with topics or pinned
  context the digest is byte-identical to before. With the
  `head_select` decision model on, the heads are ordered by relevance
  instead of recency (see
  [decision-models](decision-models.md#uses)). Neighbour updates before
  each turn ride a separate hook (see
  [decision-models/topics-and-agent-context](decision-models/topics-and-agent-context.md));
  they run whenever a brain store is in use, on every host OpenCode
  included, and the machine-config key `neighbour_updates_enabled` set to
  `false` or `0` (environment `OPEN_SECOND_BRAIN_NEIGHBOUR_UPDATES_ENABLED`)
  turns them off. Each turn reads the records appended to the store's
  `topics` shards since the session's last turn, straight from the
  shards past a per-session byte cursor: it takes no lock and does not
  wait for the search index, so another process writing the index (a
  catch-up, a reindex, a view render) never empties a turn, and a large
  import of other records in between hides nothing. A turn the hook
  cannot finish within its ceiling shows nothing and moves no cursor, so
  its updates come on the next turn. The session's own topics come from
  its own records. "Own" is the session, not the agent name: another window of
  the same agent on the same machine is a neighbour. A Claude Code
  session stamps the topic records its MCP server writes with a stamp of
  its session id, and the hook drops only the records stamped with its
  own session; a record with no stamp (an older release, the CLI without
  `OPEN_SECOND_BRAIN_SESSION_ID`, a host that names no session to its MCP
  server, such as Codex) still counts as own when this device and agent
  name wrote it. The stamp is the first 32 characters of the lowercase
  hex sha256 of the UTF-8 bytes of `open-second-brain-session`, one NUL
  character (U+0000) and the trimmed session id. The writer and the hook
  take the session id by one rule: `OPEN_SECOND_BRAIN_SESSION_ID` when
  it is set (any launcher can name the session with it, and `o2b topic`
  stamps from it too), else the host's own id (`CLAUDE_CODE_SESSION_ID`
  for the Claude Code MCP server, the payload's `session_id` for the
  hook). Set it in the environment of the host process, which its hooks
  and its MCP server both inherit (Codex forwards it to an MCP server
  only when the server's `env_vars` names it), never only in an MCP
  server's own `env` block, never machine-wide and never once for a
  launcher or bridge that serves several sessions. A value several
  sessions share gives them one stamp: each takes the others' records
  for its own and gets none of their neighbour updates. A value that
  reaches only one side (the writer or the hook) gives the two sides
  different stamps: each session is shown its own records once. Use a
  value nobody can guess, such as a UUID:
  the stamp is an unsalted hash of the value and travels with the synced
  record. The first prompt of a session, the first after an index
  rebuild and the first after a day without a prompt start at the head of
  the store, so old history is never replayed.
  Fails soft - every error path in the memory lane exits 0 and the
  runtime proceeds unaffected, emitting no memory context. The
  standing-rules block is the one
  exception, by design: it is read outside that boundary, so a vault
  with an operator rules file still speaks even when the memory layer
  is down, and a rules file that cannot be read is stated rather than
  skipped. The hook emits nothing at all only when there are NEITHER
  standing rules NOR memory. One process can ask for no memory in its
  prompts: with `OPEN_SECOND_BRAIN_PROMPT_MEMORY=deferred` in its
  environment no hook puts memory into a prompt (digest, topic heads,
  pinned context, boards, notices, recall, briefs, the reminder after a
  write), and the MCP server answers `initialize` without `instructions`.
  The tools stay as they are, so the model asks when it needs something.
  The operator's own rule files are still delivered, and so are the gates,
  the line that says a session is outdated, the answer to an owner's reply
  on the pulse board and the three checks at the end of a turn
  (`stop_guardrail_enabled: "false"`, `pulse_ask_check_enabled: "false"`
  and `quote_check_enabled: "false"` turn those off). Nothing held back is marked as
  shown: the next session without the variable still announces it. Any
  other value changes nothing. It is a variable and no setting, because it
  is about one run (an evaluation, a job with a fixed prompt), not about
  the machine. Set it for the host process, whose hooks and MCP server
  inherit it; a host that filters the environment of its MCP server has to
  pass it on (Codex: name it in the server's `env_vars`; a host whose
  server entry has an `env` block: write it there as well), else the hooks
  are silent and the instructions still arrive. The prompt text of the
  Hermes and OpenClaw plugins does not take this route and is not covered.
  A `subagent-inject` carrier
  closes the one gap this session-start event cannot: a delegated
  sub-agent turn never saw the SessionStart payload, so the carrier
  delivers the same composition - the operator standing-rules block,
  the scoped rules and the budgeted active/lessons digest - on the
  `SubagentStart` event, before the sub-agent's first prompt, and
  again with each later message to it, of which the host takes only the
  one that follows a compaction (a compaction inside a sub-agent also fires
  a `SessionStart` with its `agent_id`, which gets the same text); on runtimes without that event the
  same hook falls back to the write-shaped PostToolUse call, once per
  sub-agent per session (the delivery ledger keeps the most recent 200
  agent ids, so a session that spawns more than that re-delivers to an
  evicted id) and only when the composed payload is non-empty - the
  agent doing the writes is the one agent that must not run without
  them.
- **End-of-turn hygiene digest** (opt-in): with `hygiene_digest_enabled`
  in the machine config (`~/.config/open-second-brain/config.yaml`, the
  same discovery the `reground_parts_enabled` flag reads; it has no
  `_brain.yaml` template entry), default off, env override
  `OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED`, the Stop hook runs the
  default hygiene detector sweep plus the index-backed dangling-link
  count after any turn that wrote an artifact and folds the warning-
  and action-severity findings into ONE line, so small maintenance does
  not wait for an explicit `brain_hygiene` call. A hash ledger beside
  the hook-state directory keeps an unchanged finding set silent - once
  per change, not once per turn; zero eligible findings and flag-off
  installs emit nothing. The line rides Claude Code only: the synchronous
  hook hands it to the `async` Stop deliver hook, so the model reads it
  with the next user message, the chat does not print it and it starts no
  model turn of its own; on runtimes where
  a Stop block would force a continuation turn the hook stays silent.
- **MCP Resources** expose the same content for hosts that prefer
  pull access (`o2b://preferences/active` and friends in the table
  above). The MCP `initialize` reply advertises the `resources`
  capability so clients know to enumerate them.
- **`brain_context` MCP tool** (v0.10.10) lives in the always-loaded
  writer-scope MCP server. Runtimes that lack a `SessionStart` hook
  _and_ do not auto-load MCP resources (Aider, raw Claude API) can fetch the rules, the pinned note
  and the counts of active preferences with a single tool call. It answers for
  the project of the folder its caller works in, by the same choice as a session
  start, says how many rules it left out and when those about another project
  are needed, in the words of the start text, and returns those of every project with
  `scope` `all`. The standing-rules
  block leads that content too, and rides an optional `standing_rules`
  key (path, content, truncated) omitted when the file is absent.
- **The pinned note** of a project holds current-task facts. Agents update
  it through `brain_pinned_context` when a fact should survive context
  rotation but should not become a durable preference. It is kept in the
  brain store and belongs to the project of the folder the agent works in,
  worktrees and clones of one remote included: no session of another project
  gets it, neither at its start nor through automatic recall, the prior work
  on a file or a topic dossier. It ends by
  itself, after 14 days or the `expires_in_days` of the write (1 to 90), and
  every write sets the date anew. An ended note is still read by the tool; an
  append to it starts a new text without the ended one, and the answer says so.
  A note the owner pinned from a shell holds over an agent's until it ends or
  the owner replaces it; an agent's write meanwhile is kept, answers with
  `in_force: false` and how the owner changes that, and follows once the
  owner's note has ended. An append or a replace meanwhile builds on that kept
  text of the agent, or on nothing, and never on the owner's. A part of a note
  marked private stays as it is when the text around it changes. A declared child
  session writes as an agent from its shell too. A note older than the ended one
  never comes back.
  A clear, or a write that leaves no text, removes the note that is there and
  keeps no later one out, whoever cleared it. Only a note of the owner that
  holds stays when an agent clears: that clear waits, as an agent's write does.
  A machine that holds the private partition reads both: the owner's note holds
  in whichever of the two it stands, and among notes of one authority the one in
  the private partition goes first. One that ended or was cleared there hides no
  later one in the shared partition. The owner's clear in the shared partition,
  or a note of the owner there once it has ended, also ends an older note of an
  agent in the private partition of another machine, and that machine does not
  say so. `o2b brain pinned-note show` prints the
  note with the day it ends. While a part of the store cannot be read, that
  command says that a note may be missing (`--json` gives
  `incomplete: true`, and `reason: "incomplete_read"` when it found none) and
  does not say that there is none.
  An explicit search finds the current notes of all projects, each named by
  its project. A folder that belongs to no project has no note.
- **The shared note of an earlier version** (up to 2.7.1, one text for all
  projects, in the store or in `Brain/pinned.md`) reaches no session any
  more. It stays where it is and `o2b brain pinned-note show --shared`
  prints it; what still matters is pinned again in its project. No command
  of this version clears it. While a machine still runs 2.7.1, this does,
  2.7.1 only: `o2b tool-call brain_pinned_context --tool-arg operation=clear`.

`active.md` is **not** edited by hand — `o2b brain dream` and pin /
unpin re-derive it from `preferences/` and `retired/`. Deleting the
file is harmless: the next dream regenerates it.

### Scoped operator rules

Since v1.70.0 the operator can also write rules that hold for one
project, one harness or one machine, one file per scope value, beside
the vault-wide `Brain/standing-rules.md`:

| File                                           | Matches when                                         |
| ---------------------------------------------- | ---------------------------------------------------- |
| `Brain/standing-rules/project/<key>.md`        | the session runs in the project whose key is `<key>` |
| `Brain/standing-rules/harness/<harness id>.md` | the MCP server was launched for that harness         |
| `Brain/standing-rules/host/<device id>.md`     | the session runs on the device with that id          |

The scope identity is resolved by the server from facts the operator
or the packager wrote, never from anything a caller names about itself:

- **Project:** the one project rule (see [topics.md](topics.md), "A
  project's identity"): the nearest `.o2b-vault.json` pointer found from
  the workspace directory (the pointer `o2b brain project link` writes,
  where this machine holds the link), by its `project` field or its
  basename, else the git repository the
  directory is in, by its network remote's repository name or its main
  folder. The hook uses the
  payload's `cwd` (else its own working directory), the MCP server the
  directory it was started in.
  Only a pointer that names the vault serving the session counts: a
  pointer naming another vault, one that cannot be read, or one that only
  came with the project is skipped
  and the walk continues upward. A folder under no such pointer and in
  no repository matches no project file.
- **Harness:** the `--harness <id>` option of `o2b mcp`, falling back to
  `--host-target`. The Claude Code plugin registers both of its servers
  with `--harness claude-code` and the Hermes plugin launches its bridge
  with `--harness hermes`; install adapters already write
  `--host-target`. A server launched with neither matches no harness
  file.
- **Host:** the device id (`device_id` in the config, or
  `O2B_DEVICE_ID`). An empty device id is the explicit opt-out and
  matches no host file. A device id that cannot be read applies no host
  file either, and when `Brain/standing-rules/host/` holds a file the
  block ends with one sentence saying so and naming `o2b brain doctor`
  for the cause.

A project or device name becomes a key by lowercasing it in Unicode
normal form NFC and turning every run of characters that is not a
letter, a combining mark or a digit, in any script, into one `-`,
without leading or trailing `-` and at most 64 characters: a project
folder `My_Repo.v2` keys to `my-repo-v2`, and a name written with vowel
signs or accents keeps them, so `Café` and `café` share the key
`café`.

The matching files are joined under one `## Scoped operator rules`
header, which states the precedence: the operator standing rules above
take precedence over them, and they take precedence over every recalled
preference, lesson and context pack that follows. Each file gets a
`### Project: <key>`, `### Harness: <key>` or `### Host: <key>`
subheading, and its own text follows as written. A file that cannot be
read is replaced by one line, `UNAVAILABLE: <vault-relative path> could
not be read (<error code>).`, and so is a file or an axis folder that is
a symbolic link leading out of the vault, with the code `ESCAPE`; an
empty or missing file is no rule.

Where each layer renders:

- **SessionStart hook:** project and host files, right after the
  operator standing rules and before the active body. Harness files do
  not render in the hook in this release, because the hook has no
  launch-time harness of its own.
- **`brain_context`:** project, harness and host files, after the
  standing-rules block and before the memory body, plus an optional
  `scoped_rules` key with the resolved scope and the matched files (see
  [`mcp.md`](mcp.md)).
- **Reach:** the layer renders only for a local caller. Below local
  reach the server's working directory and device are not the caller's,
  so neither the block nor the key appears and the device id is not
  read.

The block's sections are capped by `active.scoped_rules_max_chars`
(default 2,000, at least 200); the cap covers the sections only, not the
header or the notices. When the cap cuts anything the host file goes
first, then the harness file, then the project file, and the block ends
with a notice of the characters kept and the files dropped; a file whose
rules cannot fit at all is dropped whole rather than left as a bare
subheading. Unlike the vault-wide file, the block is charged against the
injection budget in the SessionStart hook: there the header and room for
the notices ride inside `active.inject_budget_chars`, so the section cap
is the smaller of `scoped_rules_max_chars` and what the budget leaves
after them (never below zero), the rendered block is subtracted from
`inject_budget_chars` before the active body is budgeted, and the
block's length is recorded as `scoped_rules_chars` on the hook's receipt
(see [`observability.md`](observability.md)). The files are read on every render and never cached, so one
project's rules are never replayed in another.

The directory is as far out of an agent's reach as the vault-wide file:
every write path that refuses `Brain/standing-rules.md` refuses any path
inside `Brain/standing-rules/` too, compared as written and after
resolving symbolic links, and nothing generates or rewrites the files.

### Where the project stands

A session that starts, or is cleared, in a folder of a project gets one
more fenced block, delivered by a hook of its own (`session-resume`), at
most 1200 characters long. It takes nothing from the digest above. A
resumed session and one after a compaction still hold their own history
and get none. The block holds, each only when known:

1. the project and the branch;
2. the newest handoff or session digest of the project, one written on the
   present branch first: its time and agent, its request and up to three
   next steps. Before them stands what has changed since it was written:
   the same commit or both ids, another branch, another device, files it
   names that are gone. A record without a stored checkout state gets no
   such line, and the line never says why something changed;
3. instead of 2, when the newest session of the project on this device
   left neither, that session's last five notes and decisions as they were
   recorded. When no end is recorded, the block says when the session was
   last seen, and shows it only after 30 minutes without an event, for it
   may still be running;
4. the five newest commit subjects of the checkout; in a project linked
   to a folder inside a repository, of the commits that touch that folder.

The project is the one every record is filed under: the project link of
the folder, else the repository. A folder that has neither gets no block,
and records that name no project are left out, as are handoffs and digests
known to be of another repository of the same name; notes and decisions
are told apart by the project's name alone. Handoffs and digests marked
private, and everything in the private partition, are never shown; a
session that left only such a record is not shown by its notes either, and
once you mark a handoff private, no other handoff or digest of its session
is shown, in another project too. What names a private page, by a link or by
its path, is left out as well, also when you marked the page after the note
was written. Not recognised are a title or a file name alone, a path that
starts inside the vault's folders or writes `Brain` in another letter case,
the path of a rule's page in a brain store, and a path with blanks that does
not end in `.md`. With a brain store, a note that names a page of it by its
place, such as `Brain/decisions/...`, is shown only when that page was
written in this month or the last. Notes and decisions join a session by
the stamp of the session that wrote them, so those of a host that names no
session to its MCP server are not shown (`OPEN_SECOND_BRAIN_SESSION_ID`
gives them one). Sign-in codes, login links and the passwords, keys and
tokens a text names as such are hidden in what the block shows, in a commit
subject and in a record an older release stored too.

The hook reads the newest part of the log and of the ledgers, of the
present and the previous month (on a vault without a store: seven days of
the log and the newest handoff pages), shows nothing recorded more than
30 days ago, and stops after 1.2 seconds
(`OPEN_SECOND_BRAIN_PROJECT_RESUME_BUDGET_MS` sets another limit): a part
that was not read in time is left out, and without knowing whether the
last session left a handoff or digest the block shows no notes of it. A
session that ended a moment ago is shown as ended also while its end still
waits to be captured. With handoff notes on (`session_handoff`) the start
waits for the note of such a session, half a second at most and beside the
limit above; with them off it does not wait. The block
is on by default; `project_resume_enabled: "false"` in the machine config
(environment `OPEN_SECOND_BRAIN_PROJECT_RESUME_ENABLED`) turns it off. A
child session (`OPEN_SECOND_BRAIN_SESSION_ROLE=child`), an automated run
(`CI`) and a process with deferred prompt memory get no block.

### What became of a staged write

A note or source page an agent writes can wait for the operator's review
(`write_approval`, a permissions document). With
`write_approval.report_settled: "true"` in the machine config (environment
`OPEN_SECOND_BRAIN_WRITE_APPROVAL_REPORT_SETTLED`, default off) the agent
hears of the verdict: its next session start on the same device, a resumed
one too, begins with a line such as
`Settled: note "Notes/Plan.md", staged 2026-06-10, was rejected: too long`.
A start reports the three oldest and the number of the rest, which later
starts report. While a write waits, nothing is said about it.

Staging then leaves one small file in this device's state folder
(`stores/pending-interest/`), and the start that reports the write deletes
it once the line is written. Of two sessions that start together one
reports. A start that is stopped in between leaves the report to a later
one, a minute later at the earliest, so a report can come twice and none is
lost. A write that is private, or became private while it waited, is
reported without its path and its reason; so is one whose page is no
longer in its place or whose rejection names a private page. The same
secrets are hidden in a reason. Pages staged in bulk while a
source is taken apart are not reported, and an entry nobody settles in 90
days is forgotten at the agent's next start. While the reports are off, or
when that agent starts here no more, its files stay until you delete the
folder. The reports use the switches of the hook above, except
`project_resume_enabled`: a child session, an automated run and deferred
prompt memory get none, and take none.

## CLI / MCP surface

The same operations are reachable through two channels. Read columns
are mirrored in MCP; destructive operations are CLI-only by design.

| Operation                  | CLI verb                                                                | MCP tool                       | Side effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ----------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bootstrap layer            | `o2b brain init`                                                        | —                              | creates `Brain/` skeleton                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Record taste signal        | `o2b brain feedback`                                                    | `brain_feedback`               | writes signal + log event (sanitised)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Consolidation pass         | `o2b brain dream`                                                       | `brain_dream`                  | mutates preferences/retired, atomic snapshot, regenerates `Brain/active.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Record application         | `o2b brain apply-evidence`                                              | `brain_apply_evidence`         | appends log event; `result ∈ {applied, violated, outdated}`; artifact supports `[[file:120-145]]` ranges                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Record milestone           | `o2b brain note <text>`                                                 | `brain_note`                   | appends one `note` log event to `Brain/log/<today>.md` plus the JSONL sidecar. Multi-line collapses to one line. CLI mirror exists for cron / shell.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Pin current-task context   | `o2b brain pinned-note show` (read only)                                | `brain_pinned_context`         | writes/appends/clears the pinned note of the project, which ends by itself; transient context, not a learned preference                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Pull active context        | — (use MCP)                                                             | `brain_context`                | read-only; returns the rules chosen for the caller's project (`scope` `all`: of every project), its pinned note and counts. Always-loaded on the writer MCP server so runtimes without a `SessionStart` hook (Aider, raw Claude API) can fetch it at session start.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Render summary             | `o2b brain digest [--window Nd]`                                        | `brain_brief` (`view=digest`)  | read-only; includes `top_applied`, `top_referenced`, and `agent_summary` sections                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Pre-dream intent review    | `o2b brain intent-review`                                               | `brain_intent_review`          | read-only; classifies active signal clusters as ready, needing evidence, or conflicted before the next `dream`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Lifecycle retention review | `o2b brain retention`                                                   | `brain_retention`              | read-only; recommends keep / improve / park / prune for retired preferences and processed signals; no artifact is deleted or moved                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Monthly synthesis          | `o2b brain monthly`                                                     | `brain_brief` (`view=monthly`) | read-only; month-level counters for events, status transitions, retirements, contradictions, and neglected areas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Inspect state              | `o2b brain query`                                                       | `brain_query`                  | read-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Computed backlinks         | `o2b brain backlinks <id>`                                              | `brain_backlinks`              | read-only; inverted reference map across `preferences/`, `retired/`, `log/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Validate invariants        | `o2b brain doctor`                                                      | `brain_doctor`                 | read-only; structural lints + semantic-health findings; `--remediate [--dry-run]` applies auto-safe content-hash re-stamps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Semantic health            | `o2b brain health`                                                      | `brain_health`                 | read-only; contradictions, concept gaps, stale claims + clean/watch/investigate verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Preference edit-history    | `o2b brain history <slug>`                                              | — (CLI-only)                   | read-only; one entry per content mutation (principle / scope / status before -> after)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Full-text search           | `o2b search "<query>"`                                                  | `brain_search`                 | FTS5 + optional semantic; write-classified MCP tool (persists access and opt-in reinforce/telemetry ledgers under `Brain/search/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Manage search index        | `o2b search index \| reindex \| status \| check`                        | — (CLI-only)                   | builds / inspects `<vault>/.open-second-brain/brain.sqlite`. `search check` ends with a `recommendations:` block on missing pieces (key, sqlite-vec, first reindex)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Cron template for reindex  | `o2b search reindex --cron-template [--interval N]`                     | CLI-only                       | prints a watchdog script and crontab recipe to stdout; `--format systemd` prints a systemd timer recipe (writes nothing)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Operational snapshot       | `o2b status`                                                            | `second_brain_status`          | read-only; `brain.*` + `search.*` blocks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Retire manually            | `o2b brain reject`                                                      | — (CLI-only)                   | requires `--reason "<text>"`; subsequent signals on the same topic are suppressed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Merge near-duplicate prefs | `o2b brain merge <keep> <drop>`                                         | — (CLI-only)                   | folds `evidenced_by` and counters into `keep`; refused when only `drop` holds a number, date or name, unless `--drop-details` accepts it; `drop` retires with reason `merged-into`; surfaced as candidates in the digest (`brain_brief` with `view=digest`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Toggle pin                 | `o2b brain pin / unpin`                                                 | — (CLI-only)                   | flips `pinned` field; regenerates `Brain/active.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Protect Brain/             | `o2b brain protect / unprotect`                                         | — (CLI-only)                   | machine-enforced deny rules for `claudecode` / `codex` runtimes; sidecar manifest at `.open-second-brain/protect.lock.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Restore snapshot           | `o2b brain rollback`                                                    | — (CLI-only)                   | overwrites Brain/ from snapshot; from v0.10.6 aborts on drift unless `--force-rollback`, see [Snapshots and rollback](#snapshots-and-rollback)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Upgrade managed files      | `o2b brain upgrade`                                                     | — (CLI-only)                   | migrates the two release-owned files (`Brain/_brain.yaml`, `Brain/_BRAIN.md`) forward and repairs `principle` frontmatter in `Brain/preferences/` corrupted by leaked tool-call fragments or escaped quote chains. `_brain.yaml` is text-merged additively (user values, comments, and ordering preserved); `_BRAIN.md` is byte-compared and overwritten, unless the synced copy comes from a newer release. `--dry-run` prints a per-file plan; `--check` exits 2 on pending updates (CI-friendly); `--apply --yes` applies the plan it showed: a file edited after the plan was read is refused before the `upgrade-<ts>` snapshot, and again at each write, instead of being overwritten. After a plugin update the MCP server and the `SessionStart` hook run the same upgrade in a detached worker, off the start-up path, and back off after a failure (see `docs/updating.md`). |
| Export active prefs        | `o2b brain export --format json\|llms-txt`                              | — (CLI-only)                   | read-only dump of `confirmed \| unconfirmed \| quarantine` preferences from `Brain/preferences/`. `--out <path>` writes a file (refuses to overwrite without `--force`); default sink is stdout. Retired and signal artifacts are deliberately excluded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Export a transcript corpus | `o2b brain export --format transcripts-jsonl --transcripts <file\|dir>` | — (CLI-only)                   | since v1.50.0: one JSON object per line, one per CONVERSATION, built from recorded session logs. Reads no vault. Messages carry role, text and the NAMES of the tools a turn called, never the tool inputs. `--runtime` filters by adapter; `--since`/`--until` select whole conversations by their start. Guarded record by record; a secret-shaped identifier refuses the whole export and writes nothing. Full contract in [`cli-reference.md`](cli-reference.md).                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Force-directed explorer    | `o2b brain explorer [--port \| --export]`                               | — (CLI-only)                   | live HTTP on `127.0.0.1` (default `:7777`) or single-file HTML at `<path>`; renders preferences + retired as a graph; zero backend. Keyboard-accessible `<ul role="listbox">` mirror of visible nodes (ArrowUp/Down/Home/End/Enter/Escape); layout + filter state persisted to `localStorage` under `o2b-explorer-layout:<vault_basename>`; "Reset layout" button clears the key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Import Claude memory       | `o2b brain import-claude-memory`                                        | — (CLI-only)                   | imports `metadata.type=feedback` entries from a Claude Code memory directory into `Brain/preferences/`. `--dry-run` prints a per-file plan; `--apply --yes` takes an `import-claude-memory-<ts>` snapshot before writing. Sidecar manifest `Brain/.imports/claude-memory.json` keys idempotency on body sha256. `UPDATE` preserves the eight evidence-related frontmatter fields. `CONFLICT` (existing pref outside the manifest) lands the safe writes and exits 2.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Daily discipline report    | `o2b discipline report`                                                 | — (CLI-only)                   | renders a deterministic plain Markdown report comparing per-agent brain-events vs runtime-agnostic activity (git/mtime/vault delta) plus a complexity-to-thinking ratio; doctor reports the daily verdict as advice. `alert` fires when taste events (`feedback`+`apply_evidence`) are zero while activity is non-zero, or when structural churn grows much faster than recorded thinking. The 1.x installer is removed; doctor names the Hermes jobs it left.                                                                                                                                                                                                                                                                                                                                                                                                                         |

Operations that change the **protected set** (`pin`, `unpin`,
`reject`, `rollback`) and the **index lifecycle** (`search index`,
`reindex`, `check`) are kept off the MCP surface — protected-set
moves so an autonomous agent cannot quietly alter what is shielded
from automatic retire, and index management because it is operator
business, never agent business.

In addition to the tools above, MCP hosts can pull structured Brain
content as **resources** (added in v0.9.1):

| Resource URI               | Body                                                                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `o2b://preferences/active` | `Brain/active.md` (auto-regenerated on first read if missing)                                                                                      |
| `o2b://digest/latest`      | the digest, the same body as `brain_brief` with `view=digest`                                                                                      |
| `o2b://status`             | Markdown form of the `second_brain_status.brain` block                                                                                             |
| `o2b://preference/{id}`    | one `pref-` / `ret-` file                                                                                                                          |
| `o2b://rule-topic/{slug}`  | every signal + active/retired pref for a rule topic (`o2b://topic/{slug}` is an alias for one minor version)                                       |
| `o2b://topic/{id}`         | one topic's page (see [topics.md](topics.md))                                                                                                      |
| `o2b://log/{date}`         | one day's `Brain/log/YYYY-MM-DD.md` (a parallel `YYYY-MM-DD.jsonl` sidecar carries the same events as one JSON row per line for machine consumers) |
| `o2b://backlinks/{id}`     | inverted reference map for `<id>`                                                                                                                  |

Resources are pure read; mutating verbs stay on `tools/call`.

## Snapshots and rollback

A snapshot is taken before any state-changing dream run:

```mermaid
flowchart TD
    Trigger[dream wants to mutate] --> CS[createSnapshot]
    CS -- failure --> Abort([abort; nothing changed])
    CS -- success --> Mutate[apply mutations]
    Mutate --> Log[append dream log event]
    Log --> Prune[pruneSnapshots to retention_count]

    RB["o2b brain rollback RUNID"] --> Restore[restoreSnapshot]
    Restore --> Extract[extract .tar.zst into tmp]
    Extract --> Replace[replace Brain/ entries<br/>excluding .snapshots/]
    Replace --> LogR[append rollback log event]
```

A snapshot captures every file under `Brain/` **except** `.snapshots/`
and `.artifacts/` — the first because rollback would otherwise erase
any snapshots taken after this one, the second because it is TTL'd MCP
tool output documented as never backed up (archiving and hashing it
made unrelated cache churn trip the drift gate). Retention defaults to
ten newest archives.

The archive is streamed: tar writes a staging file and the compressor
reads it, so the size of `Brain/` sets no memory ceiling. The compressor
writes a partial file in `.snapshots/`, and the archive appears under its
final `<run_id>.tar.zst` name only once it is complete, published by an
exclusive hard link that refuses a name already taken; the manifest is
written after that. A snapshot interrupted during compression therefore
leaves no recovery point behind, only a `<run_id>.tar.zst.partial-*` file
that nothing lists; retention removes it once it is a day old.

A restore treats the archive as untrusted input, because the vault is
agent-writable and, in a peer-replicated vault, writable by every peer.
Three things are refused before anything live is touched: an archive (or a
derived-store archive) that is not a real file, an extracted `Brain/` root
that is not a real directory — a link in its place is refused by name
rather than read through — and an archive that inflates past the ceiling
the in-process gzip path holds in memory (512 MiB by default; raise it
with `OPEN_SECOND_BRAIN_SNAPSHOT_MAX_INFLATED_BYTES` for a vault that is
really larger). Symbolic links inside the tree that stay inside it are
kept: a vault that uses in-tree links produces archives carrying them, and
a restore must not break on its own output.

From v0.10.6 every snapshot ships with a SHA-256 sidecar manifest
(`Brain/.snapshots/<run_id>.manifest.json`) listing every regular
file the snapshot **covers** — the same tree, minus the two excluded
entries named above — and its hash. Hashing a file the archive does
not contain and the restore does not replace would fire the drift
gate on churn no rollback could ever undo. `o2b brain rollback` reads the
sidecar back, rebuilds a fresh manifest from the live tree, and
compares: any added / removed / changed entry aborts the rollback
with exit code 2 and a compact drift report on stderr. The intent
is to refuse silent overwrites of Syncthing-delivered edits made on
another device between snapshot and rollback. Pass
`--force-rollback` to override; the resulting rollback log row
records `drift_overridden: true`. Snapshots predating v0.10.6 have
no sidecar — rollback emits a stderr warning, skips the drift
check, and falls through to the legacy direct-restore path so old
archives still recover cleanly. The same sidecar primitive backs
`o2b brain upgrade --dry-run`'s per-file diff: both features share
`src/core/snapshots/snapshot-transient.ts` as the single source of truth for
"what does `Brain/` look like right now".

### Derived-store coverage

The derived SQLite store (`<vault>/.open-second-brain/brain.sqlite`)
is a sibling of `Brain/`, not a member of it, and it used to be in no
snapshot, no manifest and no rollback — with nothing saying so, so a
pre-restore diff rendered a complete-looking picture while the
embeddings silently stayed at whatever the live store held.

What coverage protects is **spend, not information**. Feedback,
activation and tuning are replayable JSON folds inside `Brain/`; only
the embeddings and a tier baseline are database-only, so a lost store
costs an embedding bill and a reindex, never a fact. Against that:
retention keeps ten archives and `.snapshots/` rides the same
peer-to-peer replication as the rest of the vault, so every retained
copy lands on every device. Hence the three-part answer:

- **Opt-in.** `snapshots.include_derived_store` defaults to `false`.
- **A ceiling that refuses.** `snapshots.derived_store_max_bytes`
  (256 MiB by default) is compared against the live store and the
  snapshot **throws** when it is exceeded, naming the measured size.
  Half a database is not a recovery point, so it is never truncated.
- **The live store size in every manifest**, included or not, so an
  operator who has never enabled coverage still sees what it would
  cost.

When coverage is on, `createSnapshot` resolves the store path through
the search layer's resolver, refuses when the file is absent, takes the
**same writer lock** every indexer serialises on, runs the structural
integrity scanner and refuses a condemned store rather than archiving
it over a good snapshot, checks the ceiling, then `VACUUM INTO`s a
temporary file and compresses it to
`Brain/.snapshots/<run_id>.store.sqlite.zst`. `VACUUM INTO` rather than
a file copy because the store is a live SQLite database - WAL mode on a
local backing, DELETE on a remote-backed file - and the runtime exposes
no online-backup API. The archive sits **beside** the tar rather than
inside it: the extractor requires a `Brain/` root and the restore is
defined as "live `Brain/` equals archive `Brain/` minus the excluded
entries", so a second top-level tar member would break both contracts.
Keeping it in the same directory keeps listing and retention one
family with one loop.

Any of those steps failing is a **refusal**, not a skip: `createSnapshot`
throws and leaves no tar behind, so the destructive-snapshot gate —
which already aborts before the operation when the snapshot throws —
simply does not run the mutation it could not fully protect.

The manifest records what happened under an additive `derived_store`
key **at the existing schema version** (bumping it would make every
older peer silently lose drift detection on new snapshots): whether it
was included, the resolved source path, the archive name, the digest
over the archived bytes, the compressed size, the live store size
always, and one of four named exclusion reasons —
`not-requested`, `absent`, `integrity-fault`, `over-size-ceiling`.
A sidecar with **no** `derived_store` key predates the feature and
renders as `unknown`, never as excluded.

Retention deletes the store archive alongside the tar and the sidecar.
`rollback` replaces the store only when the manifest says it was
included, decompressing to a sibling temp file and renaming it into
place under the writer lock — the same swap discipline the indexer
uses — and prints in every case which answer applied: **replaced**,
**not restored** with the recorded reason, **record missing** when there
is no record but a store archive is sitting beside the tar (the sidecar
write is non-fatal, so coverage can run and leave nothing behind saying
so), or **unknown** when there is neither a record nor an archive. The
third and fourth used to share one sentence that named the feature as
absent while the feature's own archive was on disk.

### Why a recovery point was taken

Two histories existed here and did not join. The Brain event log is
richly typed, per-device sharded and machine-primary, and it recorded a
`rollback`; the snapshot family is the only **revertible** history, and
every entry in it was an opaque run id plus an mtime. The reasons existed
de facto — as run-id **prefixes** at five call sites, three of them inline
string literals — and nothing parsed them back, so an operator could not
ask which recovery point covers a given boundary, could not filter the
revertible history by why it happened, and could not walk from a logged
event to the archive that would undo it.

Every snapshot now carries a typed reason from one closed vocabulary
(`BRAIN_SNAPSHOT_REASON`): `dream`, `upgrade`, `import-claude-memory`,
`delete-by-source`, `entity-prune`, `note-delete`, `note-revert`,
`payload-gc` for the eight destructive
call sites, plus `manual` for the recovery point a rollback takes of the
live tree it is about to discard (`restoreSnapshotWithRecoveryPoint` in
`snapshot-gate.ts`, reached from `o2b brain rollback`). Three members have
**no producer in this release** — `session-boundary`, `plan-boundary` and
`decision-boundary`, for boundaries a later release may snapshot at. No
CLI verb and no MCP tool mints a recovery point _on demand_: the
take-snapshot entry point is reached only by the destructive-operation
gate, the rollback's own recovery point included. The reason is required by
`createSnapshot`, doubles as the run-id prefix so the filename and the
recorded provenance can never disagree, and is stamped into the manifest
sidecar as an additive `snapshot_reason` key **at the existing schema
version** — same reasoning as the derived-store key: bumping it would make
every older peer silently lose drift detection on new snapshots.

A sidecar with **no** reason reads as `unknown` and the reason is **never**
reconstructed from the run-id prefix that happens to spell it. That
inference would look correct on almost every archive this project writes,
and would manufacture provenance for an unstamped, hand-named or
third-party archive at exactly the moment an operator is deciding whether
to overwrite their live tree with it. An unregistered reason fails the
whole manifest closed, as one malformed file entry already does.

Each created recovery point also emits one `snapshot` log event carrying
the run id, the reason and the archive size — the counterpart the log has
been missing since `rollback` shipped, which recorded the restore while
the point it restores to left no trace but a filename. The append is
best-effort: `createSnapshot` runs before the mutation the
destructive-snapshot gate protects, so a throw would turn a lost audit
line into a refused mutation.

Taking snapshots **at** session, plan and decision boundaries is
deliberately **not** shipped. That changes how often snapshots happen,
which interacts with retention and with the optional derived-store
archive. An **on-demand** snapshot verb is not shipped either, for its
own reasons: every recovery point this build takes exists to protect a
specific mutation that is about to run, and an operator-triggered
snapshot is a separate decision about retention pressure and about what
an operator does with a point nothing was going to overwrite. The
vocabulary carries all four members anyway so this build can read a
sidecar a later release writes and replicates back — which also means
`snapshot log --reason manual` is a valid filter over the recovery points
`o2b brain rollback` takes of the tree it replaces. Those are local
archives and the operator's way back out of a rollback, not foreign ones.

### Read-only inspectors over the snapshot family

With `snapshot log` the family is complete: **log / diff / revert**.

- **`o2b brain snapshot log`** — newest-first listing of every recovery
  point (by archive mtime, because a hand-named run id carries no
  timestamp to sort on): run id, created-at, reason, archive size,
  whether a drift manifest is present, and the derived-store record.
  `--reason <reason>` filters by why it happened and rejects an
  unregistered value with a usage exit (2) rather than an empty listing,
  which would say "you have no such snapshots" when the truth is "that is
  not a reason". `--limit <n>` caps the listing, `--json` yields the
  structured rows. An empty snapshots directory exits 0; a snapshots
  directory that exists and **cannot be read** exits non-zero naming the
  path, because "no snapshots available" over an unenumerable directory is
  the same substitution one line up.

Two further surfaces share the same diff renderer over the snapshot
extraction primitive (`extractSnapshotToTemp`), so previewing and
auditing stay byte-equal:

- **`o2b brain rollback <run_id> --dry-run`** — extract the archive
  into a sibling tmp dir, compute the live → snapshot diff, print it,
  drop the tmp dir. Mutually exclusive with `--yes` since
  preview-vs-execute is contradictory. No live writes; no log entry.
  The list names every file under `Brain/` the restore would put back,
  change or remove, in any folder (files outside the preference folders
  are in the `Other` section), and a closing `Not listed` section says
  what it leaves out and why: `.snapshots/` and `.artifacts/`, which no
  archive holds and a restore leaves in place; symbolic links, which the
  differ never reads and the restore replaces with what the snapshot
  holds; and the derived store (search index), which a rollback puts back
  from its own archive when the snapshot covers it. `--json` carries the
  same facts as `derived_store` and `not_listed` beside the diff.
- **`o2b brain snapshot diff <run_id_a> [<run_id_b>]`** — same
  renderer, but compares snapshot ↔ snapshot when both ids are
  supplied (and snapshot ↔ live when only one is). `--json` yields
  the structured `BrainTreeDiff` payload for scripting.

`rollback --list`, the confirmation prompt and the `--json` result all
name the reason too — it is the one fact that distinguishes two archives
minted seconds apart.

The diff skips the top-level entries the snapshot family never touches
(`.snapshots/`, `.artifacts/` and a restore's staging folder), so a
preview never announces a change no rollback makes. It classifies every
other file under each root into six artifact
kinds (preference, retired, signal, log, config, other). Preference
and retired files receive a typed field-level diff for the derived
counters (`_status`, `_applied_count`, `_violated_count`,
`_confidence`, `_confidence_value`, `pinned`, and a few identity
adjuncts); other kinds compare by byte equality and surface as
`(body changed)`.

The `log` kind covers every shape the log path helpers write —
`<date>.md`, `<date>.jsonl` and their per-device `<date>.<deviceId>.…`
shards — and it decides that through the recogniser in `log-jsonl.ts`,
the module whose contract is that the shard layout lives in exactly one
place. The differ used to carry a pattern of its own, which is how it
came to predate sharding and classify both the per-device markdown and
the machine-primary JSONL as `other`, mislabelling the surface a
`rollback --dry-run` is most likely to be showing. Ledgers and
subdirectories under `log/` (`capture-decisions[.<deviceId>].jsonl`, `dream-runs/`,
`pref-audit/`) are not days of the log and stay in the catch-all class.

Every append-only ledger that several synced machines write keeps one
file per device, named `<stem>[.<deviceId>].jsonl`: the fixed-name
`Brain/log/` ledgers (`query-demand`, `recurrence-support`,
`capture-decisions`), the verifier-rejection ledger under
`Brain/skill-proposals/`, each preference's `pref-<slug>.history`, each
repository's git `commits` and the maintenance journal
`.open-second-brain/maintenance-runs` (merged by row time on read). The
ISO-week audit directories (`session-lifecycle/`, `hygiene/`,
`secret-custody/`, `schema-mutations/`, `watchdog/` and the hook and
watchdog audit roots under `.open-second-brain/`) write
`<YYYY-Www>[.<deviceId>].jsonl`. `O2B_DEVICE_ID` / `device_id` select the
shard; the empty device id writes the legacy un-suffixed name, and a
legacy file stays readable without any migration. The full contract is in
[`observability.md`](observability.md#the-per-device-shard-rule).

## Dream owner

A brain whose records live in the brain store has at most one dream
owner: one agent installation on one device. Three record kinds in the
`settings` stream of the `shared` partition hold the role, folded the
same way on every device: `dream-owner-claim` (a device takes the role,
or the owner's device changes its agent), `dream-owner-request` (another
device asks for it) and `dream-owner-released` (the owner's device hands
it to the request it answers, or gives it up). Two devices that claim
before either claim has synced resolve to the lower (clock, device) on
every device, and a device that holds the role through its own claim
runs its first live pass only from the look after the one that first
saw it hold the role, so a rival claim still in transit can arrive.

One gate sits under every live dream path: `o2b brain dream`, the staged
`stage`, `apply`, `discard` and `retriage`, the writing step
`heal-enrich`, the MCP `brain_dream` tool and the maintenance lane's
dream task. It runs before any model is asked and before the first
write. On a device that is not the owner it refuses with
`dream_not_owner`, naming the owner's device and agent and the transfer
command; the lane records its dream task as skipped with the reason and
runs its other tasks. Previews and dry runs answer on every device. The
gate is the device, not the agent: any agent on the owner's device may
start the pass, and the pass summary and its log event name the owner
and the agent that started it. A live pass on the owner's device holds a
device-local pass lock for its whole length and checks the role again
once it holds the lock, before its first write; the owner's device
writes a release under that lock. The lock records the holder's process
and is taken over only once that process is gone, so a pass keeps it
for as long as it runs, however long; only a holder whose process cannot
be checked falls back to a 60 second age. A device that does not hold
the `shared` partition cannot read the owner, so its live passes are
refused with `dream_not_owner`, naming the missing partition, while its
previews still answer.

The owner's device releases a pending request when it next looks at the
role, and a look that finds the pass lock held leaves the release to the
following look; `o2b dream owner --release` that finds it held past the
lock wait refuses. The looks are a live pass, `o2b dream owner`, and
the background maintenance a session start and an MCP server start run.
`o2b dream owner --here --force` takes the role without a release, for
an owner device that is lost; the old owner may keep running until its first catch-up after the
forced claim reaches it. Doctor reports `dream-owner-unbound`,
`dream-owner-elsewhere`, `dream-owner-pending` and
`dream-owner-agent-differs` as advice.

`primary_agent` stays the declared name. On a brain with no owner record
(every brain from before the dream owner, until it is adopted) a live
pass runs from any device and a declared `primary_agent` keeps its
warning for another agent:

- a stderr warning of the form `warning: non-primary-dream-run: …`,
- a `warnings` array entry on the MCP `brain_dream` response,
- a `non_primary_agent: <caller>` payload row in the dream summary
  log event.

Set / clear the declaration via `o2b brain set-primary <name>` or
`o2b brain set-primary --clear`; on a brain with an owner, `set-primary
<name>` changes the owner's agent on the owner's device and refuses
elsewhere. A legacy vault initialised with `o2b brain init
--primary-agent <name>` writes the value into the fresh `_brain.yaml`; a
machine switched to the store refuses the flag. A brain whose
records still live in the legacy `Brain/` tree has no owner: the role is
enforced once the brain moves to the store. The full multi-device
walkthrough is in [`docs/cross-project-pointer.md`](./cross-project-pointer.md).

### Closed questions and topic planning

Dream asks seven closed questions: which topic a record belongs to,
whether a group deserves a topic, whether two topics are one, what kind
of event a held record is, whether a question was answered, whether a
milestone is done, and whether a note belongs in the weekly history. Each
is an item of the dream work queue (the `dream-work` stream), one per
subject. Before a live pass on the owner's device the front door that the
CLI verb, the MCP tool and the maintenance lane await produces an item
for eligible subjects, oldest first, with no age limit or fixed per-pass
cap; production stops at the pass deadline, so eligible subjects may remain
without queue items until a later pass. The decision model chain then
answers ready items, one per request, within
`dream.model_budget_ms`. A dry run and a preview produce nothing and ask
nothing.

Topic planning runs at the tail of the pass on the dream owner's device
(on a brain with no owner bound, on the view writer's, where it decides
nothing). It reads the queue's fold under the planning lock and applies
the accepted answers through the writes it has always made (routes,
approved topics, derived items, proposals, history verdicts), with the
answering provider and model as author, and marks each item applied with
the records it wrote, or as abstained when the answer decided nothing. A
veto, a `none` route and a same-topic hint stay on their finished items
and hold in every later pass. No fixed rule answers in place of a model:
with no answer a record stays unassigned and a qualifying group is not
created. Another device plans nothing and its pass summary says that
judgment runs elsewhere. Doctor and `o2b dream queue` say per question how
many items wait and why. The device-local asked file of earlier versions
is no longer read.

## Hygiene: sanitisation and lints

Two cheap, deterministic layers keep the data clean.

**Input sanitisation** (v0.9.1). Every Brain writer routes text fields
through `src/core/redactor.ts` plus a
`normaliseTextField` / `sanitiseTextField` pair:

- C0 control characters are stripped (except `\t` and `\n`); `U+2028`
  and `U+2029` collapse to `\n`; text is NFC-normalised.
- Length caps per field: `principle` ≤ 512 (single-line), `scope` ≤
  128, `raw` ≤ 4096, `source[]` items ≤ 512, `artifact` ≤ 512
  (single-line), `note` ≤ 4096.
- Secret-shaped substrings (`api_key=…`, `token: …`, `bearer …`,
  `authorization: …`, `password=…`, `private_key=…`, etc.) are masked
  with `***REDACTED***`. The `raw` field is the only verbatim-quote
  surface and is intentionally **not** redacted — it carries the
  original user phrasing.
- Explicit `<private>...</private>` regions are stripped before secret
  assignment redaction. An unclosed `<private>` tag strips from the tag to
  the end of the field, which is conservative for accidental paste leaks.
- Inputs that sanitise down to empty fall into the existing "missing
  field" error branch, so the writer never persists a placeholder
  signal.
- Words you declare yourself (`o2b brain redaction add`) are not masked
  here: the brain keeps them, and exports, calls of a decision model and the
  activity rows hide them
  ([which places](cli-reference.md#words-you-declare-to-be-hidden)).

**Doctor lints** (`o2b brain doctor`, `brain_doctor` MCP). All are pure
functions over the on-disk Brain state — no LLM, no network. The first
group are structural; the last three (v0.14.0) are semantic and also
populate the `semantic_health` report (see `brain_health` below):

| Code                             | Triggers when                                                                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `broken-backlinks`               | a `[[pref-…]]` / `[[ret-…]]` / `[[sig-…]]` reference exists in `preferences/`, `retired/`, `inbox/`, or `log/`, but the target file does not |
| `duplicate-preferences`          | pairwise Jaccard ≥ 0.7 on principle tokens within the same `(topic, scope)` bucket                                                           |
| `low-evidence-confirmed`         | `status: confirmed` with `applied_count ≤ low_max_applied` AND `confirmed_at` older than `unconfirmed_window_days`                           |
| `pinned-without-recent-evidence` | `pinned: true` with no evidence or evidence older than `stale_evidence_days`                                                                 |
| `malformed-evidence-range`       | `apply-evidence` `artifact` uses `[[file:…]]` range syntax but fails validation (`:abc-def`, `:120-100`, bare `:`)                           |
| `orphan-evidence`                | `apply-evidence` `artifact` wikilink does not resolve to any file in the vault                                                               |
| `contradictory-preferences`      | two confirmed preferences share a subject (principle Jaccard ≥ `health.contradiction_jaccard`) but carry an opposite sign of record          |
| `concept-gap`                    | an entity recurs across ≥ `health.concept_gap_min_frequency` corpus entries with no covering preference topic                                |
| `stale-claim`                    | a confirmed preference's newest evidence is older than `health.stale_claim_max_age_days`                                                     |

That table is a selection, not the registry. Later releases added codes
that are documented alongside the feature that produces them in
`docs/cli-reference.md` - for example `symlink-escape`,
`entity-label-malformed`, `brain-root-absent`, and the v1.46.0
`recall-channel-silent` / `recall-channel-unmeasured` pair. The complete
enumeration lives in the source (`src/core/brain/doctor/repair.ts` for codes
with a registered next command, `src/core/brain/doctor/exits.ts` for those
without) and is CI-enforced by `tests/core/brain/doctor-exit-census.test.ts`,
which fails on a code that appears in neither table.

Since v1.69.0 the `orphan-evidence` and `malformed-evidence-range`
findings carry `sources` (the preference the evidence is about) and
`removed-tool-reference` carries `path` (vault-relative on the MCP
wire), so every finding names its record structurally and `brain_doctor`
leaves out a finding about a record the caller cannot read at its reach.

With `--strict`, warnings demote `ok` to `false` so CI can gate on
hygiene. `brain_doctor` itself stays read-only — auto-modifying state on
a plain doctor run would break the "explicit-driven" invariant. The
explicit opt-in `o2b brain doctor --remediate [--dry-run]` is the only
writer: it plans a dependency-ordered repair and applies the auto-safe
fixes (currently the lossless content-hash re-stamp), bounded by
`health.remediation_step_cap`.

```mermaid
flowchart LR
    BrainRoot[Brain/]
    BrainRoot --> Yaml[_brain.yaml]
    BrainRoot --> Manual[_BRAIN.md]
    BrainRoot --> Inbox[inbox/]
    BrainRoot --> Prefs[preferences/]
    BrainRoot --> Ret[retired/]
    BrainRoot --> LogD[log/]
    BrainRoot --> Snaps[.snapshots/]
    Yaml --> Archive((snapshot.tar.zst))
    Manual --> Archive
    Inbox --> Archive
    Prefs --> Archive
    Ret --> Archive
    LogD --> Archive
    Snaps -. excluded .-> Archive
```

## Integration with agent runtimes

The same MCP tools are advertised to every runtime; only the wiring
differs:

```mermaid
graph LR
    Hermes -- "mcp_servers.yaml" --> Stdio["o2b mcp (stdio)"]
    ClaudeCode["Claude Code"] -- "plugin.json mcpServers" --> Stdio
    Codex -- "codex mcp add" --> Stdio
    GrokBuild["Grok Build"] -- "config.toml [mcp_servers]" --> Stdio
    OpenClaw -- "native JS plugin" --> InProc["in-process tools"]
    Stdio --> Vault[(Brain store and vault)]
    InProc --> Vault
```

- **Hermes** loads the MCP server via `mcp_servers:` in
  `~/.hermes/config.yaml`. The agent surface also needs the
  `brain-memory` skill enabled in the active profile (via
  `hermes-skills-sync enable <profile> brain-memory`) so the LLM
  recognises preference triggers in conversation.
- **Claude Code** picks up the `mcpServers` declared in the bundled
  `.claude-plugin/plugin.json` and the
  plugin-shipped `brain-memory/SKILL.md` automatically.
- **Codex** registers the MCP server with `codex mcp add`; the same
  skill bundle is loaded automatically.
- **Grok Build** registers MCP in `~/.grok/config.toml` `[mcp_servers.*]`
  (grok's primary source) and lifecycle hooks in `~/.grok/hooks/` (its native
  hooks dir), both with an absolute `bun run …/main.ts` command, via
  `o2b install --target grok`. Verified against live grok 0.2.45: the bare
  `o2b` command does not resolve on grok's session-spawn PATH, so the absolute
  form is required. grok sessions (`~/.grok/sessions/.../updates.jsonl`, an ACP
  stream) import via the `grok` session adapter. See
  [`install/grok.md`](../install/grok.md).
- **OpenClaw** runs tools natively in the plugin's Node.js process
  (no subprocess, by security-scanner requirement).

## Sessions that work for another session

An agent often starts a second agent session from its shell: a headless run
that does one task and hands back a report. Such a session does not answer
to the owner, and the text a main session starts with is mostly about the
owner. Whoever starts it says so in its environment:

```bash
OPEN_SECOND_BRAIN_SESSION_ROLE=child claude -p "<task>"
```

Only the exact value `child` counts. Without the variable, or with any
other value, a session is a main session, also when it runs headless: the
product never guesses the role, since a headless run may be the only
session that answers to the owner.

What the variable changes:

|                                                  | A main session                                                          | A child session                                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Start text                                       | rules, lessons, the pulse board, topics, notices, requests to the agent | rules without those on the owner's identity, tone and personal projects, lessons, and one line: put outcomes, findings and questions for the owner into the report |
| Hooks at a prompt, an edit and the end of a turn | reminders and recalled context                                          | nothing but the answer to a line with an item's token; the hooks that protect files and refuse commands of the owner stay, and so does the check of quotes |
| Server instructions                              | the whole text                                                          | who the agent is, where its report goes, how to look something up                                            |
| Tools                                            | the profile in force                                                    | six for looking up on the full server, `brain_context` alone on the writer server                            |
| Pulse board                                      | written by the agent                                                    | every write refused with `child-session`                                                                     |
| Session capture                                  | recorded                                                                | recorded the same way                                                                                        |

`--tool-profile`, `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE` or a window flag of
the server's own launch replaces the child's tools. `mcp_tool_profile` in
the machine config does not, and neither does the profile `o2b install` wrote
into the start command of a host: it stands there beside `--host-target`. What
the memory provider of Hermes calls by itself works in a child whose server was
started with `--harness hermes`, and is in no list. The variable reaches a hook
or a server only where the host hands its environment on: see
[the pulse board's child sessions](mcp.md#the-pulse-board) for the hosts that do not.

**One session reports to the owner.** Whoever starts a child arranges a
session or a person that reads its report and tells the owner the outcome,
once per subject. Nothing in Open Second Brain covers these cases:

1. a parent that ends first, or ignores the report;
2. a launcher that is no session, such as a timer or a script;
3. a child on another device;
4. a child that is killed before it reports.

A launcher learns of the variable in three places: here and in the pages of
`install/`, in the `session_role` line of `o2b doctor`, and from the hook
`pulse-gate`, which tells a main session once when its shell command starts
an agent host headless without the variable. That line never refuses the
command. It is not given for a start inside a script file, through a
package's name after a package runner, by a word the shell computes, or in
the text of a Windows shell.

## Full-text search

v0.10.0 adds a deterministic search layer over the entire vault — not
just `Brain/`. On the legacy layout the index lives at
`<vault>/.open-second-brain/brain.sqlite`; on a machine that uses the
brain store it lives in the store's device-local state, at
`<device state>/index/<vault key>/brain.sqlite` (keyed by the store id
when there is no vault; see [`brain-store.md`](brain-store.md#the-pieces)).
`--db`, `OPEN_SECOND_BRAIN_SEARCH_DB` or the config key `search_db_path`
overrides either default. The index is SQLite + FTS5 and is fully
rebuildable from its sources (the Markdown files, and on the brain store
the store's records).
Semantic search is optional and pluggable: `sqlite-vec` + any
OpenAI-compatible `/v1/embeddings` endpoint when configured.

```mermaid
flowchart LR
    subgraph Build [o2b search index]
        direction LR
        Walker[walker<br/>vault-relative paths] --> Chunker[chunker<br/>structural split + token packer]
        Chunker --> Store[(SQLite store<br/>documents / chunks / links / embeddings)]
        Chunker --> Links[extract wikilinks /<br/>markdown links / tags]
        Links --> Store
        Store --> FTS[(chunk_fts<br/>FTS5 BM25<br/>content + heading_path)]
        Store -.optional.-> Vec[(chunk_vec<br/>sqlite-vec)]
        Chunker --> Ents[extract entities<br/>structural / Unicode]
        Ents --> Store
        Texts[chunk content] -. on --embeddings .-> Provider[OpenAI-compat<br/>embeddings provider]
        Provider --> Vec
    end

    subgraph Query [search]
        direction LR
        Q["o2b search '<q>'<br/>brain_search"] --> KW[FTS5 keyword<br/>limit × 3 candidates]
        Q -. semantic on .-> SemQ[provider.embed query]
        SemQ --> SemS[vec_search<br/>limit × 5 candidates]
        KW --> Ranker[ranker<br/>BM25 + cosine + link<br/>+ recency + entity boost<br/>+ why_retrieved]
        SemS --> Ranker
        Ranker --> Trav[link-graph traversal<br/>retrieve-then-walk]
        Trav --> MMR[MMR diversity rerank]
        MMR --> Results[ranked results]
    end
```

Key behaviours, all driven from `Brain/_brain.yaml`-free `search_*` /
`embedding_*` config keys:

- **Chunker.** Two passes: a structural split (headings, fenced code,
  lists, tables, frontmatter), then a token-budget packer with
  overlap. YAML frontmatter becomes synthetic `chunk_index: 0` so
  `tags:` and other front-matter fields are searchable through FTS5
  alongside the body.
- **Store boundary.** `src/core/search/store.ts` is the single SQL
  home; every other module talks to it through a typed surface. WAL
  mode for concurrent reads - journal mode DELETE instead, announced
  once on the write open, when the index file sits on a remote
  filesystem (an index already in WAL keeps it while another
  connection has the file open, since leaving WAL needs exclusive
  access: the read open stays silent, the write open says so once and
  retries on its next open) - `proper-lockfile` on the index path for
  writer exclusivity (three attempts, 1 s backoff, then
  `INDEX_LOCKED`).
- **Embedding providers (v0.36.0).** `embedding_provider` selects
  `openai-compat` (remote `/v1/embeddings`), `local` (an offline
  feature-hashing embedder: token unigrams + character trigrams hashed
  into a fixed unit-normalised vector, no cloud / key / model download),
  `disabled`, or a name registered through `o2b search provider add`
  (which resolves to `openai-compat` config after the built-ins). One
  `signature.ts` kernel canonicalises `<provider>:<model>:<dimension>`
  and prices it; `embedding_cost_gate_usd` refuses an over-budget run
  unless `--force-cost`.
- **Private text stays here.** A provider on another machine gets what a
  remote reader may read: no private page, no page whose visibility
  cannot be told, no log, digest, list of notes or store record, no
  `<private>` region, and no page that repeats one of these, such as a
  tension or a pledge. A reranker and a decision model on another machine
  follow it too. The rule stands at the one place that sends page text and asks
  the page itself, again right before each batch. Such chunks are not
  pending, are not priced and are reported as a count. In a hybrid search
  they take the semantic share from their own keyword score, so a missing
  vector does not push them down. A loopback endpoint and the `local`
  provider get every page. See
  [Private text and embeddings](cli-reference.md#private-text-and-embeddings).
- **Embedding spend (v1.72.0).** A price quote names its source:
  `builtin` (the frozen table; the local embedder is builtin and free),
  `operator` (the `embedding_price_model` / `embedding_price_usd_per_mtok`
  pair, which wins over the table for the model it names) or `unknown`.
  One spend plan owns the pending census (optionally scoped by path
  prefix), the model resolution, the token estimate, the quote and the
  gate verdict. The embedding phase, the maintenance preview, the
  backfill dry run and the `search status` refresh estimate all read it,
  so what is announced, refused, spent and receipted is one computation.
  An unknown price stays unknown (`null`, printed `price unknown`) rather
  than reading as $0, and under a positive gate it refuses with
  `EMBEDDING_COST_UNPRICED` unless forced. Price is never part of the
  embedding identity.
- **Vector carry-over (v1.72.0).** Replacing a document's chunks keeps
  the stored vector of every new chunk whose content hash matches an old
  chunk of the same document (duplicates match as a multiset), as long as
  the old row's model and dimension equal the identity `index_state`
  records; nothing is carried while that identity is unrecorded. Only the
  vectors not carried are purged, and the index run reports the count as
  `embeddingsReused`.
- **Fusion modes (v0.36.0).** `search_fusion_mode` is `linear` (default,
  the weighted sum below) or `rrf` - Reciprocal Rank Fusion, which scores
  each candidate with the sum of `w_lane/(search_rrf_k + rank_in_lane)` over the
  keyword and semantic lanes, min-max-normalised to `[0,1]`. RRF ignores
  the configured `search_keyword_weight` / `search_semantic_weight` -
  those calibrate two score magnitudes and this fusion reads none - but
  `w_lane` does carry the per-query intent profile (and the learned
  recall weights), so a quoted phrase favours the lexical lane in both
  fusion modes. A query that declares no intent weights both lanes 1,
  which is the classic weightless term. RRF replaces only the relevance
  term; every boost below still applies, and `linear` is bit-identical to
  pre-v0.36.0 ranking.
- **Ranking.** `final_score = clamp01(keyword_weight·norm_BM25 +
  semantic_weight·cosine + link_boost + recency_boost + entity_boost)`
  (linear mode; in `rrf` mode the first two terms are replaced by the
  fused reciprocal-rank relevance).
  BM25 is min-max-normalised within the candidate set; cosine is
  `1 - L2² / 2` on unit-normalised vectors; link boost rewards
  candidates that other candidates reference via `[[wikilink]]` /
  markdown link (capped at 0.03) or share a tag with (capped at
  0.02); recency is a configurable Weibull decay curve on the content's
  authoring instant — `authored_at` when the document declares one the
  reading clock can already have observed, and storage `mtime` otherwise,
  so a batch of historical conversations imported today ages from when it
  was said rather than from when it was written to disk
  (`search_recency_shape` / `search_recency_scale` /
  `search_recency_amplitude`, v0.20.0), defaulting close to the prior
  step function and flooring effectively-stale content to zero; entity
  boost (capped at 0.04) rewards proper-noun overlap between query and
  chunk. Every result carries a `why_retrieved` list of the layers that
  fired.
- **Recall layers (v0.13.0).** After ranking, link-graph traversal
  walks outbound wikilinks from the top hits and merges in related
  documents scored `parent·hop_decay^hop` (bounded by `search_max_hops`
  / `search_max_expansion_per_hit`); then MMR reranks the pool with a
  deterministic token-set similarity so near-duplicates do not crowd
  the top (`search_mmr_lambda`, `1` disables). An opt-in cap on the
  pool keeps one group from filling the window the caller draws from
  (`search_pool_max_per_session`, default `0` - off; since v1.83.0): a
  row's group is its source import session (`session_ref` on imported
  signal notes, `session_id` on handoff notes) or, when a note names
  neither, its own path - all chunks of one note form one group, so
  bench session notes and multi-chunk notes are capped too. The cap runs
  after the caller's own filters, so only filter-passing rows consume a
  group's quota and the cap never surfaces a row those filters would
  withhold; it widens the pool rather than truncating it; a value at or
  above the query's resolved pool width behaves as off; and when its
  drops leave the window under-filled, one wider assemble pass re-runs
  so the window refills from the groups the cap did not exhaust. A vault
  whose notes each fit in one chunk is byte-identical with the knob on
  or off. Header-anchored chunking
  indexes each chunk's heading breadcrumb in a dedicated FTS column
  (weighted below content) so a mid-document chunk keeps its topical
  anchor. Entity and heading layers populate on the next reindex.
- **Optional cross-encoder rerank (opt-in).** A learned final reader step
  that re-scores the top-K fused candidates jointly against the query,
  appended after every heuristic rerank. Off by default
  (`search_rerank_enabled`); when on, it resolves an OpenAI-compatible
  `/rerank` endpoint (`search_rerank_base_url` / `search_rerank_model` /
  `search_rerank_env_key`, or a profile registered via
  `o2b search rerank-provider add`) and re-orders the `search_rerank_top_k`
  candidates by the returned relevance, promoting a genuinely-relevant hit
  the heuristic ranker placed deep. Zero HTTP cost and byte-identical
  ordering when disabled; a request-time endpoint error degrades to the
  heuristic ordering (a `rerank_degraded:` warning, never a throw). Since
  v1.66.0 the same failure is also recorded in the retrieval trail as
  `rerank-provider-unavailable` with a typed `detail.category`, and such
  an answer is never written to the query cache, so a transient endpoint
  failure is retried on the next identical query. A configured model
  whose announced decommission date has passed is not called at all
  (`rerank-model-sunset`). Most valuable on the `thorough` profile.
- **Query plan + recall economy (v0.20.0).** A pure structural pass
  classifies each query's intent (neutral / exact / entity / broad) from
  its shape - quoted phrases, FTS wildcards, wikilinks, entity-token
  share, token count, no language word lists - and emits a bounded weight
  profile that re-weights the ranking layers (on by default,
  `search_intent_enabled`; neutral is bit-identical). Opt-in synonym
  expansion (`search_synonym_enabled`) broadens recall by OR-ing in terms
  that co-occur across the top candidates' own content - language-agnostic,
  suppressed for exact intent. An opt-in persistent query cache
  (`search_cache_enabled`, `search_cache_ttl_seconds`) serves an identical
  request while the corpus generation (embedding model + dimension +
  schema + a content-reindex revision) is unchanged; cache reads and
  writes are best-effort. An answer is not kept when a record of the
  brain store could not be read while it was made, or when the pinned note of
  a project ends within the time it would be kept. `brain_context_pack` additionally accepts
  per-memory and total character caps, and `brain_pre_compress_pack`
  returns a budgeted top-preferences-plus-active.md addendum for
  pre-compression injection.
- **Score-aware tail trim (config-gated).** With
  `tail_trim_context_pack: "true"` in the machine-local main config (or
  the env override `OPEN_SECOND_BRAIN_TAIL_TRIM_CONTEXT_PACK`; the
  default is off), `brain_context_pack` runs one score-aware trim over
  the unified tier-and-budget walk whenever the call carries a query:
  the top three delivered items are immune, any later item whose
  query-term coverage - the fraction of the query's tokens it carries -
  is at least 0.8 of the top delivered score is kept (it restates the
  question's terms nearly as fully as the top hit), and the rest drop
  whole with a `tail-trim` skip reason - never partially re-cut. The
  freed budget is then offered back to `over-budget` candidates in
  priority order, the only path by which a page can cross tiers,
  spending the tokens the trim freed and no more, and never reordering
  or dropping the synthesized attention item. The response
  carries a conditional `tail_trim` block (`dropped`,
  `kept_by_query_terms`, `rescued`, `tokens_saved`) only when the trim
  ran. With the key off - the default - packs are byte-identical, and
  the `packing_policy` branch never trims.
- **Semantic policy.** Implicit semantic (config default) warns and
  falls back to keyword-only when sqlite-vec is unavailable, the key
  is missing, the provider is down, or no embeddings exist yet.
  Explicit `--semantic` / `semantic: true` on infrastructure failure
  throws a typed `SearchError` so a misconfigured run cannot hide.
  The data-state case (zero embeddings) always warns and skips —
  running `o2b search index --embeddings` is the right answer there.
- **Semantic belief order (v1.72.0).** `brain_context_pack` with
  `query_mode: "semantic"` orders the curated belief notes by meaning
  rather than by shared words. The query is embedded once (with the
  query prefix, through the configured provider), and each belief note
  scores the maximum cosine over its stored chunk vectors; nothing new
  is embedded for the notes themselves. Only vectors written by the
  configured model at the query's dimension count, and the scores are
  read only for candidates that survive the reach filter. A note without
  a usable vector sorts after the scored notes of its tier and is named in the response's
  `semantic.unembedded`. The mode refuses by name when the semantic tier
  is blocked, when sqlite-vec is not loadable, and when no kept
  candidate has a usable vector (`BELIEF_VECTORS_MISSING`, naming
  `o2b search vector-backfill --path Brain/preferences/ --path Brain/retired/ --apply`). The
  query embed is disclosed (model, price source, tokens, estimate); a
  remote caller's embed is refused with `EMBEDDING_COST_UNPRICED` when
  the model has no known price and `embedding_cost_gate_usd` is
  positive, while a local caller's embed is not gated, as for `search`.
- **One query-embed gateway (v1.73.0).** The search lane and the
  semantic belief order ask the same gateway whether, and with what
  text, a query is embedded. It applies the caller's reach and the
  price gate before any provider exists (a caller that is not local,
  under a positive `embedding_cost_gate_usd`, on an unpriced model, is
  refused), then takes of a query of 500 characters or more, or of one
  longer than the window, the last question, else the last sentence,
  else the end, and fits that part, instruction prefix included, to the
  effective input window: `embedding_input_window_tokens`, then the
  curated model table, then unknown, which cuts nothing. The cut is at a
  code-point boundary under the ceiling token estimate, so it never sends
  more than the window and treats every language alike; the end is kept.
  A refused, shortened or cut query is disclosed by trail code
  (`semantic-cost-unpriced`, `semantic-query-shortened`,
  `semantic-query-truncated`, and `semantic-query-empty-fit` when the
  instruction prefix alone fills the window). A refused answer is never
  cached; a cut one is cached under a key that carries the effective
  window and the query prefix, so a changed window re-keys it.
- **Atomic reindex.** `o2b search reindex` writes to
  `brain.sqlite.new`, parks the previous file at `brain.sqlite.bak` and
  renames the new one to `brain.sqlite`. If the main file is missing on
  open and a `.bak` exists, it is auto-restored with a stderr notice.
  Each database moves as a set with its `-wal`, `-shm` and `-journal`
  (`src/core/sqlite-file-set.ts`, shared with the snapshot restore), so a
  killed writer's log is never replayed into the new index. A move that
  fails part way is undone siblings first, and the main file comes back
  only with all of its journals; what could not be moved back is named
  in the error. The new index is renamed in only while the rebuild still
  holds the writer lock, which is kept fresh for every retry the swap or
  corrupt-index rollback can spend. A lone `-shm` left after SQLite has
  switched out of WAL mode is not a data-bearing journal, so it does not
  make an otherwise sound index unverified; `-wal` and `-journal` still
  block verification and publication. Once the new file is live, opened
  for writing, passes an integrity check and carries the generation the
  rebuild built, the
  `.bak` is removed, unless it holds stored embeddings the new index
  lacks (a keyword-only rebuild cannot recompute them) or its count
  cannot be read; a parked index that is kept is named: the rebuild's
  end line says where it is, what it occupies on disk, why it is kept
  and the one step that releases it, and `o2b search status` reports the
  same block under `parked_indexes` (`parked_indexes` in `--json`). The
  step names the index the report names: a report made for another index
  (`--db`, `--vault`, a config that names another one) prints a command
  that acts on that index, carrying only the flags that differ from the
  default (`--config`, `--db`, `--vault`), and a command with no flags
  names the default index. When an
  unreadable parked index holds the other parked name, the step frees
  that name first, because the rebuild it names cannot start while both
  names are held. A kept parked index is never a surprise, and how long
  it stays depends on what it is: a parked index whose stored embeddings
  cannot be counted is kept while that count cannot be read, because it
  may be the only copy of stored embeddings a keyword-only rebuild
  cannot compute again - no later rebuild removes it either; a parked
  index that can be read is kept only while no other index that passes
  its check, live or parked, holds at least as many stored embeddings,
  and a verified rebuild removes it once one does. The same rule decides
  when both names are held and the swap needs one of them, before the
  new index counts; when neither may go, the rebuild is refused before
  it builds. While both stay, `o2b search status` names the set-aside
  that frees a name, as the end line of the rebuild does; it scans the
  indexes for that only when both names are taken and both can be
  counted. `o2b search
  status` reports a parked index the live index outweighs as one the
  rule does not keep, without promising the next rebuild removes it: a
  keyword-only rebuild builds none, and may keep it again. The step that
  releases it is chosen from the parked index itself: one that holds
  stored embeddings is released by the rebuild that computes them again
  (`o2b search reindex --embeddings`), one that holds none by an
  ordinary rebuild, and one that cannot be read by setting it aside,
  because no rebuild removes a parked index it cannot read. Setting
  aside is the product's own move: `o2b search set-aside bak|old
  --apply` takes the writer lock and moves the parked main file with its
  `-wal`, `-shm` and `-journal` files into a new folder under
  `set-aside/` in the index folder, and deletes nothing. A move by hand
  that took only the main file would lose the commits only its `-wal`
  held, since the next rebuild clears journals it finds at a free parked
  name. A set-aside writes the swap's own park record (the parked suffix,
  in one atomically written line) inside its new folder before its first
  rename, and removes it once the whole set is there; a set-aside stopped
  between two renames is finished from that record by the next set-aside,
  and by the next rebuild before it reuses a parked name, so the journals
  left at the parked name follow the main file instead of being cleared.
  A failed move that was undone removes the record, and a folder that
  already exists is refused before anything moves. The set-aside decides
  under the writer lock whether the parked index is still there. It
  refuses while a rebuild that stopped part way through its swap may
  still need the parked set to put back, and names the rebuild of the
  same index, with the flags that select it, that restores it; the step
  printed for an unreadable parked index in that state names that
  rebuild first. The embeddings step
  also names the set-aside for the case no rebuild can reach: when the
  notes that produced the parked embeddings are gone. A printed
  `--config` always carries `--db` and `--vault`, since another config
  may name another index and another vault. A path in the printed command is quoted for the shell
  that reads it: a single quote on a POSIX shell; on Windows one
  double-quoted line when cmd.exe and PowerShell read it alike, and
  otherwise a line for each shell, each named (PowerShell expands `$`
  inside double quotes and ends a string at a typographic quote, cmd.exe
  passes single quotes through); a path with `%`, which cmd.exe expands
  even inside double quotes, or `!`, which it expands when delayed expansion
  is enabled, gets only the PowerShell line, named. A new index
  that fails the check is swapped back out
  and the previous one put back, and a check that could not run (an I/O
  error, a busy file) counts as neither pass nor failure, so nothing is
  removed or undone. Nothing parked is removed before that point: a
  rebuild killed between the renames of its swap leaves the previous
  index at `.bak` or `.old`, possibly split from its journals, and the
  next open, self-heal, rebuild or snapshot restore puts it back
  together first. Before a swap moves the live main file it records the
  parked name it uses in `brain.sqlite.parking`, so a set split by a stop
  between the renames is reunited under that name, not by guessing from
  `.old` and `.bak`; the record is removed once a live index is back in
  place. The crash restore on open keeps the writer lock fresh through
  its renames, which retry for seconds on Windows, and checks before each
  rename and before removing the record that the lock is still its own;
  once another writer has taken the lock over, it moves nothing more and
  leaves the record for that writer. A lease loss during a file-set move
  stops the next rename and names any stranded paths; a parked set is not
  restored over an occupied live path. When both `.bak` and `.old` are
  taken and neither may go (its stored embeddings cannot be counted, or
  no other index that passes its check, live or parked, holds as many),
  the rebuild refuses with `INDEX_LOCKED` and removes neither; the
  message names the unreadable parked files, or both files when both can
  be read, and the `o2b search set-aside` command that moves one aside,
  after which the next rebuild parks the live index at the freed name.
  That refusal is decided before the build, by the plan the swap follows,
  so the answer comes without a full build and no staging index of the
  full size is written for a build that could not be swapped in. The
  plan judges a live index that fails its integrity check by the same
  rule: a parked index, `.old` or `.bak`, takes its place, which frees
  the name, only when that one passes its check and holds at least as
  many stored embeddings. Three things only the swap can know: whether a
  removal succeeds, whether a search holds a damaged live index open (it
  is waited for, up to 30 seconds), and whether the live index is moved
  away during that wait. Then the rebuild is refused at the swap and names
  the step that helps. It changes neither parked index, unless the removal
  of one fails part way: that one can then be left without its log, and so
  without its newest entries. A removal starts only while another index
  that passed its check holds at least as many stored embeddings. A staging
  index a late refusal leaves behind is not used again: the next rebuild
  starts afresh, with `search_resume_reindex` too. When the check after the swap cannot complete (on
  POSIX a search still holding the renamed file keeps its log beside
  it), the rebuild still succeeds: it says so on stderr and in
  `swap_unverified` of `o2b search reindex --json`, names where the
  previous index is kept, and removes and undoes nothing; the next
  rebuild whose check completes removes what it kept. The end line and
  `duration_ms` give the whole rebuild's wall time.
- **What the index stores (schema v18).** One row per chunk with its
  text once: the full-text form is a generated column over the content,
  with a stored override only where the expansion of ideographs and syllabic scripts changes the text. The
  `chunk_trigram` substring index exists only on an index opened for
  writing with `search_trigram_prefilter_enabled` on, the one setting
  that reads it; turning the setting on builds it at the next index run,
  and until then the lane answers nothing with a
  `trigram_degraded [not_built]` warning. Entities are extracted from
  whole tokens only, and the entity table stores each row once. An index
  whose entities were extracted by the older rules (chunker version 3)
  is served as it is and brought current by the background heal: rebuilt
  when it holds no stored embeddings, its entities re-extracted in place
  when it does. An index on an older schema is upgraded in place by the
  read that meets it - the command line and the MCP server the same way
  - and the background heal still runs for an index that owes a repair
    beyond that upgrade (entity rows of the older rule, chunks of older
    rules): it upgrades the schema, re-plans and repairs, so such an index
    ends current on both counts. On a brain store of 400,000 records the index takes
    517 MB; `o2b search status` and the migration's dry run estimate the
    size and build time from 401 bytes per store record, 1,777 bytes per
    indexed document, 0.15 ms per record and 20 ms per note file. The
    migration's dry run counts no note files, so its estimate leaves out
    their build time: add 20 ms per note file to it.
- **Embedding model fingerprint.** Model + dimension are recorded in
  the index. Changing either drops the `embeddings` and `chunk_vec`
  tables on next open, logs one line, and preserves `chunks` and
  `chunk_fts`; the next `o2b search index --embeddings` repopulates
  vectors.

The MCP `brain_search` tool returns at most 50 results with each
chunk's `content` capped at 600 characters - a window centred on the
first significant query term the chunk contains, marked with an ellipsis
on whichever side was cut, and the head of the chunk when it contains
none; diagnostic score
components (`keywordScore`, `semanticScore`, `linkBoost`,
`recencyBoost`) are intentionally absent from the MCP shape — they
live in the CLI's `--verbose` output only, to keep the agent context
small. Index-management verbs (`index`, `reindex`, `check`) are
CLI-only.

Since v1.46.0 both surfaces also report why an answer narrowed. A search
that returned fewer rows than it might have, or none at all, carries a
`retrieval_trail` naming the lanes that degraded and - when nothing
degraded and nothing matched - what the corpus can honestly be said to
hold. The codes are a closed vocabulary and the human transcript names the
cause on its no-results line instead of printing a bare `(no results)`.
The vocabulary is in
[`cli-reference.md`](cli-reference.md#the-retrieval-trail-since-v1460).

Full design and migration notes:
[`docs/plans/2026-05-16-brain-search-design.md`](plans/2026-05-16-brain-search-design.md)
and the matching implementation plan
[`docs/plans/2026-05-16-brain-search-impl.md`](plans/2026-05-16-brain-search-impl.md).

### Keeping the index current (since v1.76.0)

The index is kept current by the reads that need it. When a search or a
session start finds `last_indexed_at` older than
`search_freshen_interval_s` (60 s by default), it answers from the
index as it is and starts one detached, low-priority incremental run
(`o2b search index --freshen`); an exclusive claim next to the index
keeps concurrent readers from starting one each, and a failed run backs
off from one minute to an hour. Nothing stays resident: with no agent
working, nothing indexes. Two indexer changes make frequent runs cheap:
a run that changed no document skips link and alias resolution, and a
changed document keeps every chunk whose position and content did not
change in place (row, full-text entry, entities, vector), so appending
to a 1 MB daily log costs about 0.2 MB of writes instead of about 9 MB.
Details: "Freshen on read" in `docs/cli-reference.md`.

## Workspace reach and proactive insight (since v0.38.0)

Two suites extend where the Brain can be reached and what it
volunteers.

Workspace reach: a `.o2b-vault.json` pointer file written by
`o2b brain project link` binds any project directory (repo, monorepo
package, worktree) to its owning vault; `resolveVault` walks up from
the working directory and follows the nearest pointer linked on this
machine (one that came with the project counts as absent) after the
`VAULT_DIR` env override and before the profile chain, so commands run
from a linked tree resolve the right Brain with zero per-command
flags. External vaults attach as read-only recall sources
(`o2b brain source add`), and `o2b search <query> --global` unions the
active vault, profile vaults, and sources with per-result origin
labels - reads only, never a write or an index build inside an
external vault. For shell-first use, `o2b brain profile` materializes
a compact `Brain/profile.md` digest plus a `.o2bfs` root marker, and
`o2b brain sgrep` answers with grep-shaped `path:line:` lines.

Proactive insight: `o2b brain trigger scan` converts semantic-health
and retention findings into Markdown trigger records under
`Brain/triggers/` with a strict lifecycle (pending, delivered,
acknowledged, acted, dismissed, expired, suppressed, snoozed; a snooze
defers an open trigger for three days, or until its finding moves, and
then restores the status it had). Stable cooldown
keys make scans idempotent, and the morning brief delivers pending
triggers at most once per cooldown window - the Brain remembers what
the operator already saw, dismissed, or acted on instead of
rediscovering it every run.

`dismissed` and `acted` carry a clock: after `trigger_cooldown_days`
the same finding may return. `suppressed` carries none, and it is the
answer for a finding the operator has judged structurally benign -
`o2b brain trigger suppress <id>` silences that cooldown key
indefinitely, from any state including an expired or already-acted
one. It is reversible: suppressing stamps the status it interrupted
and leaves the delivery and resolution instants untouched, so
`unsuppress` restores the original state together with its original
cooldown arithmetic rather than reconstructing them. A suppressed
trigger is terminal, so it is hidden from `list`, shown in `history`,
and never reaches the morning brief; `list` prints how many triggers
are currently suppressed so silence is always accounted for. Silence
is also audited: a scan whose candidate an existing record silenced -
suppressed, cooling down, still open, or dropped by the per-kind cap -
increments `occurrences` and stamps `last_seen_at` on that record, so a
suppressed finding that keeps firing is distinguishable from one that
never fired again. The count is per scan, not per candidate: one scan
seeing the same finding twice counts once, and a candidate silenced
before any record for its cooldown key existed has no ledger to write to
and is reported in the scan's skipped list instead.

A record nobody can parse is confined to itself. A hand-edited field is
still refused rather than degraded, but the refusal now names the file
and the field and stops there, so `list`, `history`, the brief, delivery,
a new scan and the transitions all keep working on the records that read
cleanly - the operator can still dismiss or suppress a healthy trigger
while a sibling is broken. Every read reports the records it could not
read next to the ones it could, and the morning brief says the queue is
unreadable rather than rendering the pending-trigger section as absent,
which used to be indistinguishable from an empty queue.

`o2b brain deep-synthesis <topic>` builds a deterministic topic
dossier (agreements, contradictions, stale claims, knowledge gaps)
and `o2b brain ideas` ranks next directions from open loops; both can
enqueue their findings as triggers. Opt-in recall-gate telemetry
records every automatic-recall decision with a hashed prompt for
tuning, never the raw text.

## Memory observability (since v0.39.0)

The continuity store is the Brain's flight recorder, and the Memory
Observability Suite turns it into a contract. Every new record is
stamped with a contract-wide schema version (`o2b.continuity.v1`);
legacy records read as v1, nothing is migrated, and the dedup id
deliberately excludes the stamp so identical records keep identical
ids. Gated telemetry surfaces (context-pack receipts and telemetry,
pre-compress, search, the recall gate) route through one lazy emit
kernel: with the gate off the payload thunk never runs, and a broken
continuity store can never fail the operation it was observing. A
read-model normalizes stamped and legacy records identically, drops
`private` records by default, and honours a caller-declared record
scope - for the four consumers that read through it. Most readers
call the store directly and see raw records; the split is asserted in
`tests/core/brain/continuity/reader-census.test.ts` and detailed in
`docs/observability.md`.

Two consumers ship with the suite. `o2b brain continuity export`
renders the store as standard trajectory formats - ATOF JSONL events
or ATIF v1.7 documents (one per session, memory-layer events marked
as deterministic dispatch) - so recall traces feed existing replay
and eval tooling. `o2b brain bench memory` measures recall quality
against disposable fixture vaults: checkpointed phases with resume by
run id, deterministic no-network evaluation, and a report that keeps
quality, latency, and context cost as separate families so a ranking
change cannot hide a token-cost regression behind a quality win. The
full contract - every event kind, its gate, correlation ids, payload
safety, fail-open rules - lives in `docs/observability.md`.

## Project history as memory (since v0.40.0)

A linked project's git history is durable project memory, and the
Project History Suite makes it queryable without the repository
present. `o2b brain git ingest <repo-path>` walks a worktree with a
sanitized read-only reader (fixed argv, full-40-hex sha validation on
everything a caller could supply) and lands commits, tags, and
release ranges as structured records in
`Brain/projects/git/<repo-key>/commits[.<deviceId>].jsonl` (one shard per
device, merged by record time on read, one copy of each commit and of
each tag even when two devices ingested the same history). Typed edges are record
fields - touched files, author, the carrying release attributed by
chronological tag ranges - and a watermark bounds every later run to
`<last>..HEAD`, so incremental ingest is duplicate-free by
construction. One run reads at most 1000 commits (`--max-count`); while
an incremental run leaves some unread the watermark stays, the run says
how many are left and the next one reads on. Commits missing above ones
the store holds, which a bounded run of an earlier version could pass
over, are read the same way. A first run, and a full re-scan, keeps the newest
commits only and says that older ones were left out;
a later run with a `--max-count` of its own brings the newest that many
commits first, so a larger one reaches further back. A commit git gives in
a form that cannot be parsed is named in the warning and does not hold the
watermark. A force-pushed or tampered watermark degrades to a
reported full re-scan, never to silent loss. Each repo gets one
deterministic digest note (releases, recent commits, hot files), so
full-text search can discover the history, while `o2b brain git find`
answers "why and when did this file change" from the store alone.

Decision-shaped commits become first-class memory through `o2b brain
git mine`: deterministic heuristics (conventional breaking markers,
BREAKING CHANGE footers, word-boundary decision keywords, revert
shape) surface draft ADR candidates under
`Brain/decisions/candidates/` with matched-signal provenance. A
candidate's identity is its commit sha: re-runs never duplicate, and
an existing file is never touched, so operator curation owns the
draft from the moment it exists. The digest note says how private a
repository is: mark it `visibility: private`, and new drafts are private
too. A list of decisions `o2b brain architect` writes for the first time
takes the same mark; one that is open leaves the private drafts out.

Architecture knowledge gets the same treatment via `o2b brain
architect <project-path>`: a scanner that uses the built-in runtime
only, no dependency, derives structural facts (module layout, language
mix, entry points, manifests, test layout - no LLM, no network) and
renders an overview plus per-module notes under
`Brain/projects/arch/<repo-key>/`. Generated content
lives between paired `<!-- o2b:begin <id> -->` / `<!-- o2b:end <id>
-->` sentinels: regeneration replaces only generated bodies, operator
prose outside regions survives byte-for-byte, and corrupted markers
fail closed before any write - every note of a run is decided before
the first one is written, so an abort leaves no half-refreshed
prefix. The tree is walked exactly once, and the walk enters no
dot-directory and no build or dependency output (`node_modules`,
`dist`, `build`, `out`, `coverage`, `vendor`, `target`, `venv`,
`__pycache__`); architecture notes describe source, not tooling
state. A run reports its two stages - `walk`, a counter with no
denominator, and `render`, which knows its note count - through the
progress spine, and honours a safeguard deadline at each directory
read. The same release also closes the observability gap v0.39.0 left
open: `brain_query` now emits opt-in recall telemetry with a kind-only
payload, so the supplied preference id, topic, or timestamp never lands
in a continuity record.

Since v1.68.0 the scan reads dependency manifests at the project root
and at each detected module: `package.json`, `pyproject.toml` (PEP 621
and Poetry), `Cargo.toml` and `go.mod`. `pom.xml`, `build.gradle`,
`Gemfile` and `composer.json` are detected and reported `unsupported`
by name. The walk skips symlinks, so a manifest that is a symlink is
not read. Every manifest gets one status - `read`, `malformed` (with a
fixed reason such as `invalid JSON` or `invalid TOML`, never the
manifest's own text), `unreadable` (with the error code, or because it
is not a regular file or is larger than 1 MiB, which is not read) or
`unsupported` - and one bad manifest never aborts the run. The overview's
`dependencies` region lists every manifest of the root and the modules
with its status, and the runtime dependencies they declare per
ecosystem, leaving out a name that is the manifest name of exactly one
other module (those edges are drawn in `module-dependencies`; a name two
modules share binds no edge and stays listed), one canonical name
each (PyPI names
normalised per PEP 503, a renamed Cargo dependency by its real crate
name), and counts the dev, build, optional, peer and indirect groups on
one line per ecosystem instead of listing them. A declared name that is
not a plausible package name (one holding a line break, a space or a
bracket) is not written into a note: it is counted on the same line as
`unrepresentable`. The project's name, version and description are
written on one line, with `[[` escaped so they cannot open a link. The
project name comes from the first root manifest read that names a
project, in the order
`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`.

A module whose manifest declares a runtime dependency on the manifest
name of exactly one other module gets a declared edge; a name two
modules carry binds nothing. The edges render in their own
`module-dependencies` region (a Mermaid diagram under its own claim:
declared by manifests, not measured from imports), in a `dependencies`
region on each module note, and as a `depends_on` frontmatter key on
the module note, a YAML list of wikilinks to the target module notes,
which the indexer turns into typed `depends_on` links. A module whose
directory name holds a character a link cannot carry (a control
character, `[`, `]`, `|`, `#` or `^`) is named once on the overview's
module list and left out of every link and edge. The generator
owns that one key: it rewrites it on every run, removes it when a
module has no edge, overwrites any value typed under it, and never
touches another frontmatter key. The `module-map` region stays
containment only. On an existing overview or module note the new
regions are appended at the end of the note, once, so the first run
after an upgrade reports those notes `updated`.

Since v1.69.0, when modules declare edges but every one of them touches
such a module, the `module-dependencies` region says so in a fixed
sentence and lists the dropped edges as code spans instead of claiming
that no module depends on another; with some edges drawn, one line under
the diagram names the dropped ones. A module note names the modules it
depends on but cannot link on a `Not linked:` line, and its
`depends_on` key still holds only links.

## The agent write contract (since v0.41.0)

The Brain core stays deterministic - no LLM ever runs inside it. The write-session protocol is how that rule survives contact with agents that need to PROPOSE structured artifacts: schema-typed notes, handoffs, curated summaries, panel deliberations.

A calling agent opens a session and receives a JSON envelope: what to generate (`prompt`), what shape it must satisfy (`schema_hints`), and what already occupies the target (`existing` with byte length, content hash, and first heading). The agent generates and submits; the Brain validates fail-closed. A failing submit returns machine-readable `{code, path, message}` errors plus a compact correction prompt - and the session keeps its state, so the agent fixes and resubmits without losing the target, the schema, or its attempt budget (default 3, then terminal `failed`). A clean submit commits atomically, or parks at `needs-review` when the session was opened with the operator gate. Sessions are plain JSON files under `Brain/.sessions/write/` with lazy TTL: they survive process restarts, sync with the vault, and expire on read instead of by daemon.

Three rules are enforced at the commit boundary, not by convention: `create` intent never overwrites an existing page, `merge` appends a session-stamped delimited section without touching existing bytes, and a target outside the agent page lanes (`sources/`, `reports/`, `distillations/`, `notes/`, `decisions/panels/` under `Brain/`) is refused before a session even opens, then again at commit against where the bytes actually land. The committed page is a page of its lane: a record of the brain store on a machine whose brain is there, a file under `Brain/` elsewhere, and in both cases the lists and the search find it. Where the store holds no page but a file an earlier release left lies at the target, the file may be the only copy of its text: unless the store certainly took that text in before, the commit is refused with `target-unsettled`, nothing is written, and the same submit goes on once `o2b brain migrate-store` has settled the file. On a store machine a path that no record can have, such as a lane folder in another letter case, is refused with `target-unnamed`. Every terminal transition - committed, failed, abandoned, approved - lands exactly one `write-session` audit event in the Brain log.

The decision panel is the first consumer of the kernel: persona steps (operator-curated personas, or the built-in technical / strategic / risk / user-experience set; a custom persona is a note under `Brain/personas/` before the store switch and a store record after it, curated with `o2b brain panel persona-set` and `persona-remove`) walk in declared order, the synthesis step sees every accepted answer, and the committed decision note under `Brain/decisions/panels/` records who argued what through which lens. The Brain contributes sequencing, validation, and the commit; every word of analysis comes from the calling agent.

Two adjacent seams complete the contract. The memory backend boundary (`memory_backend` config key) routes memory import through a format-adapter registry - the Claude Code adapter is the default and byte-identical to the pre-seam behavior, and a second runtime becomes one self-contained module. The shared namespace (`shared_namespace` config key) mirrors explicit remember-writes into a second vault after the primary write succeeds, attributed by agent and origin vault; mirroring is fail-soft by contract, so a broken shared vault degrades to a reported `mirror: "failed"` and the primary write never notices. The namespace has no store of its own: where the shared vault is store-only on a machine, it is that machine's brain store, so the mirror writes there only when the origin record went to the legacy tree alone, and otherwise reports `mirror: "misconfigured"` with the reason.

## Time-aware recall and activation (since v0.42.0)

Recency used to be one Weibull curve over file mtime: a constantly-useful preference and an untouched note of equal age ranked identically, and `since`/`until` filters confused when a file was written with when its content happened. The Time-Aware Recall & Activation Suite splits those concerns into deterministic, bounded layers.

**Activation.** Every CLI/MCP search that surfaces results records one small JSON event under `Brain/search/activation/` - the query as an FNV-1a hash (never raw text) plus the surfaced paths. The derived activation state is a pure fold over the retained events (delete it, refold, identical), and at query time each candidate's stored strength decays by a content-type half-life: preferences, decisions, and antipatterns never decay, projects fade over ~120 days, handoffs and sessions over ~30, plain notes over 60. The result is a capped `activation` boost that keeps habitually-recalled memories hot without ever floating an irrelevant one. Recording happens AFTER ranking at the orchestrator edge - a query is never affected by its own recording, cache hits never record, and a vault with no events ranks bit-identically to before. Documents repeatedly surfaced together also accumulate co-access pairs in the same fold; when companions land in one candidate pool they reinforce each other with a capped `co_access` boost (single co-occurrences are noise and ignored).

**Freshness trends.** The dream refresh classifies every preference's evidence time distribution - recent 30 days against the prior 30 - into `new | strengthening | stable | weakening | stale` and stamps the label into frontmatter. Recall reads the stamp off preference pages and multiplies the relevance portion (strengthening 1.05, weakening 0.93, stale 0.85), so a rule that keeps earning `applied` events outranks one drifting toward retirement. The belief-evolution envelope carries the live classification with the windowed counts.

**Event time over storage time.** A document declaring `valid_from` / `valid_until` passes a `since`/`until` filter when its validity interval OVERLAPS the query window - storage mtime is only the fallback for documents without event time. An old file describing yesterday's migration window is found by `--since 7d`; a freshly-synced file describing a long-closed event is not. With a time range active, link-graph traversal applies the same discipline: an expansion document bridges in only when its event time falls within a padded neighbourhood of the window (default 7 days), scored by temporal proximity with a `temporal_bridge` reason - causes and consequences, not arbitrary link leakage.

**Two-pass recovery.** Keyword matching is implicit-AND, so a multi-term evidence query whose terms live in different documents can return nothing. In evidence-pack mode that dead end now triggers exactly one broadened retry - the first significant term stays the base group, the rest OR in as alternatives - and the recovered results flow through the normal ranking and a recomputed evidence pack, labelled `second_pass` with a `secondPass` envelope report. Plain searches never broaden; `search_two_pass_enabled: false` turns the retry off entirely.

## Entity truth and the self-improving dream (since v0.43.0)

The Brain recorded facts but had no notion of which one is true NOW: two contradictory claims about the same entity coexisted silently, dedup could merge notes about different people, and the dream pass trusted self-reported evidence with no outcome signal. The Entity Truth & Self-Improving Dream Suite closes both gaps with the same fold-over-append-only discipline the activation store proved.

**The claim ledger.** Claims are append-only JSONL events under `Brain/truth/` (one shard per device, Syncthing-safe), each a versioned `(entity, aspect, value, source, agent, ts)` line parsed fail-closed. A deterministic, order-insensitive fold projects them into addressable slots: the current value of `employer of alice mason`, every superseded prior value with provenance, and `value_conflict` records when two distinct values land within the conflict window from independent sources - resolution is always `ask_user`, never automatic, while a later value outside the window supersedes silently because that is fact evolution, not contradiction. Atomic-fact decomposition feeds the ledger deterministically (markdown structure plus a sentence splitter with an abbreviation guard - no model calls), the actor-framed quantity family captures `I spent 120 USD` shapes, and aggregation sums only exact `(entity, action, unit)` tuples so nearby numbers never pollute a total. The same ledger powers two guards: merges refuse to collapse claims about disjoint people/orgs, and synthesized notes asserting entities their cited sources never mention are flagged as contaminated. Two agents independently writing claims about one entity within 14 days surface push-mode through the trigger queue.

**The self-improving dream.** Apply-evidence events now optionally carry a downstream outcome (`success | failure | unknown`); a rule whose applied events keep co-occurring with failures looks confirmed while actively hurting, so the dream refresh stages an `outcome_regressions` finding with a deterministic confidence penalty - staged for the operator, never silently retired. Failed approaches persist as markdown dead-ends (`Brain/dead-ends/`) that FTS indexes like any note, so recall surfaces "avoid X" beside "prefer Y". Inbox signals rank by surprisal - mean embedding distance to their nearest indexed neighbours, computed over the existing sqlite-vec index with zero provider calls - so review attention lands on genuinely new signals first. The weekly synthesis nominates the single most-developable note of the window, and the foresight fold projects forward for the first time: recurrence cadences yield next-due dates, recent open commitments and questions surface with sources, and an empty vault folds to an empty envelope.

## Write-time integrity and governance (since v0.44.0)

Until now almost nothing about a write into the Brain was declared: any frontmatter field could be hand-edited including the join keys the index depends on, labels were free-form strings that fragment, typed relations connected any two page types, credentials could only be redacted out of memory but never safely used, and the heavy dream/reindex pass could land on top of a live interactive recall. The Write-Time Integrity & Governance Suite makes the schema pack the single declarative ontology and enforces each contract at its existing seam - no new framework layer.

**The ontology lives in the schema pack.** Four additive fields - `labels` (controlled-vocabulary dimensions with fixed enum values), `link_constraints` (allowed `source->target` page-type pairs per link type), `attributes` (per-type fields with natural-language descriptions), and `frontmatter_tiers` (per-kind field tier overrides) - parse, render, and mutate through the same audited machinery the schema pack always had. A vault that declares none of them behaves bit-identically.

**Enforcement at the seam, fail-closed with guidance.** Label assignment rejects an unknown dimension or value WITH the declared vocabulary in the error; attribute validation lists the declared fields with their descriptions, so the error message teaches the domain language instead of just refusing. Link constraints enforce at index materialization: each page's declared `type` is persisted, a post-pass recomputes every typed edge's blocked flag from the current pack on every run - a violating edge falls back to an untyped link instead of feeding typed-relation recall, schema lint lists each violation, and removing the constraint restores the edges without touching any file.

**The tier guard never fights the editor.** Four tiers (identity / system / business / user) map onto the fields framework writers actually emit; the preference files' `_`-prefix convention becomes an explicit system-tier rule. Framework rewrites merge through the tier model - a field a human added by hand survives, and a changed identity join key throws instead of being silently re-accepted - while hand-edits in Obsidian or Vim are never write-denied: the index pass snapshots identity fields, stages a drift finding the snapshot never absorbs, and the operator resolves it through `tiers check | restore | accept`. The doctor warns with the open count.

**Custody, not just redaction.** Secrets live as per-value AES-256-GCM ciphertext beside a 0600 keyfile in the vault-local state dir (`.open-second-brain/secrets/`), never returned by any surface. That directory carries a `.gitignore` so a vault that is a git repository never commits it; Syncthing does not read `.gitignore`, so a vault inside a Syncthing folder needs `/<path-to-vault>/.open-second-brain/secrets` in the folder's root `.stignore` - `o2b brain doctor` (`secrets-sync-exposed`) and `secret set` warn with the exact line when it is missing, and never edit `.stignore` themselves. An agent uses a credential by running an allowlisted command with the value injected into the subprocess env; captured output comes back with the value scrubbed as a known literal, the material enters only via the operator's stdin, and every operation lands a no-values audit record under `Brain/log/secret-custody/`. The allowed commands, the variable and the stored value count on a machine where they were set or confirmed: `o2b brain secret confirm <name>` is the owner's call, its record stays in the state folder of the machine, and a machine that began with the brain store and never took state over from a vault needs none. Whatever changes one of the three elsewhere asks again. An import confirms its entries only as the owner's call too. A variable that steers a shell, a loader or a runtime is refused, and the tool runs commands at local reach only. The threat model is stated honestly: this protects against context leakage, git exposure, and casual reads - sync exposure only once the syncer's own ignore list covers the directory - and not against root.

**The keyfile can be wrapped under a passphrase.** `o2b brain secret unlock` verifies a passphrase (read from stdin or `--passphrase-from-env`, never argv) and - on a store whose keyfile is still raw - wraps the 32-byte key into a versioned scrypt envelope at the same path, then holds the unwrapped key in memory for that one process only; `lock` overwrites and drops it. There is no daemon: every other CLI invocation and the MCP server stay locked, and a key-bearing operation over a locked store refuses with a named error whose remedy is the unlock command (the refusal's prose carries no paths - the structured field does, for the surfaces allowed to name them). Every unlock and lock lands a no-values custody record. A credential reference, `$secret:NAME`, resolves store-first with environment fallback at the use sites that already name it (the exec allowlist, the embedding and rerank keys, the decision-model key, the Telegram capture token, the research keys); a locked store surfaces the named refusal rather than silently answering from the environment. `secret export` writes every entry as one passphrase-encrypted bundle to an operator-named file - the values re-encrypted under a key the passphrase derives, the names, env-var mappings and allowlists traveling in the clear past the shared egress redactor - and `secret import` decrypts and validates every entry (names, env-var mappings, allow patterns, all under the store's own rules) before writing anything. The honesty clause is the same for the keyfile envelope and for bundles: the passphrase is never persisted, logged or audited, and a lost one is unrecoverable - every stored value and every exported bundle stays unreadable forever, and nothing recovers them.

**Heavy work waits its turn.** The maintenance lane runs dream and reindex behind five gates: a tz-aware local-time window, a busy gate over recent recall telemetry, an optional host-pressure gate, and - since v1.85.0, when a storage cap is configured - a capacity gate that skips a vault past its `storage.pause_percent` line (since v1.86.0; the line defaults to the warn band, and interactive ingest keeps working until the critical tier refuses it outright) or measuring at its critical tier, before the failure-streak limit refuses a task that keeps failing; under them all sits an expiring SQLite lease in its own database so holding it never contends with the search index writer lock. Force bypasses the soft gates but never the lease, tasks run stale-first, and every attempt - including each gate refusal - lands in a bounded journal, because a lane you cannot audit is a lane you cannot trust.

## Link and recall intelligence (since v0.45.0)

A second brain's value compounds through connections, but until now the graph only knew edges someone wrote by hand, and recall quality was an unmeasured feeling. The Link & Recall Intelligence Suite makes the graph self-organizing and the recall measurable - deterministically, with every output reviewable before it touches a note.

**Aliases resolve where edges materialize.** Obsidian vaults lean on frontmatter `aliases:` for shorthand, but the search index resolved wikilink targets by exact path only - `[[PA]]` to a note titled "Project Alpha" stayed an unresolved string. The indexer now extracts every note's aliases into the index (schema v7) and a shadowing-safe post-pass materializes the target id: exact paths always win, a real document basename is never shadowed by someone else's alias, and collisions resolve deterministically. Traversal, backlinks, and link constraints all see the edge from then on.

**Bridges surface the connections nobody wrote.** Traversal follows existing edges; unlinked-mentions catches textual name-drops. The third kind of latent structure - two notes that are embedding-near but never name each other - is found by an orphan-first pass over the vec index: weakly connected notes get scanned before well-wired hubs, chunk KNN similarity aggregates to document level, and pairs that already share an edge stay out. The output is a PROPOSAL artifact (`Brain/proposals/bridges.md`), regenerated per run; nothing touches a user note until someone runs `accept`, which writes exactly one `related:` wikilink, idempotently, under the schema pack's link constraints. Dismissals persist so re-runs stay quiet.

**Communities become visible structure.** Deterministic label propagation (sorted sweeps, lowest-label tie-break, a hard iteration cap so bipartite stars cannot oscillate forever) discovers graph-wide communities; each one of four or more notes materializes a derived digest under `Brain/clusters/` - members by internal degree, shared entities, link density. No LLM prose: synthesis belongs to the reading agent, the digest is a projection. Stale generated notes are removed on the next run; a hand-written file in the same directory is never touched.

**Recall quality gets a number.** A fixed query/expected-result dataset scores the live hybrid pipeline - hit@k and MRR per query and aggregate. The repository pins thresholds over a committed fixture vault with the deterministic local embedding provider, so a ranking regression fails CI instead of shipping silently; the same runner scores any operator vault on demand. And that number becomes an objective function: the self-tuner grid-evaluates a BOUNDED parameter space (keyword pool multiplier, traversal depth, learned weights, expansion) against it and persists the winner with every evaluated score and the dataset hash. Search applies the tuned point only under an explicit opt-in flag, re-validates it against the grid bounds on every read, and deleting the file restores defaults - the same replayable-fold philosophy as learned weights.

**Expansion without a model.** A bare query can become a structured lex/vec/hyde document locally: stopword-stripped lex terms (the FTS lane is implicit AND, so one stopword absent from the target note kills the match), an entity-context line anchored to the vault's own registry, one template hyde passage for embedding retrieval. Opt-in per call, never silently active, so cached queries and benchmark runs stay comparable.

**Every pass reports to one place.** Each feature appends one run-level record to `Brain/metrics/<surface>.jsonl` (`o2b.metrics.v1` envelope) - the stable contract a dashboard reads without importing internals, documented in `docs/metrics.md`.

## Stability and trust (since v1.0.0)

The first major release froze the public contracts - the advertised
MCP tool surface, the CLI verb tree, configuration keys, the search
schema ladder, and every on-disk schema string - under
`docs/stability.md`, and spent its one breaking change on deleting the
18 hidden alias tools from the token-diet era. A stale client that
calls a removed name gets a tombstone naming the exact replacement,
and `brain_doctor` flags vault-side text that still references one.

Three hardening layers ship alongside the freeze. A cooperative
safeguard gives every long pass (dream, reindex, bridge discovery,
communities, the maintenance lane) a deadline checked at natural
iteration boundaries: Bun runs SQLite synchronously, so the honest
contract is to abort BETWEEN atomic writes rather than pretend an
async cancellation. The staged dream pipeline turns the
self-improvement loop inspectable before anything lands: `stage`
persists the dry-run plan as a discardable bundle, `validate`
recomputes it and reports drift, `apply` re-validates with the clock
it runs with and then executes the one and only promotion engine -
determinism guarantees the live run performs exactly the reviewed
plan. And the reporting surfaces become self-comparing: with
snapshots enabled, each digest / daily / weekly run persists a
machine-diffable JSON snapshot and reports a deterministic "since
last run" delta keyed on stable identities, never on array order.
Presentation grows timezone awareness on the same principle the rest
of the system follows - storage stays canonical UTC, conversion
happens at the boundary, and an unconfigured vault renders
byte-identically.

## Checked quotes and capture scope (since v1.67.0)

A distillation page presents itself as a faithful record of its source, so
two things it asserts are now checked or recorded rather than assumed.

**Quotes are verified at write time.** When an agent submits claims to
`brain_distill_source` or `o2b brain distill`, every span between
quotation marks is compared with the block the claim cites, or with the
whole source when it cites none. The comparison is deterministic and
language-neutral: quotation marks are recognised by their Unicode property,
paired by position, and both sides are normalised the same way for the
comparison only. A span that does not verify loses its quotation marks and
is named in the result, so the page never shows an unverified quote; a
caller that prefers a refusal passes `strict_quotes` and gets the
registered error code `quote_unverified` with nothing written. The bytes
checked are the bytes hashed into `source_hash`, read once.

**Every page says how much of its source the vault holds.** The capture
scope has three values:

- `full-local`: the source is a file this vault holds;
- `bounded-local`: the source has no local bytes, but the page stores a
  verbatim excerpt the writer read, with its digest (`excerpt_hash`);
- `url-only`: the page rests on a locator only - a URL, or a path with no
  file behind it.

The scope is stamped at write time on distillation, ingest summary and
research report pages (`capture_scope`, or `capture_scopes` per source on a
report), and only when it is not `full-local`, so pages over local sources
stay byte-identical. An absent stamp means "full-local, or written before
this release", and readers re-derive rather than assume: the default-on
`capture-scope` hygiene detector re-classifies each cited source from its
identity at scan time, without reading its bytes. A retrievable page of
active knowledge - a distillation, an ingest summary, a research report or
a canonical entity - whose every cited source is currently `url-only` gets
a `warning` finding with `proposed_action: review`. A local source that
was deleted therefore surfaces as `url-only`, a `bounded-local` page counts
as backed only while its excerpt still matches its digest, and quarantined
pages are skipped: they already carry the `untrusted_source` marker, which
names the same condition (and which the retrieval trust gate excludes
under `search_trust_gate_mode: enforce` or the legacy
`search_trust_gate_enabled: true`; `shadow` only measures).

## What a page says about its source

A summary or a distillation stands in for a document, so Open Second Brain says
where the two part. Five things do that, none of them with a model.

- **One document, one page.** The path of a file in the vault is evened out
  before it names a page, so every way to write it leads to the same summary
  and the same distillation. A write session cannot add a second summary page,
  and forgetting the document finds what was written under any spelling.
- **When it was written.** An agent may give the date of the source
  (`event_time`). The page keeps it beside the day it was taken in, so a search
  over that month finds an article of an earlier year.
- **Read in full.** An agent may say how many lines it read (`lines_read`).
  Fewer than the file has, and nothing is stored; the next batch plan still
  offers a file that is new or has changed.
- **What was left out.** For a source with marked blocks a distillation answers
  which share of them its claims cite, and names the blocks that no claim
  cites.
- **What changed since.** The page keeps the digest of the file it was written
  from. The hygiene scan names pages whose source has changed or is gone, two
  pages of one source, and how many pages carry no digest yet.

The checks only report or refuse. None rewrites a page, merges two, or marks a
claim as wrong. See "Source ingest" in `docs/mcp.md`.

## Non-Markdown sources (since v1.69.0)

Ingest used to be text only: a file that was not Markdown or plain text
was counted per extension and set aside. One format registry now maps a
file's extension to a format and each format to an extractor. Markdown
and the lightweight markups are read as they are; CSV, TSV and HTML are
extracted; PDF, the Office formats, EPUB, RTF and images are named but
not extracted, so the ingest plan lists each such file with reason
`format-not-extractable` and its format, the hook a caller that runs
its own converter or OCR routes on. Open Second Brain adds no parser
dependency and runs no external program for this.

The calling agent still writes the summary of a source. What the kernel
adds is structure it can derive without judgement, written onto the
summary page, because the summary page is what search indexes: the
source file itself is not a Markdown page. `brain_ingest_source` does
this by format, for a file in the vault, in the trusted lane, after
the same reach check every reader applies, and reads the bytes once to
derive the section and its `source_content_hash`.

For HTML, a linear scanner (no regular expression over unbounded input)
reduces the page to text: comments, scripts, styles and embedded SVG or
MathML are dropped, entities are decoded, a `<private>` region becomes
its placeholder and no attribute value is ever kept. The headings become
parts, each with its level, its trail of ancestor headings and its line
span in the extracted text. Only the parts reach the page, under
`## Parts` inside one fenced block, so a heading that holds `[[...]]` or
`#word` adds no link and no tag while full-text search still finds it.
Each heading and the title are redacted (`key=value` credentials and URL
userinfo) before they are capped, over their first 4,096 code units (a
longer one ends in `…`), and in the parts list a backslash is written
as `\\` and a `|` as `\|`, so a heading cannot forge a line span.
The text itself stays out of the page; `o2b brain extract --json`
returns it.

For CSV and TSV, the first record is the header. Quoted fields follow
RFC 4180 leniently, a semicolon export is recognised from its first
record (at least two fields on semicolons and more than on commas, so a
header such as `name;"price, eur";qty` reads as three columns), and an
unterminated quote is refused by name with the record number. A leading
frontmatter block in the source is skipped for HTML and tables alike, so
it is never read as data. The rows are rendered as fenced plain text,
not a Markdown table, in groups that each repeat the header and stay
under one search chunk, so every chunk of the page carries the column
names and a `Table > Rows a-b` heading path. Rows, columns, cell length
and section size are capped, and every cut is named; only the first
4,096 code units of a cell are read for redaction, and a longer cell
counts as cut. A `<private>` region is hidden before the records are
split, so a region spanning records hides every row between its tags. A column whose header names a
credential has its values replaced, and every other cell goes through
the output redactor. Inside a cell a backslash, `|`, a backtick, a line
feed, a carriage return and a tab are escaped (`\\`, `\|`, ``\` ``,
`\n`, `\r`, `\t`), and every other control character (C0, DEL and C1)
is written as `\u{XXXX}` with its code point in four uppercase
hexadecimal digits, so no row
line can open or close a fence and no escape sequence reaches a
terminal. One limit of the chunk alignment remains, and it loses no
content: a single row longer than one group's token budget forms a
group of its own and can still be split across search chunks.

In a table that lists settings, a row whose name cell names a credential
has its value replaced. Such a table has a column headed as a value, or
exactly two columns, the first of them the name; two columns whose
second heading says that it holds something else, such as `note` or
`type`, are no such table. The archived copy of the source has the same
cells replaced, and the columns headed by a credential name. A column of
counts (`tokens`) and a short value under a name that only ends in `key`
stay readable there. So does a value in a list of settings that reads as a
switch, as empty or as a decimal number, whatever its name says; a column
headed by a credential name is replaced whole.

One-time codes and login links are taken out of the summary, the derived
section and the archived copy of every ingested source, whatever its
format. They are recognised by patterns, from the words around a code and
the form of a link, so one in a form the patterns do not know stays. The
address a source is known by stays on the page as it was given.

The redactor does not catch everything in a cell. It replaces whole
columns under a credential-named header, `key=value` and `key: value`
pairs, JSON entries, Bearer tokens, JWTs, login cookies (a `Cookie:` or
`Set-Cookie:` header, curl's `-b` and `--cookie`), the keys of password
share links, private regions and URL userinfo. It does not redact a bare vendor token (an access key with a
vendor prefix and nothing naming it), a base64 or other high-entropy
blob, a PEM block inside a quoted multi-line cell, a credential-like
value that neither its header nor its row names, or the value of a named
setting in a table that is read as no list of settings: one with a column
for each environment (`setting,dev,prod`), or with a second heading such as
`note`. Bare tokens are
left on purpose, because a token pass would also erase order ids, SKUs
and hashes. Such a value reaches the summary page, full-text search and
the embeddings, as it already sits in the source file in the vault.

A summary page that carries a derived section is at most as visible as
its source: it takes on the source's own `visibility` tokens, so a reader
that cannot read the source cannot read what was derived from it. When
the page already had a `visibility`, it gets the audience both the
operator and the source allow; when they share none, the page is
withheld below local reach.

A Markdown or text source gets no derived section: its page holds the
summary with its provenance and links, and nothing copied from the source.

## Brain store dual writes (phase 1 trial)

For setting up the store on one or more machines, syncing its partitions,
the human view, moving an existing install out of the vault and the threat
model, see the [brain store guide](brain-store.md). This section describes
the phase 1 dual-write trial.

Open Second Brain is moving its machine data out of the vault into the brain
store: an append-only folder outside the vault whose format is documented in
`FORMAT.md` inside the store (source: `src/core/store/FORMAT.md`). In this
phase the store is a trial. Nothing reads from it yet, and the vault tree
under `Brain/` stays the source of truth.

The store is created once, by an explicit command, on the first machine:

```
o2b store init                      # both partitions
o2b store init --partitions shared  # a machine that must not hold private records
```

It writes one store id into every partition it creates, and the format
document into the root and each partition. Every other machine receives the
partitions through sync; sync each partition folder as its own sync folder,
never the store root. A second run refuses an existing store. A run that
finds some requested partitions already present (a first run that stopped
half way, or a machine adding `private` later) adds the missing ones with
the same store id. A partition folder that holds store files but no
`store.json` is refused by name rather than given a new id.

`o2b store path` prints where the store is on this machine: the store root,
each partition and whether this machine holds it, the device-local state
directory, and the folder the human view is rendered into (`none` when
`view_target` is not set), each with the setting that put it there (`env`,
`config` or `default`) and whether it exists. It creates nothing, so it also answers
before `o2b store init` has run. `second_brain_status` carries the same
answer in its `store` block, so an agent never has to know a path by heart.

The `store_dual_write` setting turns the trial on. It is off by default.
Set `store_dual_write: true` in the machine config, or set the environment
variable `OPEN_SECOND_BRAIN_STORE_DUAL_WRITE=1`, which wins over the config.
While it is on, the existing writers also append the same data to the store:

| Legacy write                                                 | Store record                                               |
| ------------------------------------------------------------ | ---------------------------------------------------------- |
| A signal (feedback, inline and extracted signals)            | `signal` in `events`                                       |
| A Brain log event (notes, apply-evidence, every other event) | `log-event` in `log`                                       |
| A preference write, retire or pin                            | `preference-set` in `events`                               |
| Apply-evidence                                               | `preference-evidence` in `events`, besides its log event   |
| A row of a per-device ledger                                 | `ledger-row` in `ledgers/<name>`                           |

Preference and pinned records carry who decided them. An operator running
`o2b` decides as `human`; an agent calling a tool, a bulk import and the
dream pass decide as `agent` (dream is automatic even when an operator
starts it); a decision-model verdict is `model`. No legacy writer acts on a
decision-model verdict yet, so `model` appears only when a caller passes it.
Records of a page whose frontmatter reserves it as private go to the store's
`private` partition. The rule is the one search and remote reads use: a
`visibility` that includes `private`, or an informal marker such as
`access: private`, `confidentiality: secret` or `sensitivity: confidential`.
A key that is nearly `visibility` closes nothing, so creating or updating a note
with one is refused, in a write session too, and the page lint names a page that
has one, such as an imported page, which is not refused
([the rule](cli-reference.md#a-misspelled-visibility-key)).
A page that exists but cannot be read counts as private. The apply-evidence
log event, the audit rows and the edit-history rows about a private
preference follow it into `private`.

Truth-claim ledger rows go to `private` when this machine holds that
partition and to `shared` when it does not, since a claim can be about a note
of any visibility. Audit rows follow the same rule: the preference audit
trail and every reliability audit trail (hygiene, secret custody, hook audit,
watchdog and the others under `Brain/log/`) go to `private` when this machine
holds it and to `shared` when it does not. An audit row about a private
preference goes to `private` only; a machine without that partition refuses
it and counts a failed dual write, the legacy row is kept.

Rules of the trial:

- With the setting off, nothing is written to the store and the legacy
  files are byte-identical to what they were before the store existed.
- A store failure never fails the legacy write. The first failure in a
  process prints one warning; every failure is counted in
  `dual-write.json` in the device-local state directory
  (`${XDG_STATE_HOME:-~/.local/state}/open-second-brain/stores/` on Linux and
  macOS, `%LOCALAPPDATA%\open-second-brain\stores\` on Windows).
- Dual writes never create the store. With no store at the root they are
  skipped, counted and warned about once; doctor says to run
  `o2b store init`.
- The store needs a real device id. With `O2B_DEVICE_ID` set to the empty
  string, or when the device id cannot be resolved (for example an
  unreadable or unwritable machine config), the dual writes are skipped,
  counted and warned about once. A missing `device_id` is generated and
  saved to the machine config on first use, as for the sharded logs.
- The store root comes from `OPEN_SECOND_BRAIN_STORE_ROOT`, then the
  `store_root` config key, then a per-user default
  (`${XDG_DATA_HOME:-~/.local/share}/open-second-brain/store`). A root inside
  the vault is refused.
- A machine that holds only the `shared` partition refuses private records;
  that counts as a failure, and the legacy write is kept.

`o2b brain doctor` has a store section. It stays silent while the store is
not in use (the setting is off and no store root is configured). When the
store is in use it reports failed or skipped dual writes, a store that has
not been created yet, a store root it cannot use, state digests that
disagree between machines over the same records, devices that stopped
publishing digests, record ids that arrived with different content, and
records whose clock is more than one day ahead of now (per device, with the
newest stamp). Such records are still folded, and they win ties on the
later clock, so the fix is the clock of the named device.

Search and `brain_changes` catch the index up with the store before they
read. To keep a burst of reads cheap, one process looks at the store at most
once per second; a record another machine adds inside that window is found
by the next read after it. The environment variable
`OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS` sets the window in whole
milliseconds (`0` looks on every read); any other value keeps the default.

Writers that edit preference files directly rather than through the
preference writer (for example protection marks, expiration dates, the Claude memory
import and batch writes) are not covered in this phase.

## Safety properties

These are invariants of the system, not configuration to enable.

- **Filesystem-first.** The brain store is a folder of append-only
  files with a documented format (`FORMAT.md` at the root of every
  store); a legacy `Brain/` tree is Markdown with YAML frontmatter.
  Either can be copied as a backup, and `o2b brain bank-export` writes a
  one-file bundle.
- **Deterministic.** The dream pass is a pure function of (signals,
  preferences, retired, log, configuration, the window's time and the
  recorded answers of the dream work queue). Given identical inputs and
  a fixed `--now`, two runs produce byte-identical output.
- **Idempotent.** Re-running dream without new input or expired
  timestamps is a no-op. Safe to schedule at any frequency.
- **Atomic per-file writes.** Every mutation goes through
  write-temp + rename; an interrupted run never leaves partial files.
- **Audit-traceable.** Every state change emits a typed event in
  `Brain/log/<day>.md` plus a structured `<day>.jsonl` sidecar
  (machine readers prefer the JSONL and fall back to parsing the
  markdown for historical days). The log is append-only; the dream
  log entry for a run records exactly which preferences moved and why.
- **Reversible.** Pre-run snapshots plus
  `o2b brain rollback <run-id>` let you undo any single dream pass.
- **Path-safe.** Every writer routes through a vault-boundary check;
  `Brain/` operations cannot escape the configured vault root.
- **Local MCP transport.** `o2b mcp` is a stdio subprocess of the
  client by default. The optional `--transport http` binds `127.0.0.1`,
  checks `Host` and `Origin` on every request against DNS rebinding,
  and refuses a non-loopback `--host` without `--api-key` (or
  `OPEN_SECOND_BRAIN_MCP_API_KEY`). Shutdown drains in-flight calls,
  see [mcp.md](mcp.md#shutdown-and-draining-since-v1500). With
  `--read-only` it refuses every call that writes, see
  [mcp.md](mcp.md#a-server-that-only-reads).
- **Guarded injected context.** Automatically surfaced Brain context
  passes a prompt-injection guard. With `guardrails.untrusted_source_delimiting`
  enabled in `_brain.yaml`, the context pack (`brain_context_pack`) wraps
  untrusted spans in a provenance-carrying delimiter instead of filtering
  them by a word list. The pre-compress pack (`brain_pre_compress_pack`)
  does not apply the delimiter yet and uses the guard only.
- **No fixed rule in place of a model.** Counting, thresholds and moves
  are deterministic. A question that needs judgment, and text that needs
  wording, wait in the dream work queue until the decision model or the
  dream agent answers; the answer is recorded with the agent and model
  that gave it, and model-written text is a draft that can be held for
  review (`dream.apply_drafts`). See [`dream.md`](dream.md).

## Sample lifecycle of one preference

A worked example spanning a hundred days of vault activity:

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Agent
    participant Brain
    participant Dream as dream pass

    User->>Agent: day 0 — "don't use internal abbreviations"
    Agent->>Brain: brain_feedback (neg, topic)
    Brain-->>Brain: sig #1 in inbox/

    User->>Agent: day 1 — same complaint
    Agent->>Brain: brain_feedback
    Brain-->>Brain: sig #2

    User->>Agent: day 3 — third complaint
    Agent->>Brain: brain_feedback
    Brain-->>Brain: sig #3 (threshold met)

    Note over Dream: day 3 dream pass
    Dream->>Brain: create pref-X status: unconfirmed<br/>(trial: 14 days)
    Dream->>Brain: move sig #1..3 → processed/

    Agent->>Agent: day 5 — produces public blog post
    Agent->>Brain: brain_apply_evidence applied

    Note over Dream: day 5 dream pass
    Dream->>Brain: pref-X status: confirmed,<br/>applied_count=1, confidence=low

    Agent->>Brain: days 6..30 — nine more applied evidences

    Note over Dream: day 30 dream pass
    Dream->>Brain: pref-X applied_count=10,<br/>confidence=high

    Note over Dream: days 31..120 — silence on this topic

    Note over Dream: day 120 dream pass (90 days past last evidence)
    Dream->>Brain: move pref-X → retired/<br/>reason: stale-no-evidence
```

At day 120 the rule has retired itself. The retired note keeps the
full origin (the three signals, the confirmation timestamp, the
ten evidence applications) so its history is auditable forever; only
the active-rule attention budget is freed.

## How a new vault gets bootstrapped

On a fresh machine, `o2b setup` (or `o2b init`) creates the brain store,
binds the vault to it when one is named, makes this machine the view
writer, and makes this installation the dream owner when its agent name is
known:

```mermaid
flowchart LR
    User[operator] --> Setup([o2b setup or o2b init])
    Setup --> Store["Create the brain store<br/>shared + private partitions"]
    Setup --> Bind["Bind the vault to the store<br/>when one is named"]
    Setup --> Roles["View writer and dream owner<br/>for this installation"]
```

`o2b brain init` creates the legacy `Brain/` tree only on a machine that
has not switched to the store; on a switched machine it writes the store
and refuses `--primary-agent`. Where the vault has no `Brain/` folder and its
store holds records or is used by another machine, it creates nothing and names
`o2b init --vault`, which connects the machine to the store. On such a legacy tree, `Brain/_brain.yaml` defaults are sensible for most uses; tune them in
place when real usage reveals different timing. `Brain/_BRAIN.md` is
the per-vault contract for agents — agents read it at the top of any
session that interacts with this vault, and `o2b brain init --force`
re-renders it from the current template.

## Where to go next

- **`docs/dream.md`** — the dream owner, how dream starts by itself,
  the work queue, the dream agent, drafts and catch-up after missed days.
- **`docs/brain-store.md`** — the store, syncing it between machines,
  the human view and the migration of a legacy tree.
- **`docs/features.md`** — what Open Second Brain can do, with links to
  each reference.
- **`docs/observability.md`** — the observability contract: every
  log and continuity event kind, the always-on vs opt-in matrix,
  correlation IDs, payload safety, fail-open rules, and the
  `o2b.continuity.v1` schema version with its evolution rule.
- **`docs/architecture.md`** — layered system architecture beyond
  Brain (vault model, runtime adapters, configuration model).
- **`docs/plans/2026-05-15-brain-observing-memory.md`** — the Brain
  design document, including the full file-format specs and test
  strategy.
- **`docs/plans/2026-05-15-brain-roadmap.md`** — trigger-based roadmap
  of future capabilities (`BRAIN-FUT-NNN` entries).
- **`docs/plans/2026-05-16-brain-search-design.md`** and
  **`docs/plans/2026-05-16-brain-search-impl.md`** — design and
  implementation plan for the v0.10.0 full-text search layer.
- **`docs/mcp.md`** — protocol, schemas, lifecycle, and resource
  surface of the MCP server.
- **`Brain/_BRAIN.md`** (in any initialised vault) — the operating
  manual for agents working with that specific vault.
