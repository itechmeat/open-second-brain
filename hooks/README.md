# Open Second Brain — runtime hooks

Plugin-bundled lifecycle hooks for Claude Code and Codex. The hooks
make sure every turn that produces a durable artifact records the
corresponding event in `Brain/log/<date>.md` (and its JSONL sidecar).
`Brain/log/` is the single agent-facing log surface; `Daily/` remains
as the human-CLI surface — populated by `o2b append-event` from
cron-jobs and shell scripts, not by agents.

Hermes and OpenClaw deliberately do **not** load these hooks. Hermes
already injects an identity / writer-tool reminder via its
`pre_llm_call` plugin shim, so the same nudge arrives through a
different channel without duplicating subsystems. OpenClaw's native
JS plugin format predates these hooks. If either runtime grows a
Claude-style hook schema later, point its config at `hooks/hooks.json`
and the same scripts will work — they only depend on the documented
hook payload shape, not on the runtime.

## What the hooks do

| Event              | Matcher                               | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SessionStart`     | `startup\|resume\|clear\|compact`     | Injects the budgeted `Brain/active.md` body (default 8,000 chars, `active.inject_budget_chars` in `_brain.yaml`) and records a non-blocking `session-lifecycle` observation. The `compact` matcher is the post-compaction re-injection path. Since v1.95.0 the `session_inject` context receipt this lane emits carries the payload's real session id as its `session_id` member (absent when the host sent none), the join key the receipt's `reply_presence` read joins on. Since 2.3.1 a session whose own hook code is not the version installed for the payload's `cwd` (the `installed-version` verdict, from the host's install record in a plugin cache) gets one line first, before the vault is resolved, at every source, alone with no vault and reserved against the host ceiling: `Open Second Brain <X> is installed, this session runs <Y>: restart the session to run <X>. A reconnect of the servers or a resume in the same host process keeps <Y>.` (`hooks/lib/outdated-session.ts`). A hook that runs through the launcher runs the installed version and prints nothing; a record that cannot be read gives no line. When the hook's code is current but the session's MCP server is a shared process of an older version that handed over at an update (`OPEN_SECOND_BRAIN_SHARED_SERVER=on`), the session is told once instead: `Open Second Brain <X> is installed, and this session's MCP server still runs <Y> in a shared process that handed over after the update: restart the session to run <X>.` (`src/core/serving/shared/handed-over.ts`). |
| `SessionStart`     | `startup\|resume\|clear\|compact`     | Opt-in (`log_catchup_enabled` in the machine-local `config.yaml` - NOT `_brain.yaml`; the gate reads the main config, like every default-OFF boolean - or `OPEN_SECOND_BRAIN_LOG_CATCHUP_ENABLED`, default off): `log-catchup` hands the agent the `Brain/log` lines OTHER agents appended since its identity's last look on this device - newest 50 as one fenced `additionalContext` block, a count of older ones, every line attributed to the agent that wrote it. "Me" resolves the config-resolved agent name, else the device id; self-authored lines are filtered. A first run has no cursor to read since: its scan is bounded to five dates behind the newest real date in the log (`LOG_CATCHUP_FIRST_RUN_WINDOW_DATES`) — older days are counted, never parsed (on a store-only machine the store's records are read once and the older days skipped), and reported once as `N older day(s) not scanned` (as a header-only block when nothing foreign surfaced), emitted only when that run's cursor write parks below, so the report never repeats against an unreadable window. The cursor is one un-synced `(date, shardId, line)` watermark with per-shard high-water marks per reading identity, under `.open-second-brain/log-catchup.<identity>-<digest>.cursor.json` in the machine state (the vault on an unswitched machine, the device-local state once store-only or with no vault) (the identity sanitized into the file name, `<digest>` 8 hex of the raw name so colliding identities never share a file; overwrite-only, symlink-guarded, fail-soft). It is rewritten on every run that actually scanned the log - silent runs included, so an idle vault does not rescan history at each start - keeping a three-date window of marks. The lane is a pure read - `Brain/log` is byte-identical after every run and stays distinct from the session-capture lifecycle event - and exits 0 on every path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SessionStart`     | `startup\|resume\|clear\|compact`     | At most once an hour, starts one render pass of the brain store's human view as a detached process and returns without rendering (`view-render.ts`); the pass writes on the view writer device only, and a machine without a store or a device id starts none. `OPEN_SECOND_BRAIN_VIEW_WORKER=off` starts none. Prints nothing; a failed, refused, busy or deferred page is one line in the device-local hook audit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SessionStart`     | `startup\|resume\|clear`              | On by default (`project_resume_enabled` in the machine config turns it off): says where the project of the folder stands in a block of its own of at most 1200 characters (`session-resume.ts`): project and branch, the newest handoff or digest with what has changed in the checkout since, or the last notes of a session that left neither, and the newest commits. With `write_approval.report_settled` on, it also says what became of the writes this agent staged for review, on a resumed session too. A session after a compaction, a child session and an automated run get nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `UserPromptSubmit` | `*`                                   | Captures explicit `@o2b feedback ...` markers from the submitted prompt immediately through the signal/dedup boundary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `UserPromptSubmit` | `*`                                   | Opt-in (`reground_parts_enabled`, default off): `reground-deliver` hands out the next queued part of an oversized SessionStart payload as `additionalContext`. A prompt carries a part rather than cancelling the queue, because after a manual `/compact` the next event is usually a prompt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `UserPromptSubmit` | `*`                                   | Opt-in (`counterparty_brief_enabled` in the machine-local `config.yaml`, or `OPEN_SECOND_BRAIN_COUNTERPARTY_BRIEF_ENABLED`, default off): `counterparty-brief` injects a dated brief of shareable facts about the counterparty the prompt names - at most three items, drawn from open pledges (`Brain/pledges/`) first (due-sorted) and then preference pages (most recent first among the pages the read cap covered; an item without a date renders `undated`), each with its source page. HARD REQUIREMENT: the flag alone does nothing without a non-empty `counterparty_brief_triggers` list in the same machine-local config (comma-separated tokens in the operator's language; an empty or malformed list stays inert, and nothing ships a built-in word list). The brief fires only when the prompt carries at least one trigger token AND names exactly one canonical-scope entity (zero or several matches abstain). Shareable-only: a page whose `visibility:` carries the reserved `private` token never surfaces, even though the hook runs locally, because a hook-injected block leaves the machine; an item drawn from a pledge and its cited source inherits the strictest visibility of the two. At most once per session via the injection ledger (a failed record costs one repeat, never a lost brief); a payload without a real session id neither emits nor records. Every path exits 0 under the shared process ceiling; one audit line per decision (the decision, its reason, the matched entity id and bounded counts - never the prompt text or the brief content) lands in the local hook-audit trail.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `UserPromptSubmit` | `*`                                   | `pulse-reply`, no flag: for each prompt line that starts with `=` and a pulse board item token (`=o2b4 use the second option`, or the number of an item raised by 2.2.0, `=12`; at most five, lines inside fenced code blocks and lines starting with `>` skipped), injects one fenced line naming what the token names: an item of the session's own project (its kind, state and summary, and that the line is the owner's reply to act on, record with `brain_pulse` and close; an item of a 2.2.0 group no write has adopted yet counts as the own project of the folder 2.2.0 named the group after), an item of another project (named, left alone), no item, or the items a spelling names when it names several (at most five, each with its current token, project, summary and raise time, a displaced one with the mark "number is changing", never with a device id). The lines share the host's output budget: each keeps its own closing instruction, a line that does not fit its share lists fewer candidates or a shorter summary, and a cut the last guard still makes ends with its notice. It resolves the spellings from the index of spellings beside the snapshot only while the index carries the snapshot's generation stamp, and otherwise from the snapshot's own items. It refreshes the board's device-local snapshot on every prompt (a cheap check of the board's shards; a refresh lock budget of 250 ms), so a change that arrived by sync is noticed with no daemon, and a board stream that cannot be read whole is answered from the snapshot on disk. It appends no record. No store, or a machine not on it: nothing. Any other failure: nothing printed, one line in the device-local hook audit. Before the board's lines, on a machine with a vault or a store, it gives an outdated session the same line as the session start once per session and installed version, through the injection ledger (`o2b.outdated_session.noticed`: the installed version told, the install record's file time and size and the time of the look, so the record is parsed again when it changed, and, while the session was found current, at most a minute after the last look, since a folder the host replaced in place changes no record); a payload without a session id gets no line. |
| `PreToolUse`       | `Write\|Edit\|MultiEdit\|apply_patch` | Opt-in (`host_settings_backup`, default off): `pretool-host-backup` snapshots the current content of any `.claude/settings.json` or `.claude/settings.local.json` the call is about to write - into the sibling `<dir>/.o2b-backups/<name>/` folder beside the target, each backup a FILE named with the UTC stamp (a same-second collision ladders the name) - and appends one audit receipt before the call is allowed to proceed. A backup that cannot be taken denies the call. Success emits nothing: an explicit allow would pre-approve the very write this hook exists to guard. `.codex/config.toml` is deliberately unmatched - `o2b brain protect`'s own fence manages it. An `apply_patch` call carries its targets inside the patch body, so every `*** Update File:` / `*** Add File:` / `*** Delete File:` header is parsed and each protected path is backed up. A settings file that is itself a symlink (stow-style dotfiles) is protected through its lexical path, and the backup reads through the link. On first use the `.o2b-backups/` root receives a `.gitignore` holding `*` (plus `!.gitignore`), so a project-level backup - a copy of a `settings.local.json` that can carry tokens - is never left unignored for the next `git add -A` to commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `PreToolUse`       | `(^\|__)brain_pulse$\|^(Bash\|exec_command\|shell)$` | `pulse-gate`, no flag, the pulse board's write gate. It checks the tool name first and passes every other tool silently (some hosts run pre-tool hooks for every tool). It denies a `brain_pulse` call with `op` `write` when the payload carries `agent_id` (a subagent) or its environment sets `OPEN_SECOND_BRAIN_SESSION_ROLE=child`, and a shell call (`Bash`; `exec_command` and `shell`, whose `cmd` or `command` it reads, and whose `["bash", "-lc", "<script>"]` form it reads as the script, as it does a `["cmd", "/c", "<script>"]`, `["powershell", "-Command", "<script>"]` or `["pwsh", "-c", "<script>"]` form) any segment of which runs `o2b brain pulse answer`, `done`, `withdraw`, `reopen`, `checkpoint`, `rename`, `name`, `order`, `adopt` or `move`, or `o2b brain settings set` or `unset` of `pulse.project_names` or `pulse.project_order` under any spelling the settings command takes, from any agent, the main thread included: the verb and the two settings record the owner's own authority. The words of the command are written out in the text; one with a word the shell computes is left to the program, which refuses it by its exact words (`docs/cli-reference.md`, "The owner's commands"). It denies, for every agent, a command that holds the owner's statement `--as-owner` beside the name of the product. For every agent it denies the same way `o2b view accept` with `--apply`, `o2b brain rules classify`, `o2b brain repair undo` and `withdraw`, `o2b brain standing-rules set` and `clear`, `o2b dream queue approve` and `reject`, `o2b brain schema apply` with `--adopt-unattested`, `o2b brain bank-import` with `--trusted-restore`, `o2b mcp token mint`, `limit` and `rotate`, `o2b bootstrap` with `--token` or `--rotate`, and the settings command's `set` or `unset` of every other setting only the operator sets, such as `notes.read_paths`, `integrity.owner_scope_writes` and `repairs.off` (one list, `OPERATOR_ONLY_SETTINGS`); a form that writes nothing passes (`--help`, the preview of `view accept`, `--dry-run` with `repair undo` and `schema apply`). The commands are one table, `OWNER_VERBS`, which the program checks its own calls with, and the refusal names them all. Since 2.3.1 it also denies a subagent's or a child session's shell call of the board's shell bridge, `o2b tool-call brain_pulse`, whose effective `op` is `write`, read as the bridge reads its flags (`--tool-arg op=write`, `--tool-arg=op=write`, `--tool-arg 'op="write"'`, a JSON string with escapes, flags before or after the tool's name, the last `op` kept; inside a Windows shell coarsely, any `op=` value that can reach the bridge as `write`, in either order), through the same command matcher; a read through the bridge and a main session's call pass. After `bun` or `node`, an entry file of the product (`src/cli/main.ts`, `src/cli/deps-bootstrap.ts`) counts as `o2b` for both rules. Since 2.4.0 it also denies, for every agent, the main thread included, a shell call whose command text names an address of the pulse page's write routes: a colon, a port from 7857 to 7866, written with any number of leading zeros, not followed by a digit, and `/seen` or `/order` in the same run of characters with no white space or quote between, the route not followed by a letter, a digit or one of `_`, `-`, `.`, `%`, `/`. The text is read as one string, with no shell parsing, and as a copy from which every backslash-newline pair and every single and double quote character is removed, a match in either denying, whatever client or host spelling holds the address, so the address named only as data is denied too, except in the body of a here-document the gate holds to be data; a read of the page (`/`, `/board.json`, `/events`, `/health`) and an address on another port pass, and the section under the table lists the accepted misses (a port the system chose, a published host name without the port, a computed address, a script file) and the accepted false denials. What the gate reaches is stated under the table: it is the reach of a pre-tool check, not a guarantee. Reads, `list`, `show` and `trigger` pass. It reads no store and no file; a pass prints nothing. |
| `PostToolUse`      | `brain_feedback`                      | Replays successful `brain_feedback` tool input immediately through the same signal/dedup boundary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PostToolUse`      | `Write\|Edit\|MultiEdit\|apply_patch` | Emits `additionalContext` pointing at the three Brain writer tools. Its third paragraph says that `brain_note` writes the brain log, private memory the owner does not read on the pulse board, and ends with the notice rule's own sentence: an outcome the owner should see is raised as a notice with `brain_pulse`. The full reminder is shown once per Claude Code session; later writes get a one-line nudge (Codex one-shot runs always get the full text).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PostToolUse`      | `Write\|Edit\|MultiEdit\|apply_patch` | Fallback carrier for runtimes without a SubagentStart event: delivers the operator's context payload into a delegated sub-agent's turn at its first write-shaped call. A non-empty `agent_id` marks a tool call made inside a sub-agent; the main thread gets nothing. Fires once per sub-agent per session - the same delivery ledger the SubagentStart row below feeds, so on a host with both events the writes of a sub-agent already served at its start stay silent - and stays silent for read-only subagents and an entirely empty payload; a failed rules read delivers the explicit failure block instead. The ledger keeps the most recent 200 agent ids, so a session that spawns more than that re-delivers to an evicted id. Every runtime gets the PostToolUse `hookSpecificOutput.additionalContext` envelope (the additive-context channel the reminder row above uses); `decision: "block"` stays Stop-only, where it means continue-the-turn rather than reject-the-write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `PostToolUse`      | `*`                                   | Opt-in (`reground_parts_enabled`, default off): `reground-deliver` hands out exactly one queued part per event (try-once lock, cursor advanced before printing, so a part is never duplicated) until the queue is empty or the next SessionStart replaces it. A tool call inside a sub-agent (the payload carries `agent_id`) takes nothing, so the part stays queued for the main agent. Claude Code and Codex only. Checks the flag before resolving the vault, so it is cheap when off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SubagentStart`    | `*`                                   | Primary carrier: delivers the operator's context payload into a delegated sub-agent's context at its conversation start, before its first prompt, and again if the subagent compacts - the host re-fires the event then, and the re-injection lands only if this hook answers that later event. The payload is what the session-start lane composes, through the same assembly: the standing rules, the scoped operator rules for this project and device, and the budgeted `Brain/active.md` + `Brain/lessons.md` digest under the same `active.inject_budget_chars` ceiling (runtime notices ride along when that channel is on). No tool gating - the event itself marks the sub-agent - and no ledger suppression: every SubagentStart for the id re-delivers, while the ledger it feeds after each delivery keeps the PostToolUse fallback row above to once per sub-agent per session. Runtimes without a SubagentStart event never fire this row; the fallback covers them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PostCompact`      | `manual\|auto`                        | Records a post-compact lifecycle observation only. Current Claude Code has no PostCompact hook event and rejects `additionalContext` under that name - re-injection moved to the SessionStart `compact` matcher; the registration stays as a silent no-op for older runtimes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Stop`             | (every Stop)                          | If the turn produced a durable artifact and none of `brain_feedback` / `brain_apply_evidence` / `brain_note` landed, sends a one-line reminder. The hook is synchronous; on Claude Code it prints nothing and hands the line to `stop-advisory-deliver` (below), so it reaches the model with the next user message, unprinted and without an extra model turn. Codex, Grok Build and unrecognised runtimes get `decision: "block"` with the line as `reason`, which continues the turn once. Off with `stop_guardrail_enabled: "false"` (env `OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED`, default on). Since 2.3.1 the same hook runs the end-of-turn ask check (`lib/pulse-ask-check.ts`): in a person's main session (no `agent_id`, not a child session, not an automated run with `CI` set), on a machine on the brain store whose board snapshot reads and with a payload `cwd` that gives a group, every line of `last_assistant_message` outside fenced code (a fence found after any indentation and list markers) and quoted lines whose last character, after inline code spans (found per paragraph as CommonMark finds them: a run of backticks closed by the next run of its length, on its line or a later one, a run with no such closing run being text; each line judged by its own text outside the spans, so a question mark inside a multi-line span asks nothing and each span closes on its own) and the closing marks `*`, `_`, quotes, `)` and `]` are stripped and the token references at its end are set aside, is `?` or `？`, or that holds a `=` token anywhere after a question mark, must name, as a whole word, the token (`=o2b4`) of an open or answered pulse item whose kind is `question`, `approval` or `action`; since 2.4.0 the token of a notice covers no question (a notice is news and asks the owner nothing), so a line that names only a notice, open or answered, is flagged like a line with no token, and a line that names a notice and an ask is covered; a token after the question mark (`Keep it? =o2b4`, `Continue? Item =o2b4.`) is that line's token, checked like any other, so an invented or closed one leaves the line uncovered. When one does not, the turn continues once (`stop_hook_active` ends it) with a text naming at most three such lines, saying that they name no pulse item that asks the owner ("a notice asks nothing"), and telling the agent to raise each with `brain_pulse` and name its token on that line when it is the owner's (an irreversible or outward step, new scope, a real ambiguity), otherwise to take the decision itself and do the step now, and never to finish waiting for the owner's word: on Claude Code as `hookSpecificOutput.additionalContext`, whatever the delivery setting, and as `decision: "block"` elsewhere. When the guardrail fires in the same event, that one continuation carries both texts and the guardrail's hand-over carries none. The same check also holds the rule's other half, no item on the board means nothing is asked: it stays silent when the turn raised or edited an ask (the turn's `brain_pulse` writes in the transcript, and those through the shell bridge whose printed MCP envelope is unwrapped to its `structuredContent`, read in order: an item the turn raised or edited counts when, after the turn's last accepted change to it, its result's `kind` is a question, an approval or an action and its `state` is open or answered; a refused or failed attempt, a notice and an item the turn closed or withdrew last count for nothing) and the board's snapshot, which every accepted write refreshes, still shows it open or answered (an ask the owner closed or withdrew from elsewhere before the Stop no longer counts), when the session already holds an open ask of its own, or when the payload lists background work (`background_tasks`, sent by Claude Code and Grok Build); and where a decision model is enabled the `pulse_ask` use (on by default where the provider may enforce: a calibrated one, or an uncalibrated one with `decision_model_allow_uncalibrated`; `decision_model_uses: "pulse_ask:off"` turns off this model path alone, `pulse_ask_check_enabled: "false"` the whole check) judges the closing prose, private regions, code and quoted lines removed and secrets redacted before it is cut, with the head of the owner's last message prepared the same way (none when the host, a compaction or a background task's notice started the turn), unless the last line names an ask's token, under the hook's budget and fail open, so a line that waits for the owner's word with no question mark continues the turn once too where the use runs in `enforce` (in `shadow` the verdict is recorded and changes nothing). The preparation fails closed on doubt (`src/core/pulse/ask-prose.ts`): it sends only a text whose structure its small grammar vouches for, read on the original lines before anything is removed, and a text with an unclosed or nested fence, a fence behind a marker or four columns in, a line left of its fence, an escaped or unmatched backtick, a private marker without its pair or next to a fence-like run, or markup sends nothing, so the question-mark rule alone decides; a configured vault that cannot be examined (its folder gone, the machine config unreadable) keeps its decision-model opt-out the same way. Each hit is written, best effort, as one line in the device-local hook audit (`pulse_ask_check`; the vault's when the device has none; a line that cannot be written is skipped) naming its source, the question mark or the decision model. Limits: an advisory heuristic; with no decision model it misses an ask without a question mark (`Should I proceed.`), the question-mark rule takes a rhetorical or quoted question outside code for an ask and cannot tell that a token on a line belongs to its question, the model's verdict is a probability held to a threshold, and none of it guarantees anything about what the agent then does. Cost: one more model step, with the whole context, each time it fires, a "Stop hook says" line in the Claude Code chat, and, where a decision model is enabled, one decision of the closing prose per Stop under the hook's budget, which may fail over to the next configured provider, with the same prepared prose, when the first cannot be reached and time remains. A payload that lists background work ends the check before the board's snapshot is read; an ask the transcript shows this turn left live is confirmed against the snapshot. The message is then scanned for question lines: with no question line and no decision model the check reads the switches alone and no snapshot; with a decision model whose `pulse_ask` use is not off, the board's snapshot is read for every Stop of a person's session with a non-empty message, a code-only one included, and only after that is the text prepared, so a message with no prose left sends no request though the snapshot was read (the hook still reads the guardrail's switch, the transcript, only as a regular file opened without waiting, and its hand-over; a switch of the ask check that cannot be read turns off the ask check alone), the board's snapshot is read only as a regular file under a size cap, nothing under the payload's working folder is read, and the pointer files of the hook's own working folder and its parents and the config's profiles are read only as bounded regular files opened without waiting, so no FIFO there holds the hook. Off with `pulse_ask_check_enabled: "false"` (env `OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED`, default on); switch it off also for one-shot `claude -p` or `codex exec` runs, which it cannot tell from a person's session; `stop_guardrail_enabled` does not switch it off. Exit 0 on every path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Stop`             | (every Stop)                          | `answer-quote-check` verifies the quoted spans in the assistant's answer against the evidence the turn actually had: the note a span's context names (wikilink or vault-relative path), else membership in the injection ledger's delivered notes for the phases running. Five verdicts - `verified`, `not-in-note`, `source-truncated`, `note-unavailable`, `not-text` - and degradation never upgrades one: a note whose body reached context truncated arms `source-truncated` on a miss, an unreadable note arms `note-unavailable`, never an all-clear. Per-phase config in `_brain.yaml` (`quote_check.recall`, `quote_check.active`, `quote_check.subagent`, each `off\|shadow\|enforce`, default `shadow`); `enforce` also appends exactly one Brain-log `note` event per turn so findings survive the session. One non-blocking `hookSpecificOutput.additionalContext` annotation per turn lists the unverified spans as flattened, capped previews under an `untrusted_source` framing line. The hook is synchronous and does all its reads and durable writes (the `enforce` Brain-log event, the `reply_presence` record) itself; on Claude Code it prints nothing and hands the annotation to `stop-advisory-deliver`, so the annotation reaches the model with the next user message, unprinted and without a model turn of its own, and a killed deliver hook loses only the annotation. Other runtimes read no Stop annotation. The whole hook is off with `quote_check_enabled: "false"` (env `OPEN_SECOND_BRAIN_QUOTE_CHECK_ENABLED`, default on): no annotation, no Brain-log event, no presence record. Never blocks, never edits a transcript: bounded message-window and character reads, fail-open exit 0. Since v1.95.0 every checked turn also folds ONE session-keyed `reply_presence` continuity record - a verdict per injected note (`verified` when a reply span checked out against it - every note that carries the span, a preference page and the digest holding its bullet alike - the strongest miss verdict otherwise, `absent` when no span was ever measured against it, `note-unavailable` when the hook's time budget ran out before any span reached it - or cut the walk of a span that had already verified, leaving that note unread - or the turn's reply text never arrived), written even when every span verified and only when the turn had injected candidates at all. The record carries identifiers and verdicts only - never answer text (the answer is bound by hash) - and the session's records are what the receipt read surfaces join on: a receipt join matches the session by exact session id and folds every record written at or after the receipt's own creation, chronologically, with `verified` winning across turns, so one turn's record never answers for another's. A host that sends no real session id has no injection ledger to read, so the turn writes no presence record at all, and a receipt join then reads `unjoined`, which is the honest report rather than a fault. |
| `Stop`             | (every Stop)                          | Opt-in (`hygiene_digest_enabled`, default off): `hygiene-digest` surfaces pending Brain hygiene findings as one line, once per change. Artifact-writing turns run the default sweep plus the dangling-link count; findings of warning and action severity fold into counts per detector, and a hash ledger keeps an unchanged set silent. Claude Code only: the hook is synchronous, runs the sweep and writes the ledger itself, and hands the line to `stop-advisory-deliver`, so it reaches the model with the next user message, unprinted and without a turn of its own; on runtimes where a Stop block would force a continuation turn (Codex, Grok Build, unrecognised) the hook stays silent - an opt-in digest never buys a continuation. Checked before the vault, so it is cheap when off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Stop`             | (every Stop)                          | `stop-advisory-deliver`, the one `async` entry of the file: waits (at most 12 s) for the three Stop advisories above to hand over their text for this Stop event, removes the hand-over files and prints them as one `hookSpecificOutput.additionalContext`. Claude Code gives that to the model with the next user message, does not print it and starts no turn for it. It only reads, removes and prints, so when a one-shot `claude -p` run kills it at teardown only the advisory text is lost. Silent with `stop_advisory_delivery: "sync"`, on other runtimes, and when every advisory is switched off; the Codex mirror leaves the entry out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SubagentStop`     | `*`                                   | Records a non-blocking lifecycle observation for a delegated sub-agent's close, attributed to `<delegator>-sub-<agent-id>` from the `agent_id` the event carries. The sibling `agent_transcript_path` is deliberately not persisted - it is a machine-local host path, and the sub-agent's turns reach memory through `o2b brain import-session`, which reads `isSidechain` and `agentId` off the transcript itself.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SessionEnd`       | `*`                                   | Records a non-blocking lifecycle observation for session close. The one command at a session's end: it writes the event down and returns, and its worker captures the end, then runs `pulse-session-end` (below) and `gap-promote` (opt-in: recurring recall gaps become gap tasks), each as a process of its own with the settings the event was recorded under. A part the store refuses is tried again with the event.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `SessionEnd`       | `*`                                   | `pulse-session-end`, no flag, started by the worker of the session capture and not by the host: when a main session ends (no `agent_id` in the payload, no `OPEN_SECOND_BRAIN_SESSION_ROLE=child`), appends one `pulse-session-end` record for the session's project (the payload `cwd`) and session stamp (`OPEN_SECOND_BRAIN_SESSION_ID`, else the payload `session_id`), so the session's block of pulse work lines leaves the board at the next fold. It is the one hook that writes a board record, and the only kind it writes; a session with no identity, or a project the board shows nothing of, appends nothing, and a session that was resumed meanwhile keeps its block. It prints nothing and never blocks the end; a failure is one line in the device-local hook audit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

The two opt-in `PreToolUse` gates (`pretool-orient` and
`pretool-host-backup`) are checked before anything else, so the off path
is a byte-identical no-op; the pulse board's gate has no flag. Their
deny channel is stdout `hookSpecificOutput.permissionDecision: "deny"`,
because `scripts/o2b-hook` is deliberately fail-soft and always exits 0.
The guarantee has an honest hard floor: a missing bun, a missing hook
script, or the dispatcher swallowing a non-zero exit means no deny at
all and the write proceeds unprotected. The backup gate's matcher is
the file-tool family on purpose: classifying Bash commands
(redirections, `cp`, `tee`) is textual matching the repo avoids, so
shell-class writes to a settings file are not covered, and a
temp-then-rename or symlink-swap write can land on a different path
than the one that was canonicalized and backed up.

The pulse gate does classify shell commands, for two reasons. It
guards a few commands of fixed spelling (the table `OWNER_VERBS` in
`src/core/store/constants.ts`), not the open set of ways a shell can write
a file. And it is not the only check: the program itself refuses a command
of the owner that nothing shows to be the owner's call, with the exact
words, on every host, with or without its hooks
(`docs/cli-reference.md`, "The owner's commands"). So the gate refuses
only what is certain, a command that is written out in the text of the
call, before it starts, and leaves the rest to the program.

Its matcher (`runsPulseWrite` in `lib/detect.ts`, whose header states the
grammar) sees the everyday ways of writing a command: segments split on
unquoted `;`, `&`, `|` and line ends (a backslash-newline joins lines
where Bash joins them: outside single quotes, ANSI-C strings and
comments); subshells, groups and command substitutions; keywords such as
`then` and `do`; launchers with their flags (`time`, `command`, `exec`,
`nohup`, `builtin`, `sudo`, `env` with its lone `-`, `xargs` and a few
more); variable assignments, an empty one included; package runners
(`npx`, `bunx`, `pnpm exec`, `bun x`), with a runner's command string
(`-c`, `--call`, `--call=`) matched as a command, and a runtime in front
of a path (`bun`, `node`); every word as the shell passes it after quote
removal (single and double quotes around or inside a word, a backslash,
ANSI-C quoting `$'...'` with its escapes decoded and its value cut at the
first NUL an escape decodes to, as Bash passes it). The program in front
of the words may be computed (`$O2B brain pulse done 5`,
`$BUN $W/src/cli/main.ts brain rules classify`), unless it ends in the name of
another file (`$D/run.sh brain rules classify`); a computed word is also read as a
launcher, a runner, a runtime or a shell of the words after it. A word of
the command itself that the shell computes when it runs or reads by the
locale (a variable, a command substitution, a glob, a brace expansion,
locale quoting) is no word of it. Also seen: a word split at an unquoted
`$IFS` read as its fields too; a NUL typed into the command read both as
dropped and as the end of the text; a shell or `eval` inside the command
string, to a depth of three; and a here-string that feeds a shell its
script (`bash <<< '...'`), also a shell inside the command string
(`bash -c bash <<< '...'`). The command named only as data in an argument
(`echo "o2b brain pulse done 5"`, a `grep` pattern, a commit message)
passes.

What passes the gate and is refused by the program: a command whose words
the shell computes (`bun src/cli/main.ts "$@"`, a loop over a list, the
whole command in one variable), a script file, an alias or a shell
function, a runtime or launcher the matcher does not list, and a shell
that reads its script from a pipe or a redirected file.

The owner's statement, `--as-owner`, is a rule of its own, judged as text:
a command that holds it and names the product is refused, however its
words are made, so that a wrapper or a script made and run in the same
command does not carry it past the gate. A command that only prints,
searches, records or sends text passes: `grep -rn -- --as-owner docs`, a
commit message, `gh pr create`, the shell bridge.

What neither check stops is an agent that means to pass for the owner: the
statement brought in from a file, a terminal the agent types into, an
older copy of the product, a program that writes the store by itself.
`docs/mcp.md` ("Who writes") lists it.

The answer of a refusal ends with the words that were read as the verb and
their line. It repeats words of the verb, and the name of a variable that
stands for the program; any other computed program is written
`<computed word>`, since the text of a command may hold a secret.
Of an address of the pulse page it names the port and the route.

The work on one command is bounded, since a hook stopped for its time lets
the call pass. A command past the bound, or nested too deeply, is refused,
and the answer says so instead of naming words; split it into shorter
commands. An ordinary command of 40,000 characters takes about a sixth of
the bound.

A here-document whose consumer is a plain file writer (`cat` with its
output redirected to a file by `>` or `>>`, `tee` with a file operand, a
bare redirection), not piped on and with no target under `/dev/` or
`/proc/` (`/dev/null` for `tee`'s own output excepted), is data, and a
body line that names the verb passes, when all of these hold: the command
line runs nothing else but such writers and a short list of harmless
commands (the constant `HARMLESS_COMMANDS` in `hooks/lib/detect.ts`:
`mkdir`, `cd`, `ls`, `echo` and their like); the delimiter is a plain
name in one of the spellings `<<EOF`, `<<-EOF`, `<<'EOF'`, `<<"EOF"` or
`<<\EOF`; the body starts right after the operator's line (between the
operator and that line end no `(` or `)` is read as a separator, which
one inside quotes, a comment or a substitution, or after a backslash, is
not, and nothing is read across a line end) and its terminator line is
found; no line of an unquoted body ends in a backslash; the text holds no
carriage return, NUL, `((` or `[[`, and the command line no expansion in
braces or brackets past a plain `${NAME}`, no `>|` and no `}` glued to
more characters; and the command substitutions of the command line and of
an unquoted body run only harmless commands and hold no `case`, comment
sign, backtick, `<<`, `${` or `$[`. Any other body (a shell, `eval`,
`source`, `xargs`, `ssh`, an interpreter, a consumer the matcher does not
know, a pipe after the writer, a loop around it, a file the same line
runs next) is matched line by line as before. The command substitutions
of an unquoted body with a plain delimiter are matched as commands
whether the body is data or not.
Item 8 of the matcher's header in `hooks/lib/detect.ts` states the rule in
full.

The gate's fifth item is the pulse page's writes (`runsPulsePagePost` in
`lib/detect.ts`, item 9 of its header). On a loopback bind without a token
a post to the page ends a notice or replaces the order of the projects
with the owner's authority, so a shell call whose command text names an
address of the page's write routes is denied for every agent, the main
thread included, with the reason "A post to the pulse page (the order of
the projects, a notice marked seen) records the owner's own authority:
only the owner writes through the page." Its grammar: the text is the one
the verb's matcher reads (an argument array with the words beside its
shell's script as well), without the body of a here-document that the
gate holds to be data, and it is matched as one string, with no shell
parsing, so quotes, segments and programs are not read. The address is a
colon; a port from 7857 to 7866, the page's default port and the nine it
moves to, written with any number of leading zeros, not followed by a
digit; any run of characters that are neither
white space nor a quote (`'`, `"`, a backtick); then `/seen` or `/order`,
not followed by a letter, a digit or one of `_`, `-`, `.`, `%`, `/`:

```
:0*(785[7-9]|786[0-6])(?![0-9])[^\s'"`]*\/(seen|order)(?![A-Za-z0-9_.%\/-])
```

The text is judged as it is and as a copy from which every
backslash-newline pair and every single and double quote character is
removed, and a match in either denies: the shell joins the parts a quote
or a line continuation separates into one word, so an address written
across them is found. A backtick, white space and everything else still
split the run. The rule names no host and no method: every spelling of a
loopback
address, a wildcard address and a published host name written with the
port match alike, whatever client holds the address (`curl`, `wget`, a
runtime's one-line script, a Windows shell), and a `GET` of those paths
is denied too (the page answers it `405` anyway). Every read passes: `/`,
`/board.json`, `/events`, `/health`, the manifest and the icons, and any
address on another port. Accepted misses, held by the rule of the
instructions ("nor posts to the pulse page"): a page on a port outside
7857 to 7866 (all ten taken, so that the system chose one); a published
host name written without the port (the page behind a reverse proxy on
the default port of its scheme); an address the shell computes when it
runs (a port or a path in a variable, a substitution, a string put
together from parts by a program or a variable); a client that writes
the request itself on a socket it opens (`nc`, bash's `/dev/tcp`); an
address the client rewrites by its own options (`--connect-to`,
`--resolve` with another port, a proxy option), where the command names
another address; a script file written earlier and run later; a
client that takes the address from a file or from standard input; a
browser automation tool; a proxy or a port forward to the page; and a
host whose pre-tool hook does not run or does not see shell calls.
Accepted false denials: a command that names the address as data (a
search pattern, an `echo`, a commit message, a here-document the gate
cannot hold to be data), and a call to another program of the machine
that listens on one of the ten ports and has a route that ends in `/seen`
or `/order`.

What the gate reaches, for the owner's verbs and for the bridge's write
(`o2b tool-call brain_pulse` with the effective `op` `write`) alike: a
pre-tool check sees the text of the command an agent hands to its shell,
and nothing that text leads to. It cannot see what a script file runs,
what a wrapper of any name runs (a script that calls `o2b`, an alias, a
shell function, the entry file named relative to its own folder), or
what a variable holding the binary with more words of the command
expands to when the shell runs, and it does not run on a
host that skips the hook. So the rule that a subagent or a child session
does not write the board through the bridge is the reach of this gate,
not a guarantee. The hard stop for a child session is elsewhere: the
handler itself (`pulseWrite` in `src/core/pulse/handler.ts`) refuses
every write of a process whose environment sets
`OPEN_SECOND_BRAIN_SESSION_ROLE=child`, answering `child-session`,
through the tool and through the bridge, with or without this hook. A
subagent shares its session's environment, so the server cannot tell
it from its session, and only the gate and the instruction it carries
stand in its way.

### The pulse board's hooks on each host

The board's reply hook (`pulse-reply`) and write gate
(`pulse-gate`), and the line the SubagentStart delivery carries ("Do
not write to the pulse board (brain_pulse or o2b brain
pulse); put questions for the owner into your report."), on a
machine on the brain store:

1. Claude Code: both hooks run. The MCP server inherits the session
   environment, so it refuses a child session's write itself; the gate
   sees `agent_id` and denies a subagent's tool write, and sees every
   `Bash` call and denies an agent's shell run of a writing subcommand.
   Enforced, except when the hook cannot run (no runtime on the path)
   and for the accepted misses above.
2. Codex: both hooks are in the generated hook file, the gate under the
   same matcher, which names `exec_command` and `shell`, so it acts
   where Codex reports those calls. Whether Codex reports MCP tool calls
   and shell calls to `PreToolUse` and honours a deny for them is not
   established, its payload has no subagent marker, and the MCP server
   sees the role variable only when the launcher forwards it
   (`env_vars`). A subagent's tool write and an agent's shell run of the
   verb rest on the instructions there.
3. Grok Build: both hooks are in its table, the gate in the matcher-less
   `PreToolUse` group, where its own tool-name check narrows it. No
   subagent marker is documented and no grok shell tool name is known,
   so the shell case never fires; the child marker works where the hook
   sees the environment. The rest is the instructions.
4. opencode: the reply hook joins the prompt relay and the gate the
   pre-tool relay, both with no flag; the gate is spawned for
   `brain_pulse` calls only, since the plugin maps no opencode shell
   tool name. opencode has no SubagentStart. See `install/opencode.md`.
5. Hermes and OpenClaw: no hooks. The child refusal works when the
   server or the verb inherits the variable; everything else is a rule in
   the instructions.

Per-session hook state (nav-tier and orientation stamps, the recall
dedupe set and the re-grounding queue) lives in one JSON file per session
under `.open-second-brain/hook-state/`. The files are written with mode
`0600`, because the queue holds parts of the SessionStart payload. When
`.open-second-brain` or `hook-state` is a symbolic link, the hooks neither
read nor write nor prune that tree: reads answer empty and writes fail
open. The SessionStart prune removes scope files, leftover temp files and
abandoned locks older than seven days.

The Stop guardrail respects the runtime-provided `stop_hook_active`
flag: it fires at most once per turn, so the agent can deliberately
decide that an edit was trivial and skip logging by just finishing
again. No deadlocks.

The reminder is one line on purpose (`STOP_GUARDRAIL_TEXT` and
`STOP_GUARDRAIL_DEFERRED_TEXT` in `lib/messages.ts`): until v1.58.2 a
`decision: "block"` reason of about 25 lines showed up in Claude Code as
a red "Stop hook error" on every guarded turn. What to do when it fires
is documented for the model in the `brain-memory` skill ("End-of-turn
check").

### What the person sees on each host

The Stop guardrail, the quote check and the hygiene digest are advisories
for the model, not for the person. Each host offers different forms
([Claude Code hooks reference](https://code.claude.com/docs/en/hooks),
[Codex hooks](https://developers.openai.com/codex/hooks)):

| Form                                                    | Claude Code                                                                                                                                                          | Codex                                                                                                                  |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Synchronous Stop, exit 0, no output                     | Success with no decision: the turn ends, nothing is printed, no turn is added                                                                                        | The same; Codex wants JSON or nothing                                                                                  |
| Synchronous Stop `hookSpecificOutput.additionalContext` | The conversation continues (one more model turn); the text is printed in the chat as "Stop hook says: ..."                                                           | Not read for Stop                                                                                                      |
| Synchronous Stop `decision: "block"` + `reason`         | The conversation continues; shown as a Stop hook error                                                                                                               | The reason becomes a new continuation prompt (one more model turn)                                                     |
| `systemMessage`                                         | Shown to the person as a warning; not given to the model                                                                                                             | Surfaced as a warning in the UI                                                                                        |
| `async: true` hook with `additionalContext`             | Given to the model with the next user message, not shown; no turn of its own (completion is visible only in verbose mode, `Ctrl+O`). Killed at teardown in `-p` mode | A background hook cannot continue a turn and Codex documents no Stop `additionalContext`, so nothing reaches the model |

A synchronous Stop hook that exits 0 and prints nothing shows nothing in
the chat and adds no turn. So on Claude Code the three Stop advisories
(`stop-log-guardrail`, `answer-quote-check`, `hygiene-digest`) stay
synchronous hooks that print nothing: each does its reads and every
durable write itself (the quote check's `reply_presence` record and
`enforce` Brain-log event, the hygiene digest's hash ledger) and leaves its
text in a small device-local file (`<state dir>/open-second-brain/stop-advisories/`,
outside the vault, never synced, keyed by session, prompt and answer,
removed when read, pruned after 10 minutes). The one `async: true` entry,
`stop-advisory-deliver`, waits for those files and prints the text once.
Hooks of one event start in parallel, so it polls for at most 12 s. The
price is timing: the advisory is read with the next user message, not at
the end of the turn that earned it.

`scripts/sync-plugin-mirrors.ts` leaves `stop-advisory-deliver` out of the
Codex mirror: there the synchronous hooks print their own forms, and the
synchronous block is the only Stop form that reaches the Codex model.
Opencode and Hermes run none of these Stop hooks (see
`install/opencode.md`); Grok Build keeps the synchronous block.

#### One-shot runs (`claude -p`)

Claude Code has no documented signal that tells a hook the run is
non-interactive, and in `-p` mode it kills an async hook still running at
teardown. With the default async delivery a one-shot run therefore gets:

1. The durable records: yes. The quote check's `reply_presence` record and
   `enforce` Brain-log event and the hygiene digest's ledger are written by
   the synchronous hooks before the run ends.
2. The advisory text: no. The deliver hook is killed before it prints, and
   a one-shot run has no next user message to carry it anyway.
3. The nudge to record a brain event cannot reach the model there. The
   synchronous form used before this release gave the model one more turn
   to act on it.

People who run headless and want that extra turn set
`stop_advisory_delivery: "sync"`: each advisory is then printed as a
synchronous Stop `additionalContext` ("Stop hook says: ..." in the chat),
the turn continues once so the model can act on it, and nothing is handed
over.

Settings (machine config `~/.config/open-second-brain/config.yaml`, env
overrides win):

| Setting                  | Env override                               | Default | Effect                                                                                                                            |
| ------------------------ | ------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `stop_guardrail_enabled` | `OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED` | on      | `"false"` or `"0"` turns the brain-event nudge off                                                                                |
| `quote_check_enabled`    | `OPEN_SECOND_BRAIN_QUOTE_CHECK_ENABLED`    | on      | `"false"` or `"0"` turns the whole quote check off; with it on, the per-phase `quote_check.<phase>` modes in `_brain.yaml` decide |
| `hygiene_digest_enabled` | `OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED` | off     | `"true"` or `"1"` turns the hygiene digest on                                                                                     |
| `stop_advisory_delivery` | `OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY` | `async` | `"sync"` prints the advisories synchronously on Claude Code (one more turn, a chat line), for headless `claude -p` runs           |

## JSONL sidecar

Every event the writer lands in `Brain/log/<date>.md` is mirrored to
`Brain/log/<date>.jsonl` in the same atomic step (one
`proper-lockfile` lock for the pair). Machine consumers
(`o2b discipline report` today, future tooling tomorrow) read JSONL
through `src/core/brain/log-jsonl.ts:readLogDay`, which falls back to
parsing markdown on days that pre-date v0.10.8. Hand-editing the
markdown does not break the reader; deleting the JSONL forces the
fallback path until the next write rebuilds it.

The retired `event_log_append` MCP tool no longer exists in any
runtime as of §32 (v0.10.8). The bash CLI `o2b append-event` still
works for cron-jobs / shell scripts that target `Daily/`, but it no
longer counts as a brain event for the Stop guardrail.

As of v0.10.10 a third bash needle joins the guardrail-clearing
set: `o2b brain note` — the CLI mirror of the MCP `brain_note`
tool. Cron jobs and shell scripts can land a Brain-native
narrative-milestone event without going through the MCP surface;
the matching turn clears the Stop guardrail the same way an MCP
call would.

## Files

- `hooks.json` — lifecycle config picked up by both runtimes. Claude
  Code looks for `hooks/hooks.json` at the plugin root by convention;
  Codex auto-loads the same file when the plugin manifest's `"hooks"`
  field points at it (set in both `.codex-plugin/plugin.json` and
  `plugins/codex/.codex-plugin/plugin.json`).

  Layout: Codex's marketplace source is `./plugins/codex/`, and
  `codex plugin add` copies only that subtree into its plugin cache,
  dropping symlinks on the way. So `plugins/codex/hooks/hooks.json` is a
  real file generated from this one by `bun run sync-plugin-mirrors`, and
  CI gates it with `bun run sync-plugin-mirrors:check` (the same goes for
  `plugins/codex/skills/`, which is a byte copy of `skills/`). The one
  difference: SessionEnd timeouts are capped at Codex's 3 s limit, which
  Codex enforces anyway and warns about on every run otherwise. Only
  `hooks.json` is mirrored, never the `*.ts` scripts: Codex exports
  `CLAUDE_PLUGIN_ROOT` as the cache dir, and `o2b-hook` would pick a
  cached script there whose `../src` imports do not exist. Edit
  `hooks/hooks.json`, then run the sync.

- `view-render.ts` - Bun entry script that keeps the human view current. At most once an hour it starts one render pass of the brain store's human view as a detached process of the same script (`--pass`) and returns: the pass reads the whole store, which on a large one takes longer than a host gives a hook. The pass stops between pages after 40 seconds and ends after 50. On the view writer device it writes the pages; any other machine reads only the view writer records and stops, and a machine without a store or a device id starts none. `OPEN_SECOND_BRAIN_VIEW_WORKER=off` starts none; the end of every dream pass renders either way. Prints nothing; a failure, a page deferred by the budget, or a page it could not write is one line in the device-local hook audit. Fail-open exit 0.
- `session-resume.ts` - Bun entry script for the project block of a session start. Reads git first, then the newest part of the log, the handoffs and the session digests (`lib/resume-reads.ts`) inside a budget of 1.2 seconds, and leaves out what was not read in time. An end that still waits in the capture outbox counts as the end of its session; only then, and only with `session_handoff` on, it waits up to 500 ms for the handoff note (`lib/waiting-ends.ts`). Records of another project and private records are not shown. With `write_approval.report_settled` on, it takes the settled entries of this agent (`lib/settled-writes.ts`), names them before the block and deletes their small files once the text is written. Fail-open exit 0.
- `log-catchup.ts` — Bun entry script for the opt-in cross-agent catch-up. Reads `Brain/log` through `listLogDates`/`readLogDay` only on an unswitched machine; on a store-only or no-vault one it reads the store's `log-event` records from the oldest date its cursor vouches about, the writing device standing in for the shard id and each event's index among that device's events of the day, in append order, for the line; filters self lines by a trimmed `entry.agent` comparison (in device-fallback mode, with no configured agent name, this device's shards count as self too - the consequence is that several unconfigured runtimes on one device do not see each other, because no per-agent identity exists to key on), renders the newest lines under the shared untrusted fence, and advances the per-identity derived-store cursor whenever the scan actually moved - also on a silent run, so an idle vault does not rescan history at each start; the cursor holds back only when none of the collected lines fit the block, while the lines the line or character cap cut are counted as older and then skipped. Never writes to `Brain/log`; fail-open exit 0.
- `session-capture.ts` — Bun entry script that handles lifecycle
  observations and marker/tool-feedback capture. It writes the event into
  the outbox of this device, starts a detached worker of the same script
  and returns; the worker writes Brain signals plus `session-lifecycle`
  audit/log rows, at the end of a session runs `pulse-session-end.ts`
  and `gap-promote.ts`, and then brings the task board in line with the
  work it saw (`lib/capture-observed.ts`). It emits no stdout to the runtime. An event waits in
  the outbox while the store refuses it and is set aside after three failed
  captures: see "How an event survives" in `docs/how-it-works.md`.
  `OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0` captures inside the hook.
- `post-write-reminder.ts` / `stop-log-guardrail.ts` — Bun entry
  scripts. They are tiny by design: they parse stdin, query
  `lib/transcript.ts` and `lib/detect.ts`, and emit the hook's JSON
  response on stdout. Never block on errors.
- `answer-quote-check.ts` — Bun entry script for the Stop hook's
  answer-time quote verification (since v1.81.0). It reads the
  transcript's bounded tail window, resolves each quoted span's cited
  note or injection-ledger evidence, checks it through
  `src/core/sources/answer-quotes/check.ts`, and answers with one
  `additionalContext` annotation listing the unverified spans; in
  `enforce` it also appends one Brain-log event. Since v1.95.0 it folds
  one session-keyed `reply_presence` continuity record per checked turn
  (a `verified` / strongest-miss / `absent` verdict per injected note, or `note-unavailable` for a note the time budget left unmeasured - including a note the budget cut left unread inside a span that had already verified - or a turn whose reply text never arrived,
  from the same measured outcomes the annotation comes from; the
  receipt read surfaces join the session's records by exact session id,
  folding every record written at or after the receipt's own creation
  with `verified` winning across turns). Never blocks,
  never edits a transcript, fail-open.
- `counterparty-brief.ts` — Bun entry script for the opt-in
  UserPromptSubmit counterparty brief (dated-commitments wave). Thin by
  design: the flag and the trigger vocabulary are checked first, the
  decision core is `src/core/commitments/counterparty-brief.ts` (exactly-one
  entity, shareable-only items, named caps), the delivered entity id is
  recorded in the injection ledger after the stdout write, and every
  path exits 0.
- `pulse-reply.ts` — Bun entry script for the pulse board's
  prompt hook. It refreshes the board's snapshot, reads the reply lines
  with `src/core/pulse/reply.ts`, resolves the session's project from
  the payload `cwd` and prints one fenced line per reply. It appends no
  record; every path exits 0.
- `pulse-session-end.ts` — Bun entry script for the pulse board's
  session-end hook. It skips a subagent's and a child session's end,
  resolves the session stamp and the project from the payload, and
  appends one end record through `pulseSessionEnd`
  (`src/core/pulse/handler.ts`). It prints nothing. The capture worker
  starts it after the capture of a session's end and is told by its exit
  code when the store refused the record, so the end is tried again;
  started by a host it exits 0 on every path.
- `pulse-gate.ts` — Bun entry script for the pulse board's write
  gate. It reads only the payload and one environment variable, checks
  the tool name first, and prints a deny decision for a subagent's or a
  child session's `brain_pulse` write and for any agent's shell run
  of a writing subcommand of `o2b brain pulse` (and a subagent's or a
  child session's shell write through `o2b tool-call brain_pulse`),
  through the POSIX shells (`sh`, `bash`, `zsh`, `dash`, `ksh`); inside
  the Windows shells (`cmd`, `powershell`, `pwsh`) it is coarse and
  denies any call whose text holds the verb, also as data; and for any
  agent's shell call whose text names a write route of the pulse page
  (`/seen` or `/order` after a colon and a port from 7857 to 7866); it
  prints nothing otherwise. Its reach, and the handler's own refusal of a child
  session as the hard stop, are stated above.
- `lib/stdin.ts` — read the single JSON object both runtimes send on
  stdin.
- `lib/transcript.ts` — JSONL parser that recognises both the
  Claude Code shape (top-level `{type:"user"|"assistant", message:
  {content:[...]}}`) and the Codex shape (`{type:"response_item",
  payload:{type:"function_call"|"custom_tool_call", name}}`).
- `lib/detect.ts` — canonical lists of artifact / log tool names.
- `lib/messages.ts` — reminder + block text. Kept here so it can be
  unit-tested without a hook subprocess.
- `lib/lock-wait.ts` — the one lock wait budget every hook arms in its
  `main` (first, but the host-backup hook loads it lazily after its flag
  check, so a broken core build cannot stop its backup or deny): all the lock waits of one run share one second (half a
  second for the Stop, SubagentStop and SessionEnd hooks), so a busy or
  abandoned lock costs a hook that budget once and never holds it past
  its host's time limit. A write refused once it is spent is counted as a
  skipped hook write always is. The detached workers a hook starts arm
  none and keep each lock's own wait.

## How both runtimes find the hook commands

Each `hooks.json` command resolves the launcher version-currently, with
a fallback, and can never block:

```sh
r="$CLAUDE_PLUGIN_ROOT"; if [ -n "$r" ] && [ -x "$r/scripts/o2b-hook" ]; then exec "$r/scripts/o2b-hook" <name>; fi; command -v o2b-hook >/dev/null 2>&1 && exec o2b-hook <name>; exit 0
```

- **Claude Code** sets `CLAUDE_PLUGIN_ROOT` to the _active_ plugin
  version directory, so the command runs `scripts/o2b-hook` from the
  version Claude Code just loaded — never a stale copy.
- **Codex** exports `CLAUDE_PLUGIN_ROOT` too, but as its plugin cache
  dir, which holds only the Codex plugin subtree (`hooks.json` and the
  skills) and no `scripts/o2b-hook`. So the command falls through to the
  PATH `o2b-hook` shim (`o2b install-cli` puts it on PATH; on a server it
  points at the stable checkout, which never rotates).
- If neither resolves, the command `exit 0`s — a missing launcher is a
  no-op, never a blocked turn.
- **Codex on Windows** runs a hook's `commandWindows` instead of the POSIX
  form, through PowerShell as of codex-cli 0.172.0 (0.169.0 used
  `cmd.exe`). The Codex mirror (`plugins/codex/hooks/hooks.json`,
  generated by `bun run sync-plugin-mirrors`) gives every hook one in
  PowerShell syntax:
  `$env:NoDefaultCurrentDirectoryInExePath='1'; foreach ($o2b in Get-Command o2b-hook -CommandType Application -ErrorAction SilentlyContinue) { . $o2b <name>; break }; exit 0`.
  It runs the first `o2b-hook` program on PATH (the `o2b-hook.exe` of a
  `bun add -g` install, or the `o2b-hook.cmd` that `o2b install-cli`
  writes), never one in the project Codex opened (it is the current
  directory; a folder on PATH is searched like any other, the project
  folder included), and always exits `0`. On the Windows CI runner it ran
  in Windows PowerShell 5.1 and PowerShell 7 with the hook's input and
  output passed through unchanged. The mirror also raises every timeout but
  `SessionEnd`'s to 30 s for a cold `o2b-hook` start.

`scripts/o2b-hook` itself resolves the checkout root in the same order
(`$CLAUDE_PLUGIN_ROOT` → its own realpath → `$O2B_PLUGIN_ROOT`) and is
**fail-soft**: any unresolved hook, missing Bun, or other internal
error prints a warning to stderr and exits `0`. It must never `exit 2`:
that is the only hook exit code Claude Code treats as blocking. It starts
Bun with flags that keep the `.env` files, `bunfig.toml`, `tsconfig.json`
and `.npmrc` of the project folder from steering a hook. When the packages
of the checkout are missing it starts one installation in the background and
waits for it up to seven seconds, two for a hook that also runs at the end
of a session, then runs the hook either way. An installation that fails, or
that a hook waited for in vain, leaves a dated mark in the checkout, and for
five minutes no hook waits again. A hook that loads no package
(`post-write-reminder`, `pretool-host-backup`, `pulse-gate`) never waits: add
a new one to that list only when it runs in a checkout without packages.

The global `~/.local/bin/{o2b,o2b-hook,o2b-mcp,vault-log}` entries of a
Claude Code plugin-cache install lead to a launcher outside the cache that
follows one pointer; the `SessionStart` `active-inject` hook calls
`keepCliLauncher()`, which moves that pointer to the running folder only
when no pointer exists, when the host's install record names that folder,
or, while the record cannot be read, to repair a dead pointer whose version
is not newer, so a session of an earlier release never moves the commands
on PATH back; it then re-points an entry that leads, or dangles, into
`scripts/<name>` of a plugin cache to the launcher. It leaves a
stable-directory install, a foreign symlink, and a real file untouched, and
never creates an entry (see "The launcher of a plugin-cache install" in
[`docs/cli-reference.md`](../docs/cli-reference.md)).

> **Invariant for anyone editing hooks, the launcher, or install-cli —
> updates must never break existing installs.** A plugin update rotates
> the versioned cache directory under `~/.claude/plugins/cache/...`, so
> any resolution that pins to a specific version path (a PATH symlink
> into a cache dir, a hard-coded version, a stored absolute path) WILL
> dangle on the next update. Always:
>
> 1. resolve the launcher via `$CLAUDE_PLUGIN_ROOT` first (Claude Code
>    sets it to the version installed when its process started and reads
>    `hooks.json` from that version in every new host process, so a
>    correct command shape here repairs an already-broken install at the
>    first new host process after the next update);
> 2. keep hooks fail-soft — `exit 0` on every internal error, never
>    `exit 2`, never a hard `command not found` trace as the only path;
> 3. keep the commands on PATH conservative: for a plugin-cache install
>    they lead to the launcher, whose `pointer` only the installed version
>    moves; entry repair never hijacks a stable-dir or foreign symlink.
>
> These three properties are locked by `tests/hooks/o2b-hook.test.ts`,
> `tests/hooks/hooks-json-shape.test.ts`, and
> `tests/cli/install-cli.test.ts`. See [`docs/updating.md`](../docs/updating.md).

## Local dev loop

The plugin lives at `/srv/projects/open-second-brain/` and Claude
Code / Codex are wired to that directory via local marketplaces
(`extraKnownMarketplaces` in `~/.claude/settings.json`,
`[marketplaces.open-second-brain] source_type = "local"` in
`~/.codex/config.toml`). Both runtimes cache the installed plugin,
so edits to `hooks/*.ts` don't auto-propagate.

After changing a hook script:

```bash
# Claude Code: refresh the local-marketplace cache and reinstall.
claude plugin marketplace update open-second-brain
claude plugin update open-second-brain@open-second-brain

# Codex: re-add the marketplace (there is no "upgrade" for local
# marketplaces; remove + add wipes the cache and re-stages the
# plugin tree from /srv/projects/open-second-brain/plugins/codex/).
codex plugin marketplace remove open-second-brain
codex plugin marketplace add /srv/projects/open-second-brain
```

Then exercise the hook end-to-end:

```bash
# Claude Code
claude -p 'create a tiny note.md in /tmp/x with content hello' \
    --output-format=stream-json --verbose --include-hook-events \
    --allowedTools 'Write Read' --add-dir /tmp/x

# Codex
codex exec --skip-git-repo-check 'create a tiny /tmp/x/note.md ...'
```

Expect the stream to show `hook_started` / `hook_response` events
around each Write and around the Stop event; the agent's first reply
gets the one-line reminder (Claude Code: handed to the async deliver
hook and read with the next prompt, or a synchronous Stop
`additionalContext` with `stop_advisory_delivery: "sync"`; Codex:
`decision: "block"`, after which it has to either log or send a second
finishing message).

## Unit tests

`tests/hooks/*.test.ts` exercises the library and spawns the hook
entry scripts as subprocesses with synthetic stdin / JSONL
transcripts. Run with:

```bash
bun test tests/hooks/
```

The subprocess tests inherit the test runner's cwd, not the
plugin's, which matches production behaviour: Claude Code and Codex
both spawn the hook in the user's session cwd, not in the plugin
checkout. The scripts therefore must NEVER use `process.cwd()` to
locate plugin files — resolve paths via `import.meta.url` or
relative imports, as the current code does. If you ever need to
read a vault path, take it from the hook payload or the persisted
plugin config.
