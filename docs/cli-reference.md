# CLI reference

The full set of `o2b` verbs. After `o2b install-cli` they are on PATH; the local checkout can also be used without installing the symlinks by running commands through `scripts/o2b` and `scripts/vault-log`.

Most verbs accept `--vault <path>` and `--config <path>`; the values default to the active profile from `o2b init`. JSON output is available via `--json` on every read verb. Commands that do not own a semantic JSON contract return a redacted fallback envelope when `--json` is passed.

No command takes a setting from a `.env` file of the folder it is run in. Export the variable, or name the file with `BUN_OPTIONS="--env-file=<file>"` (Bun 1.2.15 or newer); see [Machine-local config](architecture.md#machine-local-config), also for the two gaps that remain and the steps that close them.

A flag that takes a value is refused when the value is empty or only white space: the command ends with exit code 2, names the flag, and has written nothing. A script that passes a variable, such as `--since="$FROM"`, so learns that the variable is empty instead of getting the answer for no flag at all. Leave the flag out to use its default. A few flags give an empty value a meaning of their own and keep it: `--agent-scope` of the search commands and `brain sgrep`, `--device` of `brain writes`, and `--project`, `--due`, `--topic`, `--parent` and `--waiting-for` of `brain board edit`, which empty the field; for `brain board capture` and `add` an empty `--project` means no project. A command that is yours alone still tells an agent that first. An environment variable that is set to nothing still counts as not set.

A folder that holds much more than a vault is refused as one: a file system root or a drive, a system folder such as `/etc` or `C:\Windows`, your home folder itself, and a folder that keeps keys (`.ssh`, `.aws`, `.azure`, `.gnupg`, `.kube`, `.docker`, `.password-store`) with all that lies in it. This holds where you choose a folder to keep: `o2b init`, `o2b brain init`, `o2b setup`, `o2b install`, `o2b bootstrap`, and a vault profile, a source or a project link you add; links are followed first. A leading `~` in the value of `--vault` is your home folder, also where no shell expands it. Name a folder inside instead, for example `~/Brain-vault`. Any other command goes on when `--vault` names such a folder, `o2b mcp` included, and most of them write one line of warning to stderr. A folder that is a vault already keeps working wherever it is, and `o2b brain doctor` then reports `vault-root-broad` as a warning.

A command given `--config` works under that file, whatever `OPEN_SECOND_BRAIN_CONFIG` names, so on a machine with two brains it reads and writes only the brain the file describes. `OPEN_SECOND_BRAIN_STORE_ROOT`, `VAULT_DIR` and a project pointer still win over the store root and the vault in the file. A verb of `o2b topic` that writes does so in that brain too, but records the agent name of the configuration the environment names.

When the given file is not the one the environment names, the next step a command prints carries it: with `--config`, or, for a command that takes no `--config`, behind `OPEN_SECOND_BRAIN_CONFIG=<path>`. A sentence that names a command cannot carry it; the run then ends with one `note:` line on standard error that says what to set. On Windows no one form of the variable serves every shell, so a next step that takes no `--config` is printed plain there, as is a next step when cmd.exe and PowerShell read the path differently (one that holds `%` or `$`, for example), unless it can name a form for each shell, and the `note:` line says what to set. A line that would name two different files, because another flag takes `--` or `--config` as its value, is refused before anything is written; write such a value as `--<flag>=<value>`.

## Core

```text
o2b status                    Show config / vault status, and a `store_root:` line naming the brain store root and whether the store exists; --json adds the same `store` object `second_brain_status` carries (see docs/mcp.md)
o2b init                      Bootstrap the vault profile (idempotent)
o2b init --interactive        Guided first-time setup wizard
o2b onboarding                The guided first-run checklist: vault config, the Brain scaffold, the first index, the agent identity, an optional embedding key, a first feedback signal, importing existing sessions and a health check, each marked done or open with the command that does it, then the runtime notices. With no vault it walks the store instead and names the vault as an optional step. Reads state only. --vault, --config
o2b setup --target <host>     Configure the brain, connect an agent host and verify it by starting the registered servers (see "The check of a connection"); --vault <path> or --no-vault, --agent-name, --timezone, --read-only or --allow-writes (see "A host that may only read"), --apply, --yes, --config, --json
o2b install                   Runtime installer: bare form detects, --target <name> plans, --target <name> --apply writes (consent-gated), --check verifies (see "Exit codes" below); --read-only and --allow-writes, with --target, choose whether the host may write to the brain (see "A host that may only read"); --friction reports what each host costs instead of acting on one; --apply for a target whose host reads an agent-instruction file also writes the Open Second Brain write-gate managed block into that file at the vault root under the same consent verdict (codex, opencode and aider read AGENTS.md; gemini-cli reads GEMINI.md, name-implied only; copilot-cli, grok, kiro, pi and generic install no instruction step and the plan says so), preserving every byte outside the block, refusing a hand-edited block with exit 4 unless --force, and recording the ownership entry at <vault>/.open-second-brain/instruction-block.lock.json
o2b install-cli               Put o2b, o2b-hook, o2b-mcp and vault-log on PATH (~/.local/bin on Linux and macOS, %USERPROFILE%\.local\bin as .cmd launchers on Windows). From a Claude Code plugin cache the entries lead to a launcher that follows one pointer; from a checkout or a registry package they link to that install's scripts (see "The launcher of a plugin-cache install"). --bindir <dir>
o2b aider wrap [--session-id ID] [--aider-bin PATH] [--chat-history PATH] [-- <aider args...>]
                              Run an interactive Aider session bracketed by memory (Aider has no MCP client): before it the live context sidecar is regenerated and handed to Aider with `--read`; after it the new tail of the chat history (default `<cwd>/.aider.chat.history.md`) is written to the brain through the pre-compact extraction, flagged `interrupted` when Aider exits non-zero or on a signal. Everything after `--` goes to Aider unchanged. The exit code is Aider's own (127 when it cannot be started); a usage error exits 2. --vault, --config
o2b-mcp                       Console-script alias for `o2b mcp`, forwards all flags
o2b doctor                    Run vault + adapter checks
o2b index                     Rebuild the Markdown page index, `Brain/_INDEX.md`. A vault without a `Brain/` folder keeps its brain in the store and gets no index file: the command writes nothing, says so and exits 0
o2b export-config             Write a redacted config snapshot
o2b secrets list|status       Inspect $secret:NAME references without printing values; `--vault <path>` joins that vault's custody store (names and availability only, never a decrypt; without the flag both commands are byte-identical to the store-less report)
o2b mcp                       Run the MCP tool server (stdio by default; --transport http binds loopback, and a credential - a key, --api-key or, kept out of the process list, OPEN_SECOND_BRAIN_MCP_API_KEY, or a non-empty per-agent token map from `o2b mcp token mint` - is required only for a non-loopback --host); a token-matched request authenticates as that token's agent for the request, the shared key keeps the process identity, and `mcp_tokens_required` / OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED (default false) refuses credential-less requests while a non-empty token map exists; --scope full|writer|catalog, --read-only (every call that writes is refused; see "A server that only reads" in docs/mcp.md), --tool-profile full|writer|catalog|recall|minimal|working (an unknown profile exits 2 rather than serving the full surface), --host-target <runtime>, --harness <id>, --probe, --allow-tool, --disable-tool, --max-tools
o2b state status|migrate|rollback
                              Inventory the state this vault holds, move it to another directory, or put it back (see "State surfaces" below)
o2b store init                Create the brain store once, on the first machine: both partitions with one store id, or --partitions shared for a machine that must not hold private records; refuses an existing store (exit 1), completes a half-created one with its own store id, and refuses a partition folder that holds store files without store.json; --config, --json (see "Brain store dual writes" in how-it-works.md)
o2b store path                Print where the brain store lives without creating anything: the store root, each partition (held or not), the device-local state directory, and the human view's target folder, each with its origin (env, config or default; `none` for a view target that is not set) and whether it exists; a store that does not exist yet still prints the resolved paths, says so and names `o2b store init` (exit 0, like `o2b search status` on a missing index), a store root that cannot be used (inside the vault, a corrupt store.json, partitions of two stores) prints the paths and the reason (exit 1); --config, --json (`root`, `initialized`, `store_id`, `partitions`, `device_state_dir`, `view_target` (with its own `error` when the folder lies inside the store), `error`, and `next_command` while the store is missing)
o2b store device list|retire  The devices the brain store knows: `list` prints each device id with its last record in a partition this machine holds, its state (`switched` to the store, `legacy` layout, or `retired`), whether it is on the digest roster (a record in the last 30 days and not retired) and which one is this machine; `retire <device-id> [--reason <text>]` writes a human `device-retire` record in the shared settings, which takes a machine that is gone for good off the digest roster (`store-digest-silent`) and out of the devices `o2b brain migrate-store --remove-legacy` waits for. Retiring this machine's own id is refused, and so is a reason that names a private page and an id the store has no record of (a typo) unless `--force` is given; retiring a retired device writes nothing. A retired device that writes again is on the roster again and doctor reports `store-device-retired-returned`. --config, --json. Exit 0 for an answer, 1 for a refusal (no store, no device id, own id, unknown id, private reason), 2 for a usage error; under --json each refusal and usage error has its own `reason`
o2b store partition leave     Take a partition off this machine on purpose, once its folder no longer carries store.json (stop syncing it and remove the folder first): removes this machine's held marker for it, clears its seen-shard entries and the digest caches, and the search index drops its records on its next catch-up. Refuses shared, a partition whose store.json is still there, a folder that still holds files unless --force or that cannot be listed, and a store whose shared/store.json is missing or unreadable (restore it first; nothing is changed); while the partition's store.json is still there the still-held refusal comes first, and only then does leaving a partition this machine does not hold exit 0 and change nothing. A store.json that returns by sync or a restore makes the machine hold the partition again. --config, --json. Exit 0 for an answer, 1 for a refusal (shared, still-held, files-left, no-store-id, clear-failed, a store root inside the vault, an unreadable config), 2 for a usage error
o2b store shard quarantine|list|release
                              One bad line of a held shard, skipped on this machine only: `quarantine <partition>/<shard> --offset <n>` records the line's offset and the hash of its bytes in a device-local ledger, so the shard reads as whole here while the line stays in the file and no other machine is affected; a different line at that offset, or another bad line of the shard, is a gap again. It quarantines a corrupt line (doctor `store-shard-corrupt-line`) and a record whose body blob has not arrived for seven days (`store-shard-blob-pending`), and refuses a line of a newer format, a younger pending blob, a pending blob in a `settings` shard, a pending blob whose clock stamp does not parse as a time, the last line of a shard this machine writes, an offset that holds no gap, a line too long to hash (`line-too-long`, permanent until the shard's bytes change), a line whose bytes changed while they were checked, or a shard removed after it was listed (`shard-changed`, run the command again), a quarantine ledger whose lock another process held past the wait budget (`ledger-busy`, run the command again; also for `release`), a partition this machine does not hold, a shard the store does not list and a shard that is there and cannot be read (`shard-unreadable`). A ledger file this release cannot rewrite (it cannot be read, does not parse, has another version, or holds an entry this release does not read) is refused with `ledger-unreadable` and left as it is. `list` prints each entry with its state (`held`, `resolved` once the line reads as a record, `stale` once other bytes stand at the offset); `release <partition>/<shard> --offset <n>` removes the entry's mark, and the line is a gap again only if it still is one (a `resolved` entry leaves none); releasing an offset with no entry exits 0 and changes nothing. --config, --json. Exit 0 for an answer, 1 for a refusal (no-store, partition-lost, store-open-error, store-root-in-vault, config, not-held, unknown-shard, no-gap, newer-format, blob-too-young, settings-blob, blob-clock-unreadable, own-tail, line-too-long, shard-changed, ledger-unreadable, ledger-busy), 2 for a usage error; under --json each refusal and usage error has its own `reason`
o2b store clock restore       Set this machine's saved clock again when its file is damaged (doctor `store-clock-damaged`): until then every write to the brain store is refused, because a new record could order before an earlier one. The new clock is never behind the wall time or any record of this device that the command counts (a quarantined line is not counted, nor, with `--force`, what the answer lists as `uncounted`), the damaged file is kept beside it as `<file>.damaged-<ms>`, and the answer says what the records here cannot tell. A clock that reads is left as it is (exit 0). A shard that cannot be read whole, or that holds a record of this device stamped for another month, refuses the command and is named; `--force` counts what can be read. Records of other devices stamped more than a day ahead are left out and named, and a clock set more than a day ahead of the wall time is said. `--config`, `--json` (`status` `restored` or `valid`, `path`, `clock`, `kept`, `uncounted`, `left_out`, `unreadable_lines`, `ahead_ms`, `warning`, `limits`). Exit 0 for an answer, 1 for a refusal (`no-store`, `partition-lost`, `store-open-error`, `store-unreadable`, `store-root-in-vault`, `config`, `no-device`, `incomplete-store`, `clock-unreadable`, `clock-busy`, `clock-out-of-range`), 2 for a usage error (`usage`). See "A damaged clock" in brain-store.md
o2b store move-into-vault     (CLI-only, patch 2.0.1) Move a brain store that 2.0.0 left at the per-user default folder, outside the vault, into the vault's hidden `.open-second-brain-store/` folder, where the vault's sync carries it to the other machines when it carries hidden folders. Run it on that machine with every agent session closed; nothing runs it by itself, and until it runs the session start says so once a day and `o2b status` and doctor (`store-outside-vault`) every time. It refuses (exit 1, nothing changed) when no vault is configured, when the store root is set (`store_root` or `OPEN_SECOND_BRAIN_STORE_ROOT`: never moved), when the old folder's `relocated.json` cannot be read or names a move whose vault folder does not hold the store now, when another run holds the relocation lock, and, without waiting, while anything writes the store (a held shard lock, a dream pass, the automatic migration or removal), naming each and asking to close the sessions. Otherwise it copies every partition, compares every byte, binds the machine to the new folder, compares again and writes `relocated.json` into the old folder, which stays as an inactive recovery copy; the store id, record ids and device id are kept. It prints the time it took and the recovery copy's path. A store with another id already in the vault folder is never merged. On a machine whose store moved already it carries what a process of an older release wrote to the old folder after the move (doctor: `store-late-writes`), once; `--carry` runs only that. `--dry-run` prints the plan (from, to, store id, partitions, files and bytes, what the vault folder holds, what writes the store now) and writes nothing. --config, --json. Exit 0 when it moved, carried or had nothing to do, 1 for a refusal or a failure (the old folder stays the store; run it again), 2 for a usage error
o2b view writer|render|recover|accept
                              The human view (pages written to the `view_target` folder, or OPEN_SECOND_BRAIN_VIEW_TARGET): `writer` shows the one device that renders it, `writer --here` asks the current writer to hand the role to this machine at its next catch-up, `--force` takes it at once when the old writer is unreachable (it may render once more before the change reaches it); `render` runs one render pass (only the view writer writes pages, and edits made to a page become human records first); `recover <page>` lists the replaced versions of a page from the last 30 days, `--print <id>` prints one; `accept <page>` shows what the newest edit of the page the render refused for deleting most of its lines changes (rules retired, lines hidden, reworded, added) and the command that applies it, `accept <page> --apply <id>` stores exactly that edit as the owner's records (a file cut short stays refused; it is [the owner's command](#the-owners-commands), refused to an agent); --config, --json. The machine that runs `o2b store init` first becomes the view writer; it renders from its second catch-up after the claim. When two machines create a store at the same moment the lower clock wins once both claims sync, and a loser whose sync is slower than one catch-up may render once before it stops. The view writer also renders at the end of every dream pass and, at most once an hour, from the session-start hook
o2b dream owner [--here [--agent <name>] [--force] | --release]
                              The dream owner: the one device (and agent on it) that runs live dream passes on this brain. The bare form shows the owner's device and agent, whether this device is the owner, the revision and a pending transfer, and on the owner's device hands a pending request over; `--here` takes the role on this device: on a brain with no owner it adopts it, on the owner's device `--agent <name>` changes the agent at once, and on another device it records a request the owner's device releases the next time it looks (a dream pass, this status, a session start), while this device keeps refusing live passes; `--force` (with `--here`) takes the role at once without a release, for an owner device that is lost, and warns that the old owner may keep running until its first catch-up after the forced claim reaches it; `--release` gives the role up with no successor. A device that took the role by its own claim runs its first live pass from the look after the one that first saw it. On a device that is not the owner every live dream path (`o2b brain dream`, its staged `stage`/`apply`/`discard`/`retriage`, `--step heal-enrich`, `brain_dream` and the maintenance lane's dream task, which is skipped with the reason) refuses with `dream_not_owner` before it asks a model or writes anything; dry runs answer everywhere. A brain with no owner, and one whose records still live in the legacy tree, runs live passes from any device as before. The status also has a replay section (`replay` in JSON) on a brain served from the brain store: the sources the last admission read and any of them it could not read completely, the last covered window and how many windows are behind, a window admitted and not finished, the windows whose model work is still waiting in the queue (those windows are not complete), whether this device waits for the previous owner's records to sync, and whether the role was taken by force (then windows the previous owner covered may not have arrived). A release names the last window the releasing device covered; the device it goes to runs no window until that window and what it read have synced. --vault, --config, --json. Exit 0 for an answer, 1 for a refusal, 2 for a usage error
o2b dream queue [--state <state>]
                              The dream work queue: dream work that needs a model (the seven closed questions of dream, which the decision model chain answers, and the model step of a fired rollup rung), kept in the brain store until something answers it. Shows the number of items by state (waiting, leased, accepted, parked, finished, closed), how many are ready and how long the oldest ready item has waited, every parked item with its reason and the command that retries it, one line per operation with waiting items (the count, the oldest age and why they wait: `no-model`, `shadow`, `needs-local-executor`, `retry-at`, `not-reached` or `no-executor`, each with the action that changes it), and the items (`--state` keeps one state). Only the partitions this device holds are shown; a device that lost the private partition it held says that private work is unknown. Queued work waits until it is answered: no fixed rule decides it and no surface counts it as done. Readable on any device. A brain whose records still live in the legacy tree has no queue. The dream owner status (`o2b dream owner`, `brain_dream_owner`) carries the same counts. --vault, --config, --json (one JSON document with the counts, the `waiting` groups and the items). Exit 0
o2b dream queue retry <id>
                              Offer a parked item again, its failed attempts counted from zero. Refused with `dream_not_owner` on a device that is not the dream owner; a brain with no owner refuses queue changes with `dream_queue_unbound`. JSON owner refusals include the typed code. --vault, --config, --json. Exit 0, 1 for a refusal, 2 for a usage error
o2b dream queue cancel <id> --reason <text>
                              Close an item as cancelled with the reason; items that come after it are cancelled or released as their operation declares. Refused like `retry` off the owner's device. --vault, --config, --json. Exit 0, 1 for a refusal, 2 for a usage error
o2b dream queue approve <id>
                              Approve a text answer held for review (`dream.apply_drafts: review`, state `awaiting-review`); the next pass applies it. [The owner's command](#the-owners-commands). Refused like `retry` off the owner's device. --vault, --config, --json. Exit 0, 1 for a refusal, 2 for a usage error
o2b dream queue reject <id> --reason <text>
                              Reject a text answer held for review: nothing is written and the item is closed with the reason. [The owner's command](#the-owners-commands). Refused like `retry` off the owner's device; an unknown item is refused with exit 1. --vault, --config, --json. Exit 0, 1 for a refusal, 2 for a usage error
o2b dream agent [show]        The command that starts the dream agent on this machine (see docs/dream.md): the machine config key `dream_agent_command` (a preset name or a JSON array of the program and its arguments, env `OPEN_SECOND_BRAIN_DREAM_AGENT_COMMAND`) and its fallbacks (`dream_agent_fallbacks`), whether it was verified and when, the last run (the agent, the model, the items answered, how it ended, or why no session started). --config, --json. Exit 0
o2b dream agent set <preset | JSON array> [--fallback <preset | JSON array> ...]
                              Write `dream_agent_command` (and `dream_agent_fallbacks`) in the machine config. A JSON array is kept as it is: nothing is split or quoted. A changed command is unverified until it is checked. --config. Exit 0, 2 for a usage error (an invalid value names the key)
o2b dream agent check [--command <preset | JSON array>]
                              Start a real short session with the command (the configured one by default) against two canary items in a throwaway store under the device state directory, removed afterwards; nothing is written to the brain. Passes when both canaries are answered correctly and finish is called within 120 seconds, prints the agent and the model, and records the command as verified by its hash; only a verified command is used for real work. A failure says what the session did (started or not, tools listed or not, the calls it made). --config, --json. Exit 0 when it passed, 1 when it failed, 2 for a usage error
o2b dream run [--claim <token>] [--catch-up <minutes>]
                              Run a whole live dream pass on the dream owner's device and record the day (see docs/dream.md, "How dream starts"): the owner gate, the closed questions produced and asked, the decision model and the dream agent, the pass, then the outcome, all within the dream deadline. The day is closed when nothing is behind, no source has a gap and no ready work is left that this machine answers; otherwise it stays open and the next attempt waits one hour after the first failure, doubling, at most one day. `--claim` is the worker the session start started: it runs only when the trigger's claim holds that token and gives the claim back after recording the outcome. `--catch-up <minutes>` runs passes one after another, each giving the dream agent what is left of the given time while ready work and the pass's agent time last, so a backlog of questions is answered in one sitting (see docs/dream.md, "A backlog of questions"). Refused with `dream_not_owner` on another device. --vault (or --no-vault: no vault, as a check that served none starts its worker), --config, --json (one document with `run_id`, `changed`, `model_work` and `day`). Exit 0, 1 for a failed or refused pass, 2 for a usage error
o2b dream status              The state of the dream day on this machine: whether automatic dream is on (the shared setting `dream.auto`, and the machine switch `OPEN_SECOND_BRAIN_DREAM_AUTO`), the dream owner and whether this device is it, today's UTC day, whether it is closed and why not, the last run with its outcome, the retry time, then the replay and the queue summary. Writes nothing and starts nothing. --vault, --config, --json. Exit 0
o2b topic list [--scope <scope>]
                              List topics, newest first, each with its id, status, scope and title; `--scope` keeps one scope (`project:<name>` or `personal`). See docs/topics.md for what a topic is. When the store could be read only in part it lists what was read, says so (`incomplete: true` under --json) and exits 1
o2b topic show <topic> [--held]
                              One topic: its head, items and page; `--held` lists every record the topic holds with its kind, day and text, leaving out a signal that was removed or rejected. When the store could be read only in part it says so and exits 1, and a topic it did not find is refused as unreadable, not as absent
o2b topic review              Proposed merges and quiet topics (`nothing to review` when there are none); exits 1 when the store could be read only in part, since a review over a partial read is not a clean one
o2b topic create <title> [--scope project:<p>|personal] [--goal <goal>] [--description <text>] [--private|--shared]
                              Create a topic and print its id with the record id; a personal topic is written to the private partition unless `--shared`, and `--private` with `--shared` is a usage error (exit 2)
o2b topic rename <topic> [--title <title>] [--description <text>]
                              Rename a topic or change its description; the id stays, so every record and link still points at it
o2b topic status <topic> <active|waiting|blocked|on-hold|done|closed> [--resolved <YYYY-MM-DD>]
                              Change a topic's status; `--resolved` names the day a done topic was resolved. Any other status is refused (exit 1)
o2b topic goal <topic> (<goal> | --clear)
                              Set a topic's goal, or clear it with `--clear`
o2b topic assign|unassign <topic> <record>
                              Move a note, a signal or a decision event into a topic, or take it out; any other id, a lane entry or an id this machine has not seen is refused with the reason (exit 1)
o2b topic merge <topic> --into <topic>
                              Merge the first topic into the second
o2b topic split <topic> --into <topic> [--items <id,...>] [--records <id,...>] [--owner <topic>]
                              Move items the topic shows, or records it holds, to another topic; `--owner` names whose item moves when two merged topics hold an item of the same id
o2b topic link <topic> --to <topic> [--remove]
                              Link two topics, or remove the link with `--remove`
o2b topic archive <topic>     Close a topic: its status becomes closed
o2b topic undo <record>       Undo one topic record by its id
o2b topic record <topic> <decision|open-question|log-entry|milestone|question-resolved|milestone-done> [--text <text>] [--class <class>] [--reason <text>] [--item <id>] [--question <id>] [--answer <text>] [--milestone <id>] [--evidence <text>] [--owner <topic>] [--as-human]
                              Record a decision, an open question, a log entry, a milestone, a resolved question or a done milestone on a topic. It writes with agent authority unless `--as-human`; every other topic verb writes as the person who runs it. Every topic verb takes `--config <file>` and `--json`, exits 1 when the action is refused and 2 on a usage error
o2b tool-call                 Invoke an MCP tool handler from the CLI: `o2b tool-call <tool> [--tool-arg key=value]... [--vault <path>]`, each value read as JSON first, else as text, a later key over an earlier one. `brain_pulse` runs with the shell's working folder as the caller's folder and the session `OPEN_SECOND_BRAIN_SESSION_ID` names, so a raise from a project folder lands in that project (the way a session whose own server answers `server_outdated` still reaches the owner); `brain_pinned_context` and `brain_context` run with that folder too, so the first reads and writes the note of its project and the second answers with that project's rules; every other tool runs with no caller's folder. For every tool the outdated-server guard judges the version installed for the shell's working folder, as a server started there would. A subagent's or a child session's call of `brain_pulse` with `op` `write` is denied by the pulse write gate
o2b version                   Print the installed Open Second Brain version; --version is a synonym
o2b help --json               Print the command/flag manifest as JSON
o2b completions --shell zsh   Print completions for bash|zsh|fish|elvish|nushell|powershell
o2b uninstall                 Print uninstall plan; --apply-local cleans config; --remove-cli removes the CLI entries (those of the launcher first, then the launcher folder once no entry of the bin folder leads to it); --target <name> --apply also removes the instruction block this tool recorded for that host (only a lock-recorded pair is removed, an absent pair is a named skip, and the ownership entry at <vault>/.open-second-brain/instruction-block.lock.json is cleared either way)
o2b update                    Update Open Second Brain across all detected runtimes: the entries of a host that an earlier version wrote are written again, also when the host saved settings of its own since; what you changed by hand is kept (exit 4, `--force` writes it again), a host that holds no entry of ours gets none, and the file of the host as it was stays beside it as `<file>.bak.<milliseconds>`, named in the output and in `copies` under --json (Copilot CLI registers through its own command line and does not say in which file: no copy there). Then run the store migration when one is pending (see "The automatic store migration"), keep the launcher's pointer and entries when the code runs from a plugin cache (one `cli links:` line, `cli_links` under --json; this runs first, so the watch unit started next runs through the pointer it moved), keep the pulse watch unit (an existing unit is rewritten, restarted or removed only once its own file shows that it serves this update's store and, when it runs, that its main process is this store's service; otherwise it is left as it is with one `pulse watch service:` line, `pulse_watch_unit` under --json with the action `other-store`, `store-unknown` or `left`), and restart the unit of an older pulse watch service only when the unit is this product's, active, and runs the process this store's watch state names, and that state names an older version or none (it says `restarted` only once the new service names this version, else that the restart did not take, with the command to run; on macOS it waits up to 30 s until launchd has let go of the old service and tries to load the new one up to five times; when a service that ran before the update does not run after it, on Linux or macOS, the update exits 1 unless 4 or 3 applies, and names the command that starts it, `pulse_watch_lost` under --json, `null` otherwise; a newer service, a detached one, an inactive unit or a unit of another process is left as it is with the command the owner can run; one `pulse watch service:` line, `pulse_watch_restart` under --json), and on Linux and macOS narrow a machine config that grants group or other users any access to its owner's read and write bits (never wider, never created; a file its owner cannot read is narrowed too, also when the update then stops because it cannot read the config; a file of another user and a file system that keeps the old mode are an `error`; a symbolic link, a missing file and Windows are `skipped`, and so is a dry run, which says what a real run would do; one `machine config permissions:` line, `machine_config_permissions` under --json, never the exit code); --target <name> / --dry-run / --force / --json / --skip-store-migration
o2b bootstrap                 One-command harness provisioning for --target <name> (codex, grok, opencode run the adapter's idempotent apply; generic prints the payload plus manual steps; claude-code and zcode are plugin verify-only). --token mints mcp_token_<target> and prints the material exactly once - never on argv, never in a harness config; a second identical run is a byte-identical no-op; --rotate re-mints under the same name (effective on the next request, no restart); with either of the two it is the owner's command; --check verifies drift; receipt at <vault>/.open-second-brain/bootstrap.lock.json, in the device-local state instead once the machine is store-only
o2b mcp token                 Per-agent MCP token management over the vault's hash-at-rest store: mint (derives mcp_token_<agent> unless --name; a placeholder agent name, one the identity layer treats as absent, is refused with exit 2), limit, rotate, revoke, list; mint and rotate print the material exactly once with a shown-once notice, list shows metadata only and flags a live token minted under a placeholder agent name. mint and limit take --access read|write and --expires <N>d|<N>h|<ISO instant with zone>|never; a limit is refused while mcp_tokens_required is off, and --access write --expires never takes every limit away. mint, limit and rotate are the owner's commands
o2b mcp http                  The HTTP MCP server as a background service of the user (systemd user manager on Linux, launchd on macOS; elsewhere exit 2 with the foreground command): start [--host] [--port, default 7858] [--vault] [--config] [--repo] [--scope] [--writer-only] [--read-only] [--tool-profile] [--allow-tool] [--disable-tool] [--max-tools] (waits until it listens, prints pid and address; a second start exits 1), stop (drains, exit 1 when none ran), restart (the installed command with the same arguments), status [--json] (pid, address, running and installed version, restart needed, how the last one ended), logs [--lines <n>] [--follow]; takes no --api-key, and never starts by itself
o2b mcp shared                The shared MCP process behind OPEN_SECOND_BRAIN_SHARED_SERVER=on (off by default): serve --socket <path> [--watch held|auto|off] [--surroundings <json>] (what the process inherited, from the forwarder; started by the stdio forwarder, one per user, code root, version and config; `o2b brain pulse watch` starts it held), status [--json] (pid, version, held, stand-in, handed over, watch module, connections and their carriers, refused sessions), drain (finish in-flight calls, exit), handover (stop accepting, serve the open sessions to the end, exit); it exits by itself after mcp_shared_idle_exit_s (default 600) with no connection unless held
```

### `o2b version` (since v1.56.0)

`o2b version` prints the installed version and exits 0:

```console
$ o2b version
1.56.0
$ o2b version --json
{"version":"1.56.0"}
```

`o2b --version` is a synonym and renders the same line, `--json` included -
the flag is routed to the verb rather than printing a second line that could
drift from it. Both are declared in the command manifest, so shell completions
and `o2b help --json` offer them.

The verb takes no positional argument. `o2b version latest` is a usage error
rather than a print of the local version: nothing in this build learns what any
other version is, and answering a question about the latest release with the
installed one would be the wrong answer wearing the right shape. The MCP
handshake has always carried the same fact as `serverInfo.version`, and both
now read one constant.

### `o2b install` exit codes

Every code the verb can return, in one table. A CI script that gates on
`o2b install --check` should branch on these rather than on the printed
table:

| Code | Meaning                                                                                                                                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Success, or `--check` found no drift. A target the operator never installed reports `not-installed` and still exits `0`                                                                                           |
| `1`  | I/O or runtime error during `--apply`                                                                                                                                                                             |
| `2`  | Usage error: unknown `--target`, a bad `--format` value, a vault that is not configured, or `--read-only` / `--allow-writes` where it does not apply                                                              |
| `3`  | `--check` found drift in at least one target                                                                                                                                                                      |
| `4`  | `--apply` hit a managed block or a registration changed by hand; re-run with `--force` to overwrite it                                                                                                            |
| `5`  | `--check` found a runtime it proved unreachable (since v1.46.0), or a registered server that does not answer or lacks a tool                                                                                      |
| `6`  | `--apply` refused for want of consent in a non-interactive run (`--json`, CI, no TTY), or the prompt of an interactive run was answered no; nothing was written, and the headless refusal names `--yes` on stderr |

Code `5` is a behaviour change, and a breaking one for any script that
treated a zero exit as "everything is fine". Before v1.46.0 a
`mcp-unreachable` verdict shared exit `0` with `not-installed`, so
`o2b install --check` reported success for a runtime whose own adapter had
just failed to reach it - the one verify state backed by a live query
rather than a file read. The two answers no longer share a code.

Code `6` is a behaviour change too, and breaking for headless scripts:
`--apply` writes nothing until something consents - a `--yes` flag, or a
human answering the one prompt on an interactive terminal. `--check`,
`--plan` and dry runs never prompt and never gate.

A refusal never exits 0, across the command line: a guarded write that
needs its consent flag in a non-interactive run (`--yes`; `--force` for
`o2b brain merge` and `o2b brain entity merge`), and the same write whose
`[y/N]` prompt is answered no, both exit with that verb's refusal code and
write nothing. That code is `6` for `o2b install`, `o2b brain lessons approve`,
`deny` and `refresh-blocks`; `1` for `o2b state migrate`, `o2b state
rollback`, `o2b brain upgrade`, `o2b brain rollback`, `o2b brain merge`,
`o2b brain entity merge`, `o2b brain doctor --repair --apply`, `o2b brain
protect` and `o2b brain unprotect` (the headless form of `o2b state` exits
`2`). A prompt answered no used to exit `0`. `o2b brain upgrade --dry-run`
exits `1` when a managed file could not be read or planned (its `ERROR`
line names it; an unreadable `_brain.yaml` used to print `EACCES` and exit
`0`).

Drift outranks unreachable when both are present, and the order is the
operator's repair order rather than a severity ranking: a runtime can be
unreachable BECAUSE its config drifted, so `--apply` is the first move
and a liveness verdict taken over a wrong config means nothing.

`mcp-unreachable` is reachable only from an adapter that asks a runtime CLI
whether the servers are registered. Two targets can produce it: `copilot-cli`
(`copilot mcp list`) and, since v1.50.0, `codex` (`codex mcp list`) - see
[`install/copilot-cli.md`](../install/copilot-cli.md) and
[`install/codex.md`](../install/codex.md). Those are exactly the two rows of
`src/core/runtime/host-facts.ts` that declare a `hostProbe`; every other
adapter verifies off disk, so it can report `ok`, `drift`, or
`not-installed` but never `mcp-unreachable`. What a refuting probe MEANS
differs between the two install modes - see "Host probes and what a verify
proves" below.

### The check of a connection

`o2b setup`, `o2b install --check` and `o2b doctor --readiness` start each
server of Open Second Brain that the file of a host names, with the arguments
and the environment that stand there, ask it for its tools and end it. The
file is the one the host itself reads, whatever path the install record holds.
Each connection gets one of these outcomes:

| Outcome             | When                                                                                                                                              | `setup` | `--check` | `doctor --readiness` |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- | -------------------- |
| `passed`            | It lists every tool this version serves for the same arguments and settings                                                                       | `0`     | `0`       | `0`                  |
| `failed`            | A tool is missing (up to ten are named), or the program or its folder is absent, it ends early or answers with something that is not the protocol | `5`     | `5`       | `1`                  |
| `failed`, no answer | It started and did not answer in time                                                                                                             | `5`     | `5`       | `6`                  |
| `failed`, not found | The entry names a program without a path, and your search path has none of that name; the host may have another search path                       | `5`     | `5`       | `6`                  |
| `not checked`       | It could not be tried, or the result would say nothing (below)                                                                                    | -       | -         | -                    |

`--check --json` lists the outcomes under `connections`. `setup --json` has
them in `steps` and in `verification`, each named `connection <entry>`, or
`connection` alone where the outcome is that of the host and of no entry; in
`verification` a passed one reads `ok`.

`not checked` always names the reason and never changes the exit code. It
stands for an address, an entry that is switched off or cannot be read, a host
that keeps its servers elsewhere, and an entry the host completes before it
starts it: one with a placeholder such as `${env:NAME}`, or with an `envFile`
where the host has that key. A command that is not ours is started too, but
the tools it should list are then only a guess: when one is missing it is
named, and the result is `not checked`. Where nothing of a host could be
tried, `setup` asks a server inside its own process instead and exits `1` when
that fails; a run that already ends with another code, such as `7` for a host
whose last step is yours, keeps it and names the failed check in its report.

A tool that a chosen tool profile withholds is not missing. A server that is
started only for this check does no upkeep of the brain; one of an earlier
version does what it does for its host. The check uses the search path of your
shell, starts the server in the `cwd` of the entry where the host has that key
and else in your home folder, and does not try a shared server behind the
command, which `o2b mcp shared status` reports.

### `o2b doctor` exit codes

| Code | Meaning                                                                                       |
| ---- | --------------------------------------------------------------------------------------------- |
| `0`  | Every check passed, and with `--readiness` every probe answered                               |
| `1`  | At least one check FAILED, or with `--readiness` at least one probe proved its surface broken |
| `6`  | With `--readiness`: no check failed, and at least one probe could not find out                |

Code `6` is a behaviour change for `--readiness` runs and is deliberately
the number `o2b search check` already spends on a probe that did not
complete; a test asserts the two cannot drift. A probe that exceeded its
per-check budget used to be counted as a failure and exit `1`, so the same
healthy machine exited `0` when idle and `1` when loaded - the verdict was
a property of the load average rather than of the installation. Such a
probe now reports `unknown` with the elapsed budget as its reason, and an
unmeasured surface is not folded into the `0` that would claim it was
checked either. A proved failure outranks an unmeasured probe, so `1`
never hides behind `6`.

### What keeps AGENTS.md from Claude Code

Claude Code reads `AGENTS.md` from version 2.1.277, and by default only
where no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` stands in the
working folder or above it. While `AGENTS.md` of the vault carries the block of
Open Second Brain, `o2b doctor --readiness` therefore names:

- each such file in the vault, with the line that imports `AGENTS.md` into it;
- each such file above the vault, where Claude Code is present, with the
  setting "Project instructions" that makes it read both;
- that setting when it keeps `AGENTS.md` out, and the built-in plugin that
  reads it when it is switched off;
- a Claude Code below 2.1.277, when only `AGENTS.md` carries the block.

A file that carries the block, or imports one that does, clears the finding.
`~/.claude/CLAUDE.md` does not count. A symbolic link is not followed and is
reported as unknown, with the note that the file tools of Claude Code refuse
to write through it. A file that `claudeMdExcludes` covers is named without
changing the result. Managed settings and the `--settings` file of one session
are not read. No text of a file is printed.

The probe `host_skills` asks `claude plugin list --json` in the vault and
names each skill of Open Second Brain that Claude Code does not offer, because
the plugin is disabled or its copy lacks the skill. Installations of other
projects do not count. The other hosts are listed as unknown, without changing
the result.

The `--json` shape gains `readiness_summary` (`probes`, `failed`,
`unknown`) beside the existing `readiness` array whenever `--readiness` is
passed, so a caller reads the same three-way answer the exit code carries;
`ok` is read off that exit code, and being two-valued it means only "not
established as healthy" when false.

### `o2b doctor selftest` (since v1.64.0)

Plain `o2b doctor` proves configuration, and two of its checks write probe
files, but none opens the search store - so a machine can pass every check
and still be unable to init, migrate, index, search or survive concurrent
writes. The selftest verb drives a real throwaway store end to end on
temporary storage only: open and migrate, an index pass, a document upsert,
keyword and trigram search, a concurrent-write roundtrip through the real
writer lock, delete, close - stopping at the first failure, each stage
reported as a doctor-check-shaped entry that names the fault and the fix.
The harness never opens the configured vault (its store is pinned inside
the temp tree it removes on every exit path), writes nothing to the brain
store this machine uses, and never reaches a provider
(the semantic lane is forced off; `o2b search check` answers that
question). `--json` carries no timestamps, paths or durations, so two
healthy runs on one machine stringify byte-identically. Exit codes reuse
the doctor table above: `0` every stage passed, `1` a stage failed, `6`
the harness itself could not run (temp storage unavailable), because it
then established nothing about the store.

### The launcher of a plugin-cache install (since v2.3.1)

The commands on PATH of a Claude Code plugin install do not lead into the
cache, where the host replaces a version folder at every update. They lead
to a launcher in `open-second-brain/launcher` of the data folder
(`${XDG_DATA_HOME:-~/.local/share}` on Linux and macOS, `%LOCALAPPDATA%` on
Windows): four scripts, `o2b`, `o2b-hook`, `o2b-mcp` and `vault-log` (`.cmd`
on Windows), that run `scripts/<name>` of the one root their `pointer` file
names and nothing else. The pointer is moved only by the code of the folder
it comes to name, under one rule:

- a session start sets it to its own folder when the pointer is missing,
  when the host's install record (`installed_plugins.json`) names that
  folder for the machine, or, with no entry for the machine, for the
  working folder or its nearest parent (a project-only install), an update
  and a rollback alike, or, while that
  record cannot be used, to repair a pointer whose root is gone when the
  version in its path is not newer than the running one;
- `o2b install-cli` and `o2b update` follow the same rule and, in addition,
  set a dead pointer whose path names no version; `o2b install-cli` run
  from a folder the record does not name changes nothing, exits 1 and names
  the `scripts/o2b install-cli` of the installed folder;
- in every other case the pointer is left, so a session of an earlier
  version after an update, or of a newer one after a rollback, never moves
  the commands on PATH. After an update they follow at the first session of
  the installed version; when the host removed the pointed folder first,
  `o2b`, `o2b-mcp` and `vault-log` print one line saying so and exit 127 (`9009` on
  Windows) and `o2b-hook` prints it and exits 0, until that session starts.

The pointer holds exactly one absolute path on one line, at most 4096
bytes, with no control character and no quote (on Windows also none of
`% ! ^ & | < >`); the scripts check that before they name any target and
treat any other text as unusable, with the same line and exit code, and a
root whose path would break the rule is refused by the writer with its
reason. On Linux and macOS the folder (0700) and the pointer (0600) must be
the user's and neither writable by its group or by others, nor the pointer
a symbolic link: otherwise the scripts run nothing, as root too, and print
one line naming `install-cli`, which resets the modes. A launcher script
whose body, kind or mode (0755) is not the one this version writes is
written again at the next step.

The same session start moves an entry of `~/.local/bin` that leads, or
dangles, into `scripts/<name>` of a plugin cache to the launcher, and leaves
every other entry alone: it never creates one. `o2b install-cli` from a
cache folder creates the missing entries and moves the ones of any Open
Second Brain install, a checkout's included, so a machine whose entries lead
to a checkout (a Codex clone, a Hermes link) runs it only from its own
install; from a checkout it links the entries to the checkout's scripts and
leaves the launcher folder in place. When the host's record or a version
folder is not trusted (a link, another owner, writable by others, writable by
a group that is not the user's primary group, larger than 1 MiB, not parsing,
naming no installed version) `o2b install-cli` prints the reason and the
pointer follows the rule without the record; the `cli_launcher` check of
`o2b doctor` reports the entries, the pointer, the version the record installs
for the user and every such reason, and whether the launcher's scripts and
modes are in order. An entry counts as written only when it leads to
exactly the launcher's script of its name; `o2b install-cli` writes any
other entry into the launcher folder again, and adds its bin folder
(`--bindir` included) to the launcher folder's list `bindirs`, all while
it holds the launcher folder's lock. When the launcher folder holds a newer
format, which an older version leaves whole, a bin folder its list does not
name gets no entry: `o2b install-cli` exits 1 and names the newer version's
`install-cli --bindir <folder>` to run instead.
`o2b uninstall --remove-cli` removes the entries of its bin folder that
lead to the launcher or into its own `scripts/` first, then the launcher
folder, unless a bin folder of that list still holds an entry that leads
to it: then the folder stays and the output names that bin folder. It does
this under the same lock, waiting up to ten seconds for a step that holds
it; when the lock stays busy it removes its own entries, leaves the
launcher folder in place, says so and exits 1.

`o2b update --json` reports the step as `cli_links`: `pointer` (`set`,
`kept`, `refused`, `not-installed-version` or `not-plugin-cache`), `root`
(the root the pointer names after the step, or `null`), `entries` (one item
per name with `moved`, `unchanged`, `skipped` or `refused` and its `target`)
and `reason`. The outcome never changes the exit code; `--dry-run` does not
run the step and reports `null`.

### The role of an agent session

`o2b doctor` reports `session_role`: the variable
`OPEN_SECOND_BRAIN_SESSION_ROLE=child`, which declares an agent session that
works for another one, what it changes, and what the current shell declares. It
is never a fault. See [Sessions that work for another
session](how-it-works.md#sessions-that-work-for-another-session).

### The automatic Brain upgrade check

`o2b doctor` reports `self_heal_upgrade`. After a plugin update the
full-scope `o2b mcp` server and the `SessionStart` hook bring a stale
`_brain.yaml` / `_BRAIN.md` current in a detached worker
(`o2b brain upgrade --self-heal`, not an operator flag). A failed attempt
is recorded per device in `.open-second-brain/self-heal-upgrade.json`, and
the check then fails with the error, the time of the last attempt, the
number of consecutive failures and the time from which the next automatic
attempt is due; its fix is `o2b brain upgrade --dry-run`. The same record
appears in `o2b brain status` as the `self-heal-upgrade-failed` problem
and at the end of `o2b brain upgrade --dry-run` / `--check` output (JSON:
`self_heal_failure`).

The next automatic attempt waits a cooldown of one hour, doubling with
each consecutive failure up to 24 hours, instead of repeating the same
failing upgrade on every start. `o2b brain upgrade --apply --yes` ignores
the cooldown and clears the record once nothing is pending.

### The automatic store migration

After an update, the full-scope `o2b mcp` server and the `SessionStart`
hook also check whether this machine still keeps its brain in the legacy
`Brain/` tree. When a migration is available and the machine has not opted
out, they claim a per-vault worker lock and start a detached
`o2b brain migrate-store --auto <token>` worker (not an operator flag),
which runs the managed-file upgrade, the dry run, a few cheap checks (the
device id, a readable store that holds `shared`, the free disk, the gate of
another migration) and then `o2b brain migrate-store` itself, resuming an
interrupted run. While it runs, the status block and doctor say how many
legacy items it has imported of about how many. The dry run refuses when it finds an unmapped entry or an
item it cannot parse: the attempt then names them and
`o2b brain migrate-store --dry-run`, and the person decides. With no store
yet, the worker creates one at the configured root, unless the synced
Brain log shows that another device already started migrating this vault
(its store has not arrived yet): the attempt then waits for it, and the
next starts start no worker until that store arrives or a day has passed
(the look reads only each other device's newest two log shards, and only
their ends).

The lock, the failure or waiting record and the one-time notice live in
this machine's device-local state, in
`<state dir>/open-second-brain/stores/auto-migration/<vault key>/`, never
in the vault and never synced, and in the same place before and after the
switch. The lock is held for as long as its worker runs, however long the
migration takes, and is taken over as soon as that process is gone. A
start judges a running worker or migration by its process id and age
only, never by running another program such as `ps`; the worker and the manual verb
check the process exactly. Each
attempt records itself before it starts, with the cooldown a failure would
start (one hour, doubling to a day), and replaces that record with its
outcome; an attempt that is killed, or that cannot write its outcome, still
holds the next starts off, except that a run killed while it held the
migration gate is resumed by the next start at once. A machine that
switched but whose run did not finish its last steps (the vault binding,
the view writer claim, the gate) is finished by the next start. Finishing
that switch, or resuming an attempt killed while it held the gate, is not
a new migration: it runs whatever `auto_store_migration` says, which only
governs starting one. A machine rolled back with `--rollback` is never
migrated again on its own, whatever the setting; `o2b brain migrate-store`
migrates it again.

Doctor reports a failure as the `store-migration-failed` warning with the
reason and the command to run by hand, and the `migration-available`
advice says what the next start will do. A later machine waiting for the
first machine's migration is recorded with no cooldown. `o2b status --json`
carries the state in `store.migration.automatic` (`state`: `not_needed`,
`pending`, `running`, `waiting`, `failed`, `done` or `rolled_back`;
`next_start`;
`manual_command`; `setting_problem` when the setting below holds a value
it does not recognise), and `o2b brain upgrade --dry-run` in
`store_migration`. Failure texts are kept and shown with control
characters replaced and home directories reduced to `~`.

| Config key             | Environment variable                     | Default | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ---------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto_store_migration` | `OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION` | on      | Machine config only. On for `true`, `1`, `yes`, `on`; off for `false`, `0`, `no`, `off` (any case; surrounding space and a trailing ` # comment` are ignored). Any other value, a key with no value, or a machine config that cannot be read turns the automatic migration off, and doctor and status name the value. Off wins: when either the key or the variable says off, it is off, and the variable can never turn the migration on over a config opt-out. A blank variable counts as unset. With it off the migration is offered by doctor, status and `o2b update` and never started; an automatic attempt that already started (a switch that did not finish, a run killed with the migration gate closed) is still finished |
| `auto_legacy_removal`  | `OPEN_SECOND_BRAIN_AUTO_LEGACY_REMOVAL`  | on      | Machine config only, read like `auto_store_migration` (fail closed, off wins, the variable can only turn it off). Whether a switched machine moves the legacy `Brain/` tree and `.open-second-brain/` out of the vault on its own once every device of the migration cohort switched or is retired, through `o2b brain migrate-store --remove-legacy` and its refusals. Off whenever `auto_store_migration` is off                                                                                                                                                                                                                                                                                                                    |

`o2b update` ends with the same step in the foreground, with progress on
stderr, and names the outcome in its text and in the `store_migration`
field of `--json` (`outcome`, `error`, `manual_command`); a failed
migration never changes its exit code. `o2b update --skip-store-migration`
skips the step once. A manual `o2b brain migrate-store` exits 1 while the
automatic worker of this vault runs (a lock whose worker is gone refuses
nothing); `--dry-run` stays available. A manual migration that succeeds
clears whatever the automatic migration had recorded.

Since v1.73.0 an upgrade applies exactly the plan it showed.
`o2b brain upgrade --apply` and the automatic worker plan once and apply
that plan; each planned row records the bytes it was read with, or that
the file was absent. A managed file that changed on disk after the plan
was read is refused before the snapshot is taken: nothing is written, and
the message names the files and advises `o2b brain upgrade --dry-run` to
review a plan that reads the edit. Each write checks the file again right
before it replaces it, so an edit that lands mid-apply is left as it is;
when earlier files were already rewritten the message names them and
advises the same dry-run re-plan; a rollback is deliberately not
offered, because the pre-apply snapshot predates the rewritten files,
so its own drift guard would refuse it, and forcing it would destroy
the edit. With `--apply --json`
a refusal prints `{ "ok": false, "error", "run_id", "drifted" }`, where
`drifted` lists the refused paths. A file that holds bytes which are not
valid UTF-8 and was not edited still upgrades.

`Brain/_BRAIN.md` carries a `template_revision:` line in its frontmatter
(a manual without it is revision 0). Devices that share one vault through
a file sync may run different releases, and an older release used to
rewrite the manual a newer release wrote back to its own template, while
the newer release upgraded it forward again on its next start, each step
behind a pre-apply snapshot. A manual whose revision is higher than the one
this release ships is now left as it is, by the automatic upgrade and by
`o2b brain upgrade --apply` alike: the plan row is a no-op, the dry run
prints `kept; written by a newer release (template revision N, this release
ships M)` (JSON: `ahead_revision` on the row), and `o2b brain status` lists
the `managed-file-from-newer-release` problem until Open Second Brain on
this device is updated. A manual from the same or an older revision is
upgraded as before. Releases from before the stamp do not know the rule,
so a device still on one of them keeps rewriting the manual until it is
updated. `_brain.yaml` needs no stamp: its merge only adds missing keys
and never rewrites or removes one, so two releases cannot undo each other.

### The codegraph partner check

`o2b doctor` consults the optional [codegraph](https://github.com/colbymchenry/codegraph)
partner when its CLI is on PATH and the working directory is a code
project, by spawning `codegraph status -j <repo>` once per discovered
project. That costs about 0.7 s against a warm `HOME` and about 5 s
against a cold one, because the partner caches under `HOME`.

`partner_codegraph_disabled: "true"` in the config file, or
`OPEN_SECOND_BRAIN_PARTNER_CODEGRAPH_DISABLED=true` in the environment,
turns that consultation off. Default off, so the doctor behaves exactly as
before unless the switch is set. It is a config key rather than a flag
because the fact it records ("the partner is installed on this machine and
asking it costs seconds") is a property of a machine, and because the
three callers of the doctor include the MCP `vault_health` tool and the
OpenClaw extension, which take no flags. `o2b partner codegraph report` is
unaffected: an answer the operator asked for directly is never suppressed
by a switch about background cost.

A doctor run with the switch on still prints a `code_graph` line saying
which switch silenced it, so a check that did not run is distinguishable
from one that ran and passed. A machine with no codegraph CLI, and a
directory that is not a code project, still both print nothing at all -
those two remain indistinguishable from each other in the doctor's output.

### `o2b install --friction` (since v1.50.0)

```text
o2b install --friction                       Every registered runtime, one row per capability dimension
o2b install --friction --target <t>          One runtime
o2b install --friction --base <a> --compare <b>
                                             Only the dimensions the two answer differently
```

A REPORT, and it exits `0` whatever it finds: the matrix has no notion of
a bad answer, only of an honest one. The only non-zero exits are usage
refusals - an unknown runtime name (the message lists the registered
ones), `--target` combined with the diff pair, or a diff missing half of
its pair. `--json` emits the same values under a `friction` key, and the
diff under `friction_diff`.

Six dimensions, computed from `src/core/runtime/host-facts.ts` and from
the live adapter rather than from a table maintained beside this page:

| Dimension             | What the cell answers                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `install-mechanism`   | the step kinds the adapter's own plan uses - `json-merge`, `managed-block`, `subprocess`, `file-copy`, `symlink`, `print` - with the artifact paths it writes on the citation line                     |
| `tool-ceiling`        | the host's published per-workspace tool limit: `declared: N tools` with its source, `unbounded` with its source, or `unknown` with the reason nobody has one                                           |
| `tool-profile`        | the profile the generated registration will actually carry, and which tier of the ladder produced it; `not carried` for a target that writes no MCP command line at all                                |
| `verify-evidence`     | what a `--check` on this target is evidence OF: `host probe: <command>` for a runtime that can be asked, `configuration comparison only` for one that cannot                                           |
| `session-transcripts` | the transcript roots this adapter DECLARES, resolved against the machine, with each root's glob and on-disk format. Declared, not measured - whether the directory exists here is a discovery question |
| `session-parser`      | which adapter in this build reads those roots, or `none ships` naming the format nothing parses                                                                                                        |

A diff prints only the differing dimensions and COUNTS the rest, because a
diff that reprints everything is the table the reader already asked to
skip; the count is what stops the silence reading as "there was nothing
else to compare".

Three dimensions were considered and deliberately left out rather than
guessed at, and `src/core/install/friction.ts` records why: whether the
host takes MCP at all (no structural fact distinguishes a managed block
that registers servers from one that does not), whether lifecycle hooks
are wired (one adapter knows, privately), and whether runtime identity is
stamped (applied at apply time, and no read-only adapter surface carries
it). Each becomes derivable the day the adapter contract states it.

A cell whose input cannot be resolved reads `unresolved` and carries the
obstacle. That is how a `Brain/_brain.yaml` this run cannot parse arrives:
the ladder below refuses rather than defaulting, and a report that turned
that refusal into a stack trace would stop being total.

### Host probes and what a `verify` proves (since v1.50.0)

An adapter whose runtime publishes a way to ask it now asks. The two
declared probes are `codex mcp list` and `copilot mcp list`; both are
keyless, start no model turn, and write nothing. A clean `--check` on
those targets prints what the host said - beside what the config file
declares where an artifact backs the registration, and instead of it where
the host's own registry is the only record.

The blanket note `configuration comparison; no MCP handshake attempted`
survives only where no probe is declared. Where one IS declared and could
not run, the check says which obstacle it hit - so a skip is never
rendered as a handshake:

```text
host probe skipped: `codex` is not on PATH
host probe skipped: `codex mcp list` exited 1: <the command's first line of stderr>
```

The wait is capped at **10 seconds**. A host CLI that blocks on a network
call or an interactive authentication prompt would otherwise hang a
synchronous `--check` with no message; past the cap the child is killed
and the kill becomes one more named skip.

The probe runs under the adapter's own injected `HOME` and environment,
not the ambient process environment, so a relocated `CODEX_HOME` cannot
verify `ok` against the operator's real `~/.codex`.

**A refuting probe means two different things**, and which one it means
depends on whether an artifact backs the registration:

| The host answered "not registered", and                                                                                                             | Verdict           | Repair                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| this build wrote an artifact and that artifact still matches the canonical payload                                                                  | `mcp-unreachable` | restart the runtime so it reloads its MCP configuration; re-applying would rewrite bytes that are already correct |
| the host's own registry IS the record (`copilot mcp add` leaves no file; a Codex `config.toml` that declares no tables has no artifact to be right) | `drift`           | `o2b install --target <t> --apply`                                                                                |

A probe that could not RUN refutes nothing. Demoting a correct install
because a binary was absent would be the same over-claim as a blanket
`ok`, pointed the other way.

### Tool ceilings, `--host-target`, and the tool-profile ladder (since v1.50.0)

**The ceiling vocabulary has three states and `unknown` is never read as
`unbounded`.** `declared` carries a number and the place it is published;
`unbounded` carries the place the ABSENCE of a limit is published;
`unknown` carries the reason nobody has established one. Collapsing the
third into the second is the misleading default the whole substrate exists
to remove, because the layer above it selects a tool surface fail-open.
Today exactly one row is `declared`, at 40 tools across every enabled MCP
server, and no row is `unbounded`; the member exists so a host
that documents "no limit" is not recorded as unchecked.

**`o2b mcp --host-target <runtime>`** tells a running server which runtime
launched it. Install adapters write it into the registration they generate;
an unrecognised value is refused with exit `2` naming the known ids, rather
than dropped - silently ignoring it would report the ceiling as unchecked on
a host that publishes one. Its only other use is as the fallback for
`--harness` below.

**`o2b mcp --harness <id>`** (since v1.70.0) names the harness the server
runs under, so `brain_context` can render the operator's
`Brain/standing-rules/harness/<id>.md` (see "Scoped operator rules" in
[`how-it-works.md`](how-it-works.md)). The list is closed: `aider`,
`claude-code`, `codex`, `copilot-cli`, `cursor`, `gemini-cli`, `generic`,
`grok`, `hermes`, `kiro`, `openclaw`, `opencode`, `pi`. Without it the
server takes `--host-target`, and with neither it matches no harness
file. An unrecognised value exits `2`:

```
$ o2b mcp --harness nope
o2b mcp: invalid --harness value: "nope"; expected one of: aider, claude-code, codex, copilot-cli, cursor, gemini-cli, generic, grok, hermes, kiro, openclaw, opencode, pi
```

Both refusals echo the value as a JSON string with every control
character escaped; a refused `--host-target` value was echoed raw before
v1.70.0.

The Claude Code plugin registers both of its servers with
`--harness claude-code`, and the Hermes plugin launches its bridge with
`--harness hermes`.

`second_brain_capabilities` reads it back and reports a `host_ceiling`
object beside the tool counts: `target`, `kind`, `max_tools`, `source`,
`reason`, and `within_ceiling` (the ADVERTISED count against the limit,
which is what `tools/list` hands the host). A server nobody told - started
by hand, or by a payload written before the flag existed - reports
`kind: "unknown"` with a reason naming the flag and the command that
regenerates the registration. An unchecked ceiling is never an absent one.

**The tool-profile ladder has three tiers, highest first**, and the
generated registration is what it parameterises:

| Tier | Source                                                                                                                       |
| ---- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1    | `install.tool_profile` in `<vault>/Brain/_brain.yaml` - the COMMITTED tier                                                   |
| 2    | `mcp_tool_profile` in the machine-local `config.yaml`                                                                        |
| 3    | the host's own `RUNTIME_FACTS` row - `catalog` for the one host that declares a tool ceiling, nothing for every other target |

Tier 1 above tier 2 is the reverse of the guess, and it is the point.
Install verification works by RE-CONSTRUCTION rather than a stored hash, so
two machines cloning one vault must rebuild the same bytes; a stale key in
one operator's `~/.config/open-second-brain/config.yaml` outranking the file
their teammate committed would make each machine report the other's correct
install as drift.

**There is no environment tier, and its removal is the reason to state the
rule.** `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE` used to sit above all three. It
cannot: `verify()` rebuilds the expected artifact from the `InstallEnv`, so
an input present on the apply invocation and absent on the next one makes a
CORRECT install report drift - and the fix it offers would silently
downgrade the profile the operator asked for. Every surviving tier is a
file, and a file is still there tomorrow. The variable still selects the
surface of the RUNNING server, which is the per-process act it is good for;
it does not reach a generated registration.

The bottom tier resolving to nothing is not the same answer as `full`: it
leaves the surface unnamed, which is the flag-free registration every host
had before the ladder existed. An unknown profile NAME in either file tier
is a hard refusal listing the valid names, as it is for the running server,
which refuses to start on one (`o2b mcp` exits `2`) rather than serve the
full surface: generating an artifact for a profile that does not exist
would install a surface the operator never named.

Three of the ten targets carry neither dimension, because they write no MCP
command line for a flag to land on: `generic` prints a payload for a host it
was never told the name of, `aider` is wired through a managed YAML block
and a sidecar context file, and `pi` is a skill symlink.

### A host that may only read

```bash
o2b install --target codex --read-only            # the plan
o2b install --target codex --read-only --apply    # write it
o2b install --target codex --allow-writes --apply # give the writer back
```

`--read-only` registers one server in the host, `open-second-brain`, started
with `o2b mcp --read-only`, and takes the entry `open-second-brain-writer`
away where it is there. The agents of that host search and read the brain; a
call that writes is refused (see "A server that only reads" in
[`mcp.md`](mcp.md)). The plan shows it as `seat: read-only`, and `--json`
holds `read_only: true`. `o2b setup --target <host>` takes the same two
flags.

- **Hosts that take it:** `codex`, `copilot-cli`, `cursor`, `gemini-cli`,
  `generic`, `grok`, `kiro` and `opencode`. For `aider` and `pi`, which have
  no server entry, and for a plugin host in `o2b setup`, the flag is refused
  with exit `2`. The servers of a plugin host only read when the variable
  `OPEN_SECOND_BRAIN_MCP_READ_ONLY` reaches them, and an entry written by hand
  can hold `--read-only` itself.
- **The choice is kept.** It is written into the install record, and
  `o2b update`, `o2b install` and `o2b setup` without a flag keep it.
  `--check` expects the one entry. `o2b uninstall` forgets it. `generic` keeps it
  only for a file it writes with `--out`: what it prints is not recorded, so give
  the flag each time.
- **A vault you sync with its brain in files shares the install record,** and
  the choice with it. A new machine then gets the one entry too; give it the
  writer with `--allow-writes`. On a machine that has both entries `--check`
  and `o2b update` say that the entry was changed by hand: run the install
  there with `--read-only --apply --force`, or with `--allow-writes --apply` to
  keep both. That one needs `--force` too where the entries there are not as this
  version writes them.
- **`--allow-writes`** gives the second server back. With `--apply` it is
  [the owner's command](#the-owners-commands); without, it shows the plan.
- **Usage errors, exit `2`:** both flags together, either one without
  `--target`, and either one with `--check` or `--friction`.

What it does not do:

- The hooks of the host still record its sessions, and the instruction block
  in `AGENTS.md` or `GEMINI.md`, which every host of the vault shares, still
  names the writing tools.
- An uninstall followed by an install gives both entries again, and an agent
  with a shell can run those. It can run other `o2b` commands and edit files
  too. The flag keeps a well-meant agent from writing; it does not hold a
  hostile one that has a shell.
- A version of Open Second Brain from before the flag does not know it: its
  server refuses to start on such an entry, and its update or install writes
  both entries again. Update every copy of `o2b` on the machine first.

### The committed `install:` block (since v1.50.0)

An optional `install:` block in `<vault>/Brain/_brain.yaml` carries the two
settings that parameterise GENERATED output:

```yaml
install:
  tool_profile: catalog # full | writer | catalog | recall | minimal | working
  hook_timeout_seconds: 10 # 1..600; the generated Grok hook entry's cap
```

Both live in the vault rather than in the machine-local config for the
reason the ladder above gives: verification is re-construction, so a knob
only one machine can see makes the other report drift it cannot explain and
re-apply a file that was already correct. `hook_timeout_seconds` bounds a
generated lifecycle hook entry: `0` is not "no timeout" in any host that
reads these entries - it is a hook killed before it can run - and ten
minutes is the ceiling, past which the value is a unit error rather than an
intent. Both bounds are hard errors at load, never clamped, because a
clamped timeout is indistinguishable from one nobody set. Each key has a
machine-local counterpart one tier down - `mcp_tool_profile` and
`install_hook_timeout_seconds` in `config.yaml` - which the block outranks.
Open Second Brain 2.7.1 and earlier refuse `working`: set `full` before you
return to one of them, and keep it out of the `_brain.yaml` of a shared vault
while a machine stays on one ([what refuses it](mcp.md#the-working-profile)).

An **unreadable** `_brain.yaml` REFUSES rather than defaulting. An absent
config is a vault with no settings to contradict; a malformed one is
settings that exist and are not in force, and a writer cannot infer intent
from bytes it could not parse. With the environment tier gone the vault tier
is read on every resolution, so the refusal is unconditional - before, an
environment variable short-circuited the ladder above it and a broken vault
config went unnoticed for exactly those runs. `o2b install --friction` is
the one surface that reports the refusal in a cell instead of raising,
because it is a report and generates nothing.

## Brain (observing memory)

````text
o2b brain init                Bootstrap Brain/{inbox,preferences,retired,log,.snapshots}/ + _brain.yaml + _BRAIN.md; --starter drops the bundled example set; refuses (exit 1) where the vault has no Brain/ and its store holds records, is used by another machine or cannot be read, and names `o2b init --vault` or the reason; a missing `vault-id.json` is written again with the id the store in the vault records, and is refused (exit 1), with what to copy, where the store holds this vault but does not tell its id; it prints the id it took and where that was recorded (`vault_id` under `--json`), and writes the missing marker of a `Brain/` folder on a machine that already uses the store too
o2b brain feedback            Record one taste signal (--topic, --signal, --principle, --scope, ...); --scope is optional and falls back to feedback.default_scope from _brain.yaml when set; --about person|project|environment (with --facet identity|tone|working-style|personal-project for a person, --project <name> for a project) says whom the rule is about, without it the rule is unclassified; a person rule that names a project the store knows or holds a path, link, branch, command line, version or file name is refused (exit 1) and counted as a strike against the agent
o2b brain rules               unclassified [--limit <n>] [--after <id>] | classify <pref-id>... --about <subject> [--facet <f>] [--project <name>] | check [--dry-run] | restore [<pref-id>...] [--apply --expect-hash <hash>] [--json] - whom the confirmed rules are about: `unclassified` lists the rules with no subject, `classify` sets the subject of up to 100 rules as the owner (human authority, wins over an agent's, never checked; [the owner's command](#the-owners-commands), refused to an agent), `check` holds back from about-me.md the person rules an agent classified that name a project the store knows or hold machine text and counts a strike for each (the nightly pass runs it too). Nothing is deleted or retired. `restore` lists the rules the nightly pass retired before a use of theirs had arrived, with what decides and a hash, and writes nothing; `--apply` with that hash brings exactly those back ([the owner's command](#the-owners-commands); [the dream pass](dream.md#a-rule-retired-before-its-use-arrived)). MCP: `brain_rules` (`restore` is the CLI's alone)
o2b brain repair              status [--json] | run [--dry-run] [--rule <id>] [--json] | undo (--run <id> | --rule <id>) [--target <target>] [--dry-run] [--json] | withdraw <rule> [--json] - the content repairs: `status` lists the repair rules with what each declares, the kill switch (`repairs.off`, `O2B_REPAIRS_OFF`), the back-offs and the last runs; `run` runs them now in the foreground (a session start runs them by itself in a detached worker, `run --worker`), and `--dry-run` writes no byte and names every target a run would change; `undo` is the owner's: what the named repairs wrote no longer counts and their targets are exempt from the rule from then on, also for the same repair another machine made; `withdraw` is the owner's too: it ends the store requirement of a rule, which no release publishes again (both are [the owner's commands](#the-owners-commands), refused to an agent), and `status` lists the requirements in force, the withdrawn ones and any requirement record ignored. A repair never deletes.
o2b brain dream               Run the deterministic consolidation pass (idempotent; usually cron'd - `o2b brain maintenance run --cron-template` prints a schedule that runs it inside the maintenance lane)
o2b brain apply-evidence      Record applied / violated against a preference for a durable artifact
o2b brain note <text>         Append a one-line narrative milestone to Brain/log/<today>.md (cron / shell mirror of brain_note); --topic <name> joins it to an open topic of the project the command runs in
o2b brain digest              Render a Markdown or JSON summary of recent Brain transitions; --window 7d for arbitrary lookback; Markdown links follow link_output_format / OBSIDIAN_LINK_FORMAT
o2b brain intent-review       Read-only pre-dream review of active signal clusters; --now ISO; --json mirrors brain_intent_review
o2b brain retention           Recommendation-only lifecycle review over retired preferences and processed signals; --now ISO; --json mirrors brain_retention
o2b brain monthly             Month-level Brain synthesis over timeline events, transitions, retirements, contradictions, and neglected areas; --month YYYY-MM; --json mirrors brain_brief view=monthly
o2b brain query               Read helper: by preference, by topic, or by log timestamp; --topic adds point-in-time recall over the expiration filter: --at <ISO|YYYY-MM-DD> evaluates expiration_date as of that instant (default now, unparseable is refused with exit 2, never coerced) and --show-expired keeps lapsed memories. Both apply to --topic only and are refused elsewhere; omitting both leaves the output byte-identical
o2b brain agent-query         Read source-agent provenance; filters by --agent, --topic, --query, --kind, --limit; --json mirrors brain_agent_query
o2b brain agent-diff          Compare source-agent coverage in browse/search/diff/map modes; --json mirrors brain_agent_diff
o2b brain writes              Recorded note writes, newest first: timestamp, operation, agent, device, target, and the content digest on each side; filters by --agent, --device, --path, --since, --until, --op; --json mirrors brain_writes action=list. The device comes off the log shard, so a legacy un-sharded log prints '-' rather than a guess
o2b brain writes destinations (read-only) Fold the write ledger into one row per destination: every vault-relative target the recorded note-write and committed (`done`) write-session events name - a failed session landed nothing and counts as no write - with per-kind counts, the contributing agents and devices, the newest touch, and a `kinds` coverage field that names which kinds spoke (derived write sites - signal slugs, daily logs - emit neither kind, so a short list never reads as a complete one). Filters --agent/--device/--path (`--device ''` selects the legacy un-sharded log), --limit caps the page. --since/--until bound the window: the default is the last 7 days ending now; --until sets the end (a bare date runs through that day's end) and, when --since is absent, the 7-day lower bound is measured back from --until, so a query about a past period stays a 7-day one; --since replaces the lower bound outright; a bound in neither `YYYY-MM-DD` nor ISO-UTC-timestamp spelling is a usage error naming the flag, never a silent empty. --json shares the tool's row shape (`total_matched`, the coverage note) but does not mirror the brain_write_destinations tool: the CLI returns every match unless --limit caps it, has no cursor pagination, and applies no reach filter, where the tool defaults to 50 rows (max 500), pages by cursor, and drops destinations a remote caller may not read from rows and totals alike
o2b brain writes revert       (CLI-only) Undo the recorded note writes a selector names: `(--agent A | --device D | --path P)` plus optional `--since` / `--until`, and `--apply <digest>` to run it. A selector naming none of agent, device or path is refused by name (`unbounded_selector`) - a time window alone is a vault rollback, which is `o2b brain rollback`. Without `--apply` it PLANS: each target resolves to `restore` (put the before-image of the oldest selected write back), `delete` (the selected writes created the note and nothing wrote it before) or a refusal naming `drift` (the bytes on disk are not the ones the newest selected write left), `interleaved` (an unselected write sits between the oldest and newest selected write in the merged `(timestamp, shard id, line)` order; line order inside one shard is append order, so a same-second write on the SAME shard is ordered rather than refused, while a same-second write from another device shard is refused on doubt), `image-missing` (the before-image is not in the store), `unrecorded` (the current bytes cannot be read at all), `PAGE_LOCKED` (the owner locked the note; take the line `locked: true` out of its front matter in an editor to allow the revert) or `already-reverted` (the target already holds what the revert would produce). The plan prints its `digest:` on its own line followed by the exact `--apply` invocation, and exits 0 even when every target is refused - a plan that refuses everything is a report. `--apply` re-plans and refuses `digest_mismatch` before any byte moves, refuses `nothing_to_apply` when no entry is actionable, then runs every restore and delete inside one `note-revert` snapshot and records each as a note write of operation `revert`, so a revert is itself attributable and revertible. A frozen vault refuses it by name before anything is read
o2b brain writes prune-images (CLI-only) Remove note-write before-images older than --older-than-days (default 30); --dry-run lists what would go and removes nothing; --json
o2b brain reject              (CLI-only) Retire a preference; requires --reason "<text>". Subsequent signals on the same topic are suppressed.
o2b brain merge               (CLI-only) Fold one confirmed/quarantine pref into another (<keep> <drop>); --dry-run / --force / --drop-details; drop retires with reason 'merged-into'. The merge and its dry run are refused, exit 1, when <drop> holds a number, a date in digits or a name of two or more capitalised words that <keep> does not, and the message names each, one of a private region only as a private detail: put it into <keep> first, or pass --drop-details, which leaves it out and names it in the output and in the `merge` log event. --force does not imply it. Letter case, white space and separators of thousands make no difference; "one" and "1", or 1.5 and 1.5.0, do
o2b brain pin / unpin         (CLI-only) Toggle pinned: true on a preference (exempt from auto-retire)
o2b brain expire              <id> --expires <YYYY-MM-DD|ISO-8601|none> [--agent <name>] [--vault <path>] [--json] - set, change or clear the expiration date of one signal or preference after it was written (`brain feedback --expires` sets one only at creation); an expired memory drops out of default reads and is never deleted or moved. The id may be the bare id (`sig-...`, `pref-...`, `ret-...`), `store:<id>`, a wikilink or the page path; `none` clears the date. `--expires` is required, and a missing flag, an unparseable date or an unknown id is refused with exit 2 before anything is written; setting the value already in force reports `changed: false` and writes nothing. --json returns `id`, `kind`, `path`, `expiration`, `previous` and `changed`. MCP: `brain_expire`
o2b brain freeze              (CLI-only) Write Brain/.state/frozen.json and stop every content write in this vault (--reason "<text>", --json). Syncthing carries the marker, so the stop holds on every device that shares the vault, not only this one. The Brain log keeps recording: `freeze` names who set it, and each refused MCP call appends `write-refused`. Idempotent - a second freeze reports the first one's timestamp, agent and reason rather than replacing them. A marker that is present and unparseable freezes too: an operator who wrote a broken one meant to stop writes. When the log entry cannot be written the freeze still holds: exit 0, a warning with the cause, `log_error` under `--json`
o2b brain unfreeze            (CLI-only) Remove the freeze marker and reopen the content lane (--json). The `unfreeze` log event records who lifted it plus what the marker said, which is the only place those survive the file; when it cannot be written the freeze is lifted all the same, with a warning and `log_error`. Idempotent. `o2b brain rollback` is refused while frozen like every other content write, with no exemption for recovery: an operator restoring a frozen vault is the operator who should decide the freeze is over
o2b brain log verify          Walk every JSONL shard of the Brain log and report where each one stops linking up (--json). Each appended row carries `prev` and `h`: `h = sha256(canonical JSON of { prev, ts, kind, payload })`, `prev` the previous chained line's `h` or null at the shard's genesis, so an edited or deleted line is detectable. Output names the shard path, the line number, and the break - `hash-mismatch` (the line was edited), `prev-mismatch` (a line was removed or reordered), `malformed` (a line carries no chain link where the chain had already started). Rows written before the chain shipped carry no `h` and are counted as legacy: clean while they precede the chain, a break after it. The markdown twin is a derived rendering and is not chained. Reports only - nothing rewrites a log to make it verify and the read path never consults the chain - and exits 1 when any shard does not link up
o2b brain attest              Ed25519-signed store attestations (since v1.97.0): `keygen` creates the operator keypair under `.open-second-brain/keys/attestation/` (private half 0600, never synced; the optional passphrase arrives as an env var NAME via `--passphrase-from-env` or on stdin, never argv, and a lost key leaves every past attestation unverifiable); `sign` measures the store (log heads, ledger inventories, index stamp), seals and signs one attestation record, and writes it as one JSON file - signing never creates a key, and on a machine that reads the brain from the store and no longer holds the legacy `Brain/log` it refuses with exit 1, because the manifest would measure nothing of the brain; `list` prints every attestation newest first; `verify` re-measures the store against the newest one (per-shard intact/appended/diverged/missing, the signature, the store digest). Exit 0 with the store intact or legitimately appended, 1 on diverged or missing shards, a store-digest drift no appended shard explains, or an invalid signature, 2 on usage errors. Reports only - nothing here repairs a store, and keygen + sign have no MCP surface (read-only `brain_attestations` mirrors list and verify)
o2b brain set-primary         (CLI-only) Declare or clear primary_agent in the brain settings (--clear)
o2b brain settings            Shared brain settings: get|set|unset|list <block>.<field> (store records once switched, _brain.yaml before). Settings native to the store keep their own key: `pulse.turn_reminder`, the operator-only `permissions.document`, the operator-only `vault_map.document` (the text of the vault map the role tokens of `o2b vault map` resolve through; the migration imports `Brain/_vault-map.yaml` into it), and the operator-only `migration.silent_device_days` (days without evidence of life after which a migration cohort device that has not switched counts as retired by silence, an integer from 0 to 3650, default 30, 0 turns the rule off). A `set` or `unset` appends to the store its settings were read from: when the configuration names another store by then, it fails and writes nothing (since 2.3.1). A setting that names a command, `hygiene.resolver_cmd`, counts from this machine's own configuration alone: `set` writes the command you type there as `brain_hygiene_resolver_cmd` and fails, writing nothing, when another command stands there already; `get` and `unset` name that line ([Commands a setting names](#commands-a-setting-names))
o2b brain redaction           (CLI-only) The words you declare to be hidden in exports, stored rows and calls of a decision model: list | add <pattern> [--except <pattern>]... | remove <number> | check <text>, each with [--config <path>] [--json]; add and remove are the owner's commands (see "Words you declare to be hidden" below)
o2b brain protect             (CLI-only) Emit / apply native deny rules for Brain/ (--target {claudecode|codex} [--apply])
o2b brain unprotect           (CLI-only) Remove the Open-Second-Brain-managed deny rules for the chosen target
o2b brain permissions         (CLI-only) Show the trust policy document (the operator-only `permissions.document` brain setting; on a machine not yet switched to the brain store with the setting unset, Brain/_permissions.yaml, which the migration imports into the setting) and a dry-run decision table resolving every declared agent against write/ingest/owner_write (`show`, --json adds the resolved rows), or list the decision ledger rows the gates append (`ledger --actor <name> --action <write|ingest|owner_write> --verdict <allow|ask|deny> --since <iso> --until <iso> --limit <n>`, --json). With no document every write is ungated; a document that cannot be read fails closed - `show` names the field and the file, and `o2b brain doctor` reports the same fault as `permissions-unreadable` with this verb as the exit
o2b brain snapshot log        (CLI-only) Newest-first listing of every recovery point: run id, created_at, typed reason, size, manifest presence, derived-store coverage; --reason filters (unregistered value exits 2), --limit caps, --json
o2b brain snapshot diff       (CLI-only) Read-only diff between two snapshots, or snapshot vs live Brain/
o2b brain rollback            (CLI-only) Restore Brain/ from a snapshot (--dry-run previews every file under Brain/ the restore would put back, change or remove, then a `Not listed` section naming what the list leaves out: `.snapshots/` and `.artifacts/`, symbolic links, and the derived store with its coverage; `derived_store` and `not_listed` under `--json`; drift abort vs --force-rollback); --list, the prompt and --json name the snapshot reason ('unknown' when the sidecar records none). On a machine switched to the brain store a restore, its `--dry-run` and `o2b brain snapshot diff <run id>` against the live tree refuse and name `o2b brain migrate-store --rollback` and `o2b view recover <page>`: a snapshot there holds only device-local state; `--list` still lists
o2b brain upgrade             (CLI-only) Migrate release-owned files forward (_brain.yaml, _BRAIN.md) and repair corrupted preference principles; --dry-run / --check / --apply --yes; --dry-run and --check also print the last failed automatic upgrade
o2b brain migrate-store       (CLI-only) Move this vault's legacy brain into the brain store. `--dry-run` reads the legacy tree (`Brain/` and `.open-second-brain/`) and writes nothing anywhere, not even an index, cache or lock: it reports the devices found in legacy shard names (the cohort, and the roster of those seen in the last 30 days), per state surface and Brain lane its planned destination (a store stream with its partition rule, blobs, device-local state, an explicit backup, or drop with the reason) with its files, bytes and items, for a stream how many items each partition would receive under the dual-write privacy rules, every item it cannot read with its path and line, what the sync tool's conflict copies and temp files would become (per surface the copy rows or files imported as records, identical to their original, kept in the backup and not imported with each named, or dropped with their original, and the temp files ignored; `sync_copies` under `--json`, and on the migration result too, with `sync_copies_archive`), and every legacy file or folder no mapping covers (a conflict copy of a mapped file and a sync temp file never are). With no flag it migrates this machine: it needs a store (`o2b store init`) and a dry run with nothing unmapped, closes a device-local migration gate so content writers on this machine refuse (other machines keep writing and are imported later) and waits for writes in flight, snapshots `Brain/` and copies every backup-class surface (secrets, keys, attestations, checkpoints, lockfiles, settings) into the device-local state, each verified by a test restore, imports every item through a per-item and per-line journal, in batches, until a pass imports nothing, keeps unparseable items in the backup with their path and line, verifies every item against the store, imports `_brain.yaml` (only values the user changed from the shipped default: keys every machine must agree on become shared settings records at human authority; keys about one machine are written as lines to this machine's config file, where a key it sets already is kept, and the report names both; a key that names a command is not copied, and the report names it with the call that sets one on this machine), then records `migration-done` with the cut of each partition and this device's `device-switched`, claims the view writer role when no device holds it, and opens the gate again. The legacy tree stays where it is. A verification gap leaves it untouched and names each missing item. `--resume` continues a run that was interrupted (a plain run refuses while one is waiting) and imports nothing twice. On a later machine (another device already recorded `migration-done`) the run first waits until this copy of the store holds that device's whole cut, for each partition this machine holds (a partition it does not hold is skipped and named); until then it writes nothing and names the missing shards, and `--wait <seconds>` polls for them. It waits as well, and says what to do, while the store holds records another device imported and no `migration-done` of that device, and while the vault lacks its identity marker (`Brain/vault-id.json`) and the store does not tell its id. It then imports only the legacy items the store does not hold yet (by item and content checksum, from any device), copies this machine's device-local surfaces into its device-local state, and records its own `device-switched`. On a machine that already switched, the command imports late legacy writes, line by line and exactly once, that machines still on an old release left in the vault, and names those machines. --vault, --json, --wait. Exit 0 when the plan maps every entry, the migration finished or the late writes were imported, 1 when an entry is unmapped, the migration refused, failed, found a gap or is waiting for the first machine's files, 2 for a usage error. `--remove-legacy` moves the legacy tree (`Brain/` and `.open-second-brain/`) out of the vault into a dated archive in this machine's device-local state, leaving out only what the index or a rebuild recreates (the search index, caches, generated pages: deleted, and named in the report with their count, total size and first few entries; `skipped_sizes` and `skipped_bytes` under `--json`); on a switched machine whose vault no longer holds `Brain/` (the removal on another machine reached it by sync) it moves this machine's leftover `.open-second-brain/` the same way, whatever the cohort, and `tree_already_left` is true, once every device of the migration cohort (every device id found in the legacy tree) has switched, been retired (`o2b store device retire`), or been retired by silence: a cohort device that has not switched and whose last evidence of life (the dates in its legacy per-device file names, its row times and the clocks of its store records, never file modification times; with none, the date of the cohort record) is older than the shared setting `migration.silent_device_days` (default 30, 0 turns the rule off and the cohort has no age limit), measured against the newest evidence of any device that is not later than this machine's clock (evidence stamped in the future is left out of that reference); it first imports late legacy writes, refuses with exit 1 while a cohort device is still on the legacy layout and names it with its last evidence date, and `--force` removes the tree anyway and names the devices that stop reaching the store. The report (text, and `switched`, `retired_by_silence` with each device's `last_evidence`, `silence_threshold_days` and `as_of` under `--json`, on a refusal beside `pending` and `pending_evidence`) names the devices that switched and, apart from them, each device retired by silence; the `legacy-tree-removed` record carries the devices retired by silence and the threshold. After an update the tree leaves on its own: on a switched machine the session start and the MCP server start run this removal in a background worker (`--auto-remove-legacy`, not an operator flag; never `--force`) at most once an hour while a cohort device is pending (once a day after a refusal), and the automatic migration's worker runs it right after the switch; the session start names the pending devices once a day; `auto_legacy_removal: false` (or `auto_store_migration: false`) in the machine config turns that off. Doctor reports `legacy-tree-can-leave` once no cohort device is pending, and `legacy-tree-reappeared` names a device retired by silence that writes the legacy layout again. `--rollback` takes this machine back to the legacy layout until the tree leaves the vault: it holds the migration gate, restores `Brain/` from the migration snapshot and the explicit backups, writes back every store record the restored tree lacks (signals, log events, preferences, pinned context and record-lane pages, including remote records that arrived late) in fold order, lists the kinds that have no legacy form and stay in the store, and records `device-unswitched`; an interrupted rollback resumes without writing anything twice. `--force-release-gate` releases the device-local migration gate a run that is gone left on this machine (it names the run and the vault, and needs no vault of its own): the gate records the pid and the start identity of the process that holds it, so a gate whose pid an unrelated process reused is already treated as stale, and this flag is the remedy when the holder cannot be told apart (a gate from an older release, or a process query that failed). It refuses with exit 1 while the recorded holder is provably still running (same pid, same start identity); the interrupted run still needs `--resume` or `--rollback`. Only one of --dry-run, --resume, --rollback, --remove-legacy and --force-release-gate per run; --force goes with --remove-legacy. The migration itself (no flag, or `--resume`) refuses with exit 1 while the automatic worker of this machine (`--auto <token>`, started by the session start and the MCP server, see "The automatic store migration") holds the vault; `--dry-run`, `--rollback`, `--remove-legacy` and `--force-release-gate` do not check the worker. A migration or `--resume` that refuses before it takes the gate (an unmapped entry, a refused preflight, a plain run while an interrupted one waits) opens the gate a killed run of this vault left, so the machine stays writable on the legacy layout
o2b brain export              Read-only dump of active preferences, or (since v1.50.0) a session-transcript dataset: --format json|llms-txt|transcripts-jsonl [--out <path>] [--force]; the transcript form takes --transcripts <file|dir> and reads no vault at all (see "The transcript corpus" below). Since v1.49.0 the preference bytes pass the shared egress redactor (stderr carries a notice when anything was removed), and a `pref-*.md` the parser cannot read is REFUSED, not skipped: exit 1 naming every unreadable file in one run rather than exit 0 over a shorter list. `o2b brain doctor` reports the same files. Since v1.95.0 a preference the privacy deny markers reserve (`visibility: private` or an informal marker saying the same) leaves the json and llms-txt preference dumps before the redactor runs and is named in the run's omission list - the json envelope carries an `omitted` field (absent when nothing was denied, so unmarked vaults stay byte-identical) and the stderr notice names each denied page with the reservation key that denied it; the run still exits 0
o2b brain bank-export         (CLI-only) One-file backup bundle: preferences, the page graph, page contracts, the sources dashboard. Redacted on the way out; refuses with exit 1 on an unreadable `pref-*.md` (since v1.49.0). Since v1.95.0 a privacy-marker-denied preference row is filtered from the bundle's preferences section before the bundle is composed and named in its `preferences_omitted` report (absent when empty) beside the same stderr notice, so a smaller bundle is never a silent one; unmarked vaults produce byte-identical bundles
o2b brain bank-import         (CLI-only) Restore a bank bundle (--mode skip|overwrite|merge) [--trusted-restore]. Preference rows restore UNTRUSTED by default: a row lands `unconfirmed`, unpinned, at low confidence, on a fresh trial window dated from the restore - including a row the bundle already marked unconfirmed - and the run names each row it reset. A rule this brain holds as `confirmed` or `quarantine`, or pinned, keeps its status, its pin and its words: with the same words and scope nothing is written and the rule is listed as kept (`preferences.kept` in the JSON, exit 0; `preferences.keptAhead` names those whose revision here is ahead of the bundle, which `--trusted-restore` would refuse), with other words or scope the row fails as `rule_held` (or as `revision_conflict` where the revision of the bundle is behind or equal). A rule you retired (rejected, or in a brain on the store also merged into another or deleted from a rules page) and a tombstoned rule, whoever tombstoned it, stay as they are and the row fails as `rule_retired_by_owner`, that of a tombstoned rule as `revision_conflict` where the revision of the bundle is behind, or equal with other words or scope. `--trusted-restore` takes the carried status, confidence, pin, window and words verbatim, for a backup you vouch for; it counts as your own decision, so it also replaces a confirmed rule of a lower revision and brings back a rejected one, and it is [the owner's command](#the-owners-commands): an agent hands it to you, and it needs `--as-owner` where there is no terminal. Whose rule it is does not change. In a brain on the store a field you set that the bundle gives no value for (an expiry date, a privacy mark, notes, an owner, aliases, a scope, a commitment) stays; a brain in files writes a retired rule anew without it, and a live one without its scope, aliases and added text. The run names what stayed for each rule (`preferences.fieldsStanding` in the JSON). In a brain on the store a rule you forgot stays forgotten with either form and the row fails as `rule_forgotten`; record it again with `o2b brain feedback ... --force-confirmed` to have it back. Let the sync finish before an import: it does not know of a confirmation or a rejection this machine has not received, and can put such a rule on trial again. Every carried row is restored, kept or failed, and a failed one makes the exit code 1. A malformed preference already in the DESTINATION does not abort the import: the rows restore and the run prints `topic-key check incomplete: <path>` for each rule the topic-collision scan could not read, because that list is then a partial answer (since v1.49.0)
o2b brain explorer            (CLI-only) Force-directed HTML graph of Brain/preferences + retired; live HTTP on 127.0.0.1 or --export <path> single-file. Keyboard-accessible listbox + localStorage layout persistence. Double-click a node to open it in Obsidian (live mode). Since v1.49.0 BOTH modes refuse a Brain file they cannot parse - `--export` writes nothing and exits 1, and live mode does not start, because a browser showing a silently smaller graph is the same lie as a written file - and `--export` runs the shared redactor over the graph, so its output differs from a pre-v1.49.0 export on any vault holding a credential-shaped value. Since v1.86.0 live mode serves two read-only console routes beside the graph, `/counts.json` (recall-telemetry summary, most-recalled artifacts, a written-per-day histogram over the trailing 30 days, per-surface report-snapshot dates that read as disabled while the feature is off) and `/status.json` (the operator snapshot), both re-reading the vault on every GET, and the page renders Counts and Vault status sections from them; a static export states that the live routes are unreachable instead of firing fetches that can only fail
o2b brain doctor              Check Brain-specific invariants (status-vs-folder, broken wikilinks, ...). --remediate [--dry-run] plans a dependency-ordered repair and applies auto-safe content-hash re-stamps. Since v1.81.0 the report also prints a count-only archive section over Brain/.archives/ (entries, combined bytes, stamped pages whose entry is missing or mismatched, entries no page cites; silent on a vault that never archived a source) and runs the fail-soft `blank-session-identity` check, counting continuity records still carrying the legacy blank session id; both are informational and neither repairs. Since v1.96.0 the pass runs the fail-soft `git-tracked-derived-state` check - derived runtime state under `.open-second-brain/` that git already tracks (measured by `git ls-files`, never inferred from status) is an ERROR naming one location-independent untrack command (`git -C '<vault>' rm -r --cached -- .open-second-brain`, single-quoted, runnable from any directory) plus the missing `/.open-second-brain/` ignore line, with the tracked paths listed as capped evidence and the remainder counted, a present-but-unignored untracked store is a warning, and the check is silent outside a git worktree, when the store directory is absent, and when git cannot answer; the ignore half is remediated by `o2b brain init`'s idempotent guard block, the untracking is git's own, and the check never edits anything. Since v1.96.0 the pass also runs the fail-soft `planted-structure-rows` audit - one warning counting live structure rows (wikilinks, `@o2b` markers, ```o2b fence lines, ATX headings). The population splits by family: the marker and o2b-fence families are scanned on every readable page under `Brain/` - no Brain writer emits a live marker line or an o2b fence, so one anywhere in the derived layer is planted - while the wikilink and heading families are scanned only on the third-party provenance lanes (brain-capture captures, brain-source summaries, untrusted-stamped pages, quarantined entities), where caller text lands; on both populations the sections the Brain writers themselves render are excluded, not reported - a capture's marker-authorized `## Guidance` section and a source summary's `## Sources`, `## Premises`, `## Entities` and `## Connections to existing notes` citation sections, plus its `## Parts` and `## Table` derivation headings, are this vault's own output. The finding names up to five paths and counts the rest, names lane pages first, deduplicates `Brain/pending/` staged copies against their publish targets, skips pages the caller may not read, and is silent on a vault with none; under `markdown_neutralize_mode: shadow` the finding appends the preview naming what enforce would escape on the next capture or untrusted ingest of the same text. The audit is read-only by contract: the rows leave only by re-capturing the text with the gate in `enforce` or by a later repair pass, so the finding carries no `o2b` command. Since v1.98.0 the pass also runs the fail-soft, read-only `lessons-block` readiness check over the managed agent-rules blocks (the brain-usage block `o2b install` writes and the operator-approved lessons block beside it): each lessons block is graded against the same derivation a refresh would render - `lessons-block-absent` when an approval names a rules file that carries no block, `lessons-block-drifted` when a block is behind the canonical body, `lessons-block-stale-lessons` when it still carries a lesson whose approval went stale - every finding names the verb that heals it (`o2b brain lessons approve` / `refresh-blocks`, including the `--force` wording for a hand-edited block) and a current block is silent; a damaged approvals ledger surfaces as `lessons-approvals-unreadable`, lifted only by the operator moving or deleting the file
o2b brain health              Semantic-health report (since v0.14.0): contradictory confirmed preferences, recurring concepts with no dedicated preference, stale claims, plus a clean | watch | investigate verdict
o2b brain history             Render a preference's edit-history timeline (since v0.14.0): one entry per content mutation (principle / scope / status before -> after)
o2b brain audit               Render a preference's full mutation audit trail (since v0.21.0): create / promote / update / retire / merge with agent, reason, revision + content-hash before/after. ret- or bare-slug arg resolves to the same trail
o2b brain morning-brief       Read-only session-start summary (since v0.21.0): top confirmed preferences, recent reconcile open questions, recent notes; bounded by --max-chars-per-memory / --max-total-chars; --top-k / --lookback-days
o2b brain codec               Deterministic lossless session codec (since v0.22.0): --compress | --expand over stdin or --in <file>; structured content preserved byte-for-byte
o2b brain sources             Read-only dashboard of signals by (agent, source_type) (since v0.22.0): active/processed + distinct-topic counts; --json
o2b brain schema              Runtime schema report/admin (since v0.26.0): report|stats|lint|graph|explain|orphans|apply|sync; mutation writes are locked and audited
                              report names the pack's integrity: `ok` (digests to what the newest audited apply recorded), `modified` (with both digests), or `unverified` with the reason - `no-apply-recorded`, `audit-unreadable`, or `config-absent`. The digest is over the rendered `schema:` block, so comment and whitespace churn elsewhere in `_brain.yaml` never moves it
                              sync is NOT implemented and exits non-zero. It previously returned `{updated: 0, skipped: 0}` with a "no backfill was required" note without reading the vault at all, so a caller could not tell "nothing needed doing" from "nothing was done"
o2b brain schema apply        --mutation '<json>' (repeatable) applies audited, locked mutations to Brain/_brain.yaml (the shared schema records on a store-only machine); --actor NAME --reason TEXT annotate the audit record; --adopt-unattested (store-only, the operator only) adopts records deciding the pack that no audited apply wrote instead of refusing, and the audit row names them and the actor; adopting is [the owner's command](#the-owners-commands), needing `--as-owner` where there is no terminal; given alone, without --mutation (or with --mutation '[]'), it adopts and changes no entry, and only on a store-only machine
                              --dry-run previews instead (since v1.43.0): it returns the pack that would result plus its leaf-level diff and writes nothing at all - no config write, no audit record, no lock file. Before v1.43.0 `apply` parsed the flag and mutated anyway. The preview runs the same pack validator the apply runs, but NOT the two checks that exist only because the apply writes (the vault-identity write guard, and the atomic writer's re-parse of the rendered YAML), so a batch that renders to unparseable YAML previews clean and fails on apply
o2b brain watchdog            Probe Brain config/dirs/search index and plan safe recovery (since v0.26.0): --remediate [--dry-run], --restore <run_id> [--force-restore], --json
o2b brain graph-export        Serialise the vault knowledge graph (pages, wikilinks, typed relations) to a stable graph.json (since v0.22.0): stdout or --out <file>
o2b brain graph-import        Reconstruct vault page stubs from a graph.json (since v0.22.0): --mode skip|overwrite|merge; vault-guarded writes
o2b brain backlinks           List inbound references to a Brain artifact id
o2b brain semantics-backfill  Dry-run typed preference-edge backfill preview (since v0.24.0): --json returns missing inverse superseded_by proposals; no writes
o2b brain mcp-landscape       List MCP servers configured across the vault (since v0.19.0): name, source file, packages, required env-var names (values never read)
o2b brain scan-inline         Capture `@o2b` markers from folders listed under `notes.read_paths` in _brain.yaml
o2b brain today               Read-only today dashboard: due and overdue obligations, one-off pledges, open loops (`@o2b loop <text>` markers, closed by `@o2b loop close id=<id>`), merged recent activity, totals; --lookback-days (default 7), --limit (default 20), --json. Each section derives live; a failing section is reported and the rest still render (pledges section since v1.91.0)
o2b brain pulse [list]    The pulse board (see "The pulse board" below), its fixed words English: a first line naming the board and its language, then every project's work lines and items in the page's order; --json prints the brain_pulse read of every project. Not `o2b brain attention-flows`, the attention-flow recipes over open loops
o2b brain pulse show <token> [--json]
                              One item in full, archived or displaced included, with its answers by round and its former spellings (`--json` adds its `id`); exit 1 when no item has the token
o2b brain pulse answer [--item <id>] <token> (<text> | --text-file <path>) [--json]
                              The owner's answer to an open or answered item; a closed item takes no answer until it is reopened (refused `closed`); --item names the item meant when the token names several
o2b brain pulse done|withdraw <token> [--note <text>] [--keep-until <YYYY-MM-DD>] [--checkpoint <label>] [--json]
                              Close an item as done or withdrawn; --note is kept as the close's answer; the item stays on the board for seven days unless --keep-until or --checkpoint says otherwise
o2b brain pulse reopen <token> --reason <text> [--json]
                              Reopen a closed item with the reason; it starts a new round
o2b brain pulse checkpoint <label> --project <letters|key> [--json]
                              Declare a label reached for one project, named by its letters or its key; the closed items of that project kept until that label leave the board
o2b brain pulse rename <old> <new> [--json]
                              Give the project of the letters <old> (its current letters, or its key) the letters <new> (two to four lower-case letters and digits, the last a letter, never q); every item of the project shows them, the old spellings keep reaching the same items, and the old letters stay reserved to it
o2b brain pulse order <project>... | --clear [--json]
                              The order of the projects on every page of the board (the Markdown page, the web page, this verb and the tool): each project by its current letters, its folder name or one of its ids, `q` (or `outside`) for Outside projects, a group an earlier version wrote by its key (or `old:<key>`); the projects not named follow in their order of first appearance, and Outside projects stays last unless named. Stored as the shared setting `pulse.project_order` (at most 64 groups); `--clear` removes it. Exit 1 `unknown-project` for a name that is no project of the board, `incomplete-read` when a part of the board cannot be read whole, `other-store` when the configuration names another store than the one opened (nothing written in each case), `child-session`, 2 for a project named twice. Like `rename`, an agent's shell run of it, and of `o2b brain settings set` or `unset` of `pulse.project_order`, is denied by the write gate
o2b brain pulse name <project> [--] <name> | <project> --clear [--json]
                              The name a project is shown by wherever a person reads the board (the Markdown page's heading, the web page's chip, card title and notification title, this listing, the session block and the prompt hook's lines), in place of its key: the project by its letters, its folder name or its id, never by a name; the name trimmed once, one line of 1 to 64 code points with at most 16 combining marks, no control or bidirectional character, something visible. Stored as an entry `<key> <name>` of the shared setting `pulse.project_names`; `--clear` removes it. Prints one line naming the project by its letters; `--json` prints `{ status, key, letters, name, language }`. Exit 1 `unknown-project`, `not-a-project` (`q`, `outside` or a group an earlier version wrote, which keep their labels), `invalid-name` (naming the rule broken, or a private region), `incomplete-read`, `other-store`, `private_setting_value`, `child-session` (nothing written in each case), 2 for a name with `--clear` or neither
o2b brain pulse adopt <key> <project|q> [--json]
                              Place the group an earlier version (2.2.0) wrote under `<key>` (its heading on the pages, or the key a refusal names): into the project named by its letters, folder name or id, or into Outside projects with `q` (or `outside`). Appends the adoption record a first write from the key's folder would, with human authority, and prints `Group <key> now belongs to <project> (<n> items).`; `--json` prints `{ status, key, target, items, language }`. Exit 1 `unknown-group`, `already-adopted` (naming the target), `unknown-project`, `incomplete-read`, `child-session` (nothing written in each case)
o2b brain pulse move <token> <project|q> [--json]
                              Move one item (any kind; open, answered, or closed and kept) to another project (by its letters, folder name or id) or to Outside projects (`q` or `outside`), with human authority. Works on an item in a 2.2.0 group without adopting the rest of that group. Gives the item the target project's next number while keeping every former token reaching it (reads, reply lines, `replaces`, owner commands). Prints `=<old> move: recorded, now =<new>` (`--json` prints `{ status, item, token, previous_token, project, project_name, language }`); moving an item to the project it already belongs to exits 0 with `nothing to move`. Exit 1 `unknown-number`, `invalid` (ambiguous token), `unknown-project`, `archived`, `incomplete-read`, `child-session` (nothing written in each case)
o2b brain pulse trigger test [--json]
                              Run this machine's change command once, within its time limit, with a sample change (`event` `pulse-test`); print its exit status and the first 2000 characters of its standard output and error. Writes no record. Exit 1 when the command fails or when no `pulse_command` is configured
o2b brain pulse trigger run
                              The change command's dispatcher: a board change on a machine with a `pulse_command` starts it in the background; it sends the queued changes, one call at a time, and exits when the queue is empty
o2b brain pulse watch         The board's watch service in the foreground until Ctrl+C (see "The watch service and the web page" below): keeps the snapshot current, rewrites the Markdown page on the machine that writes it, feeds the change command, appends the renumbers a collision owes and serves the web page; a second start for the same store reports the first and exits 0. Exit 78 when it cannot start on its configuration: `not-on-store` off the brain store, an unreadable machine config, or a state file it cannot write (its systemd unit does not restart on 78)
o2b brain pulse watch status [--json]
                              Whether the service runs (`running`, `pid`), whether the installer's unit is on this machine (`installed`), its interval (`interval_s`; the default, with one line naming why, when the machine config cannot be read: `config_problem`), whether this machine writes the Markdown page (`writer`), the last check that read the board whole and had a cause (`last_check_at`: the start, a local write's wake, the machine's wake, or a change the interval's check found; an idle check writes nothing), the web page (`web`: `running` with `web_address`, `starting`, `listener-failed` with `web_message`, `off`, `not-running`) and, while the service runs, whether its last check read the board whole (`snapshot`: `complete` or `incomplete`). Exit 1 `not-on-store` off the brain store
o2b brain pulse open          Start the service in the background when none runs, wait until it serves, print the page's address and open it with `board_open_command`, else the platform's opener (with `pulse_web_token` set, at the address that carries the token). Opens nothing, and exits 0, when the page is off, its listener failed or no desktop is there; exit 1 when the service cannot start, the opener fails, or off the brain store
o2b brain apply-markers       Turn `@o2b set note=<target> field=<field> value=<value>` markers into schema-validated frontmatter writes. Report mode by default (writes nothing); --apply needs `guardrails.marker_writeback` in _brain.yaml, consumes applied markers so a re-run is idempotent, and leaves unresolvable or refused targets unconsumed; --path <subdir> (repeatable) or notes.read_paths
o2b brain import-session      Replay signals from a registered agent session .jsonl (or directory); --recall also stores turns in the session recall DAG. Since v1.50.0 the path argument has a machine-wide sibling: --status reports per-runtime coverage, --discover lists what has never been imported, --discover --all imports it, and --propose-backlog batches the already-imported undistilled backlog into one ask-once distill envelope (see "Session logs this machine already has" below)
o2b brain session-hook        Internal hook bridge: read one lifecycle payload from stdin, capture prompt markers / brain_feedback, append lifecycle audit/log rows
o2b brain context-receipts    List/show opt-in prompt context receipt continuity records (since v0.29.0). Since v1.95.0 `show` joins the receipt to its session's `reply_presence` continuity record - the per-note verdicts the answer-quote-check Stop hook folded for the session's latest checked turn (`verified` / strongest miss / `absent` per injected note, plus the reply-span count and the answer-text hash) - keyed by exact `session_id`, never a time-window guess: a receipt whose session wrote no presence record, or that names no session at all, reports `unjoined` and names which of the two it was, so a missing join is never read as a silent all-clear. `list` stays a summary and carries no join. Since v1.97.0 `verify <receipt-id> [--json]` re-hashes one receipt's items against the vault it was drawn from (per-item `match`/`changed`/`unavailable` with the recorded budget re-applied so trimmed items do not false-CHANGED; exit 1 naming the changed items; private or redacted receipts refused)
o2b brain recall-telemetry    List/summarise opt-in recall telemetry continuity records (since v0.29.0)
o2b brain event-trace         [--date <YYYY-MM-DD>] [--at <HH:MM:SS>] [--kind <event-kind>] [--session-id <id>] [--limit <n>] [--keep-private] [--vault <path>] [--json] - join the logged Brain events of one day (today by default) to the continuity records attached to them by shared correlation ids (session_id, turn_id, artifact refs): recall telemetry, context receipts, generation reports. Read-only; private records are dropped unless --keep-private. The per-kind readers open one record in full. MCP: `brain_event_trace`
o2b brain knowledge-gaps      [--min-occurrences <n>] [--max-satisfaction <0..1>] [--since <iso>] [--until <iso>] [--limit <n>] [--vault <path>] [--json] - rank the recurring queries the vault answers poorly: the cross-query demand log (`Brain/log/query-demand[.<deviceId>].jsonl`, every device's shard merged) bucketed by normalized query terms and ranked by frequency x (1 - satisfaction). Read-only; only opt-in recall telemetry writes the log. MCP: `brain_knowledge_gaps`
o2b brain generation-reports  Record/list/summarise opt-in inbound LLM generation traces (prompt hash + token counts only; kernel never calls an LLM)
o2b brain context-presets     Show/suggest/diff read-only context budget presets (since v0.29.0)
o2b brain pre-compact-extract Extract decision/commitment/outcome/rule/open-question continuity records from bounded text (since v0.29.0)
o2b brain post-compact-audit  Audit pinned-anchor survival after a compaction and re-assert drifted anchors (gated by post_compact_survival_audit)
o2b brain pinned-note        Show the pinned note of the project of the working folder; `--shared` shows the one of an earlier version
o2b brain session-grep        Search imported session recall raw turns and summary nodes; --operation coverage selects whole-thread coverage under --char-budget (since v0.29.0; coverage since v1.82.0)
o2b brain session-describe    Count raw turns and deterministic summary depths for one session recall DAG; --topics adds the adaptive topic-budget report (since v0.29.0; --topics since v1.82.0)
o2b brain session-expand      Expand a session recall node to immediate sources and paginated raw turn content (since v0.29.0)
o2b brain session-summary     write|get|list a session-scoped structured digest (request/decisions/learnings/next_steps) (since v1.11.0)
o2b brain idea-lineage        Trace how a derived artifact was reached: observation -> synthesis -> conclusion over continuity sourceRefs or belief-evolution (since v1.11.0)
o2b brain note-lifecycle      <rename|move|archive|delete|move-folder|rename-folder> <path> [<to>] [--apply] [--confirm] [--expect N] [--strict] [--json] - note-FILE lifecycle; source and destination both go through the create-note path envelope. Dry-run without --apply; delete also needs --confirm. A relocation rewrites inbound [[wikilinks]] vault-wide to the minimal spelling that still resolves to the destination (the bare basename only when exactly one note carries it; a bare name the rename turns from unique to ambiguous is repaired to the unambiguous spelling of its pre-rename target) and the receipt names how stale the search index still is and whether the write claimed the detached refresh; delete rewrites nothing, reports the references it strands, and returns a recoverability verdict saying the archive it took does not cover a note outside Brain/. Since v1.95.0 the folder actions move a whole folder: `move-folder` relocates it under a destination parent, `rename-folder` renames it within its parent (the split mirrors rename vs move - a caller that meant one and spells the other is refused `wrong_action`, not moved by accident); every destination is checked free before the first rename, so an occupied destination refuses with nothing moved and the source untouched, and the move set's inbound path-spelled links are rewritten in one pass over the successfully moved set. No rollback: a mid-set failure is named per file in `move_failures` (residue in the source folder lands in `left_behind`, absent when empty) with the pairs computed from what actually moved, and the command exits 1, with `"ok": false` in the JSON; dry-run is the default; a page or folder that cannot be read may hold more references, so the plan names it under `unread_files` and an apply is refused (`reference_scan_incomplete`) until it is readable or left out with `vault.ignore_paths`
o2b brain dead-letters        [list] | show <id> | recover <id> [--dry-run | --apply] [--yes] [--agent <name>] [--json] (since v1.95.0) - the exit for a dead letter, the durable record of a multi-artifact extraction write that failed part way. `list` (the default) renders every letter with its classification - recover, pending, re-extract, not_recoverable, resolved - and the exact copy-paste command that resolves it; `show <id>` prints one letter in full, missing keys and frozen payload named; `recover <id>` re-runs a schema-2 letter's frozen payload through the extraction commit at CURRENT vault state, so already-written items dedup away and nothing stale is replayed. Recover is dry-run by default and previews the per-item verdicts; --apply performs the re-run and requires --yes under --json or a non-TTY stdin; a frozen vault refuses; an unknown id and passing --dry-run beside --apply are usage errors (exit 2), a refused recovery exits 1. NOTHING here deletes a letter: a recovered letter is retained, and removing it stays an operator's hand action on the named file. A v1 letter (written before the payload was frozen) classifies re-extract
o2b brain validate            --paths <path> [--paths <path>...] [--strict] | --dirty [--strict] [--vault <path>] [--json] (since v1.95.0) - the standalone validation gate for hook-less writers: runs the exact write-receipt page lint over exactly one caller-named page set - --paths (vault-relative, repeatable, one flag per page) or --dirty (every git-dirty Markdown note: modified, added and untracked) - and nothing else, so it is safe inside any gate. The exit code is the product, byte-for-byte the doctor contract: an error finding exits 1, warnings exit 2 under --strict, a named page the lint could not read exits 1, clean exits 0; a vault that is not inside a git worktree refuses --dirty with exit 2 naming --paths as the remedy, and giving neither or both selectors is a usage error. Report-only: the fixes stay with `brain doctor --repair --apply` and `brain lint --consolidate --apply`, which every finding's next_command names
o2b brain scaffold-stub       list [--limit N] [--json] | write <target> [--path <p>] [--source <s>...] [--if-exists refuse|skip] [--apply] [--json] - unresolved wikilink targets. list reads them from the search index and refuses with a state and a next_command when that index is missing or only partially resolved, never printing an empty list for an index nobody finished resolving; write materialises a stub whose title is the target and whose body links back to its sources. A target that already resolves, or names several notes, is refused
o2b brain note-history        Decompose a note's git history into episodic phases split on a commit-time gap (since v1.11.0)
o2b brain file-context        <file-path> [--limit N] [--min-bytes N] [--vault <path>] [--json] - surface prior vault work that mentions a file (decisions, bug notes, refactor history) by querying the index with terms derived from the path (basename and stem, no language processing); a file under the size gate (default 1500 bytes) is skipped with the reason. Read-only, no model. A missing path exits 2. MCP: `brain_file_context`
o2b brain import-claude-memory (CLI-only) Import metadata.type=feedback entries from a Claude Code memory directory into Brain/preferences/. --dry-run / --apply, sidecar manifest for idempotency, UPDATE preserves accumulated evidence; --approval-digest <hex> seals the plan - non-interactive --apply must carry the digest a prior --dry-run printed and then lands exactly the approved plan or nothing (a stale digest refuses with a re-run remedy), an entry whose name cannot land a parseable tag skips as a named row instead of aborting, and a digest paired with --dry-run refuses
````

### Running with no vault

With no vault configured the memory verbs work on the brain store alone:
`o2b brain feedback`, `apply-evidence`, `note`, `pin`, `unpin`, `status`,
`doctor`, `changes`, `dream`, `settings`, `set-primary` and `o2b search`
read and write store records. Output names a record `store:<id>`, the
search index is keyed by the store id, `doctor` runs the store-side checks
and `dream` runs over the store's folds. A verb, or a mode of one, that
works on vault files (`doctor --repair`, `doctor --remediate`,
`dream --step`, the staged `dream` lifecycle, `search watch`,
`search query --global`, the search provider registries) says it needs a
vault and exits 1 inside `o2b brain`.

### The owner's commands

Some commands record the owner's own authority, which wins over an agent's
and which no agent may write, or give someone access to the brain:

- `o2b brain pulse` with `answer`, `done`, `withdraw`, `reopen`,
  `checkpoint`, `rename`, `name`, `order`, `adopt` or `move`,
- `o2b brain settings set` and `unset` of a setting that holds a safety or
  privacy boundary: every `integrity` setting, `notes.read_paths`,
  `vault.ignore_paths` and `vault.include_paths`,
  `write_binding.path_prefixes`, the three `sessions` capture patterns, the
  promotion thresholds, the instruction-file ceiling, the trust and
  owner-scope toggles and the consent to ambient capture of `guardrails`,
  `dream.apply_drafts`, `decision_model.enabled`,
  `permissions.document`, `vault_map.document`, the six `topics` settings,
  `migration.silent_device_days`, `pulse.project_names`,
  `pulse.project_order`, `repairs.off` and `rules.strike_limit`
  (`o2b brain settings --help` lists them by name), and of a setting that
  names a command to run, `hygiene.resolver_cmd`,
- `o2b view accept` with `--apply`,
- `o2b brain rules classify`, and `o2b brain rules restore` with
  `--apply`,
- `o2b brain forget-source` with `--folder` and `--confirm` together,
- `o2b brain repair undo` and `withdraw`,
- `o2b brain standing-rules set` and `clear`,
- `o2b dream queue approve` and `reject`,
- `o2b brain schema apply` with `--adopt-unattested`,
- `o2b brain bank-import` with `--trusted-restore`,
- `o2b brain redaction add` and `remove`,
- `o2b brain secret confirm`,
- `o2b install` and `o2b setup` with `--allow-writes` and `--apply`,
- `o2b mcp token mint`, `limit` and `rotate`, and `o2b bootstrap` with
  `--token` or `--rotate`: each prints a token or changes what one may do.
  `o2b mcp token revoke` and `list`, `o2b mcp http`, `o2b uninstall` and
  every other call of `o2b bootstrap` give nobody a token and stay open.

A form that writes nothing asks for nothing: `--help`; `o2b view accept`,
`o2b brain rules restore`, `o2b install --allow-writes` and
`o2b setup --allow-writes` without `--apply`; `o2b brain forget-source
--folder` without `--confirm`; and with `--dry-run` `o2b brain repair undo`,
`o2b brain schema apply --adopt-unattested` and `o2b install
--allow-writes`. The other commands have no `--dry-run` and refuse it.
`o2b brain redaction list` and `check` are open to everyone.
`o2b brain secret import` is too, and takes `--as-owner`: only as the owner's
call does it confirm what it stored.

Each runs only when something shows that the owner makes the call:

1. **At the owner's terminal**, over ssh too, it runs as it is written.
   One of its three streams is a terminal there. A shell that an agent's
   program opened, which it marks in the environment, does not count as
   the owner's even at a terminal: there the owner adds the flag of 2.
   A window of Git Bash on Windows that gives programs pipes in place of
   a console would not count as a terminal either, and would need the
   flag; this is known from how such windows work and is untested.
2. **Without a terminal the owner adds `--as-owner`**, before a `--` when
   the command has one. That is a script or a timer of the owner's, and a
   command the owner types behind the shell prefix of an agent's session
   (in Claude Code `! o2b brain pulse done o2b4 --as-owner`), because such
   a command gets no terminal and looks like the agent's own. The flag is
   the owner's statement "I make this call". An agent never writes it:
   the pre-tool hook refuses a command of an agent that holds it.
3. **On a scratch brain** it runs with no more ado: every folder of the
   brain (the store, the vault, the folder of the pages) and the server's
   token map beside the machine config lie in a temporary folder of the
   machine, or that config says `scratch_brain: true`. Links are
   followed, those of the store's two partitions too, and so is the
   marker of a store that moved. Neither counts for the brain that the
   account's own config file names, so a temporary config that points at
   a real vault makes nothing scratch, nor for a config in the folder of
   that file, which shares its token map. A second real brain, which another config
   file names, has no such protection: a call whose `TMPDIR` is a folder
   above it takes it for a scratch one.

Any other call exits 1 with `owner-only` and writes nothing; under
`--json` the answer is `{ "ok": false, "status": "refused", "reason":
"owner-only", "message" }`, or, of `mcp token` and `bootstrap`, the text of
the refusal in the `stderr` of their usual envelope. An agent that meets it writes the board with
`brain_pulse`, classifies with `brain_rules`, or gives the owner the
command to type. `--as-owner` is known to these commands and to
`o2b brain secret import` alone; every other one refuses it as an unknown flag. A child session
(`OPEN_SECOND_BRAIN_SESSION_ROLE=child`) is refused with the flag
too, as `child-session`; only a scratch brain takes its call, and the
writes of `o2b brain pulse` are refused to it there as well.

This holds an agent's mistake and overreach. It is no wall against a
process of the same user that sets out to pass as the owner: such a
process can also write the files of the store.

### Commands a setting names

Some settings name a program or a command line that Open Second Brain runs.
Each counts from this machine alone: from its configuration file or, where the
table says so, from its environment. A command in the settings of a brain, in
`_brain.yaml` or in the brain store, has no effect.

| Setting of this machine | Environment variable | What it runs |
| --- | --- | --- |
| `brain_hygiene_resolver_cmd` | none | the command that decides a contested fact in `o2b brain hygiene` |
| `bench_judge_cmd` | `OPEN_SECOND_BRAIN_BENCH_JUDGE_CMD` | the judge of `o2b brain bench` |
| `skill_rewrite_judge_cmd` | `OPEN_SECOND_BRAIN_SKILL_REWRITE_JUDGE_CMD` | the judge of a skill rewrite |
| `pulse_command` | none | the command a change of the pulse board starts |
| `maintenance_custom_<name>` | none | a task of your own in the maintenance lane |
| `dream_agent_command`, `dream_agent_fallbacks` | `OPEN_SECOND_BRAIN_DREAM_AGENT_COMMAND`, `OPEN_SECOND_BRAIN_DREAM_AGENT_FALLBACKS` | the agent that dreams |
| `board_open_command` | `OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND` | the program that opens a page of the board |

The first one had its place in the brain in earlier versions, as
`hygiene.resolver_cmd`. Set it on each machine that should run it:

```bash
o2b brain settings set hygiene.resolver_cmd "<command>"
```

A command with arguments is one text, so type it in quotes. This writes the command you type as `brain_hygiene_resolver_cmd` into the
configuration of the machine. Where another command stands there already, it
fails, names the line and writes nothing. To take the command away, delete the
line. No migration, installation, update or tool copies a command from a brain.

When a brain names the command and the machine does not, contested facts stay
for review, and `o2b brain hygiene` says so once. `o2b brain doctor` and
`o2b doctor` (`machine_commands`) name the line in the brain
(`command-in-brain-settings`), and a line in the configuration of the machine
(`command-in-machine-config`): an earlier version could copy one from a brain,
and a copied line looks like one written by hand, so only you can tell. Of two
such lines the last counts, and the first is named as one without effect.
Neither prints the command itself, or anything else of a block it cannot use.
Where the settings cannot be read, `o2b doctor` says that instead of "no
setting names a command".

### The pulse board

`o2b brain pulse` is the owner's side of the pulse board, where the
agents of each project report to the owner and ask the owner: a notice
for a significant outcome the owner should know (a merge, a release, an
acceptance verdict, a failure), and a question, an approval or an action
for what an agent needs from the owner. The agents' side is the MCP tool
`brain_pulse` ([mcp.md](mcp.md#the-pulse-board) describes the
board, its groups, rounds and refusals). The verb needs the brain store: a
machine that is not on it refuses with `not-on-store` and the cause.

An item is named by a token: its project's letters and a number (`o2b4`;
`q3` for "Outside projects"), or, for an item raised by 2.2.0, the number
it keeps (`12`, `2.1`). `show`, `answer`, `done`, `withdraw`, `reopen` and `move`
take any spelling of an item: its token, a 2.2.0 number (its displaced
form `<number>@<device>` too, as input only), or a spelling it had before
a rename, a renumber or a move; every subcommand resolves it one way, over the
whole board, archived items included. A spelling that names more than one
item (two items raised at once on two machines, or a 2.2.0 number one
item lost, within seven days of the renumber that settled it) is listed whole by
`show`, each item with its current token, project, summary and raise
time (`--json` adds its `id`) and never as `<number>@<device>`, and refuses a write `invalid`
naming `<token>` with nothing recorded; `answer --item <id>` then records
the answer on the one meant. A displaced item is listed by the token it
claimed with the mark "number is changing", a renumbered one by its new
token with "was <token>" for seven days; outside those seven days a
number names its holder alone. An item 2.2.0 numbered that lost its
number gets a token at the next board write (of the project its group is
adopted into, else `q`).

`done` and `withdraw` end a notice as they end every item, with the
owner's authority: from a terminal they are how a notice ends, as the
check mark of the web page is on the page
([pulse-web.md](pulse-web.md)). An agent cannot do the same through
`brain_pulse`: its close of a notice the owner has not answered, and its
withdrawal of a notice, are refused `owner-ends-notice`
([mcp.md](mcp.md#notices)). A notice ended by mistake stays among the
closed items for seven days and comes back with `reopen`. The listing
shows no deadline and no stale mark for a notice, and lists a project's
open notices after its asks and its answered items, the most recently
raised first; `show` prints a notice in full, a stored deadline included.

`rename <old> <new>` is the owner's way to give any project new letters
(an agent renames its own project's letters with a `brain_pulse` `rename`
change): every item of the project, closed ones too, then shows
`<new><n>`, `=<old><n>` keeps reaching the same item, and `<old>` stays
reserved to the project. Letters another project holds or held are
refused `invalid` naming `<new>` and that project.

`order <project>...` sets the order the projects come in, one for the
whole board: every machine's pages and the tool show the projects named
first, in that order, then the others in their order of first
appearance; a project that appears later goes after the named ones. The
web page sets the same order when the owner drags a project chip
([pulse-web.md](pulse-web.md#the-order-of-the-projects)). Like `answer`
and `rename`, it is the owner's word: an agent's shell call of it is
denied.

`name <project> <name>` gives a project the name a person reads it by.
A `--` before the name ends the flags, so a name that starts with `-`
(such as `--clear`) is set and not read as a flag; `name <project>
--clear` without `--` still clears.
The name is cosmetic and never an address: no command takes a project by
its display name, so two projects may carry one name and a name may equal
any word. `order`, `name` and the project of `adopt` take a project by
its current letters, its folder name (in any letter case) or one of its
ids, and `q` (or `outside`) for Outside projects, which `name` refuses as
no project; `order` alone also takes a group an earlier version wrote, by
its key or `old:<key>`. `rename <old>` takes the project's current letters
or its key as written, never an id. `checkpoint --project` takes the
project's key (any word that keys to it, its folder name too) or its
current letters, and `q` for Outside projects, never an id. Every
program-facing output keeps its fields and adds one: `project_name`
beside every `project` of `--json` and of the tool's answers,
`display_name` in the web page's board JSON. The setting
`pulse.project_names` folds per entry, so two machines that name two
projects before they sync keep both names. An agent relays the owner's
naming of its own project through `brain_pulse` with the owner's own
words as its quote ([mcp.md](mcp.md#the-pulse-board)); a clear is this
command only.

`adopt <key> <project|q>` places a group an earlier version wrote. The
first write of an agent from a folder that resolves to no project binds
that folder's 2.2.0 group into Outside projects for good; while an item of
that key is open or answered, wherever it is shown, such a write is refused
`invalid` naming `adoption`, with a text that names this command, and
nothing is written. `adopt <key> <project>` binds the key to a project
(for a key whose items stand under the project of the same key, nothing
moves), `adopt <key> q` allows the move. A key whose items are all closed
is adopted by the first write as before.

`move <token> <project|q>` moves one item to another project, or to Outside
projects (`q` or `outside`), with human authority. The item may be of any
kind and in any state still on the board (open, answered, or closed and
kept); an archived item is refused. It also moves a single item out of a
group an earlier version (2.2.0) wrote without adopting the rest of that
group. After the move the item is listed under the target project with that
project's next number, every former token keeps reaching it (reads, reply
lines, `replaces`, owner commands), `replaces` links stay intact by item
id, an agent of the target project can change it under the rules of its
kind, and an agent of the former project gets `other-project`. Moving an
item to the project it already belongs to writes nothing and exits 0 with
"nothing to move". The trigger document and the page report the change as
`moved` under the target project (browser notification title
`Pulse: <target project>: moved` with the item's summary as body, cut at
the end of a word when it has more than 120 characters; the former project
raises no notification).

The two pulse settings, `pulse.project_order` and `pulse.project_names`,
are the owner's. `brain_settings` refuses either to an agent
(`operator_only_setting`), the settings fold rejects every record of
either whose authority is not `human` (a set, a seed, an unset, an
entry), a relayed name needs the owner's own words, and the program
refuses a run of `name`, `order`, `adopt`, `move`, and of
`o2b brain settings set` or `unset` of either key under every spelling the
settings command takes, that nothing shows to be the owner's
([The owner's commands](#the-owners-commands)); the write gate refuses an
agent's shell call that writes one of them out before it starts. What both
leave open is listed in [mcp.md](mcp.md#who-writes).

In an agent's session the owner answers without the verb, by a prompt
line: `=<token> <text>` replies to an item of the session's project,
`=<token> ?` (or the token alone) shows any item and records nothing,
and `=<token> ! <text>` in another project's session records the answer
on that item by its id, while the work and the close stay with the
item's project ([mcp.md](mcp.md#replies)). `answer` records an answer
from any folder.

Every change the verb makes to an item gets the English fixed sentence of
its op as its change text ("Answered by the owner from a
terminal.", "Closed by the owner from a terminal.", and so on;
[mcp.md](mcp.md#the-change-text)); the verb takes no text of its own for
it.

Every write is the owner's (human authority) and may change any item of any
project: like every CLI write, the verb's run is an operator's, so an agent
writes the board with `brain_pulse` and never with this verb. In a child session
(`OPEN_SECOND_BRAIN_SESSION_ROLE=child`) every write is refused
`child-session`; reads work. The texts have the tool's limits, counted in
Unicode code points: the answer text and `--note` 1 to 1500 characters of
plain text (nothing in it renders on the page), `--reason` 1 to 400 characters on
one line, `--checkpoint` and the checkpoint label 1 to 60 characters on one
line, `--keep-until` a calendar date. A text that holds a `<private>` region
or the placeholder `***PRIVATE***` is refused `invalid` naming its flag, on
every machine, since the board is written to the `shared` partition only.
`checkpoint --project` takes the project's letters (`q` for "Outside
projects") or its key, the name keyed by the rule that keys every
project, and is refused `invalid` naming `--project` when the board has no
project of those letters or that key.

Every listing, item and outcome prints its fixed words in English (the
kinds, states, waiting words, work line labels and the labels of `show`),
and record texts are printed as written, in any language: the board has
no language ([mcp.md](mcp.md#language-session-start-and-brain_context)).
No token holds a device id; `show` lists the items a spelling names in
the page's order. No output, `--json` included, names a language.

Each subcommand takes only the flags its usage shows; a flag of another
subcommand (`answer o2b12 x --keep-until 2099-01-01`, `done o2b3 --project beta`)
is a usage error that names the flag and the subcommand, never dropped.
`--text-file` names a regular file of at most 6002 bytes (1500 characters
of four bytes and a final line break); a missing file, a folder, a file it
cannot read or a larger one is a usage error that names the path.

Exit 0 on success; 1 on a refusal, printed with its reason and the refused
flag (`child-session`, `not-on-store`, `busy`, `incomplete-read`,
`invalid`, `unknown-number`, `closed`, `not-closed`); 2 on a usage error.
`--json` prints the tool's answer, and a refusal still exits 1, printed as
the refusal (`status`, `reason`, `message`, `refusals`): `show` of a token
no item holds prints `unknown-number` that way. A listing
over a shard of the board that cannot be read whole prints what could be
read, with a warning on stderr that names the shard and `o2b brain doctor`
(`--json` carries the shards in `incomplete`); a write is refused
`incomplete-read`.

#### The change command

The operator of a machine can have a command of their own run whenever the
board changes, to re-render it elsewhere or announce it. Three keys of the
machine config set it, and only the machine config: none has an
environment variable twin, none is a shared setting (`o2b brain settings
set pulse_command ...` is refused), and no MCP argument reaches them.

| Key                        | Value                                                                                        | Default            |
| -------------------------- | -------------------------------------------------------------------------------------------- | ------------------ |
| `pulse_command`            | the command line, run through the platform shell (`sh -c`, or `cmd.exe /d /s /c` on Windows) | none: nothing runs |
| `pulse_command_timeout_ms` | the time limit of one run, a whole number from 100 to 600000                                 | 30000              |
| `pulse_command_window_ms`  | the batching window, a whole number from 0 to 60000                                          | 2000               |

A number outside its range, or not a whole number, gives the default and
one line in the trigger log naming the ignored value.

After a board entry point (a tool call, a verb run, a hook, `brain_context`
or a view render pass) writes a snapshot with changes, the changes are
queued and a dispatcher (`o2b brain pulse trigger run`) is started in
a detached process when none runs, so the write never waits for the
command. The dispatcher waits for the window after the batch's first change,
then runs the command once with every queued change as one JSON document on
standard input (the payload is in
[brain-store.md](brain-store.md#the-change-commands-payload)); changes that
arrive during a run make the next call after it ends. At most one call runs
at a time on a machine. A run past its time limit stops the command with
the processes of its process group, even one that ignores the termination
signal: on Linux and macOS the command runs in a process group of its own,
which gets the kill signal, and on Windows its process tree is ended; a
process that left the group (a new session) is not stopped, and the run
still ends shortly after the limit. `trigger test` stops it the same way. A child the command leaves running after it exits before
the limit is its own, except under `trigger test`, which waits for the
command's output to close: a child left holding that output is stopped at
the limit. A run ends at most a second after the limit even when a process
the stop cannot reach (one that left the command's process group) still
holds its output. A non-zero exit, a stop at the limit and a failure to
start are logged and never reach the write. A machine's first snapshot is
a baseline and runs nothing, and a change that arrives by sync runs the command once, on each machine that
has one, at that machine's next board entry point.

The files are device-local, in the board's folder of the store's
device-local state: `pulse/trigger-pending.json` (the queue),
`pulse/trigger-state.json` (which dispatcher runs),
`pulse/trigger.log` (one line per failure, its last 200 kept) and
`pulse/trigger-run.log` (the dispatcher's own error output). `o2b brain
pulse trigger test` runs the command once with a sample change and
prints what it did: the command's output on stdout (at most 1 MiB of each
stream is kept; a line says when more was dropped, and `--json` carries it
as `truncated`, apart from `error`, which names only a failure to start),
and when the run failed (a non-zero exit, a stop at the limit, a failure to
start) the failure line on stderr and exit 1.

#### The watch service and the web page

`o2b brain pulse watch` keeps the board current with no agent session, no
model and no tokens: it checks the board's shards and the settings every
`pulse_watch_interval_s` seconds, at its start, within a minute after the
machine wakes (whatever the interval), at
the next time-driven change (a stale mark, a retention end, a session block
that expires), at once after a board write on this machine (through its
wake channel), and when the Markdown page is missing; on a change it
rebuilds the snapshot, rewrites the Markdown page on the machine that
writes it and feeds the change command. While a shard of the board cannot
be read whole it keeps the last complete page and tries again at the next
check. A check that finds nothing writes nothing: an idle service writes
no file and arms one timer per wait (except where its state file is the
proof that it runs, as above). The machine's wake is told by the wall
clock running ahead of the monotonic clock or past the wait, so it is
seen also where the monotonic clock runs on in sleep. The same process serves the board as a live web page;
[pulse-web.md](pulse-web.md) describes the page, its exposure rules,
publishing it under a host name of your own, the access token and the
browser notifications.

The promise: the page follows a change within one interval after the
change's records are complete on this machine. The syncer's own delay (the
time your sync tool takes to bring another machine's shards) is outside
the product; the service's log (`pulse/watch.log`) records the record's
time, the arrival time, the page rewrite time and the snapshot time of each
change it wrote, so the delays can be told apart.

The keys are machine config keys, without an environment variable twin and
never shared settings:

| Key                      | Value                                                                                                  | Default     |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | ----------- |
| `pulse_watch_interval_s` | how often the service checks, a whole number of seconds from 5 to 3600, read again at every check      | 60          |
| `pulse_web`              | `on` or `off`: whether this machine serves the web page                                                | `on`        |
| `pulse_web_bind`         | one IPv4 or IPv6 address the page binds; any other than loopback needs `pulse_web_token`               | `127.0.0.1` |
| `pulse_web_hosts`        | host names, comma-separated, a request may carry beside the bound address                              | none        |
| `pulse_web_token`        | the access token, 16 or more letters, digits, `-`, `.`, `_` or `~`; required on every request but `/health` when set | unset       |

A value of the wrong shape gives the default and one line in the service's
log naming it. The four web page keys are read again at every check too,
so a change of them applies within one interval without a restart.

The service runs on a machine that writes the Markdown page or serves the
web page. On Linux and macOS, `o2b install --target <t> --apply` and the
upkeep run `o2b update` keep a systemd user unit
(`open-second-brain-pulse-watch.service` in
`${XDG_CONFIG_HOME:-~/.config}/systemd/user/`) or a launchd agent
(`~/Library/LaunchAgents/open-second-brain.pulse-watch.plist`) while either
holds: started at login, restarted on failure, running the installed `o2b`
with `brain pulse watch` and the variables of the installer's environment
that name the machine config, the store root, the device, the vault, the
view folder and the per-user folders (`OPEN_SECOND_BRAIN_STORE_ROOT`,
`O2B_DEVICE_ID`, `VAULT_DIR`, `OPEN_SECOND_BRAIN_VIEW_TARGET`, the `XDG_`
bases, `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO`, those that are set, each as set
with a leading `~` or `~/` expanded against the installer's home (`HOME`
itself is not carried); a value with a control character is left out, and a machine config
path with one gets no unit, the line saying the unit cannot name it; a
relative `XDG_CONFIG_HOME` is ignored for the unit's own folder, as systemd
ignores it). A start that fails on its configuration exits with 78, which
the systemd unit does not restart (`RestartPreventExitStatus`); the launchd
agent restarts at most once a minute. A running service never ends on its
configuration: a machine config it cannot read leaves it with its last
interval and web page settings, named once in its log and again when it
clears; a store root absent at every check for ten minutes ends it with 78,
its device-local folder not made again. The plan of `o2b install --target
<t>` shows the unit and its listener as a `[service-unit]` step before
anything is written, and a run that names its config with `--config`
leaves the machine's unit alone and says so. Each run prints one line `pulse watch
service: ...` (the `pulse_watch_unit` field under `install --json` and
`update --json`: `action`, `kind`, `path`, `detail`) and never changes the
exit code; it says the service runs only once the service answered within
three seconds, else "not running yet", with the reason the service manager
gives (an exit 78 names the configuration). A dry run writes and runs
nothing. The unit is removed by the next run once neither reason holds
(with its `default.target.wants` link, also when the service manager
cannot be asked), and by `o2b uninstall --apply-local`, which removes the
unit first and then stops the store's running service by the process its
state file names, while its process start identity confirms it: asked to
end, killed after ten seconds, and when it still runs, or when the process
the file names may be the service but its start identity cannot be
confirmed (it gets no signal and must be stopped by hand), the machine-local
config folder is kept and the command exits 1. On macOS the file of the
agent and that folder are kept, with exit 1, while launchd does not confirm
that the agent is gone, and the line names the command to run first. With
the store not opening,
it says that a service of that store stops by itself within ten minutes.
`o2b uninstall --target <t>` leaves the service and the unit, which are
machine-wide, and says so. A machine whose user service manager does
not answer gets no unit and no error, and no installed `o2b` (neither on
PATH nor `~/.local/bin/o2b`) gives no unit and a line that names
`o2b install-cli`. Where no unit is on the machine, the session start of a
main session (not a child session, a subagent or an automated run with
`CI` set) starts the service in the background when none runs for the
store, and opens no tab; its error output is appended to
`pulse/watch-run.log`, which each background start (not the running
service) cuts to its last 128 KiB once it passes 256 KiB. A state file
names a running service while its process is alive with the recorded start
identity, however old the file; where that identity cannot be read, while
the service holds the board's wake channel open (a proof that costs no
write), or while the file is written within three intervals (at least
five minutes: a service of 2.6 and earlier, one that could make no
wake channel or lost it, and one whose own start identity cannot be read,
so that a reader of an older release still finds it, write it at every
check).
Any other file the next start takes over: it claims the store before it
binds, passes over a port a former service of the store still answers on,
and that former service stops at its next check, unless the claim's own
start does not run by the same rule, whose claim it takes back. The machine switch `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO=false` (or `0`,
`off`, `no`) keeps the service from starting by itself: no session starts
it, and the installer sets up no unit and removes its own; `watch` and
`open` still start it.

After an update, run `o2b update` (or `o2b install --target <t> --apply
--yes` for the host you use) once on each machine to get the unit, and
check it with `o2b brain pulse watch status`: `installed: yes`, then
`systemctl --user status open-second-brain-pulse-watch.service` on Linux or
`launchctl print gui/$(id -u)/open-second-brain.pulse-watch` on macOS. A
service a session started before the unit existed keeps running and
serving; the unit's own start finds it and ends at once, so the unit shows
as inactive until the next login. To hand the service to the unit now,
stop the process whose pid `watch status` names and run `systemctl --user
restart open-second-brain-pulse-watch.service` (on macOS, `launchctl
kickstart -k gui/$(id -u)/open-second-brain.pulse-watch`).

#### Keeping the service running on Windows

Windows gets no unit; a session start still starts the service while a
session runs. To keep it running from login, register a scheduled task for
your user in PowerShell, with the path `where o2b` prints (the
`o2b install-cli` launcher is `%USERPROFILE%\.local\bin\o2b.cmd`):

```powershell
$o2b      = "$env:USERPROFILE\.local\bin\o2b.cmd"
$action   = New-ScheduledTaskAction -Execute $o2b -Argument "brain pulse watch"
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "Open Second Brain pulse watch" `
  -Action $action -Trigger $trigger -Settings $settings
```

`Start-ScheduledTask -TaskName "Open Second Brain pulse watch"` starts it
now; `Unregister-ScheduledTask -TaskName "Open Second Brain pulse watch"
-Confirm:$false` removes it. A second start for the same store finds the
first and exits 0, so the task and a session start never run two.

### Time axis (since v0.10.18)

```text
o2b brain timeline            Chronological event list; filter by --pref-id / --topic / --kind / --since / --until / --limit
o2b brain evolution           Per-preference or per-topic belief evolution with running evidence counts, walks supersedes / superseded_by retire chains
o2b brain attention-flows     list | evaluate <flow-id> | render <flow-id> [--vault <path>] [--json] - declarative attention recipes over open loops and learnings: `list` prints each flow with its actions (a vault starts with the `open-loops` flow), `evaluate` reports the items of each action of one flow (the text form prints their counts), `render` prints the flow as text. A missing operation or an unknown flow id exits 1. MCP: `brain_analytics` with `view: attention_flows`
o2b brain stale               Structural staleness report (preferences / signals / log files) using configurable per-kind thresholds
o2b brain daily               Daily brief: counters, transitions, source pointers
o2b brain weekly              7-day synthesis with contradictions list (signal-suppressed events + apply-evidence violated rows)
o2b brain monthly             Monthly synthesis: event count, status transitions, retirements, contradictions, neglected areas
```

### Maintenance and operator surfaces

```text
o2b brain actions             Ranked next-step list combining doctor / dream warnings and lint candidates
o2b brain summary             Operator dashboard - trust verdict (clean | watch | investigate), doctor / dream counts, verification delta, instruction-file ceiling warnings, top maintenance actions
o2b brain page-dedup          Page-level duplicate detector (by content hash + frontmatter similarity)
o2b brain doctor              gains the `merge-chain-dangling` warning (since v1.64.0): a `merged_into:` pointer whose canonical resolves to no file - the page silently dropped out of dedup candidacy forever; chains crossing Brain/retired/ are walked, and cycle, depth and malformed intermediates stay with `o2b brain lint --consolidate`'s unresolved list; the repair is a content judgement (re-point at a surviving canonical, remove the pointer to un-merge, or restore the file), so the finding names the judgement instead of a next command
o2b brain lint                Self-healing structural drift fixer; --consolidate folds multi-source duplicates
o2b brain token-footprint     Token size of the Brain memory per category (preferences, retired, inbox, processed, archived, log, and on the legacy layout `other` for Markdown files directly under Brain/; on a switched vault the store's records and log days); warns above 200000 tokens (--warn-threshold, env BRAIN_TOKEN_WARN_THRESHOLD); instruction files are not counted; --json
o2b brain context-pack        Bounded-token vault slice for priming an agent's context window (--max-tokens N, --lanes for directives/constraints/consider; v0.29.0 adds opt-in --receipt, --telemetry, --cache-stable, --dedup-repeated). Since v1.95.0 the opt-in score-aware tail trim (`tail_trim_context_pack` config key or `OPEN_SECOND_BRAIN_TAIL_TRIM_CONTEXT_PACK`, default off) is MCP-only - `brain_context_pack` runs it; this CLI verb never reads the gate and never trims - and on the tool it drops whole low-relevance tail items after the unified walk whenever the call carries a query: the top three delivered items are immune, an item whose query-term coverage is at least 0.8 of the top delivered score is kept, the freed budget is offered back to over-budget candidates in priority order, and the response carries a conditional `tail_trim` block (`dropped`, `kept_by_query_terms`, `rescued`, `tokens_saved`) only when the trim ran; with the key off packs are byte-identical
o2b brain synthesise          Concept-scoped JSON envelope: target node + linkers + optional unlinked mentions
o2b brain moc-audit           Per-MOC coverage audit: classify cluster members into well-covered / fragile / candidate-missing
o2b brain unlinked            Raw-text mentions outside `[[...]]` (Unicode-aware boundaries)
o2b brain skill-proposals recover [--discard-unreadable]
                              Resolve accept sequences a crash abandoned, rolling each back to its pending draft or forward to rebuilt projections. Refuses by name, naming the exact file, on a held `Brain/skill-proposals/accept.lock` (nothing breaks a lock - a live writer cannot be told from a crashed one) on an accept-journal marker that cannot be parsed, and on one that would change a file outside the vault for an accept this machine did not start; `--discard-unreadable` removes those markers, which unblocks accepting without claiming the sequence each marked was resolved
o2b brain procedural-memory   reconcile [--root <path> ...] | list | mark-used <entry-id> [--vault <path>] [--json] - the procedural memory index: `reconcile` walks the roots (by default `Brain/procedures/`, `skills/` and `runbooks/`) and indexes every procedure page, `SKILL.md` and runbook (`*.prompt.md`, `*runbook.md`) with its triggers, tags and permissions, reports total, added, updated and removed, and rebuilds the procedural graph and its hints; `list` prints each entry with its kind, use count, source path and triggers; `mark-used` counts one use of an entry. A missing operation or an unknown entry id exits 1. MCP: `brain_procedural_memory`
o2b brain procedural-graph    rebuild | show | hints [--vault <path>] [--json] - the procedural graph (procedures, skills, runbooks, skill proposals and entities, with the edges between them) and its prospective hint projection: `rebuild` writes both and prints the node, edge and hint counts, `show` prints the graph and `hints` the hint projection; `show` exits 1 until a rebuild has written the graph. MCP: `brain_procedural_graph`
o2b brain recurrence          list | show <content-hash> | learn --hash <h> --scope <scope> --source <id> | forget --hash <h> --scope <scope> --source <id> | purge-source --source <id> [--vault <path>] [--json] - recurrence and support diagnostics per content hash: `list` prints each entry's support count, recurrence count (the number of supporting scopes) and commitment (`exploring`, `leaning`, `decided`, `locked`, reached at 3, 5 and 8 supports by default); `learn` and `forget` add or remove one source's support in a scope; `purge-source` drops every support one source gave. `show` of an unknown hash and a missing operation exit 1. MCP: `brain_recurrence`
```

Recovery is a vault-wide sweep, not a per-slug one: `recover` - and every
`accept`, which runs the same sweep first - resolves EVERY outstanding
journal it finds, so accepting one proposal can roll another slug's
abandoned sequence back. That is deliberate. The sweep and the accept
share one vault-wide lock, which is what makes it safe, and leaving a
crashed sequence unresolved would let the next accept build on a
duplicate. It writes only under `Brain/skill-proposals/` and
`Brain/procedures/`, and only files the abandoned sequence itself
created - the journal records whether each target pre-existed.

### Context continuity and receipts (since v0.29.0)

```text
o2b brain context-pack        Existing budgeted context pack; add --receipt to emit a context receipt, --telemetry to emit redacted recall telemetry, --cache-stable for stable ordering diagnostics, and --dedup-repeated for repeated-context reference hints. With --json each skipped entry carries the `path` of its page; `truncated` is true when the token budget skipped something, and `minimum_budget` then names the smallest --max-tokens that skips nothing for the budget. The text report prints `budget that holds all: N tokens` in that case
o2b brain context-receipts    list [--trigger context_pack|pre_compress] [--host <name>] [--session-id <id>] [--limit <n>] [--json]; show <receipt-id> [--json]; verify <receipt-id> [--json]
o2b brain recall-telemetry    list|summary [--mode search|context_pack|pre_compress|query] [--status ok|empty|error|timeout] [--channel mcp|cli|hook] [--host <name>] [--since <iso>] [--until <iso>] [--limit <n>] [--json] - --channel is a read filter on list and summary only; gate-list, gate-summary and cost refuse it by name rather than ignoring it
o2b brain generation-reports  record <write_session|context_pack|dream_stage> --ref <id> --agent <name> --prompt <text> [--enable] [--provider <p>] [--model <m>] [--finish-reason <r>] [--latency-ms <n>] [--input-tokens <n>] [--output-tokens <n>] [--cached-tokens <n>] [--total-tokens <n>] [--scope <s>] [--source <id[=path]>...] [--created-at <iso>] [--json]; list|summary [--handoff <kind>] [--agent <name>] [--since <iso>] [--until <iso>] [--limit <n>] [--json]; show <report-id> [--json] - record is gated (default off) by --enable or generation_trace_enabled; stores prompt_hash + counts only
o2b brain context-presets     show [tight-context|long-context] --json; suggest --model <name> --context-window <tokens> --json; diff <preset-id> [current-value flags] [--override <path>...] --json
o2b brain pre-compact-extract --session-id <id> --turn-start <id> --turn-end <id> --text <bounded-text> [--host <name>] [--max-chars <n>] [--json]
o2b brain post-compact-audit  [--session-id <id>] [--no-reassert] [--force] [--vault <path>] [--json] - reads { session_id, messages } JSON from stdin; gated off by default (post_compact_survival_audit), --force overrides
o2b brain pinned-note         show [--shared] [--vault <path>] [--json] - prints the project's note with the date it ends or ended on; --shared prints the note of an earlier version from each partition of the store (partition, authority, date) and from Brain/pinned.md; both only read
o2b brain import-session      <path> --recall [--recall-session-id <id>] [--recall-summary-group-size <n>] [--json]
o2b brain session-grep        --query <text> [--session-id <id>] [--limit <n>] [--snippet-chars <n>] [--json]; --operation coverage --char-budget <n> [--entity-key <key>] [--session-id <id>] [--json] - coverage-first thread selection; match-only flags refuse under coverage and --char-budget refuses under match (since v1.82.0)
o2b brain session-describe    --session-id <id> [--topics] [--json]
o2b brain session-expand      <record-id> [--raw-limit <n>] [--cursor <offset>] [--json]
o2b brain handoff             <session-file> [--session-id <id>] [--format auto|claude|codex|hermes|opencode|grok] [--json] - write Brain/handoffs/<date>-<scope>.md (since v0.37.0)
o2b brain hygiene             scan | apply --ids <id,...> [--detectors conflicts,dedup,document-dedup,freshness,usefulness,slug-collisions,tags,capture-scope] [--dry-run] [--json] - hygiene findings pipeline; review findings never execute (since v1.3.0); contested facts go to the command `hygiene.resolver_cmd` of this machine, when it names one ([Commands a setting names](#commands-a-setting-names)); an open duplicate of a private page is not retired; the default sweep runs every detector except the opt-in ones (since v1.64.0: `slug-collisions` is default-on and reports same-stem groups such as topic.md beside topic-2.md as info findings, `tags` is opt-in and audits inline body tags only - frontmatter tags arrays are out of scope; since v1.67.0 `capture-scope` is default-on and warns, with proposed action review, when a retrievable page of active knowledge cites only sources that are currently url-only; since v1.81.0 the detector also names a cited source whose durable archive entry under Brain/.archives/ is missing or no longer matches the hash stamped on the page; since v1.85.0 `document-dedup` is opt-in - near-duplicate ingest summary copies at a lexical similarity of 0.8 or an embedding similarity of 0.97, keeping the newest `created_at` copy as the canonical, a page without `created_at` ineligible - because its remediation is the destructive-class `retire` action, which `apply` routes through the retirement core: inbound wikilinks retarget to the canonical within the detector's scope, the copy's manifest entry drops, one `source_invalidation` audit records each copy, and the whole span sits behind the destructive-snapshot gate, failing soft per copy)
o2b brain hygiene             scan: with the optional `dedup` decision-model use in enforce, dedup findings carry an advisory `decision_model` verdict and a confident `different` is listed last; `o2b brain doctor` annotates `entity-alias-candidate` warnings the same way; `apply` ignores verdicts
o2b brain refresh             --stale [--dry-run] [--json] - targeted recompile of stale derived pages; orphans archive into Brain/.snapshots (since v1.3.0)
o2b brain anticipate          --session <id> [--refresh] [--signal <text>] [--json] - read or warm the anticipatory context cache for the session's lineage root (since v1.3.0)
o2b brain intention           set|show|list|move [--scope S] [--text T] [--json] - scoped current-intention chains under Brain/intentions/ (since v0.37.0)
o2b brain obligation          add|done|list|show|remove [--title T] [--cadence C] [--anchor YYYY-MM-DD] [--date YYYY-MM-DD] [--slug S] [--notes N] [--overdue] [--json] - recurring obligations under Brain/obligations/ with a deterministic cadence-driven next-due date; cadences: daily|weekly|biweekly|monthly|quarterly|yearly|every-<N>-days (since v1.15.0); show, done and remove take the slug list prints or the title itself, and a title reaches only the obligation that stores exactly that title (whitespace runs and Unicode form aside), at its slug or at the Latin-only slug an older release gave it, so "Water, the plants" never completes or archives "Water the plants"; a value that is both a slug and a stored title reaches the obligation that stores it as its title, and add refuses a title whose slug is the exact title of an obligation under its old slug; the slug a title keys to, with no page at it, reaches the one obligation under an old slug (Latin-only or hashed) whose title keys to it; a decision's review obligation opened beside another obligation that held its slug sits at review-decision-<slug>-<hex>, which show, done and remove reach by its title or that slug
o2b brain board               [<action>] [<id>] [flags] - this machine's private task board, the CLI twin of the MCP tool brain_board (human authority; see "Task board" below)
o2b brain agenda              --events <file|-> [--focus-min N] [--owner-domain D[,D2]] [--workday-start HH:MM --workday-end HH:MM] [--json] - stateless agenda synthesis over caller-provided calendar events: overlap conflicts, free focus blocks, external-organizer flags; no vault writes (since v1.15.0)
o2b brain okf-export          --out <dir> [--force] [--json] - write a portable Open Knowledge Format bundle (concepts/queries/references + date-grouped log.md + okf.json manifest) to a directory; read-only on the vault (since v1.15.0)
o2b brain okf-import          <bundle-dir> [--trusted] [--json] - import an Open Knowledge Format bundle; default stages pages under OKF Review/ as review candidates, --trusted writes them to their recorded paths; foreign-producer provenance is stamped (since v1.15.0); the manifest producer is never trusted - without --trusted, machinery frontmatter (_status, owner, origin_channel, ...) is stripped from every bundle, and only --trusted admits the Brain/sources/ and Brain/reports/ lanes
```

Receipts, telemetry, transforms, and session recall import are opt-in. Receipt and telemetry records store redaction-safe payloads, source references, hashes, counters, and bounded snippets rather than raw private prompt context; session recall stores redacted turn text only when explicitly imported for later expansion.

### Task board

`o2b brain board` shows and manages this machine's private task board,
with the same actions as the MCP tool `brain_board` (see
[`mcp.md`](mcp.md)), served by the same code, with human authority. The
current project is resolved from the working directory on every run (the
linked project, else the git repository of its verified main working
tree, else none). `--json` prints the answer object the text is rendered
from. A refusal prints its line on stderr (under `--json`, `{ "refusal":
... }` on stdout) and exits 1, having written nothing; on a machine whose
store does not hold the private partition every subcommand refuses with
`brain_board: the board lives in this machine's private partition, which
this machine does not hold`.

```text
o2b brain board [show]        [--board common|project:<name>|no-project|topic:<id>] [--slice board|next|owed|waiting-on-me|stuck|changed|done] [--view board|project|portfolio] [--layout lists|table] [--json] - the board (the default subcommand)
o2b brain board open          [--surface auto|vault|html|text] [--new] [--layout lists|table] [--json] - the board where it is best read: the vault board in Obsidian, the HTML page in the browser, or the text; the answer names the surface and action_taken
o2b brain board why           <id> [--json] - why an item is where it is: its rule, its history, the grounds of a completion
o2b brain board export        [--board ...] [--slice <slice>] --format text|json|csv [--out <path> [--force]] [--json] - a snapshot of the slice
o2b brain board check         --session <id> [--json] - the open cards of the session's task; changes nothing
o2b brain board capture       --kind next-step|request|promise|waiting|discovered|finding --title <text> --quote <words> [--due <date>] [--waiting-for <text>] [--waiting-on user|agent|other] [--discovered-from <id>] [--ref <pledge:...|obligation:...|milestone:...>] [--project <name>|""] [--session <id>] [--json] - capture one item: To do, Waiting or Inbox by its kind; a retry of the same capture answers duplicate, a restatement of an open card adds evidence, a restated pledge, obligation or milestone answers on-board; refused capture-off while board.capture is off
o2b brain board add           <title> [--quote <words>] [--due <date>] [--project <name>|""] [--session <id>] [--json] - a person's own To do card
o2b brain board accept        <id> - accept an Inbox card onto the board
o2b brain board dismiss       <id> - dismiss an Inbox card
o2b brain board move          <id> --column todo|doing|waiting [--waiting-for <text>] [--waiting-on user|agent|other]
o2b brain board close         <id> [--reason done|cancelled|dismissed|superseded|merged] [--into <id>] [--evidence <text>] - a pledge or an obligation occurrence closed as done is completed through its own page
o2b brain board reopen        <id>
o2b brain board defer         <id> [--until YYYY-MM-DD] [--condition <text>]
o2b brain board edit          <id> [--title <t>] [--due YYYY-MM-DD] [--topic <id>] [--parent <id>] [--project <name>] [--waiting-for <t>] [--waiting-on user|agent|other]
o2b brain board merge         <id> --into <id>
o2b brain board claim         <id>
o2b brain board release       <id>
o2b brain board note          <id> [--progress <text>] [--remainder <text>]
o2b brain board ack           <id> - keep the card: closes its open proposal and starts a new quiet period
o2b brain board undo          <id> - undo the latest change to the card that is still in force; an undo can itself be undone
```

`export` prints the export on standard output, or writes it to `--out
<path>` under the rules of `o2b brain export --out`: a path inside the
vault is refused while a migration of that vault holds the gate, an
existing file is kept unless `--force` is passed, and the file is written
atomically. The export passes the shared egress guard like every other
export (registry entry `brain-board-export`): a secret-shaped string in a
card title is redacted in the export, a note on stderr says so, and the
store keeps the title as written. The export holds this machine's private
cards and goes wherever your own sync takes the folder it is written to.
Every subcommand also takes `--vault`, `--agent` and `--session`.

### Workspace reach and proactive insight (since v0.38.0)

```text
o2b brain project             link <path> [--vault V] | list | remove <path> | status [path] [--json] - .o2b-vault.json pointer files; the nearest pointer that this machine linked names the vault (VAULT_DIR still wins). A pointer counts only when `projects.json` beside the config file holds the same link, as `link` records it; one that came with the project is not followed, `status` shows it, and a terminal names once the command that links it. A pointer is read only as a regular file that is itself no symbolic link, opened without waiting: a link, folder, FIFO, socket or device at the name is no pointer, and the walk goes on to the parent; a regular file over 64 KiB is not read and counts as a malformed pointer
o2b brain source              add <vault> --alias <name> | list | remove <alias> [--json] - read-only recall sources of the active vault; BROKEN flag for missing targets
o2b brain links               normalize [path-prefix] [--mode preserve|full|short] [--write] [--json] - wikilink path format rewrite; dry-run by default; config key wiki_link_format; on an open page a link to a private note is not made longer
o2b brain profile             [--stale-seconds N] [--force] [--json] - materialize Brain/profile.md digest + .o2bfs root marker (age-gated)
o2b brain sgrep               <query> [path-prefix] [--limit N] [--keyword-only] [--agent-scope <name>] [--json] - grep-shaped output over the normal search pipeline: keyword search, with the semantic lane added only when it is on (`search_semantic_enabled`, off by default) and skipped under --keyword-only; path:line: lines; exit 1 on no matches
o2b brain trigger             scan | list [--status S] | ack <id> | dismiss <id> | act <id> | suppress <id> | unsuppress <id> | snooze <id> | unsnooze <id> | history [--json] - grounded trigger queue; acted findings cool down via trigger_cooldown_days (default 7); suppress silences a finding indefinitely and unsuppress restores the status it interrupted; snooze defers a trigger until a bounded window ends or the finding fires again, whichever comes first, and unsnooze wakes it by hand; a dismissed finding resurfaces only when it re-fires on changed source artifacts, not when a window elapses; list reports the suppressed count; scan, list and history all print `unreadable: <n>` followed by one line per record the store could not parse - printed at zero too, so an omitted line can never read as a clean queue, and printed BEFORE "no open triggers" so that line is never the only thing said about a queue holding something unparseable
o2b brain deep-synthesis      <topic> [--limit N] [--triggers] [--json] - deterministic topic dossier: agreements, contradictions, stale claims, knowledge gaps, plus a strongest-objection steelman
o2b brain ideas               [--cap N] [--triggers] [--json] - ranked next-direction candidates from open questions, orphan notes, aging signals
o2b brain recall-telemetry    gate-list | gate-summary [--host <name>] [--since <iso>] [--until <iso>] [--limit <n>] [--json] - recall-gate decision telemetry (recall_gate_telemetry, default off)
o2b brain recall-telemetry    dead-weight [--since <iso>] [--until <iso>] [--json] - pages currently in scope that no recorded recall ever surfaced (since v1.80.0): the complement of the telemetry window's retrieved set against the vault walk, with the window, the dead-page cap and the gate caveat in the report; record-only filters are refused by name rather than ignored (see "Memory observability")
o2b search <query> --global   Cross-vault union over profiles + read-only sources; origin-labelled results; external vaults are never written to
```

Trigger generation, brief delivery, and gate telemetry are pull-based or config-gated; pointer resolution activates only when a pointer file exists.

### Memory observability (since v0.39.0)

```text
o2b brain continuity          export --format atof|atif [--session <id>] [--month YYYY-MM] [--out <dir>] [--json] - read-only trajectory export of the continuity store; private records dropped, redacted text stays masked
                              promote [--month YYYY-MM] [--apply] [--approval-digest <hex>] [--json] - render the host_memory_write continuity records the Hermes bridge mirrors into the ledger as preference pages under Brain/preferences/pref-hostmem-<record-id12>.md, deterministic per record id, so a mirrored fact becomes ordinarily recallable - page search finds it and the context pack and its confirm flow treat it like any imported host memory; dry-run by default, printing the per-record plan (create / update / recreate / skip-unchanged / conflict, skips named with reasons, private records dropped and counted, redacted records promoted masked and counted) plus a plan digest; a malformed ledger row (non-canonical createdAt or record id) skips by name and never aborts the run, and records with identical content promote once, later duplicates skipped by name; every record is re-scanned at promotion time under the export door's strict redaction grade (vendor tokens, bare high-entropy tokens, URL credentials) and the masked text is what lands, so a credential a host wrote into its memory cannot reach the search index or the context pack through promote; --apply lands exactly the approved plan or nothing - a mismatched digest refuses with nothing written and no snapshot, a matching digest takes a snapshot, writes the pages atomically, records the promotion manifest Brain/.imports/host-memory-promotions.json (rewritten only when something was actually applied) and appends a log event, an interactive apply without a digest lands the current plan while a non-interactive one must carry the digest, a corrupt manifest is reported by the dry run (manifest_corrupt: true under --json) and refused by apply until the operator reconciles the file, and a conflict (a pref-hostmem-* page the promotion manifest does not record - another writer created the page or the manifest was lost; an edit to a landed page is not a conflict, the row plans skip-unchanged and the edit is kept) exits 2 after the safe writes land; pages land unconfirmed under the trial window (dream.unconfirmed_window_days) and are confirmed like any other preference; the ledger stays write-only audit substrate - export remains the full-fidelity audit path and promote is the explicit, reviewable readback (since v1.94.0)
o2b brain bench               memory --fixture <name|path> [--suite <name>] [--sample-seed <value>] [--sample-cap <n>] [--resume <run-id>] [--runs-dir <dir>] [--json] - memory quality benchmark over a disposable fixture vault; quality, latency, and context cost reported separately; checkpoint/resume by run id; exit 1 on any failed question. Suites (since v1.82.0): longmemeval (strict recall_all@5 over the LongMemEval dataset shape; committed sample fixture, full dataset operator-supplied, judge glue over bench_judge_cmd) and surfacing-replay (replays a recorded prompt corpus through the shipped decision core and scores know_to_ask / false_fire). Sampling (since v1.83.0): --sample-seed plus --sample-cap run a seeded, question-type-proportional subset of the dataset instead of the whole fixture; longmemeval is the only suite that declares the capability
```

The benchmark never touches the configured vault - the fixture materializes into `<runs-dir>/<run-id>/vault` (default runs dir `.open-second-brain/bench-runs/`, which `o2b brain init` excludes from git through the managed guard block it seeds into the vault `.gitignore`). The optional `bench_judge_cmd` config key (env `OPEN_SECOND_BRAIN_BENCH_JUDGE_CMD`) arms an advisory external judge; absent means the judge phase is skipped. The full observability contract (event kinds, gates, correlation ids, payload safety, schema version) lives in `docs/observability.md`.

Since v1.82.0 the verb's suite registry maps a `--suite` name to its loader plus a declared capability set (`{embeddings: boolean}`, plus `sampling` since v1.83.0): omitting `--suite` stays the byte-identical default path, and the semantic lane is reachable only for a suite that declared the embeddings capability (longmemeval does; arming the pin is an API-only move this wave - the CLI exposes no knob or floor flag). The run identity folds the pinned search knobs and the proactive-recall admission floor into the checkpoint hash beside the fixture hash, so a resumed run that would mix configurations fails the identity guard by name instead of comparing two pipelines; in-flight runs started before the change fail the resume guard loudly and restart. Since v1.83.0 `--sample-seed <value>` plus `--sample-cap <n>` (longmemeval only - the only suite that declares the sampling capability) run a seeded, question-type-proportional subset of the dataset instead of the whole fixture: the two flags are refused apart, a non-positive or non-integer cap is refused naming the value, and a suite whose registration lacks the capability is refused naming the suite, so the flags can never be silently ignored. Sampling selects before conversion - abstention questions are excluded first (their count still lands in `abstention_excluded`), the survivors are stratified by the dataset's own `question_type` values, each stratum contributes its population-proportional share of the cap by largest-remainder apportionment (remainders compared as integers, ties by stratum name), and the draw is a seeded shuffle over entries sorted by question id, so dataset file order cannot change the subset and the same seed and cap always select the same questions. A sampled run's `--json` report carries the sampling receipt in its `longmemeval` family: `sample_population`, `sample_selected` and the per-stratum `sample_strata` sit beside `abstention_excluded`, each present only on a sampled run and absent from a whole-dataset report, and the human report line gains `sample_selected N` only on a sampled run; the seed and cap fold into the run identity: run ids without sampling are unchanged, and a resumed run whose sampling options changed fails the identity guard by name. `--suite longmemeval` converts the official LongMemEval dataset shape - abstention questions drop at conversion with the count recorded, gold sessions join by direct id membership and an unknown id is a named parse error - and reports the strict `longmemeval: {recall_all_at_5, abstention_excluded}` family beside the untouched quality, latency and context_cost families; the committed sample fixture `tests/fixtures/bench/longmemeval-sample.json` certifies CI and the full dataset is an operator-supplied path (never downloaded at run time). The judge glue reuses `bench_judge_cmd`: when the suite provides them, the stdin payload's questions carry `question`, `answer` and `gold` beside the usual result fields, and the official prompt text ships as module constants pinned to a named upstream revision, so the external command stays a dumb model call; suites without judge input keep the payload byte for byte. `--suite surfacing-replay` replays a recorded prompt corpus (a committed session fixture, or a vault's own session turns converted to the same shape) through the shipped decision core and scores the graded surfacing gate's know_to_ask / false_fire rates under the same denominations the proactive-recall metric uses, so the gate's calibration is a measured number a re-run re-measures.

The run is guarded at both ends by a closed refusal vocabulary, so a degraded run can neither create state nor publish scores. Before a run exists, a preflight refuses - by name, on stderr, as `refused (<kind>): <detail>` with a non-zero exit and no run directory left behind - an unusable runs directory (`runs_dir_unusable`), a fresh run whose identity collides with an existing run dir (`run_dir_exists`; the prior checkpoint survives and the detail names `--resume`), a resume target whose checkpoint is not a usable object (`checkpoint_unparseable`), lists a phase this build does not know (`checkpoint_phase_unknown`) or lists phases out of order or duplicated (`checkpoint_phase_order`), a resume handed a fixture the run did not start with - another `--fixture`, an edited copy, or a different `--sample-seed`/`--sample-cap` on a sampled suite (`checkpoint_fixture_mismatch`, refused before the artifact check so the new fixture's absent artifacts cannot masquerade as a tampered run), a phase marked done whose artifacts are gone or truncated (`run_artifact_missing`: the materialized vault is required exactly while retrieval still has to run against it, the per-question result files once retrieve is done, `report.json` once report is), and a fixture that cross-references a note or session it never defines (`fixture_cross_reference`). Config resolution and the capability gate moved above run creation, so those refusals leave no run dir behind either. Before any score is counted and again before the report writes, the persisted trace is validated: a question with no result file (`trace_result_missing`), a truncated or non-JSON one (`trace_result_unparseable`), an id that differs from the question it is stored under (`trace_id_mismatch`), a category-required field absent from a record (`trace_field_absent` - present-but-empty is a legitimate miss and passes), a faulted proactive decision (`trace_faulted_decisions` - the report must not publish harness breakage as memory behavior), files in `results/` beyond the fixture's question ids (`trace_extra_results`), and a report whose counts disagree with its own trace (`report_counts_mismatch`, recomputed through the same aggregation the report builder uses). Every detail names the repair (`--resume`, a fresh run, a writable `--runs-dir`, a fixture fix). What is deliberately NOT a refusal: score content - an all-questions-failed run is the harness's purpose - and the external judge staying in `error` remains advisory. Guards add zero stdout on success, and existing run ids, checkpoints and reports are byte-identical (`fixtureHash` stays content-only); the results and the report are now written atomically.

### Externalized session payloads (payload registry)

```text
o2b brain payload             get <osb-payload://sha256> [--offset N] [--limit N] [--json] - one page of the exact stored content (default 4000 chars); raw to stdout without --json, next offset on stderr
                              list [--json] - stored payloads with byte size and reference count (orphans flagged), plus referenced payloads whose file is gone
                              gc [--apply] [--ignore-unread <place>]... [--json] - dry-run by default; --apply removes only payloads nothing in the vault, the brain store or this machine's own state references and older than ten minutes (younger ones are listed as `deferred`), behind a payload-gc recovery point and under the payload store lock session import also takes; while a place that may name a payload cannot be read, it names that place, removes nothing and exits 1, and --ignore-unread leaves out one named place, and everything below it, where you know that nothing names a payload; the vaults whose pages were read are named (`vaults_read` in --json), and one bound to the brain store by an earlier version and replaced since is not known, so a payload only its pages name counts as unreferenced
```

`import-session --recall` bounds every recalled turn before its continuity row is written. A data URI or base64 run longer than `sessions.payload_max_inline_chars` (default 512) moves to `Brain/.payloads/<sha256>.txt`; turn text still longer than `sessions.payload_max_text_chars` (default 32000) moves out whole - which is what catches a giant plain tool output - and the row keeps a 1000-char head preview. Either way the row holds `[payload: osb-payload://<sha256> chars=N]` (the scheme this release still writes; `o2b-payload://` is read too) and lists its refs in `payload_refs`, so recall search and summary nodes only ever see the placeholder. A turn under both bounds is stored exactly as before.

Payload bytes are private-region-stripped and redacted (`redactRawOutput`, no scan-window cap) before they are written, so a page reads back the stored redacted text byte for byte. `Brain/.payloads/` is refused by the index-admission predicate, is archived by every snapshot (a restore keeps restored refs resolvable), and is not exported by `bank-export` or `okf-export` - an exported page keeps its placeholder. "Referenced" means named by any text file in the vault outside `Brain/.snapshots/`, `.git`, `node_modules` and `.stversions`, by any record of a brain store partition held on this machine (a replaced or removed record counts too), by the state this machine keeps outside the vault, by a text file in a folder outside that a link in the vault leads to, and transitively by a live payload (a whole-turn payload names the blobs moved out of it). On a machine that keeps its memory in the store, the configured vault and every vault bound to the store, now or before, are read too. A file or folder that cannot be read, a link that leads nowhere, a bound vault that is not there now, a list of bound vaults that cannot be read or was set aside as damaged when a vault was bound again, a store shard that is damaged or gone and a record whose text has not arrived yet leave the count incomplete: no payload is then called unreferenced, `gc` removes nothing, `--json` lists the places under `unread` (`ignorable` says whether `--ignore-unread` accepts it: a part of the store it does not), and the doctor reports `payload-scan-incomplete`, below local reach only for a place outside the private partition and the machine's own state, and without naming it. With no payload stored the doctor reads the vault alone and reports no incomplete count, and `gc` has nothing to remove and reads nothing. `o2b brain doctor` also reports `payload-orphan` (at local reach only), `payload-missing` and `continuity-row-oversized` (rows written before the registry existed).

### Project history (since v0.40.0)

```text
o2b brain git                 ingest <repo-path> [--max-count N] - read-only walk of a worktree; commit/tag/release records + digest note land under Brain/projects/git/<repo-key>/; incremental via SHA-validated watermark, full re-scan with a reported warning on force-push or tampered state; one run reads at most N commits (default 1000), a first run keeps the newest N, what an incremental run leaves is reported as `remaining_commits` and read by the next run, and an explicit N brings the newest N commits first, so a larger one also reaches further back than the first run did
                              status - per-repo watermarks and record counts
                              find [text] [--repo K] [--file F] [--author A] [--since S] [--until U] [--limit N] - query ingested history newest-first; no live git on the query path
                              mine [--repo K] - surface decision-shaped commits as draft ADR candidate notes under Brain/decisions/candidates/ (sha-stable identity, skip-existing)
o2b brain architect           <project-path> [--progress] - deterministic project scan (built-in runtime only, no dependency, no LLM) rendered as architecture notes under Brain/projects/arch/<repo-key>/; generated content lives in o2b:begin/o2b:end sentinel regions, operator prose outside regions survives every re-scan byte-for-byte; dependency manifests (package.json, pyproject.toml, Cargo.toml, go.mod) are read at the root and at each module, pom.xml, build.gradle, Gemfile and composer.json are reported unsupported, each manifest is read, malformed, unreadable or unsupported; --json always carries manifests: [{path, ecosystem, status, detail?}] sorted by path, and text mode adds one "manifests not read" line only when some manifest was not read; the overview gains dependencies and module-dependencies regions, module notes a dependencies region and a generator-owned depends_on frontmatter key
```

All flags accept `--vault V` and `--json`. The ingest never modifies the scanned repository; every caller-supplied sha is validated against the full-40-hex grammar before it can reach a git argument.

### Agent write sessions (since v0.41.0)

```text
o2b brain session             open --target <Brain/...md> [--schema-type S] [--intent create|overwrite|merge] [--prompt P] [--require-review] [--retry-cap N] - open an artifact write session; the envelope carries the generation prompt, schema hints, and collision metadata for an occupied target
                              submit <id> [--file F|-] - submit the generated artifact (stdin without --file); done | needs-correction with coded errors and a compact correction prompt | needs-review
                              approve <id> - operator-side commit of a needs-review session
                              abandon <id> - terminal abandon
                              status <id> | list | sweep - inspect or clean the session store (Brain/.sessions/write/, lazy TTL default 24h)
o2b brain panel               open <topic...> [--personas a,b,c] [--target T] [--require-review] - convene a decision panel with the operator's custom personas (built-in defaults: technical, strategic, risk, user-experience); personas [--json] lists them, persona-set <slug> [--lens L] [--file F] adds or replaces one (prompt from F or stdin), persona-remove <slug> removes one. A custom persona is a note under Brain/personas/ before the store switch and a store record after it. The verbs refuse in a frozen vault, over a note of another kind at that path, and for a private persona; the prompt holds at most 16 KB, the lens at most 200 characters on one line
                              submit <id> [--file F|-] - answer the current persona step or the synthesis; the committed note lands under Brain/decisions/panels/
                              status <id> - live envelope of a panel session
```

Envelopes are stable JSON with `--json` (`status`, `step`, `prompt`, `errors`, `attempts_left`, `expires_at`, `target_path`, `existing`) - the same contract the MCP `brain_write_session` tool returns. `create` intent never overwrites an existing target; `merge` appends a session-stamped delimited section; a target must sit under `Brain/sources/`, `Brain/reports/`, `Brain/distillations/`, `Brain/notes/` or `Brain/decisions/panels/` (case-folded); the rest of `Brain/` is refused with `target-reserved`, and the commit re-checks where the bytes land and applies the write binding. On a machine whose brain is in the store the page is written there, and a path no record can have, such as `Brain/Sources/`, a name with a line break or the name of a sync tool's conflict copy, is refused with `target-unnamed`. A file an earlier release left where the store holds no page may be the only copy of its text: unless the store certainly took that text in from a file before, every commit there is refused with `target-unsettled`, also while the file or a part of the store cannot be read. Nothing is written, and the session stays open; run `o2b brain migrate-store` and submit again. The Brain never generates content - the calling agent does.

### Recall activation (since v0.42.0)

```text
o2b brain activation          status [--top N] - folded activation state: event/path/co-access counts plus the strongest paths
                              sweep [--retention-days N] [--max-events N] - drop access events outside the retention window or beyond the newest-N cap and refold (--max-events 0 clears every retained event)
```

CLI and MCP searches record which documents they surfaced as one JSON event per access under `Brain/search/activation/` (query hashed, never raw text). `o2b search <query> --no-record-access` suppresses recording for one query; the MCP `brain_search` tool accepts `record_access: false`. Cross-vault (`--global`) and query-cache-hit searches never record, so reinforcement is miss-driven. The derived `Brain/search/activation-state.json` is a replayable fold - deleting it loses nothing. `search_activation_enabled: false` disables both the boost and recording; `search_two_pass_enabled: false` disables the evidence-pack broadened retry.

### Entity truth and self-improving dream (since v0.43.0)

```text
o2b brain truth               ingest --entity E --aspect A --value V --source S [--quantity-value N --quantity-unit U --quantity-action W] - append one claim to the ledger
                              slots [--entity E] - current values with superseded history and CONTESTED flags
                              conflicts [--window-days N] - value conflicts (independent sources within the window; resolution always ask_user)
                              aggregate --action W [--unit U] [--entity E] - sum exact (entity, action, unit) quantity matches
                              collisions [--window-days N] - cross-agent convergence on one entity
                              events [--entity E] [--since X] [--until Y] [--limit N] - recall a windowed slice of the ledger (since v1.77.0); since v1.81.0 a row carrying a `sample_id` hydrates the provenance behind it - the named context receipt's items and the context-pack outcome row, resolved at the caller's reach, with "receipt known, outcome unknown" rendered rather than invented
                              state --subject S --relation R --object O --text T --source S [--agent N] [--sample-id ID] - commit an agent-stated claim through the anchoring verdict (since v1.77.0); the optional opaque `--sample-id` (since v1.81.0) names the context-pack sample the claim drew on and is frozen on the committed event
                              sweep [--max-events N] - keep the newest N claim events and refold
o2b brain facts               decompose (--file <path> | --text <text>) [--ingest --entity E] - deterministic atomic assertions; --ingest appends structured-family claims
o2b brain dead-end            record --approach T --reason T [--context T] | list - negative-knowledge registry under Brain/dead-ends/
o2b brain foresight           [--horizon-days N] [--write] - forward projection: routines coming due, open commitments, open questions
```

Claims live as device-sharded append-only JSONL under `Brain/truth/` with a recomputable `state.json` fold - deleting the cache loses nothing. The merge guard rides `o2b brain merge` (an `entity-guard` refusal when the two preferences anchor disjoint people/orgs; `--force` bypasses). `o2b brain apply-evidence` accepts `--outcome success|failure|unknown`; the dream pass stages `outcome_regressions` with a deterministic confidence penalty when applied events carry repeated failures. `brain_review_candidates` annotates inbox signals with `signal_novelty` when the vault has indexed embeddings. Since v1.81.0 the provenance join behind a claim's `sample_id` is reach-shaped: one ledger read per report, rule-only receipt items and item paths the caller cannot read stay hidden below local reach, a claim timestamped before its claimed receipt is flagged as an inversion, and a row without a `sample_id` renders byte-identically to before.

### Write-time integrity and governance (since v0.44.0)

```text
o2b brain label               <path> <dimension>=<value> | --remove <dimension> | --show - controlled-vocabulary classification; fail-closed against the schema pack's labels field
o2b brain label               <path> --suggest [--dimensions a,b] - read-only advisory suggestions from the optional `labels` decision-model use; never assigns; `available: false` while the use is off; a private note is refused (see docs/decision-models/labels.md)
o2b brain attr                <path> <field>=<value> | --remove <field> | --show - per-type attribute fields; an undeclared field error lists the declared fields WITH descriptions
o2b brain tiers               check | restore <path> [--field F] --apply | accept <path> [--field F] - staged repair for identity-tier frontmatter hand-edits
o2b brain secret              set <name> [--env-var V] [--allow PATTERN]... [--from-env SRC] | list | confirm <name> | rm <name> | run <name> -- <command...> | lock | unlock [--passphrase-from-env SRC] | export --out FILE [--passphrase-from-env SRC] | import FILE [--replace] [--passphrase-from-env SRC] [--vault <path>] - capability-gated custody; the value enters via stdin, never argv. A secret starts a command only on a machine where it was set or confirmed: `list` says which are (`confirmed here`, `confirmed` under `--json`), `confirm <name>`, [the owner's command](#the-owners-commands), confirms the secret as it stands and prints its variable and its allowed commands, and `run` exits 2 with that call for any other, with `--vault` where the vault is not the configured one. A variable, a list or a value that was changed on another machine asks again, so a key that is replaced on one machine is confirmed once on each other one ([Secrets are confirmed on each machine](updating.md#secrets-are-confirmed-on-each-machine)). A variable that steers a shell, a loader or a runtime (`PATH`, `BASH_ENV`, `LD_*`, `DYLD_*`, `NODE_OPTIONS`, `BUN_*`, `PYTHON*`, `GIT_*`, `PERL5*`, `RUBYOPT`, `TAR_OPTIONS`, a name that ends in `_ASKPASS`, `_CMD`, `_COMMAND`, `_PAGER`, `_EDITOR` or `_BROWSER`, and others of the kind) is refused by `set`, `import`, `confirm` and `run`; a name of such a family that ends in `_TOKEN`, `_PASSWORD`, `_KEY` or `_SECRET` is taken. `unlock` wraps the keyfile under a passphrase (read from stdin or --passphrase-from-env, never argv) and holds the key for this process only; `lock` clears that holder; `export` writes every entry as one passphrase-encrypted bundle to `--out` (values re-encrypted, names and env-var mappings travel in the clear past the shared egress redactor); `import` restores a bundle, refusing names the store already holds unless --replace is given. It prints each entry it stored with its variable and its allowed commands: under `confirmed on this machine` where the import is [the owner's call](#the-owners-commands), which confirms them, and otherwise under `not confirmed on this machine`, with the call that confirms one (`confirmed` and `unconfirmed` under `--json`). An entry under a refused variable stays in the bundle and is named, with exit 1
o2b brain maintenance         run [--force] [--retry <task|custom:name>] [--force-cost] [--relink-apply] [--window H-H] [--tz ZONE] [--busy-minutes N] [--busy-threshold N] [--progress] | status [--limit N] - quiet-window lease-guarded lane for dream, reindex, bridges, clusters, relink and declared custom tasks; the relink task previews the anchor additions it would make and rewrites the stored signal pages only with --relink-apply
o2b brain maintenance         run --cron-template [--interval N] [--format cron|systemd] [--window H-H --tz ZONE] - print the cron or systemd recipe that schedules the lane (default interval 1h); prints and installs nothing
```

The schema pack gains four additive ontology fields (`labels`, `link_constraints`, `attributes`, `frontmatter_tiers`) with audited mutations through `o2b brain schema apply`. Link constraints enforce at index materialization: a typed edge whose endpoint page types violate the declared pairs falls back to an untyped link, `o2b brain schema lint` lists each violation, and removing the constraint restores the edges on the next index run. Tier drift detection rides the same index pass - the snapshot keeps the expected value, so reindexes never absorb a hand-edit, and `brain_doctor` warns with the open count. Filter labelled recall with `o2b search <q> --property labels=<dim>/<value>`. Secrets protect against context leakage and vault sync exposure, not against root; every custody operation lands a no-values record in `Brain/log/secret-custody/`. A maintenance gate skip exits 0 so cron never alarms on a quiet hour.

The lane's vault-side knobs live in `Brain/_brain.yaml` - the two original ones under `maintenance:`, the storage cap and its thresholds under `storage:` (since v1.85.0, see "Storage lifecycle" below) - because they answer what the cron line cannot. `host_pressure_percent` adds a gate over the window and busy checks: skip when the host's one-minute run queue stands at or above that percentage of the CPUs this process may use. Unset by default, which leaves the gate off. Where the metric is degenerate - a platform whose load average is a constant, or a cgroup with a CPU bandwidth quota, where the run queue is the whole host's - the gate stays **open** and the journal carries a separate `pressure:unmeasurable` row naming the reason, so an unreadable host is never reported as a quiet one. Since v1.85.0 a configured storage cap adds the lane's fifth gate, evaluated last because it is the most expensive: a fresh byte census of the whole vault, skipping the pass at a measured percent at or past `storage.pause_percent` (since v1.86.0; the line defaults to the warn band) or at the critical tier with its own `skipped:capacity` verdict, the journal row carrying the tier and the reading behind it, while every run the gate evaluated appends its usage sample - skip or proceed - so the day-based capacity trend keeps accumulating. A capacity skip is a gate skip like any other - it exits 0 - and where the caller has no local reach the `status` surface renders the tier word and the unmeasurable reason without the byte-and-percent figures. `failure_streak_limit` (default 3) refuses a lane task that has failed that many times in a row in the run journal, naming the streak; a single journaled success clears it. The refusal is per task - the other three still run under the same lease - and there are two ways past it: `--retry <task>` (repeatable) attempts just that task with every gate the operator configured still in force, and `--force` runs the whole lane past the four soft gates - window, busy, pressure and capacity - and every streak refusal, never past the lease. Both escapes exist on the MCP surface too - `brain_maintenance` takes `retry_tasks`, `busy_minutes`, `busy_threshold` and a `status` `limit`, so an agent reading the refusal can act on it without reaching for `force`, which widens its bypass to every soft gate and every streak refusal. A refused task is reported as `REFUSED`, never `FAILED`, and the run exits **7** rather than 1: nothing was attempted, so nothing failed, but a standing refusal is not the quiet hour that exits 0 either. An attempted failure still exits 1 and outranks a refusal in the same run. The `refused:streak` journal row carries the count it refused on, so the streak does not silently reset when its evidence rolls off the journal cap.

Since v1.64.0 the lane's timeouts are honest and its embedding spend is named. A task killed at its safeguard deadline exits **6** (`probeIncomplete`), keyed on `timed_out` rows alone: the only proved fact is that the pass did not finish, which is not the same as a task failing; a proved failure (1) outranks a timeout, a timeout outranks a refusal (7), and the render says TIMED OUT with the safeguard detail. The reindex task stays keyword-only unless `maintenance_embeddings: true` (env `OPEN_SECOND_BRAIN_MAINTENANCE_EMBEDDINGS`, default `false`) opts it in; then it requests the embedding phase whenever the resolved semantic config can reach a provider, announces the pending-spend estimate before the pass, and journals the phase's own cost-gate result as the per-run receipt - model, tokens, estimated cost, and whether a bypass fired - on the task row, the journal line and the `maintenance_spend` metrics surface; the preview is an estimate by position, the receipt prices what the completed pass embedded, and a run killed mid-spend receipts nothing. `--force-cost` (MCP `force_cost`) bypasses a positive `embedding_cost_gate_usd` for this run, recorded on the receipt when it overrode a gate that would have refused. A safeguard timeout is journaled as `timed_out` and neither counts toward nor resets the failure streak that refuses a task.

Since v1.72.0 the spend is priced honestly. The banner prints `price unknown` instead of `$0.0000` when the embedding model has no known price, the receipt and the `maintenance_spend` metric carry `price_source` (`builtin`, `operator` or `unknown`) with a null estimate for an unknown price, and `o2b brain maintenance status` lists each receipt with its `price_source` (`unrecorded` for rows journaled before this release). Under a positive `embedding_cost_gate_usd` an unpriced model refuses the reindex task's embedding phase with `EMBEDDING_COST_UNPRICED` unless `--force-cost`; declare the price with `embedding_price_model` and `embedding_price_usd_per_mtok` (see "Embedding prices" below).

Since v1.65.0 the lane prints its own schedule and can carry an install's own upkeep. `o2b brain maintenance run --cron-template` prints a script (`~/.local/bin/o2b-maintenance-<hash>.sh`, where `<hash>` is the first 8 hex characters of the SHA-256 of the resolved vault path, so each vault gets its own script, Hermes job and systemd units and re-rendering for the same vault keeps the name) and its scheduler lines - a crontab line and the Hermes form by default, a systemd user timer with `--format systemd` - with `--interval <N>m|h|d` defaulting to `1h`: the gates decide whether work happens and a gate skip exits 0, so an hourly schedule plus `--window` is the intended pattern. The script embeds the resolved vault, runs `o2b brain maintenance run --vault '<vault>' --json`, stays silent on exit 0 and prints the captured JSON and keeps the exit code otherwise. The rendered script calls `o2b` by name, so it expects `o2b` on the scheduler's PATH: cron jobs and systemd user services start with a minimal PATH, so add the install directory (usually `~/.local/bin`) to that PATH. The verb returns before the lease, the gates, the journal and the metrics, so printing a recipe leaves no trace. A bad interval, window or format, `--interval` or `--format` without `--cron-template`, a lane-run flag (`--force`, `--retry`, `--force-cost`, `--busy-minutes`, `--busy-threshold`, `--agent`, `--progress`, `--json`) beside `--cron-template`, and `status --cron-template` exit 2.

Custom lane tasks (since v1.65.0) put an install's own upkeep under the lane's window, busy, pressure, lease and streak gates. They are declared in the machine config file, never in the vault: `maintenance_custom_<name>: <command>`, optionally `maintenance_custom_<name>_cwd: <absolute dir>` (default the running user's home directory; the vault is allowed when named) and `maintenance_custom_<name>_timeout_seconds: <N>` (default 120; a whole number from 1 to 1200). The lease is taken once per pass for 30 minutes, so the declared custom timeouts together stay within 1200 s, which leaves 600 s for the built-in tasks; in name order, a task whose timeout would take the sum past 1200 s is refused by name, and the full 8 tasks fit at the default. Declared tasks run only with the master switch `maintenance_custom_tasks: true` (env `OPEN_SECOND_BRAIN_MAINTENANCE_CUSTOM_TASKS`, default off; `0` turns it off on one host). Each runs as `custom:<name>`, where `<name>` matches `^[a-z][a-z0-9-]{0,31}$` (no underscores, so the suffixes stay unambiguous, and no task can be named `tasks`), after the five built-in tasks and stale-first with them; at most 8 are declared. The command runs through `sh -c` (`cmd.exe /d /s /c` on Windows) with stdin closed, stdout discarded and `O2B_VAULT` set. Its environment is this process's minus every variable whose name declares a credential (`*_API_KEY`, `*_TOKEN`, `*_SECRET`, `*PASSWORD*` and the other names the redactor treats as secrets); `PATH`, `HOME`, `LANG`, `LC_*`, `TZ`, `TMPDIR` and `O2B_VAULT` are always kept, and a command that needs a key reads it from its own configuration. The default working directory is not the vault because the vault syncs and is writable through the MCP write tools, and on Windows a bare command name resolves in the working directory first; use absolute executable paths. A `_cwd` that does not exist fails the task as `custom task <name>: cwd does not exist: <path>`. A non-zero exit is reported as `exit <N>: <stderr tail>`, redacted and capped at 4096 bytes. The task's outcome is its shell's exit status: it does not wait for processes the command left in the background, but those still belong to the task, and on POSIX the command's whole process group is killed (SIGTERM, then SIGKILL a second later) when the timeout elapses or the o2b process exits, whichever is first, also after the shell has exited (on Windows `taskkill /T /F` kills the tree while the shell runs). Past its timeout the run is journaled as timed out, and unlike a built-in task, a custom task's timeout counts toward its `failure_streak_limit` and exits 1 rather than 6, so a command that always hangs is refused like one that always fails. A shell that exits before its timeout keeps its exit status even when a background process still holds its stderr at the deadline. `--retry custom:<name>` (MCP `retry_tasks`) attempts a refused custom task alone; an undeclared name is refused with the registered list. A bad declaration (a bad name, an empty command, an out-of-range timeout, a relative `_cwd`, a suffix key without its command, a ninth task, a timeout over the budget) is named on stderr as `custom task refused: <reason>` (MCP `custom_task_errors`) and the valid ones still run; `status` says `custom tasks declared but maintenance_custom_tasks is off` while the switch is off, or `custom tasks declared but OPEN_SECOND_BRAIN_MAINTENANCE_CUSTOM_TASKS turns them off` when the env override did it. A custom task never calls a model on the lane's behalf and records no spend receipt, and the lane cannot police spend or side effects inside an operator's own command. No MCP parameter can add, edit or read a command. The config reader strips one pair of matching surrounding quotes from a value, so a command that starts and ends with the same quote character loses them; wrap such a command in single quotes (`maintenance_custom_tidy: '"/opt/my tool" --flag "x"'`).

### Link and recall intelligence (since v0.45.0)

```text
o2b brain bridges             discover [--max N] [--min-similarity X] [--progress] | list | accept <source> <target> | dismiss <source> <target> - embedding-near link proposals over the vec index, reviewable artifact, accept writes one related: wikilink; it refuses a private target on an open source
o2b brain clusters            run [--min-size N] [--batch-size N] [--if-stale] [--progress] | list - graph-wide community detection; derived digests under Brain/clusters/, regenerated per run; --batch-size materializes in chunks with isolated, reported per-batch failures; --if-stale recomputes only when the freshness verdict is not `fresh` (see "Materialization freshness" below)
o2b brain co-occurrence       [--min-co N] [--min-score X] [--limit N] [--write] [--vault <path>] [--json] - suggest edges between entities co-referenced from the same notes, scored by a structural PMI and document-frequency metric over the wikilink graph (no word list, any script). Read-only by default; --write persists `Brain/link-graph/co-occurrence.json`. Pairs that already link directly are never suggested, and notes are never changed
o2b brain vitals               [--orphan-threshold N] - aggregate governance scorecard over confirmed preferences: domain_diversity (scope entropy), connectivity_index (mean evidenced_by count), orphan_preferences (below threshold, default 2), gap_pressure (open concept-gap findings ÷ preference count, reused from doctor); records the vault_vitals metric
o2b brain benchmark           run --dataset <path> [--k N] [--expand] - hit@k + MRR against the live hybrid recall; records the recall_benchmark metric
o2b brain tune                run --dataset <path> [--k N] | status | reset - bounded self-tuning grid judged by the benchmark; persisted to Brain/search/tuning.json
o2b search <query> --expand   deterministic lex/vec/hyde expansion of a bare query (stopword-stripped lex, entity-context vec line, template hyde passage)
```

Wikilinks to frontmatter `aliases:` resolve at index materialization (schema v7): exact paths always win, a real basename is never shadowed, collisions resolve first-wins by sorted path, and `o2b search status` counts the pass via `IndexStats.aliasResolved`. Bridge discovery and clusters also run as maintenance-lane tasks after `reindex`. Self-tuning only changes behavior under `search_self_tuning_enabled` (or `OPEN_SECOND_BRAIN_SEARCH_SELF_TUNING=1`); an explicit `--expand`/`expand` always wins over the tuned default. Every surface appends one run-level record to `Brain/metrics/<surface>.jsonl` - the dashboard data contract documented in `docs/metrics.md`.

### Write-path integrity and store safety (since v1.32.0)

```text
o2b brain pending             list [--lane signals|notes|ingest|all] | apply <id> [--dry-run] | reject <id> --reason <text> [--dry-run] - review the write-approval queues (`write_approval.enabled` plus the per-lane keys); signals stage flat in Brain/pending/ (sig- ids), note creates under Brain/pending/notes/ (note- ids carrying the encoded publish target), ingest summary pages under Brain/pending/ingest/ (ing- ids); list shows every lane sorted and names unreadable entries with a reason, apply moves the unchanged document to its decoded publish target (--dry-run previews and writes nothing), reject renders it into Brain/retired/ with the reason; everything staged under Brain/pending/ stays out of the search index (admission reason `review-pending`), so recall cannot surface an unreviewed document
o2b brain lessons             candidates | approve <pref-id> [--target AGENTS.md|CLAUDE.md|GEMINI.md] [--apply] [--yes] [--force] | deny <pref-id> [--apply] [--yes] | refresh-blocks [--apply] [--yes] [--force] - operator-approved lesson promotion into the managed lessons block of the agent rules files (t_1e952e43). candidates is read-only: the promotable set, every blocked lesson with its single named reason, and the resolved promotion scopes (`lessons.promotion.scopes`; absent-or-empty disables promotion). approve rides the install consent ladder (plan-only default, headless `--apply` without `--yes` refuses with exit 6), records the approval only after the rules-file writes landed, and pins the approved text by content hash; deny records without writing rules files; refresh-blocks re-renders blocks under management (dry run by default; never creates one), drops a lesson whose approval went stale by name, and stamps last_promoted_at. Operator-only writes: no MCP tool exposes this verb family, so an agent can never approve its own lessons. The decisions in force live in the approval ledger `<vault>/.open-second-brain/lessons-approvals.json`; deleting it lifts every approval and refusal at once, which blocks rather than promotes
o2b brain signal retire       <id> --reason <text> [--superseded-by <id>] - move an inbox signal to Brain/retired/ with retire frontmatter (_status, retired_at, retired_reason, optional superseded_by, old-id alias); retired signals leave dream intake but stay queryable and searchable (to forget a signal use `brain lifecycle tombstone`); the id may also be given as `store:<id>`, a wikilink or the page path
o2b brain entity distinct     <a> <b> [--undo] [--json] - record that two entities, each named by id, name or alias, are not the same. The record is the id of one in the list `not_same_as` on the page of the other: on the private page when exactly one of the two is private, so no shared page names it. No scan nominates the pair again, in either order and on every machine the page reaches, and `entity merge` refuses it, with --force too; two pages that claim the same name or alias are still reported. When one of the two becomes private later, run the command again: it moves the record. Until then, in a brain on the store, the next write of the open page that names it makes that page private. --undo takes the record back. Both are safe to repeat; an unknown name is refused and nothing is written. `entity get` and `entity list` show the ids an entity is held apart from
o2b brain entity prune        [--confirm] [--json] - list entity nodes whose labels fail the structural quality gate (dry-run default); --confirm removes nodes and their edges behind the snapshot gate and reports the recovery point
o2b brain entity lexicon rebuild [--apply] [--json] - rebuild the store-learned label lexicon from the vault's own pages (dry-run default; --apply writes only the derived Brain/entities/lexicon.json)
o2b brain entity merge       <keep> <drop> [--dry-run] [--expect-hash <hash>] [--force] [--json] - repair two entity pages that denote one subject (the doctor's duplicate-entity collision, or an opt-in entity-alias-candidate nomination): the preview renders the plan and echoes its plan-hash, apply re-plans and refuses before any write unless --expect-hash matches it, a TTY gets a y/N prompt and agents pass --force (--json refuses without it); the apply adds the old name as an alias on the survivor, archives the old page behind the destructive-snapshot gate, retargets inbound relation edges, records what the old page was held apart from for the survivor (`pairs_held_apart` in the plan), behind the same recovery point, and rewrites no claim, so the old name keeps resolving and a doctor re-run comes back clean
o2b brain forget-source       --confirm now snapshots Brain/ before any deletion and reports the snapshot run id; dry runs take no snapshot. Retired rules and archived texts that rest on what goes alone go too (`archive_entries` under `--json`). A text that stays is named with the reason (`kept_archive_entries`), and so is a source name that leads to no file (`unresolved_originals`; with `--folder` also one that can be more than one file). A rule the owner rejected stays and is listed under `mentions`, with `--folder` under `staying` with the reason. `<folder> --folder [--confirm --expect-hash <hash>] [--include-originals]` forgets what derives from the files of one folder of the vault alone, in two steps ([the brain store](brain-store.md), "Forgetting a folder"): the preview lists what goes, what stays with the reason, and a hash; the confirmation is [the owner's](#the-owners-commands) and needs that hash. A confirmed call that could not read every part of the brain store, or that left something, exits 1; a preview of a folder that could not read every part says so and gives no hash
o2b brain doctor              gains the `symlink-escape` error (vault-internal symlink resolving outside the vault root; a warning when it leads into a version control or key folder) and the `entity-label-malformed` warning (prune candidates); `--remediate` gains the auto-safe `harden-permissions` step (owner-only chmod for existing Brain/ files, idempotent, step-capped, dry-run first)
```

Extracted facts pass a deterministic durability gate before persisting: structural signals only (temp paths, progress counters, run-id and timestamp shapes, measurement-token dominance, exit-status shapes), extendable with `durability.denylist` regexes; rejections log `durability-skip` events and are surfaced by count in the route result. Entity labels are sanitized (`**Foo**` becomes `Foo`) and structurally validated at every intake boundary, with `entities.label_denylist` as the only vocabulary source. Since v1.80.0 the structural gate also learns from the store: entity creation consults the derived lexicon (`Brain/entities/lexicon.json`, dataset-hashed over the vault's own pages - no word list ships with the binary) and two more verdicts feed the existing heal triangle (`entity-label-malformed` findings plus `o2b brain entity prune`): a multi-token all-caps label with no prior stored occurrence (`shouted-heading`) and a caseful label whose every token is a learned common word (`function-word-run`) are refused at creation, while code-shaped labels (containing `_`, `.`, `/`, a digit, or internal uppercase) bypass both case rules, and labels in caseless scripts admit on the structural gate alone. The verdicts are advisory after admission: existing records are heal candidates, never auto-removed. Rebuild the lexicon with `o2b brain entity lexicon rebuild` after corpus edits; a stale, torn or expired artifact reads as absent, so admission degrades to today's structural behavior and never mis-rejects. Feedback writes that closely resemble a confirmed same-scope preference return a conflict advisory (and log `write-conflict-advisory`) while the write proceeds. Embedding-side: `embedding_prefix_query`/`embedding_prefix_passage` (env twins, e5 preset defaults) control instruction prefixes, invalid vectors are rejected with `EMBEDDING_INVALID_VECTOR`, and quota exhaustion surfaces as non-retriable `EMBEDDING_QUOTA_EXHAUSTED` with Retry-After-aware backoff for plain rate limits.

Beside the denylist, person lookups and query expansion read one more operator-supplied vocabulary, `Brain/entities/person-nicknames.json`: a JSON object mapping each nickname to the array of full person names it stands for (for example `{"bob": ["Robert Smith"]}`), with keys and values compared after the same normalization as entity names - case, whitespace and quote folding. Like the denylist it is operator data only: nothing is derived into it and no vocabulary ships with the binary. A missing file means no nickname data; a person also answers to the derived structural forms of its declared names (first-initial-plus-surname and reversed word order, plus the dotted-initial and `Last, First` spellings). A present but malformed file is reported by `o2b brain doctor` as `person-nicknames-unreadable` and nickname lookups degrade to the declared and structural forms; an entry the parser folds away - a nickname that normalizes to nothing, a value list with no usable name, a nickname equal to a name it stands for - surfaces as a `person-nicknames-entry-skipped` warning naming the entry's position.

### Belief lifecycle and decision memory (since v1.33.0)

```text
o2b brain lifecycle           tombstone <path> --reason <r> [--superseded-by <id>] | supersede <predecessor> <successor> [--reason <r>] | temporal-replace <pred> <succ> --at <instant> | tip <id> | curator [--high-use-min <n>] | correct <target> [--value <v>] [--successor <id>] [--window-end <instant>] [--flatly-wrong] [--reason <r>] [--apply] - cross-type soft-delete and supersession: tombstone is idempotent frontmatter (file stays for audit, leaves recall/inject/search/active.md; the target is a path, a bare id or `store:<id>`, and on a switched vault the change goes to the store record only, never a legacy page, and a target the store does not hold is refused), temporal-replace closes and opens at one shared instant with half-open [valid_from, valid_to) intervals, tip resolves the supersedes chain, curator lists injected-never-used / contradicted / high-used memories (`--high-use-min` sets the high-used threshold), correct reports a correction's blast radius and, with `--apply`, retires the affected records (validity closed at `--window-end` or now, tombstoned with `--flatly-wrong`), appends the corrected value to the truth ledger and retargets mentions; a dry run by default
o2b brain claims              [--at <instant>] [--history] [--replaced <id>] [--contests <id>] [--rebuild] - claim-graph queries over existing relations and validity fields; current truth by default, history opt-in; --rebuild persists Brain/claim-graph.json deterministically
o2b brain decision            record --title <t> --chosen <c> [--assumption <a>] [--review-date <d>] [--premortem <p>] [--notes <n>] [--rating <1-5>] [--rationale <r>] [--commitment <tier>] | outcome <slug> --outcome <text> | rate <slug> --rating <1-5> [--rationale <r>] | show <slug> | list [--rated] | compare <slug...> | similar --title <t> [--chosen <c>] | history [--subject <id>] [--cursor <c>] [--limit <n>] | recall --prompt <p> [--turn <n>] [--count <n>] [--last-turn <n>] [--surfaced-ids <ids>] - decision records under Brain/decisions/; a decision is a choice between alternatives that binds later work, and title and chosen are enough to record one; record opens one review obligation only when --review-date is given, history pages decision_change.v1 receipts, recall is governed by decision_recall.max_per_session and decision_recall.min_spacing_turns; open decisions (write-side-trust): open --title <t> --question <q> --option <o> [--option <o>...] [--context <c>] parks a question at Brain/decisions/open-<slug>.md (duplicate question refuses naming the existing id), list_open [--status open|resolved|discarded] lists with unreadable records named, show_open <id> reads one, resolve <id> --choice <c> [--rationale <r>] mints the real decision page and stamps [[decision-<slug>]] plus one open-resolved receipt, discard <id> --reason <r> closes without deciding; terminal records stay in place; show, outcome, rate and compare take the slug list prints or the title itself, and a title reaches only the decision that stores exactly that title (whitespace runs and Unicode form aside), at its slug or at the Latin-only slug an older release gave it; an old slug the decision path refuses (a Windows device name such as con) counts as absent; a value that is both a slug and a stored title reaches the decision that stores it as its title, and record refuses a title whose slug is the exact title of a decision under its old slug (resolve then derives another title); record reuses the obligation that stores exactly the review title, and when another obligation holds the review title's slug (a leftover of a removed decision titled in another case, a peer's) it opens the review obligation in its identity-suffixed slot (review-decision-<slug>-<hex>) instead, never attached to the other one; the slug a title keys to, with no page at it, reaches the one decision under an old slug (Latin-only or hashed, such as unnamed-<hex> for a title written only in letters outside the Latin script) whose title keys to it; open decisions are named by their id, which resolve and discard take as list_open prints it
o2b brain tension             detect [--jaccard <n>] | list [--unresolved] | show <id> | confirm <id> | dismiss <id> | resolve <id> - persisted contradictions under Brain/tensions/ with an open -> confirmed/dismissed/resolved state machine; re-detection refreshes the existing note; unresolved tensions warn at context-pack build time
o2b brain tension             verify [<slug>] - read-only advisory decision-model verdict (contradicts | compatible | unrelated) per tension, or for every unresolved one; needs the optional `tension` use, else `available: false`; never changes a tension (see docs/decision-models/dedup-tension.md)
o2b brain authored-at-backfill  [--apply] - stamp authored_at on pre-1.33.0 session signals from their preserved turn instant; dry-run default, idempotent, never re-embeds; a page that cannot be read or changed safely is left as it is and named
o2b brain session-grep        gains --since <time> and --before <time> bounds on turn time
```

The successor you name is written as you name it: `--superseded-by` of `lifecycle tombstone` and `signal retire`, `--successor` of `lifecycle correct` and the pages of `lifecycle supersede` go into the other page without a question about their visibility. An open page that names a private successor shows its id to every reader of that page; leave the successor out, or mark the page `visibility: private`.

Supersession is now consumer-aware: context packs inject only the tip of a supersedes chain under budget (an explicit historical flag keeps the whole chain), recall annotates superseded hits with their replacement, and the dream pass accelerates decay of low-recall superseded ancestors (`chain-decay` events). Decisions carry an optional commitment tier (`exploring | leaning | decided | locked`, also valid on preferences and theses) that renders in injected text in place of the raw confidence float when set. Every decision mutation and lifecycle transition appends an accountable `decision_change.v1` receipt (before, after, evidence, confidence delta, actor, reason code) with durable idempotency keys. Search results expose `authored_at` when the source turn carried an instant, and exact hybrid-score ties order newer-first.

### Source pipeline integrity and operator tooling (since v1.34.0)

```text
o2b brain batch-plan          gains --src-subpath <rel> (scope a monorepo ingest to one subtree; escaping the source root is a typed error, and one crossing a submodule or nested checkout is refused outright; a subpath below a directory the repository itself ignores plans nothing and says so as an ignore warning), --exclude <pattern> (gitignore-style patterns through the shared ignore engine), and --reconcile (diff the plan's dispatched set against checkpoint completions and name every silently-lost source; a complete plan reports an explicit empty gap); a changed extraction contract is reported rather than absorbed - byte-identical sources reprocess once with the distinct contract-changed status (contract_changed and contract_changed_files keys under --json, an info line in text), a v1 manifest with no recorded contract included
o2b brain pre-extract         <file> [--json] - deterministic no-LLM code-structure extraction (classes, functions, imports, inheritance edges, and in .tsx/.jsx files uses edges to the components opening tags name, as JSON entity/edge seeds) for TypeScript, JavaScript, and Python, and Terraform (.tf, .tfvars) block seeds in address syntax (resource, data, module, variable, output, provider, locals) with depends_on and references edges and a module source as an imports seed; .tfvars yields variable names, never values; credentials in any import specifier are redacted (the userinfo of an http(s), git+http(s) or git:: specifier, a user:password pair or a bare token, and the value of a named credential query parameter such as sshkey, token or an S3 or GCS signing key, also on a specifier that is not a URL such as git@host:org/repo?sshkey=...; a conventional login such as ssh://git@ is kept, and a credential in a path segment, a fragment or an unnamed query parameter is not recognised); a specifier longer than 2048 characters is carried as the redaction placeholder; on the ingest path a source larger than 1 MiB is skipped with a reason naming the limit; relative imports are bound to files (resolved_to) only on the ingest path, which has the content manifest; unknown extensions report extracted:false with a reason, never an empty success. Terraform limits, by name: .hcl and .tf.json files, attribute values, nested blocks (lifecycle, dynamic, provisioner, connection) as entities, depends_on expressions, citations inside heredocs or template files, for_each and count expansion, moved, import, check and removed blocks, terraform {} settings and required_providers, resolution of a local module source to a directory, and a block header split across lines are not read, the items of a multi-line depends_on list are read as ordinary citations and seeded as references, not depends_on, and quotes inside an interpolation (`"${f("x")}"`) are not tracked, which can end it early and drop citations later on that line
o2b brain scan-citations      [--strict] - promote structural [Source: <name>, YYYY-MM-DD] markers in note prose into dated source-citation events on the temporal timeline; dedup on normalized name + date, malformed markers are reported and skipped (--strict exits nonzero on them)
o2b brain doctor              gains --repair (preview targeted fixes for doctor-detected classes: dangling workrun checkpoints, dead evidence links; dry-run default) and --repair --apply (perform the fixes idempotently, one typed doctor-repair event each; a fix whose page is in use or whose records cannot be read whole is listed as left for a later run, `leftForLater` under --json, exit 0; a fix whose write fails is listed there too, marked `failed`, the other fixes are made, and the exit code is 1); unfixable classes are reported needs-review; plain doctor and --strict stay read-only
o2b brain status              one consolidated operator snapshot: doctor, semantic health, hygiene, stale scan, review queue depth, active profile, and state-file health; every problem line carries the exact next command from the shared diagnostics-signal registry; healthy vaults print a compact all-clear. Since v1.95.0 the snapshot gains a `store` group stating what it can honestly measure about the memory store: the search writer lock's three-state read (`held` / `free` / `unknown` - "could not find out" is never rendered as "free"), a reason when unknown, the held-lock age, the lock path, and `thisCaller: "read-only"`; the owner member is `null` while a lock is held, because the lock record carries no identity, and the renderer says so; a held lock is informational and never flips the snapshot unhealthy
```

The hygiene file scan now honors nested `.gitignore` files with git
semantics (a deeper ignore file scopes its own subtree, a nearer `!`
re-include wins, `.git/info/exclude` participates) through the shared
path-scope engine also used by ingest scoping; repositories without ignore
files scan exactly as before, and malformed patterns warn explicitly. Page
discovery enforces the schema `extractable` allowlist: with a non-empty
allowlist, pages whose `schema_type` is not listed are skipped up front and
reported with a reason (an empty allowlist changes nothing). Both `o2b` and
`vault-log` treat an early-closed stdout pipe (`o2b ... | head`) as a clean
exit 0, while any other stdout error now fails loudly.

Ingest discovery applies the repository's own declarations to
`--src-subpath` as well: the planner descends from the source directory to
the subpath root and layers each intermediate directory's `.gitignore` on
the way, so a scoped plan answers the same about a tree as an unscoped one.
A subpath that starts below a directory the repository ignores is not
walked: the plan is empty and carries an ignore warning whose source is
`--src-subpath`, naming the ignored directory and pointing at the `--exclude`
`!` re-include that opens it. A subpath that crosses a submodule or nested
checkout is refused with an error naming the boundary directory instead:
those files belong to that repository, no `--exclude` pattern can re-open a
boundary, and the error says to plan against that repository directly.
Ignore warnings print beneath the plan on the human surface and travel as
the `ignore_warnings` array (`source`, `line`, `pattern`, `reason` per entry)
under `--json`; `line` is 0 for a warning about no single pattern line,
which covers both a `--src-subpath` warning and an ignore file that could
not be read.

Parallel ingest workers share the content manifest, the plan checkpoint,
the session ledger and the git record store, and each write to one of them
waits for a file lock. The wait is 5 000 ms by default; set
`OPEN_SECOND_BRAIN_LOCK_WAIT_MS` (a whole number of milliseconds, `0` means
one attempt) to give a slow host (antivirus scanning, network or synced
folders) a longer one. A value that is not a whole number is an error, not
the default. The variable does not change the one-second wait of
interactive commands such as the architect run. Waiters take turns: a
writer that releases a lock someone is waiting on hands it over before it
takes it again. A write that still cannot get the lock is refused with
`ELOCKED` and `lock busy: <lock file>`, writes nothing, and says what to do
next: retry the ingest, run the parallel ingests one at a time, or raise
the wait.
On Windows a lock its holder has just released can answer `EPERM` or
`EACCES` for a moment instead of "already held"; every lock waits that out
within the same bound. That wait for the release is a short settle window
of about 40 ms that is NOT part of the configured wait: the deadline is
checked after the attempt returns, so a name that is refused for a moment
is created again over those tens of milliseconds even with
`OPEN_SECOND_BRAIN_LOCK_WAIT_MS=0`, which means one attempt and no wait for
another writer. A lock whose folder refuses new entries is refused
at once with `cannot take the lock <path>: its directory <dir> refuses new
entries (<code>)`; give the account write access to that folder, or, for
`EROFS`, keep that data on a writable mount. A stale lock this process may
not remove (on POSIX a sticky parent that holds another user's lock
directory) is refused with `cannot remove the stale lock <path>:
the removal was refused (<code>)`: nobody holds that name, so it is not a
lock that is busy, and waiting cannot clear it. A removal refused while
the name is on its way out is not that error: on Windows a name another
process has just removed is delete pending until its last handle closes,
and it refuses the removal and any look at it. Such a refusal says a
release is going through, so the attempt is made again over the settle
window and, if the name is still refused there, waited out within the
lock's own budget like any lock changing hands.

### Trusted recall and memory write surface (since v1.35.0)

```text
o2b doctor                    gains --readiness: functional probes (model-inference key resolvable, embedding provider loadable with model and dims, the recorded provider-consent decision named beside the provider environment variables still present (skipped when none is recorded, unknown when the record cannot be read), runtime-adapter construction, installed runtimes verified off disk through each adapter's own verify; since v1.64.0 every registered client command still resolvable - a proved-absent absolute path fails naming the client and the command that writes its entry again (`o2b update --target <target> --force`, or the `o2b install` command of a host that works with another brain, of `generic`, and of every host when the brain that is checked is not the configured one; an entry whose missing path holds a part the host fills in is unknown and gets no command), a relative path is unresolved because the client resolves it from its own working directory, an unresolvable bare name is unknown because the host spawns with its own PATH - and the workspace agent-instruction files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`) carrying the marker write-back contract block, conforming / missing-block / malformed-block / missing-clauses / absent / symlink / unreadable; a file without the block is graded skipped because the block is not installed, while a malformed or incomplete block fails; placement shadowing fails too: a host whose preferred instruction file carries no managed block while another candidate file carries the block (codex, opencode and aider read `AGENTS.md`; gemini-cli reads `GEMINI.md`; Claude Code has the rules of "What keeps AGENTS.md from Claude Code" below) is one fail finding naming the host, the file the host reads, the file carrying the contract and the same read-only recovery clause, so a workspace whose every per-file row is clean can still fail on where the contract was installed, and the fail census counts findings, not files; symlinked candidates keep their refused unknown treatment, and a workspace with no instruction file at all stays skipped because nothing installed is not a contract violation; and the optional decision-model config checked without sending anything - skipped when the feature is off, keyless or opted out, failing only an enabled config with an invalid value; since v1.95.0 the `client_versions` probe asks each detected agent client its version through its own version argv under the per-probe timeout, one row per target (`pass` with the raw first stdout line, `unknown` naming why - a thrown runner, a non-zero exit, a timeout, empty stdout - or `skipped` when the target has no version argv or no manifest entry), and an all-unknown probe keeps doctor at exit 6, never 1, because a version it cannot read proves nothing broken) with per-check timeouts and outcomes pass, fail with a reason, skipped-not-configured, or unknown-could-not-measure; a failure and an unmeasured probe exit with different non-zero codes (see "`o2b doctor` exit codes" below); without the flag output stays byte-identical
o2b brain morning-brief       renders recalled items as one chronological Recent activity timeline with a per-item structural type marker and a relative age label; the underlying JSON data arrays are unchanged
```

Prompt-time recall is a hook, not a verb: with `recall_inject_enabled:
"true"` (env `OPEN_SECOND_BRAIN_RECALL_INJECT_ENABLED`) the
UserPromptSubmit hook injects a bounded brief of relevant vault notes (by
default 4 notes, 900 chars, a 2,500 ms time budget and a 0.35 confidence
floor, each tunable as described below), fenced as
untrusted content with neutralized titles; any internal error or timeout
injects nothing, and every decision writes one audit line recording
counts and scores only. The knowledge-gap loop is likewise hook-driven:
with `gap_loop_enabled: "true"` (env `OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED`,
threshold via `gap_loop_threshold`), recurring recall gaps promote at
session end into durable task notes under `Brain/gap-tasks/` (stable-key
dedup, never the kanban board), render as a session-start agenda, and
auto-close once the topic is later recalled confidently.

Recall-inject tuning keys live in the flat global config next to
`recall_inject_enabled` and matter only while that flag is on. Each one
has an env override, and the env value always wins over the config value:

| Config key                       | Env override                                       | Range             | Default |
| -------------------------------- | -------------------------------------------------- | ----------------- | ------- |
| `recall_inject_max_notes`        | `OPEN_SECOND_BRAIN_RECALL_INJECT_MAX_NOTES`        | integer 1..10     | 4       |
| `recall_inject_max_chars`        | `OPEN_SECOND_BRAIN_RECALL_INJECT_MAX_CHARS`        | integer 200..8000 | 900     |
| `recall_inject_time_budget_ms`   | `OPEN_SECOND_BRAIN_RECALL_INJECT_TIME_BUDGET_MS`   | integer 250..6000 | 2500    |
| `recall_inject_confidence_floor` | `OPEN_SECOND_BRAIN_RECALL_INJECT_CONFIDENCE_FLOOR` | number 0..1       | 0.35    |
| `recall_inject_dedupe`           | `OPEN_SECOND_BRAIN_RECALL_INJECT_DEDUPE`           | boolean           | `true`  |

The four caps resolve leniently: a value that is out of range,
non-numeric or (for the integer caps) fractional keeps the built-in
default, and the hook names the rejected key (or its env variable when
the value came from the env) in its audit line (`config_invalid`). Unset caps leave the brief byte-identical.
`recall_inject_dedupe` is on unless set to the literal `"false"` or `"0"`.
With it on and a host that sends a `session_id`, a note span this session
was already shown, by an earlier brief or by the SessionStart digest, is
not injected again; a host without a session id gets no dedupe. The
semantics are in
[the recall-inject decision-model page](decision-models/recall-inject.md#session-dedupe-and-slices).

Recall slices are vault policy, not machine config: a `recall_inject:`
block in `Brain/_brain.yaml` declares named slices, each retrieved with
its own filters and rendered under its own heading inside the one fenced
brief. The block is deliberately absent from the generated `_brain.yaml`
template, because slices name this vault's folders and note types and
have no default. Without the block the hook keeps its single unsliced
relevance query, byte for byte. Contract example:

```yaml
recall_inject:
  slices: [decisions, lessons]
  slice_decisions_heading: Recent decisions
  slice_decisions_path_prefix: Brain/decisions/
  slice_decisions_types: [decision]
  slice_decisions_limit: 2
  slice_decisions_max_chars: 400
  slice_lessons_path_prefix: Brain/lessons
```

`slices` lists the slice names in the order they are laid out; a name
matches `^[a-z][a-z0-9]{0,23}$` (no underscore, so each
`slice_<name>_<field>` key splits unambiguously), and at most 6 slices
are allowed. The per-slice fields are `heading` (defaults to the name),
`path_prefix` (vault-relative), `types` (an inline array matched against
frontmatter `type`; empty means no class filter), `limit` (integer 1..10)
and `max_chars` (integer 100..8000). A slice with neither `limit` nor
`max_chars` takes the global caps. An unknown field for a declared slice,
a `slice_*` key for an undeclared name, a duplicate name, more than 6
slices, an out-of-range number or a `path_prefix` with `..`, a leading
`/` or a drive letter is a hard load error. Every slice is
retrieved in parallel under the one shared time budget, so more slices
trade against latency on a large vault. A `_brain.yaml` that fails to
load takes no slice path and is recorded as `slices_config: "invalid"` on
the audit line; because the search reads the same policy file, the
decision then ends in `error` with fault `retriever_failed` and nothing
is injected until the file is fixed.

Search-side trust switches: `search_trust_gate_mode` (env
`OPEN_SECOND_BRAIN_SEARCH_TRUST_GATE_MODE`, `off | shadow | enforce`)
runs the retrieval trust gate over quarantined material (self-approval
quarantine, untrusted-source provenance, entity contamination) in both
semantic and lexical results: `enforce` zero-ranks it and attaches the
`memory_trust_assessment` and `retrieval_decision_trace` receipts naming
every exclusion; `shadow` runs the same classification, excludes
nothing, and records every would-be refusal with its structural reasons
into the same receipts; `off` - the default - runs no gate. The legacy
`search_trust_gate_enabled` (env `OPEN_SECOND_BRAIN_SEARCH_TRUST_GATE`)
stays as the bare enable: true maps to `enforce`, the excluding
behavior it always had, so measuring first is named explicitly with
`shadow`; `search_supersede_fade_enabled` (env
`OPEN_SECOND_BRAIN_SEARCH_SUPERSEDE_FADE`) makes an inbound `supersedes`
/ `superseded_by` relation on a successor fade the unchanged superseded
note by a named multiplier. All default off and leave ranking
byte-identical when unset.

Write-side trust switches: `markdown_neutralize_mode` (env
`OPEN_SECOND_BRAIN_MARKDOWN_NEUTRALIZE_MODE`, `off | shadow | enforce`)
runs the write-time markdown neutralization gate at the third-party write
seams - capture writes (`o2b brain capture` and the capture kernel) and
untrusted-source ingest summaries: `enforce` backslash-escapes the
structure-bearing markdown in caller text before it is written - wikilinks,
`@o2b` inline markers, ```o2b fence lines and ATX headings, the same
grammar the doctor audit counts - so the link graph, the marker scanners
and the section parsers never treat it as the vault's own structure, and
stamps a `neutralized_markers` frontmatter key naming the escaped families
(a write that changes nothing adds nothing, and vault-authored sections
appended after caller text are never touched); `shadow` leaves every seam
write byte-identical to `off` - no seam-side detection runs at all - and
only switches the `planted-structure-rows` doctor audit to its preview
wording, the audit recomputing the would-be rows from the vault's bytes on
its own; `off` - the default -
runs no gate and every write stays byte-identical. The env twin wins over
the config key and an invalid value is refused by name at the seam. Because
capture identity hashes the persisted bytes, flipping the mode between
captures of the same text yields an honest duplicate rather than a silent
mutation.

### Knowledge intake and consolidation (since v1.36.0)

```text
o2b brain telegram-capture   run | catchup - explicit inbound capture runner (fetch-based long-poll getUpdates); gated by telegram_bot_token (env TELEGRAM_BOT_TOKEN) and the telegram_chat_allowlist chat-id allowlist (env TELEGRAM_CHAT_ALLOWLIST, empty accepts nothing); each accepted message becomes one staged capture note under Brain/captures/ with provenance; rejected updates log one decision each; catchup replays captures since the last acknowledged one; a missing token is a typed startup error
o2b brain inbox-drain        [--apply] - walk staged captures, classify each structurally (URL-shaped body -> source reference, explicit obligation marker -> task, otherwise atomic idea), route on apply (source ingest, note in captured/, obligation open), archive processed captures, and report every item with action and reason; dry-run default writes nothing; rerun after apply is a no-op. A private capture, and one with a `<private>` region, stays staged and is reported with the reason, because every route writes an open page. Since v1.64.0 an applied idea route also stages its page's area-hub outcome in the repair lane's apply-gated store - an `area_membership` candidate for exactly one structurally validated hub, a `skip-no-hub` refusal for none, `skip-ambiguous-hub` listing every candidate for several - and a store failure aborts the drain loudly before the archive, so the still-staged capture makes a rerun recover it
o2b brain diarize            <entity> [--json] - entity profile skeleton plus one needs-llm-step envelope; the stated-vs-evidenced section is computed deterministically (stated claims versus evidence frequency and recency), every line carrying an evidence identity; unknown entity is a typed error
o2b brain repair-lane        [--apply --confirm "apply repair"] - propose link-graph edges ordered by identity strength (explicit references, session continuity, same-topic evidence; inferred opt-in) under a confidence threshold and a hard per-run write cap; dry-run default; reruns after apply converge to zero writes. --apply plans first and then runs the paired graph-efficacy holdout harness over every edge that plan proposes, taking anchor and target from the edge itself: it reports graph lift (targets reachable only through the graph) apart from direct recall (targets already a 1-hop neighbour) and refuses the apply, writing nothing, when any target resolves to no durable-memory note or hydrates into no evidence. The refusal names the failing edges with their verdict and resolves its exit through the registered repair-holdout-unresolved diagnostic; --json carries the counts in an additive holdout object beside next_command. Dry-run does not evaluate the gate and its bytes are unchanged - it already names each unresolvable endpoint as a skip-missing-target decision. Explicit references pool page titles and frontmatter aliases; a mentioned term that exactly one page carries proposes an edge, and a term several pages carry proposes none - each (mentioning page, carrying page) pair is reported as a skip-ambiguous decision, never written, never counted against the write cap and never sent to the holdout gate. A private target is not linked from an open page: the pair is reported as `skip-private-target`. Since v1.64.0 the lane also merges the hub candidates and refusals `o2b brain inbox-drain` staged at intake (Brain/.state/repair-candidates.jsonl) with the graph-collected ones before planning, so a hub proposal made when a capture was routed reaches the same apply + confirm + holdout gate; refusals propose no edge and are never holdouts. The store keeps one record per routed page, prunes records whose page is gone, is reported by `o2b state status` as the `repair_candidates` surface, and a corrupt line is dropped and counted as `skipped_corrupt` on the drain report
o2b brain orphan-repair      [--apply --confirm "apply orphan repair"] - detach dangling session references from observation signals (the findings `o2b brain doctor` reports as `orphan-session-ref`, each naming this verb on its `fix` field); --apply removes ONLY the `session_ref` key from each signal's frontmatter, keeping the observation body, topic and every other field, and quotes the detached value in the report; dry-run default writes nothing, the exact confirmation phrase is required for apply, a hard per-run write cap bounds the run, and a rerun after apply converges to zero writes; the doctor pass never repairs; a page that cannot be changed safely is left as it is (`skip-unsafe`)
o2b brain design-note        <topic> [--payload <json> | --payload-file <path>] [--agent <name>] [--json] - the one-shot sibling of `o2b brain panel`. Without a payload it is read-only: it grounds the topic in the vault's tension records, decision records and truth projections and prints the single needs-llm-step envelope the calling agent answers, naming any store the vault holds nothing in (which is not the same as a store that matched nothing). With a payload it validates the written note and commits it as Brain/decisions/design-<date>-<topic>.md. The note must weigh named alternatives and mark EXACTLY ONE recommended: zero and two-plus are both refused, and the refusal states the count. A second note for the same topic on the same day is refused, never overwritten
o2b brain skill-proposals    page-candidates [--json] - read-only: gate the vault's user pages on the page-meta trio (core tier, non-stale lifecycle, high confidence) and an observed-reuse floor, skip any page an installed skill already covers, and return one needs-llm-step envelope per admitted page plus every skip with its reason
o2b brain skill-proposals    page-draft <page> (--payload <json> | --payload-file <path>) [--json] - validate a returned SKILL.md draft and stage it as a pending mature_page proposal INSIDE the vault; accept is what materializes the SKILL.md under the configured skills root, through the write-ahead journal
o2b brain skill-proposals    rewrite-plan <skill> --candidate-file <path> [--skills-root <path>] [--json] - verify the skill's benchmark task set (Brain/skill-benchmarks/<skill>/tasks.json) against its frozen receipt (spec.json) and print the receipt plus the dev-round envelopes: one baseline round over the incumbent body and one candidate round over the candidate file, each with its transcript drop site under Brain/skill-benchmarks/<skill>/rounds/. Held-out members are never printed here - their single check is handed out by rewrite-score, only after a promote. Refuses by name on a missing task set, a receipt the task set no longer matches (naming the hash in the reason), an unknown skill_rewrite.mode, or a missing incumbent
o2b brain skill-proposals    rewrite-score <skill> [--rounds-dir <dir>] [--candidate-file <path>] [--skills-root <path>] [--json] - grade the submitted round transcripts with structural predicates only (never a self-reported success field), run the preregistered selection gate (a candidate promotes only by strictly beating the baseline by more than the pinned margin with the dev n met; a tie holds; a short dev arm is its own not_enough_evidence arm), hand out the ONE held-out round on a promote, and stage a scored_rewrite pending proposal ONLY on a final promote after the held-out pass. A hold and a short dev arm write only the grade record (skill_rewrite_eval_grade in the continuity ledger) and stage nothing. The optional judge (skill_rewrite_judge_cmd) rides the command bridge, is advisory, and never moves the metric. Re-runnable: the transcripts stay in the rounds tree and the gates are deterministic
o2b brain extract-signals    <session-ref> [--payload <json> | --payload-file <path>] [--surveyed-turns-hash <sha256>] [--force] [--agent <name>] [--json] - mine durable taste signals from an already-imported session's user turns. Without a payload it is read-only: it prints the turns it would mine and the single needs-llm-step envelope the calling agent answers. With a payload it validates the answer and writes the accepted items into Brain/inbox/ as speculative source_type: auto_extract signals, subject to the durability denylist and to Brain/pending/ staging when write approval is on. A payload over the per-session cap, an item below the confidence floor, or two items sharing a topic refuses the whole payload by name and writes nothing; a session with no imported turns is refused, never reported as empty
                             With the optional decision-model turn pre-filter (use extract_prefilter, docs/decision-models/extract-prefilter.md) the --json plan may add turns_dropped, skipped { reason: decision_model_prefilter, turns_dropped } with llm_step: null (nothing to mine), and decision_model { degraded }; none appears with the use off. Payload items accept an optional string source_turn
                             Since v1.86.0 a commit that ends with nothing written and nothing staged records a zero-yield tombstone for the session in the session mining ledger (<vault>/.open-second-brain/session-mining-ledger.json, beside the session import ledger, keyed on a SHA-256 of the mined turn material), and a plan over that session at unchanged content returns no envelope: --json carries skipped { reason: mining_tombstone, mining_outcome { written, staged, deduped, durability_rejected } } with llm_step: null and empty turns_mined, and text mode names the breakdown. --force bypasses the tombstone for exactly the one plan call it is given to - the remedy when a downstream preference was removed and the session should be re-proposed; a re-import that changes the session's turns re-opens it with no clearing step, and a corrupt mining ledger is refused by name rather than read as empty. The commit keys the record on the session's turns as they stand at commit time. A plan that hands out an envelope records the hash of the turns it offered as a pending survey (<vault>/.open-second-brain/session-mining-surveys.json), so plan, then a plain commit of its answer (an empty items list included) is all it takes; the barren commit writes its tombstone only while the session still holds exactly the surveyed turns, and a turn imported after the plan, two pending plans over different turns, or no plan since the last commit withholds the tombstone and names why in mining_ledger_failure (a yield is recorded either way). A plan whose survey could not be recorded carries survey_record_failure in --json and names it in text. --surveyed-turns-hash optionally passes the plan's surveyed_turns_hash back as a check - a value that is not a 64-character lowercase hex digest refuses the commit, and a value the session no longer matches writes the signals but no mining record and names why. A commit that succeeds but cannot record its tombstone still exits 0, naming the failure as mining_ledger_failure in --json and in text
                             Since v1.74.0 every turns_mined entry carries timestamp, the turn's stored timestamp verbatim ("" when the source has none), and each prompt line reads [<turn-id> @ <timestamp>] <text>, or [<turn-id>] <text> for an undated turn - the run's clock is never substituted. The envelope instruction holds the items to five language-neutral rules: a time bound is written as an ISO 8601 date or interval resolved against the stating turn's timestamp (an end-only bound as an interval, because the dream pass reads a lone date as a start), conversational mechanics are skipped, one rule per item, a rule's conditions stay in its principle, and restatements are dropped. The dream pass turns the ISO bound into the preference's valid_from / valid_until through its existing temporal extraction; the extract lane writes neither field itself. Two items with the same topic refuse the payload under semantic_cross_item, the message naming both indices (items[i] and items[j] share topic "<topic>"), before any item is hashed or written
o2b brain deep-synthesis     --json now also carries findings with causal_context, decomposed confidence (support, opposition, freshness, coverage), and the excluded_findings ledger with excluded_finding_count
```

Web research gains keyed providers: Brave and Tavily join the research
pool only when `BRAVE_API_KEY` or `TAVILY_API_KEY` is set, through a
shared external-fetch helper (typed network, auth, http, and payload
errors; response cache keyed by the normalized request; keys never appear
in cache keys or error text). A keyless pool reports itself empty and
report writing stays byte-identical. The full-page extract step feeds
verbatim page text into the existing citation-constrained pipeline. The
dream pass gains a count-triggered fact rollup ladder: an optional
`rollup:` config block (`fact_threshold`, `identity_threshold`) makes a
tier that accumulates enough new facts emit one needs-llm-step rollup
envelope over a persisted ledger (`Brain/rollup-ladder.json`); below the
threshold dream output is byte-identical. Skill proposals pass a
deterministic pre-promotion verifier (rejections recorded with reasons),
carry a version that increments on evolution, and merge same-name
collisions instead of forking.

### Retrieval quality and context delivery (since v1.37.0)

```text
o2b brain state              set <aspect> <value> | get <aspect> | list | clear <aspect> - overwrite-only per-aspect operational-state lane under Brain/state/; writing an aspect replaces its canonical value; the lane never enters FTS/vector/graph and a retrieval-time barrier drops superseded exact-state rows from recall; the pinned notes of the projects deliberately stay searchable scratchpads
o2b brain standing-rules     (CLI-only) show | set (--file <path> | --stdin) | clear [--project <name> | --harness <id> | --host <device id>] - the operator's standing rules, vault-wide or one scoped rule file. `set` replaces them with the text byte for byte, `clear` removes them. On a machine switched to the brain store they are entries of the store's `standing-rule` lane and the vault may have no `Brain/` folder, so this is how to change them there; elsewhere it writes `Brain/standing-rules.md` or the scoped file. No agent tool writes them. `set` and `clear` are [the owner's commands](#the-owners-commands)
o2b search rerank-fit        sample recorded demand-log queries and correlate reranker scores against the base retrieval signal; verdicts fits | out_of_domain | inverted | inapplicable with a disable-or-swap recommendation; strictly read-only (probes disable cache and self-heal)
```

Relational retrieval: `search_relational_arm_enabled` (env
`OPEN_SECOND_BRAIN_SEARCH_RELATIONAL_ARM`, default off) adds a fourth RRF
arm that parses relationship-shaped queries against the schema-pack
`link_types` vocabulary (subset validation, no word lists) and runs a
bounded depth-2 typed-edge fan-out; RRF and dedup keys carry source
identity and the query cache scopes by canonical source-set key. Off
means byte-identical ranking. Query plans also carry a `surface` verdict
that routes structurally summary-shaped questions (source-targeted,
artifact-kind, summary-typed pages) to the summary surface; non-summary
routing is unchanged. Search accepts optional session/project scope
filters (MCP `brain_search` `session_scope` / `project_scope`), and page
dedup keys fold composite scopes additively so identical text in two
scopes stays distinct.

Context delivery: `nav_tier_enabled` (env
`OPEN_SECOND_BRAIN_NAV_TIER_ENABLED`, default off) injects an additive,
untrusted-fenced navigation tier (top hubs by link degree plus vault
size) on `UserPromptSubmit` when the `nav_tier_cadence_minutes` cadence
(env `OPEN_SECOND_BRAIN_NAV_TIER_CADENCE_MINUTES`, default 30) is due;
every inclusion decision is audited with reason and added characters.
`hook_strict_enabled` (env `OPEN_SECOND_BRAIN_HOOK_STRICT_ENABLED`,
default off) makes the first raw vault-file read of a session receive a
one-time deny that names the brain search surface, then downgrades to a
soft nudge; any brain query/search refreshes an orientation stamp that
suppresses the block, and every failure path fails open. Hook stamps
live under `.open-second-brain/hook-state/` with epoch-ms expiry.
`hygiene_digest_enabled` (env
`OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED`, default off) adds an
end-of-turn Stop-hook line that surfaces pending Brain hygiene findings
once per change, folding warning- and action-severity findings into
per-detector counts and staying silent while the findings set is
unchanged. Claude Code only: runtimes whose Stop block would force a
continuation turn stay silent.
`stop_guardrail_enabled` (env `OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED`,
default on) is the end-of-turn reminder to record a brain event after a
turn that changed files; a board write or a decision that recorded
something counts as one. `"false"` or `"0"` turns it off.
`quote_check_enabled` (env `OPEN_SECOND_BRAIN_QUOTE_CHECK_ENABLED`,
default on) is the answer-time quote check; `"false"` or `"0"` turns the
whole hook off, whatever the per-phase `quote_check.<phase>` modes say.
The modes are ordinary brain settings: `o2b brain settings set
quote_check.active enforce` (likewise `recall` and `subagent`; `off`,
`shadow` or `enforce`, default `shadow`) writes them to `_brain.yaml` on a
vault that has not switched to the brain store and to a shared settings
record on one that has, where the check reads them back. The `active`
phase checks quotes against the notes the session start emitted, which
the session start records in the session's injection ledger whenever the
quote check is on and that phase is not `off` (also with recall
injection and re-delivery off); on a switched vault the ledger's
`Brain/active.md` and `Brain/lessons.md` are read from the device-local
digest cache the session start read. On Claude Code these Stop advisories (and the hygiene
digest) are synchronous hooks that print nothing and hand their text to
one `async` hook: the model reads it with the next user message, the chat
does not print it and it starts no model turn of its own. A one-shot
`claude -p` run kills that async hook at teardown, so it keeps the durable
records but not the text; `stop_advisory_delivery` (env
`OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY`, default `async`) set to
`"sync"` prints the advisories synchronously instead (a chat line and one
more model turn), for people who run headless. On Codex the reminder
stays a synchronous `decision: "block"` continuation, the only Stop form
Codex hands to the model. Details:
[`hooks/README.md`](../hooks/README.md#what-the-person-sees-on-each-host).
`backlog_nudge_enabled` (env
`OPEN_SECOND_BRAIN_BACKLOG_NUDGE_ENABLED`, default off) adds a
SessionStart line that reports the count of imported sessions never
distilled, read from a census that joins the session import ledger to
the per-session mining record without opening a source log. The nudge is
change-keyed, not timed: the line is injected when the count differs
from the count injected last (state: one overwrite-only file,
`.open-second-brain/backlog-nudge.count`), an unchanged backlog is never
re-nagged, and a drained backlog is recorded without being announced.
Under its deadline the hook degrades to silence, never to a fabricated
number; flag off keeps the session preamble byte-identical (since
v1.86.0).

Cross-agent catch-up: `log_catchup_enabled` (env
`OPEN_SECOND_BRAIN_LOG_CATCHUP_ENABLED`, default off; resolved from the
machine-local `config.yaml`, not the vault's `_brain.yaml`) turns on a
SessionStart hook that hands the agent the `Brain/log` lines OTHER
agents appended since its identity's last look on this device - the
newest 50 as one fenced `additionalContext` block, a count of older
ones, every line attributed to the agent that wrote it. "Me" resolves
the config-resolved agent name, else the device id, and self-authored
lines are filtered. The per-identity watermark (`(date, shardId, line)`
plus per-shard high-water marks, one overwrite-only un-synced file under
`.open-second-brain/`) is rewritten on every run that scanned the log,
silent runs included, and keeps a three-date window of marks, so a
shard that syncs in late still surfaces once. The scan is bounded from
both ends: a parked cursor rescans only its calendar window, and a
first run - no watermark yet - scans only the recent window behind the
newest log date, reporting anything older honestly as an
"`N` older day(s) not scanned" count instead of parsing years of
history to render the newest lines. The lane is a pure read -
`Brain/log` is byte-identical after every run - and exits 0 on every
path (since v1.88.0).

`o2b partner codegraph report` and `o2b doctor` aggregate codegraph
status across every discovered code project, threading `project_path`
per query when supported (feature-detected) and degrading with an
explicit note when not.

Host context limit: Claude Code takes at most 10,000 characters of
`additionalContext` from one hook invocation (each hook of an event is
measured on its own); a longer value is saved to a file and the model
gets only the path and a 2,000-character preview, and is not asked to
read it. Codex (0.169.0) does the same once a hook's context passes
2,500 tokens, counted as UTF-8 bytes divided by four (10,000 bytes), and
gives the model a head and tail preview; non-ASCII text costs two or
three bytes a character there. So every Open Second Brain hook keeps the
whole context it emits in one invocation under 9,000 units of its host's
measure (the cap less 10%): UTF-16 characters for Claude Code and every
host without a known cap, UTF-8 bytes for Codex. The SessionStart digest
shares that ceiling across all it emits: the standing and scoped rules,
the topic heads, the pinned context, the runtime notices and the active
and lessons bodies with their framing. The active and lessons bodies
share one room (each still within `active.inject_budget_chars`). No lane
carries a truncation note of its own: the payload ends in ONE note,
reserved from the ceiling before any lane is sized, that says how many
characters were kept of how many, how many rule lines and sections of
the preference set, how many characters of the pinned context and how
many lessons are not shown, and names `brain_context` (the
rules of this project and this reader and the whole pinned note), `o2b brain
export --format llms-txt` (every rule) and the `o2b://lessons` resource (the
lessons). Rules left out on purpose are counted by their reason in the same
note, which asks to read those of another project before work in its folder.
For a subagent and a declared child session the note names no pinned note, and
for a subagent no resource either.
Codex is identified from the configured
`CODEX_HOME` session roots declared by Open Second Brain. The last-good
memory body and its cut counts are stored as one atomic snapshot, so a
cached digest ends in the note that matches its body. A payload that
still runs past the ceiling (caps set larger than it holds) is cut at a
line with a notice of its own, and a cut inside an untrusted-source
fence closes the fence first. The other hooks that emit context (UserPromptSubmit, the
sub-agent carrier, the Stop advisories, the re-delivery parts) apply the
same last guard in their host's measure, and the sub-agent carrier ends
in the same one note.

Chunked re-grounding: `reground_parts_enabled` (env
`OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED`, default off) splits an
oversized SessionStart payload instead of cutting it to the ceiling.
Claude Code persists an `additionalContext` past 10,000 characters to a
file and shows only a preview, so with the flag on, a joined
standing-rules, scoped-rules and memory payload longer than the part
ceiling is cut into at most 8 parts (at block, then paragraph, then line
boundaries, in priority order). Each part opens with
`[Open Second Brain context - part i of n]` and every part but the last
closes with `(continued in part i+1 of n)`; when content past the 8th
part is dropped, the last part closes with
`(context truncated: N further part(s) not delivered)` instead. Part 1 is emitted at SessionStart and
parts 2..n are queued in the session's hook state; the `reground-deliver`
hook then hands out exactly one queued part per `PostToolUse` or
`UserPromptSubmit` event until the queue is empty or the next
SessionStart replaces it. A tool call inside a delegated sub-agent (the
payload carries `agent_id`) takes no part, so the queue stays for the main
agent, and a declared child session takes none. A part goes only to work in
the project the session started in: while the session works in the folder
of another project, or of a repository with the same name and another
address, the queue waits. A session that started outside every project
gets its parts in any folder. Parts that a version before 2.8.0 queued
are not delivered; one line says so and names `brain_context`, which
returns the rules. Only a SessionStart event splits and starts a new
queue; a run of the SessionStart hook on another event emits the whole
payload and leaves the queue alone. Only Claude Code and Codex payloads with a
session id are split, because only they have the carrier registered;
every other runtime, and any payload that fits the ceiling, gets the
single payload as before. The ceiling is in UTF-16 code units:

| Config key                       | Env override                                       | Range                | Default               |
| -------------------------------- | -------------------------------------------------- | -------------------- | --------------------- |
| `reground_part_chars`            | `OPEN_SECOND_BRAIN_REGROUND_PART_CHARS`            | integer 2000..100000 | 9000                  |
| `reground_part_chars_claudecode` | `OPEN_SECOND_BRAIN_REGROUND_PART_CHARS_CLAUDECODE` | integer 2000..100000 | `reground_part_chars` |
| `reground_part_chars_codex`      | `OPEN_SECOND_BRAIN_REGROUND_PART_CHARS_CODEX`      | integer 2000..100000 | `reground_part_chars` |

The runtime key wins over `reground_part_chars`, which wins over the
default 9000 (the observed Claude Code threshold less 10%, applied to
Codex too until measured). At each level the env value wins over the
config value, and an invalid value falls through to the next level and
is named in the receipt's `config_invalid` (by its env variable when
the rejected value came from the env). A value above the host's
context ceiling (9,000 characters) applies as that ceiling: a longer
part would reach the model as a file path and a preview. The
queue lives under `.open-second-brain/hook-state/` with a 24 h expiry,
in a per-session file written with mode `0600`; when `.open-second-brain`
or `hook-state` is a symbolic link, the hooks neither read nor write
through it. The receipt and audit fields it adds are listed in
[observability](observability.md).

### Semantic-health baselining (since v1.38.0)

```text
o2b brain health-baseline    set <date>|now | get | clear - record, show, or remove the health.silence_before watermark in _brain.yaml without hand-editing it; set accepts a date-only or full ISO-8601 value (or the literal now) and rejects anything else with exit 2; the upsert preserves unrelated config content byte-for-byte under a file lock with an atomic rename
```

The watermark acknowledges vault history up to a date: `o2b brain health`
suppresses advisory findings whose underlying entries are entirely older
than `health.silence_before` - a `batch-concept-inflation` burst whose
window ended before it, a `concept-gap` term whose corpus mentions all
predate it - and computes the verdict from the surfaced findings only.
An entry without a parseable timestamp counts as newer than any
watermark, so it is never suppressed, and a concept-gap term with even
one post-baseline mention surfaces with its full frequency. Whenever the
watermark hides at least one finding, the report prints
`suppressed: N finding(s) older than baseline <date>` and carries an
additive `suppressed` object with per-detector counts; nothing is ever
hidden silently. An invalid config value is an explicit error at load,
and with no watermark set every output is byte-identical to v1.37.0.

### Context integrity gates (since v1.39.0)

```text
o2b search query --agent-scope <name>    restrict results to pages that are ownerless or owned by <name>
o2b search expand --agent-scope <name>   same rule on the chunk drill-down; a withheld chunk is indistinguishable from an absent one
o2b search expand --visibility <tag>     the visibility scope of the card's search; a tagged page outside it is withheld the same way
o2b search expand --session-scope <s> --project-scope <p>   the card's session/project scope; a page outside it is withheld the same way
o2b search plan --visibility <tag> --agent-scope <name>   the read planner withholds what `o2b search query` withholds under the same flags
o2b brain sgrep --agent-scope <name>     same rule on the structured grep surface
bun run link-ratchet                     measure the vault-wide broken-link count and record it as the new ceiling
bun run link-ratchet:check               fail with exit 1 when the count has risen above the committed ceiling
```

Three gates live in an optional `integrity:` block in `_brain.yaml`:
`owner_scope_delivery` (default `off`), `embedding_abi` (default
`warn`), and `pack_validity_seconds` (default 900). The two gate keys
take `off`, `warn`, or `fail`; an unrecognised mode or a non-positive
validity is an explicit config error at load, never a clamped default.

`owner_scope_delivery` governs the preference-backed delivery surfaces -
the context pack, the pre-compress pack, the morning brief, the digest,
and `active.md`. The search-backed surfaces above filter whenever a
scope is passed and are not gated. Ownership fails closed: a page whose
frontmatter cannot be read, and a page whose `owner:` is present but not
a plain string, are withheld from a scoped caller rather than treated as
shared. Retiring a memory keeps its owner.

`embedding_abi` compares the recorded embedding model, dimension, and
sqlite-vec version against the running ones on every read-mode open.
`o2b search check` reports a drift with a copy-pasteable fix regardless
of the gate, because it is a diagnostic the operator ran deliberately
and refuses nothing; `o2b search status` reports it under `warn`; under
`fail` the read-mode open raises a named error. A store predating the
stamp is reported, never refused, and nothing is rebuilt automatically -
the self-heal path rebuilds keyword data only and would leave stale
vectors in place.

The broken-link ratchet counts link rows the read-time resolution ladder
cannot resolve and compares them against `link-ratchet.json` at the
repository root. `--check` is the same code path with writing disabled,
so detection is identical between the two forms; it exits 1 on a rise
and names the write form as the fix. A subject that measures nothing -
empty, missing, or fully excluded - is an explicit unmeasurable state,
not a ceiling of zero, and the count is refused unless the index's last
run was a forced full pass.

`o2b brain doctor` gains an `uncertain` stream for conditions it
attempted but cannot claim completed cleanly: frontmatter lines the
parser dropped, lineage-ledger findings, stale lock files, and a missing
vault identity marker. These render as `[UNSURE]` lines and appear in
`--json` under `uncertain`; they do not affect the exit code. A vault
with no `Brain/` layer is now reported as a named `brain-root-absent`
warning instead of `clean`, which means `o2b brain doctor --strict`
exits 2 on an un-initialized vault where it previously exited 0. Where
there is a brain store beside such a vault, the warning is
`store-not-connected` and names `o2b init --vault`; where that store has not
arrived in full or cannot be read, it is `store-unreadable` with the reason.

### Write binding (since v1.43.0)

An optional `write_binding:` block in `Brain/_brain.yaml` declares where a
CALLER-NAMED write may land:

```yaml
write_binding:
  path_prefixes:
    - Projects
    - Journal/Weekly
```

It covers the four tools that take a vault-relative path from the caller -
`brain_create_note`, `brain_update_note`, `brain_append_note` and
`brain_write_batch` - because all four resolve that path through one shared
envelope. Slug-derived writes (a signal, a preference, a dead end) and fully
derived ones (daily logs, dream runs, continuity records, every telemetry
surface) compute their own destination and are out of scope: a prefix rule
could only refuse those wholesale, which is an off switch rather than a
boundary. `tests/core/architecture/write-site-census.test.ts` is the standing
record of every in-vault write site the binding does not cover.

The check reads no identity at all. Agent names here are self-asserted and
additionally overridable per call, so a fence keyed to one is bypassed by
passing a different string; the binding's whole authority is `_brain.yaml`,
which the operator controls and which no MCP call can rewrite. It is a write
boundary over caller-named paths, never a security boundary and never
per-credential.

Both the name and the realpath must be admitted, so a symlinked directory
under a declared prefix cannot widen it. A refusal names the path the caller
gave, where that name actually resolves when the two differ (or `a location
outside the vault`), the prefixes in force, and the registered exit for
`write-binding-refused`. An absent block, or a block without `path_prefixes`,
is inert: every write path behaves byte-identically to before the key existed.

### Materialization freshness (since v1.46.0)

`o2b brain clusters run --if-stale` recomputes only when the derived
digests under `Brain/clusters/` are not fresh. It used to answer that
question with a boolean derived purely from file times: outputs newer than
every input meant fresh, and anything else fell through to a recompute.
Two states were folded into one by that shape. An output the walker could
not stat looked exactly like an output that was simply out of date, and a
materialization stayed "fresh" forever as long as nobody touched an input,
however old the digest or however much the code that produced it had
changed underneath it.

The verdict is now three-state, and each state is a distinct answer:

| `freshness` | Meaning                                                                                  | `freshness_reason`                                       |
| ----------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `fresh`     | outputs are current; `--if-stale` skips the run                                          | `null`                                                   |
| `stale`     | outputs must be recomputed                                                               | `not_materialized`, `input_newer`, or `ceiling_exceeded` |
| `unknown`   | the measurement itself failed; the run recomputes AND names which half could not be read | `outputs_unreadable` or `inputs_unreadable`              |

The stale reasons are: `not_materialized` (nothing has been written yet),
`input_newer` (an input note is newer than the oldest output), and
`ceiling_exceeded` (the new wall-clock rung, below). The whole
`freshness_reason` vocabulary is closed - those five values plus `null`.

**New config key `health.materialize_max_age_days`.** A wall-clock ceiling
on a derived artifact's age, default `30`. Past it, `--if-stale`
recomputes even when no input note has moved, so a materialization cannot
outlive a release cycle by sitting untouched. It must be a positive
integer; `0`, a negative, a fraction, and a non-number are each refused at
config load with `health.materialize_max_age_days must be a positive
integer` rather than clamped to a default. An age exactly equal to the
ceiling is not past it. Absent `health:` block, or absent key, means the
default. A `Brain/_brain.yaml` that does not parse now fails the run
loudly instead of quietly falling back and reporting a skip.

`--json` carries `communities` and `skipped: "fresh"` on a skip, and adds
a `staleness` object (`state`, `reason`) on an `unknown` verdict, where
the run proceeds but says what it could not measure. A plain `stale`
verdict adds no key: the recompute is the answer. Every `--if-stale` run
records the verdict to the `communities` metric surface (see
[`metrics.md`](metrics.md)); before this only skips were recorded, so the
runs that mattered were the ones nothing measured.

### Recall channel coverage (since v1.46.0)

Recall telemetry records now carry a `channel` naming the seam the recall
came through, from the closed set `mcp`, `cli`, `hook`. It is a fact about
the emitting seam rather than an argument, so no caller can set it: the
MCP handlers stamp `mcp`, `o2b brain context-pack --telemetry` stamps
`cli`, and the prompt-time recall-inject hook stamps `hook`. Every emit
site is required to name one, and that requirement is enforced when the
code is built rather than at run time - there is no runtime rejection to
observe, and no record is written without a channel.

Read it back with `--channel` on `o2b brain recall-telemetry list` and
`summary`, and in the `by_channel` rollup that `summary` prints and
carries under `--json`. `by_channel` omits a channel with no record rather
than reporting it as `0`, so absence of a bucket means "nothing measured
here", never "measured zero".

Records written before v1.46.0 carry no channel. They still count toward
`total`, `by_mode`, `by_status`, and the gap counts, but they land in no
`by_channel` bucket and `--channel <any>` excludes them. Nothing is
back-filled: a continuity record is historical and guessing its seam would
be inventing the fact the field exists to record.

`o2b brain doctor` crosses those counts against whether a channel is
installed at all, over a 30-day window, and reports two codes:

- `recall-channel-silent` (warning) - the channel is installed and
  expected to deliver, and recorded nothing in the window. Installed and
  quiet is a different condition from never installed, and only the first
  is worth telling you about. Today only `hook` can raise it, because MCP
  and CLI telemetry are per-call opt-ins with no persisted install state:
  an absence there means nobody requested a record. Its next command is
  `o2b brain recall-telemetry summary --channel <channel> --since <iso>`.
- `recall-channel-unmeasured` - one half of that cross could not be read:
  the recall-inject config gate would not resolve, the hook audit root
  denied the walk, or the telemetry records themselves could not be
  opened. It rides the doctor's `uncertain` stream rather than the issue
  streams, so it renders as an `[UNSURE]` line and does not affect the
  exit code, and it carries no next command by design - the finding is
  that a reading failed, and no single `o2b` invocation repairs that.

An installed channel that delivered at least once reports nothing, and a
channel nothing asked to run reports nothing. The check is fail-soft: it
can never fail the doctor pass it rides on.

### Session logs this machine already has (since v1.50.0)

`o2b brain import-session <path>` needs a path, which made cross-agent
recall worth nothing for any session nobody knew to import: an operator had
to already know that Claude Code writes under `~/.claude/projects`, that
Codex has moved its rollouts between four subdirectories of `$CODEX_HOME`,
that Grok encodes the working directory into a path component - and then run
the verb once per file. Three flags are the machine-wide half, sweeping the
roots `src/core/runtime/host-facts.ts` declares:

```text
o2b brain import-session --status              Per-runtime found / imported / gap counts, and the roots each was looked for under
o2b brain import-session --discover            The same report, plus the absolute path of every log that has never been imported
o2b brain import-session --discover --all      Import that gap, one file at a time, through the same importSession the path form calls
o2b brain import-session --propose-backlog     One ask-once envelope over the undistilled backlog (since v1.86.0): candidates whose dedup hash the vault already holds are dropped and named, the rest collapse to one proposal per distinct hash across sessions with every contributing session listed, and a session whose every candidate was already known is reported rather than re-proposed. The candidates are feedback markers, which import already writes, so they surface only material removed from the vault after import; what leaves a session undistilled is its free text, so --json also carries mining_steps - the extract-signals needs-llm-step for each of the first five undistilled sessions, with mining_steps_remaining counting the rest (one step per session identity, however many imported paths share it). Each step records its surveyed turns the way an extract-signals plan does (a step whose survey could not be recorded carries survey_record_failure). Answering a step with 'o2b brain extract-signals <session> --payload <json>' (an empty items list included) dedups against the vault and records the session as mined, so the backlog drains batch by batch; a session imported again since the step is not recorded as barren
o2b brain import-session --status|--discover --progress
                                               Newline-delimited progress on stderr under the `sessions` operation, one `hash` stage
```

The modes never blend, and a conflicting combination is refused by name
rather than ranked: a path with `--discover`, `--status` or
`--propose-backlog`, two mode flags together, `--propose-backlog` with
`--all`, or `--all` without `--discover`. Either ranking would be a
guess about which one the operator meant.

`--discover --all` writes through the same `importSession` the path form
calls rather than a second copy of it, so redaction, the tool-payload
exclusion and the dedup index are the ones that were already there. One
unreadable log does not lose the rest of the sweep: the failure is named on
stderr, the run carries on, and the exit is `1` if anything failed.

**The ledger is keyed by content, and lives with the other derived state**
at `<vault>/.open-second-brain/session-import-ledger.json` - the
`session_import_ledger` row of `o2b state status`. Each entry records the
SHA-256 of the file's bytes at the moment it was imported, so a log whose
bytes have not changed is reported as imported without anything opening it
again; re-importing an unchanged log used to re-parse every byte to discover
it had nothing to write, because dedup suppresses the WRITES and not the
read. Content and not mtime: an rsync, a Syncthing round trip or a
`git checkout` moves the clock and not a byte, and a ledger that believed
the clock would re-import the whole machine after any of them. A named-path
import records its file too, when that file sits under a declared root, so a
later `--status` does not offer back what the operator already imported by
hand. A corrupt or unknown-schema ledger is a hard error rather than a
silent reset, which would report an operator's entire imported machine as
outstanding.

**A host database this build cannot read is counted as `unparsable`, not as a
gap.** One host keeps per-workspace chat state in `state.vscdb`, a SQLite file this build can
LOCATE and no adapter it ships can read. A gap is work an operator can close;
an unreadable format is not, and folding the two would put a permanent
number in a column an operator is trying to drive to zero. So the identity
the report prints is `found = imported + gap + unparsable`, and the third
term is visible in both the human lines and `--json`. Roots that exist and
could not be listed, and files that could not be hashed, are carried
separately again as `unreadable`, because a partial sweep found less than it
should have and the counts alone cannot say so.

The sweep reads only to hash and writes nothing - not even the ledger, which
records imports and would be lying if a report updated it. It runs under the
`sessions` cooperative deadline (`safeguard_timeout_sessions_seconds`); see
"Forward pointers" below for why that operation has a budget of its own.

### The transcript corpus (since v1.50.0)

```text
o2b brain export --format transcripts-jsonl --transcripts <file|dir>
                 [--runtime <adapter-id>] [--since <iso>] [--until <iso>]
                 [--out <path>] [--force]
```

One JSON object per line, **one object per CONVERSATION**: `schema`,
`runtime` (the adapter the file was detected as), `session_id` (the
transcript's basename, never its absolute path), `started_at`, `ended_at`,
`message_count`, and the ordered `messages`.

The alternative - one instruction/response PAIR per line, the shape a
supervised fine-tuning harness eats directly - was considered and rejected,
and the reason is worth stating because picking either silently is how a
guess becomes an authoritative fact downstream. A pair set is a lossy
projection: producing it means deciding which turn is the instruction, what
to do with system and tool turns, and where a multi-turn exchange breaks
into pairs - three judgements the runtime never recorded and this exporter
cannot recover. A harness that wants pairs can derive them from a
conversation; nothing derives the conversation back from the pairs.

A message carries `turn_id`, `role`, `timestamp`, `text`, and the NAMES of
the tools that turn called. **Tool names travel and tool inputs never do**:
inputs are host paths, command lines and pasted payloads, and this is a
conversation dataset rather than a tool-trace one. A turn with neither text
nor a tool call - a runtime queue event, a payload-less meta line - is not a
message and is counted rather than emitted.

`--transcripts` names a file or a directory; a directory is walked for
`*.jsonl` with symlinks skipped rather than followed, and a tree nesting
deeper than 32 directories is refused by name rather than overflowing the
stack. A path naming a FILE is taken whatever its extension, because the
operator named that file, and a level of the walk that cannot be listed
refuses too - an unreadable source is not an empty one.
`--runtime` keeps one adapter's transcripts and is resolved for its
refusal, so an unknown id lists the registered set instead of reporting an
empty corpus.

**`--since` / `--until` select whole conversations by their START**, so a
kept conversation is never sliced at the window edge and the rest of a
rejected file is never read. `--until` is exclusive. A first turn whose
timestamp cannot be read refuses the export rather than guessing which side
of the window it falls on - including the case that actually happens, where
the runtime recorded no clock and the adapter reports the epoch, which sorts
before any window an operator would type.

The corpus never exists whole in memory. Records are guarded and written one
at a time to a spool file the operator never named, then `rename(2)`-d into
`--out` or streamed to stdout a chunk at a time; peak memory is one
conversation plus one chunk.

**Refusals.** A `*.jsonl` under the named source that no adapter recognises
stops the export, naming the file: a corpus that quietly omits a transcript
reads exactly like a machine that never recorded it. A ZERO-BYTE file is the
one exception and is counted (`empty`) instead - it carries nothing to omit,
Claude Code leaves them behind whenever a session is killed before its first
turn flushes, and refusing on them made the export unusable against a real
store. And a **secret-shaped identifier refuses the whole export and writes
nothing**: the spool is deleted and no file the operator can see was ever
touched. The refusal names the conversation by its basename - except when
the basename IS the secret-shaped identifier, where it is named by runtime
and start instant instead, because printing it is the one thing that code
path exists to prevent.

**Dream sessions stay out.** A transcript whose first user message begins
with the dream session line is the dream agent's own work, which session
capture never records either; the export skips it by the same test and
counts it (`dream_sessions`).

An export that matched nothing says which filter emptied it, on stderr, with
every scanned file on exactly one counter:

```text
note: no conversation matched; <scanned> transcript file(s) scanned, <n> from another runtime, <n> outside the window, <n> with no exportable turn, <n> dream session(s), <n> empty
```

The five reasons sum to `scanned` minus the exported records, so an empty
file under exit `0` can never be read as a machine that recorded nothing.

### Session hallways (since v1.80.0)

```text
o2b brain hallways mine      [--min-co N] [--min-score X] [--limit N] [--min-sessions N] [--progress] - fold the mined-mention ledger into entity-to-session incidence and pairwise PMI; writes Brain/link-graph/hallways.json and the reviewable Brain/proposals/hallways.md
o2b brain hallways show      read the proposals back
o2b brain hallways promote   <family> <key> [--min-sessions N] - promote one association into the entity registry; an open entity gets no link to a private one
o2b brain hallways dismiss   <family> <key> - silence one key across future runs
```

While session import runs, a precision detector mines structured mentions
from transcript turns - code symbols from spans, fences and
qualified-identifier shapes, URLs, file paths in both slash directions,
qualified identifiers - and refuses secret-shaped tokens (credential URLs,
token or key query forms) outright, deduplicating at
`(family, key, session)` granularity in a side ledger. The hallways pass
folds that ledger into the associations of entities that keep turning up in
the same imported transcripts even when no vault page links them, scored by
pairwise PMI - the same math the vault-derived co-occurrence pass uses over
a different corpus. The two graphs stay separate artifacts: hallways writes
`Brain/link-graph/hallways.json` (dataset-hashed, fail-soft on a torn or
stale read) beside, never merged into, the co-occurrence graph.

Mining itself never writes an entity. `promote` is the only bridge into the
registry, offered solely for keys seen in at least N distinct sessions
(`--min-sessions`, default 3), and a promoted label still answers to the
entity admission gate - one that fails the structural or lexicon verdicts is
refused by the registry with its reason, not waved through. `dismiss`
records the key in the artifact's dismissal set, and future mine runs skip
it.

### Coverage-first session recall (since v1.82.0)

```text
o2b brain session-grep        --operation coverage --char-budget <n> [--entity-key <key>] [--session-id <id>] [--json] - coverage-first thread selection: facets from the thread itself, fanned out under the adaptive topic budget, selected under the budget, returned chronologically with diagnostics
o2b brain session-describe    --session-id <id> --topics [--json] - add the adaptive topic-budget report the coverage operation fans out under
```

`--operation coverage` replaces the grep's term matching with thread
coverage over the same lineage-scoped record set. The facets are the
thread's own - distinct mined entity keys and depth-1 summary clusters -
and the fan-out runs under the adaptive topic budget
`clamp(distinct facets, floor 12, cap 16)`: a 40-facet thread caps at 16,
a 3-facet thread floors at 12 and reports 3 realized topics honestly in
the diagnostics. The selection is re-emitted in chronological order under
the required `--char-budget` beside recomputable diagnostics; a budget
that cannot hold the floor-weighted selection is a typed error naming the
requested topics, the kept ones and the required characters - a retry
bound, never a silent truncation. `--entity-key` seeds the fan-out from
the `session_entity_mention` rows an import already mined - no new mining,
no new record kind - and an entity no record mentions is refused by name,
never answered with an empty result. The operations keep their flags to
themselves: `--query`, `--since`, `--before`, `--limit` and
`--snippet-chars` refuse under coverage, and `--char-budget` refuses under
match.

### Storage lifecycle (since v1.85.0)

```text
o2b brain storage             [--vault V] [--json] - the vault storage report: what the vault holds per surface (measured or refused by name), the forecast tier against the configured cap with the percent and days figures it rests on, and the storage_usage sample this invocation records; a report never fails on a finding, so a critical tier still exits 0
o2b brain receipts            scan [--older-than-days N] [--json] | compact --shard <family:name> [--older-than-days N] [--apply] [--expect N] [--strict] [--json] - receipt compaction over the continuity and metrics ledgers; scan is the default and a pure read; compact folds expired records into per-kind, per-month aggregates in the named shards and previews without --apply; scan exits 1 when a shard error was collected, compact exits 1 when a fold failure was collected, and a usage error exits 2
```

An uncapped vault is unbounded: `o2b brain storage` reports the bytes and
the per-surface census, states `unbounded` plainly, invents no
days-to-exhaustion figure, and nothing pauses and nothing refuses.
Setting `storage.cap_bytes` in `Brain/_brain.yaml` turns on the tiers and
every consumer of them; the five thresholds (`warn_percent`,
`pause_percent`, `critical_percent`, `warn_days`, `critical_days`)
default to 80 and 95 percent of the cap - the pause line riding the warn
band - and 30 and 7 days to it at the measured trend; the critical band
must sit past the warn band, and an explicit `pause_percent` must sit
below `critical_percent`, which is where interactive writes are refused
outright. Each invocation takes one census and appends one
`storage_usage` sample. Since v1.86.0 the trend is day-based: samples
bucket to one point per UTC day (the day's last sample wins), a sample
whose census was partial drops out of the fit entirely, and the fit needs
three distinct days inside a trailing 30-day window before any
days-to-capacity figure exists - two calls a minute apart around one
ordinary write no longer extrapolate the burst into a full vault - while
a tier is decided by the worse of its two bands, so a tier never rides a
trend that was never fitted. The census covers `brain_tree` and the
dot-directories (`.snapshots/`, `.artifacts/`, `.archives/`, `.payloads/`,
`.state/`) plus the derived store - since v1.86.0 both the store files
with their WAL/SHM sidecars and the directory's other contents, the
ledgers, dead letters and checkpoints the meter used to miss - and it
measures the store the configured location (`search_db_path` when set)
points at, so the report, the lane gate and the doctor check answer about
the same vault; a surface that cannot be measured is refused by name,
never reported as zero. Below local
reach the census is not taken: the report answers `measured: false` with
the reason named and carries no figures. The CLI runs at local reach, so
it always sees the measured form.

The consumers are the maintenance lane's fifth gate (see "Write-time
integrity and governance" above): a fresh census at decision time, never
the stored aggregate, skipping the pass at a measured percent at or past
`storage.pause_percent` (since v1.86.0) or at the critical tier with its
own `skipped:capacity` verdict, and recording its census as a
`storage_usage` sample on every run where the gate evaluated, skip or
proceed, so a vault where nobody runs the storage report still grows a
trend; `brain_ingest_source`'s admission
refusal, which answers `capacity_exhausted` in the validate phase before
the write path opens, so a refused ingest leaves the vault
byte-identical; and the `storage-capacity` doctor check, which reports
fullness for a capped vault and answers in the uncertain stream that the
reading was not taken when it cannot take one. A second doctor check
watches the ledgers rather than the vault: `receipt-ledger-growth` warns
per family once its foldable population crosses 1,000 records, naming
`o2b brain receipts scan` as the next command, and reports a ledger it
could not read in the uncertain stream - growth unknown, never flattened
to growth fine.

Delivery trust (remote reads): every MCP face that hands back stored-record
text - the search family, the report-shaped reads,
`brain_context`/`brain_pinned_context`, and the `o2b://` preference, topic,
active, lessons and backlinks readers - fences that text at remote reach in
the same `<untrusted_source origin="...">` wrapper the intake path uses,
with the origin naming the page's derived provenance (`origin_channel`,
`content_class`, `untrusted_source`); any absence fences fail closed. Local
reach is byte-identical to the pre-wave bytes. The
`delivery-provenance-unknown` doctor check names how many delivered pages
carry no derivable provenance so the widening is observable; the remediation
is stamping, which every write path already does going forward.

The same wave's operator-side evidence is `o2b brain attest`: keygen, sign,
list and verify over Ed25519-signed store attestations under
`.open-second-brain/attestations/`. An attestation is a signed point-in-time
measure of the store; signing needs the operator key, so keygen and sign are
CLI verbs with no MCP surface, while list and verify are mirrored by the
read-only `brain_attestations` tool. `o2b brain doctor` reads the newest
attestation back (`attestation-stale-or-diverged`): a stale signed point, a
missing key while signed evidence exists, or a shard diverged since it was
signed is one warning naming the next command; a vault that never attests
stays silent, and evidence that cannot be read reaches the uncertain stream
rather than a clean bill.

Receipt compaction gives the two append-only receipt ledgers - the
continuity ledger and the metrics ledger - a drain. `scan` inventories
shards read-only (records, foldable, protected, unparseable, aggregates,
bytes) and names each shard it could not read; since v1.86.0 it offers
only this device's shard plus the legacy un-sharded file, and a foreign
shard named by hand to `compact` is refused by name on previews and
confirmed runs alike - another device's shard; compact it on the owning
device. `compact`
folds the records older than `--older-than-days` (default 30) into
per-kind, per-month aggregate lines inside the shards the caller names
with `--shard family:name` ids from a scan - a compact with no shard ids
is a usage error, never a guess. It previews unless `--apply` is passed;
a confirmed run takes a recovery-point snapshot first and rewrites each
shard atomically. `--expect N` asserts exactly N records will fold and
aborts without writing on a mismatch; `--strict` refuses a confirmed
compact that carries no count guard. Since v1.86.0 folding is opt-in per
kind: a closed allowlist names the pure telemetry kinds whose readers
keep no per-record identity past the correlation window, and every other
continuity kind - the functional records, the audit trail, the kinds a
reader reads back as data - keeps verbatim whatever its age, an unknown
kind failing closed to keep the same way a future build's records always
do. Repeated folds merge into the existing per-kind, per-month aggregate
instead of stacking a second line, and one `receipt_compaction` audit
record closes a confirmed run. Compact is a local-reach surface (the
`brain_receipts` tool refuses it by name below local reach, while scan
stays readable at any reach); the CLI always runs at local reach. This
verb owns storage-ledger compaction only: prompt-context receipts stay
with `o2b brain context-receipts`, and the Hermes context-compaction
kinds are never folded under a storage operation's name.

### Source distillation

```text
o2b brain distill            <source> (--claims <json> | --claims-file <path>) [--strict-quotes] [--excerpt-file <path>] [--agent <name>] [--vault <path>] [--json]
```

Writes one idempotent distillation page per source from atomic claims the
calling agent supplies as a JSON array of `{ "text": "...", "block": "^abc" }`
objects (or an object with a `claims` array), at most 1000 per call, each
claim's text on one line. `<source>` is a vault-relative path or a URL. Open Second Brain runs no model: it validates the claims,
checks every quoted span in them against the source, and writes the page.

Since v1.67.0, every quoted span in a claim is compared with the block the
claim cites, or with the whole source when the claim cites no block. A
quotation mark is any character with the Unicode `Quotation_Mark` property,
paired by position, and an apostrophe inside a word is never a delimiter. The
comparison normalises both sides the same way (NFC, inline Markdown reduced
to display text, block markers and a trailing ` ^id` removed, whitespace
collapsed) and never folds case, punctuation or wording; an ellipsis splits
a span into fragments that must appear in order. A cited block that does
not resolve fails the span rather than falling back to the whole source.
The full rules are in [the MCP reference](mcp.md#source-distillation).

- A span that fails is unquoted: its quotation marks are removed, the words
  stay, the page is written, and the result reports it.
- `--strict-quotes` refuses the whole write instead, exits `1`, and writes
  nothing. The message reads `distill: quoted spans failed verification:`
  followed by `claim <index>: <outcome>` pairs, never claim text.
- Since v1.67.0, `--excerpt-file <path>` stores the verbatim text read from
  a source the vault does not hold (a URL, or a path with no file). The
  page records `capture_scope: bounded-local` and an `excerpt_hash`, keeps
  the text under a `## Excerpt` heading, and checks quotes against it. The excerpt is
  refused, before anything is written, for a source the vault holds, when
  it holds no text or contains NUL, or above 65,536 bytes. A file whose bytes are not valid
  UTF-8 is a usage error (exit `2`, `distill: excerpt file is not valid
  UTF-8`), so the stored excerpt is always the file's own bytes.

The success line keeps its earlier form for a clean run over a local source
and gains suffixes in this order: ` [untrusted_source]` when the page is
in the untrusted lane, ` [bounded-local]` when an excerpt was stored,
` [quotes verified:V unquoted:U]` when spans were checked, where `V` is the
number of spans verified in a block or in the source and `U` the number
unquoted, and ` [blocks cited:C/N]` when the source has marked blocks, `N` of
them, of which the claims cite `C`. `--json` adds `capture_scope` (always: `full-local`,
`bounded-local` or `url-only`) and, when spans were checked, `quotes`:
`checked`, `verified_in_block`, `verified_in_source`, `unquoted`,
`unpaired`, `findings` (each `{ claim, outcome, span }`, capped at 25 with
`total`, `returned` and `truncated`), and for marked blocks `coverage`:
`blocks`, `cited`, `percent`, `uncited` (the first 50 ids), `uncited_total`
and `unknown`.

### Non-Markdown sources (since v1.69.0)

```text
o2b brain extract             <file> [--json] - read-only preview of what ingest derives from a file, chosen by its extension; writes nothing
o2b brain batch-plan          plans .csv .tsv .html .htm by default; a planned file of a non-text format shows it: "- <path> (<status>, <bytes>B, <format>)"; PDF, Office, EPUB, RTF and image files are listed as format-not-extractable with their format instead of counted as unclassifiable
```

`o2b brain extract` reads one file (a path on disk, inside a vault or
not) up to 8 MiB and prints what `brain_ingest_source` would derive from
it. For HTML it prints the title and one line per part:

```text
extract: <file> (html)
  title: Release notes
  2 part(s):
    h1 Overview | lines 1-2
    h2 Overview > Install | lines 3-4
```

`--json` adds the extracted `text` and each part's `index`, `level`,
`heading`, `trail`, `line_start`, `line_end` and `source_offset` (the
byte offset of its start tag in the source file), plus `parts_omitted` when more than 256
headings were found. A leading frontmatter block in the file is left
out, as ingest leaves it out. Each heading and the title are redacted
(`key=value` credentials and URL userinfo) over their first 4,096 code
units before they are capped at 200 characters (a longer one ends in
`…`), and in the parts list a backslash in a heading is written as `\\`
and a `|` as `\|`.
The `text` has every `<private>` region replaced by its placeholder and
is otherwise not redacted; it is a preview of a file the caller already
reads, and it never reaches a page. For CSV and TSV it prints the delimiter and the
counts, then the `## Table` section the summary page would hold:

````text
extract: <file> (csv)
  comma-delimited, 2 column(s), 2 row(s), 2 rendered, 0 redacted cell(s)
## Table

### Rows 1-2

```table
name | qty
bolt | 4
nut | 7
```
````

Any other file prints `not extracted: <reason>`, and `--json` returns
`{ok: true, path, extracted: false, format, reason, detail?}`:
`format-read-verbatim`
for Markdown and plain text, `format-not-extractable` for a named format
such as PDF, `format-unknown` (with `format: null`) for an extension the
registry does not know (a named or unknown format is answered from the
extension, without reading the file), and `not-a-regular-file`, `source-too-large`,
`not-utf8` or a table refusal for a file that could not be read or
parsed. The exit code is `0` in every one of these cases: a file that
cannot be extracted is a result, not an error. A path that does not
exist or is a symbolic link is an error (exit code `1`).

### Knowledge packs

A knowledge pack is a selected subset of Brain knowledge - rules and the
pages that hold runbooks and conventions - that another vault can preview,
install as untrusted candidates, and remove as a unit. It is not a schema
pack (the `_brain.yaml` `schema:` vocabulary block): the two never share a
verb.

```
o2b brain knowledge-pack export    --name <name> --select <sel>[,<sel>...] --out <dir> [--version <v>] [--force] [--json]
o2b brain knowledge-pack preview   <pack-dir> [--json]
o2b brain knowledge-pack install   <pack-dir> [--agent <name>] [--json]
o2b brain knowledge-pack uninstall <name> [--confirm] [--json]
o2b brain knowledge-pack list      [--json]
```

- **Format.** A pack directory is an OKF bundle of the selected pages
  (`okf.json`, `concepts/…`, no `log.md`), plus `preferences.json` (the
  selected rules as `bank-export` rows) and `knowledge-pack.json` (name,
  version, selection, a sha256 per file and a digest over all of them).
- **Selectors.** `pref-<slug>`, a page id or vault path, `topic:<topic>`,
  `tag:<tag>`; comma-separated or repeated. A selector that matches nothing
  fails the export - a pack is never "whatever happened to match".
- **Privacy.** Export BLOCKS a page declaring `visibility:`, any entry with
  an `owner:` claim, and an unreviewed `OKF Review/` candidate, and names
  each on stdout. Everything carried goes through the shared egress
  redactor (registry entry `brain-knowledge-pack-export`) before the pack is
  sealed, so the hashes cover the redacted bytes; `<private>` regions are
  replaced. Rules leave without their evidence links and rendered body.
- **Preview** shows the manifest, count, a guarded sample per entry, the
  integrity verdict, conflicts with the vault (`id_exists`,
  `previously_retired`, `topic_claimed`, `review_target_exists`,
  `path_exists`) and privacy / prompt-injection warnings. It exits `1` when
  the pack fails its own integrity check.
- **Install** refuses a pack whose files, file set, name or version no
  longer match its digest. Rules land `unconfirmed` on a fresh trial window
  (`dream.unconfirmed_window_days` from the install instant) through the
  audited preference transaction, with the source vault's evidence,
  counters, revision, pin and aliases cleared; a rule whose id this vault
  already holds or once retired is skipped, never overwritten. Pages stage
  under `OKF Review/` with `okf_review: pending` and machinery stripped.
  Every landed entry is stamped `knowledge_pack: <name>@<digest12>`, and
  each staged page also carries `knowledge_pack_sha`, a fingerprint of its
  body and authored frontmatter as installed; both are written by the
  installer and stripped from any bundle that supplies them itself.
- **Provenance** of an installed entry shows in `o2b brain query
  --preference` (and `brain_query`) and in search trust metadata
  (`brain_search` with `trust: true`, field `trust.knowledge_pack`).
- **Uninstall** is a dry run until `--confirm`. It removes every stamped
  rule and every page still staged under `OKF Review/` for that pack name,
  behind a `knowledge-pack-uninstall` snapshot, and writes a
  `source_invalidation` continuity record for `pack:<name>`. A rule that
  gained evidence links in this vault, a page promoted out of the review
  lane, and a staged page whose body or authored frontmatter changed since
  install (reason `edited`) are kept and named. Staged pages live outside
  `Brain/`, so the snapshot does not cover them (the recoverability line
  says so); only untouched staged pages are removed, and re-installing the
  pack restores them. A rule whose removal is refused (a link leaving the
  vault) is listed as not removed and is not counted in the audit record.
  When the vault's `Brain/` folder cannot be examined, the uninstall, its
  dry run and `list` refuse with that reason and remove nothing.
- **MCP.** CLI only: a preview reads an operator-named directory outside the
  vault, which no MCP tool does.

## Stability and trust (since v1.0.0)

```text
o2b brain dream               [run] [--dry-run] | stage | validate <run-id> | apply <run-id> | retriage <run-id> | discard <run-id> | list - staged lifecycle over a persisted proposal bundle; validate/apply exit 1 on drift
o2b brain dream (replay)      on a brain served from the brain store a live pass replays the days it missed, one window per UTC day, oldest first: a past day at its end, today at the moment of the run. The first pass on such a brain inventories its retained signals and starts at the oldest that can still change an outcome. A pass stops at a window whose input could not be read completely, and spends at most `dream.replay_budget_ms` (default 60000); the next pass continues. The summary has `windows` (`evaluated`, `covered` day, `behind`, `open`). While windows are behind, `stage`, `validate`, `apply` and `retriage` exit 1 with `dream_replay_behind`, naming the days and this command; with coverage at yesterday they work as before
o2b brain dream retriage R    re-run the deterministic salience gate (`dream.salience_threshold`) against staged bundle R and report the delta: which facts would newly enter or leave the rollup ladder's fold set, each named with its current and its staged score. Read-only - the bundle is never rewritten, so re-stage to adopt the new partition. An unknown bundle, or one staged before the gate shipped, exits 2 naming the reason. Mirrors MCP `brain_dream` `action: "retriage"`
o2b brain dream --step S      run ONE independently-runnable step instead of the full pass: `scan` (pure read) or `heal-enrich` (asking for it is the opt-in, so the config gate is not consulted). Any other token - including a dream reporting phase - exits 2 with the specific reason that step cannot run alone and the runnable set. Returns a partial result marked `partial: true`, never a run summary. Mirrors MCP `brain_dream` `step`
o2b brain dream --gate N=V    override one phase gate for THIS RUN ONLY (`--gate heal_enrich=true|false`); repeatable, never written back to `Brain/_brain.yaml`, so a targeted pass needs no config edit and no revert. An unknown gate or a non-boolean value exits 2 naming the known gates. Mirrors MCP `brain_dream` `gates: {heal_enrich: bool}`
o2b brain dream (archive)     every run also moves inbox signals older than `dream.contradiction_window_days` that it did not consume into `Brain/inbox/archived/` (never deleted; `archived_signals` in the summary and the log event, previewed by `--dry-run`, count in MCP `archived_signals_count`). `dream.archive_stale_signals: false` turns it off; `o2b brain doctor` reports `inbox-archivable` while a pass is due
o2b brain doctor              gains the removed-tool-reference warning: vault notes, root instruction files, and installed skills naming a tool removed in 1.0.0 are flagged with the replacement
o2b brain doctor              opt-in `entity-alias-candidate` lint (off by default): with `entity_semantic_dedup_enabled: true` surfaces lexical entity-name variants ("Google LLC" vs "Google Inc") as PROPOSAL-ONLY alias-merge candidates via a deterministic jaccard layer (`entity_semantic_dedup_lexical_threshold`, default 0.8); never auto-merges or rewrites the identity key. The embedding-cosine layer (`entity_semantic_dedup_threshold`, default 0.92, reuses the configured embedding provider) is exposed as a library reader for apply plans
o2b brain daily | weekly | monthly | morning-brief | timeline
                              gain additive timezone + local_time JSON fields when `timezone:` is configured; storage stays canonical UTC
o2b brain digest | daily | weekly
                              with report_snapshots_enabled persist Brain/reports/<surface>/<date>.json and report a deterministic Since-last-run delta
```

### Forward pointers (`next:` / `next_command`)

A verb that succeeds and leaves the caller with somewhere to go names that place through one mechanism. On a human stream it prints one `next: <command>` line; under `--json` the same command arrives as an additive `next_command` string field in the payload, and the key is **absent** whenever no exit resolves. The command is always a structural `o2b` invocation resolved from the diagnostics registry - never prose - so a caller can execute it verbatim.

Verbs that carry it today: `o2b status`, `o2b brain init`, `bridges list|discover`, `clusters list|run`, `dream list`, `git status|mine`, `inbox-drain`, `intention list`, `intent-review`, `tune status`, `o2b search index|reindex|status`. `o2b brain tiers check` deliberately carries none under `--json`: that state has two exits (restore or accept), the wire key is singular, and naming one would tell a machine caller the other does not exist.

**When there is no command.** About two thirds of the doctor's issue codes resolve to none, because the repair is a judgement over content or an edit whose target shape the finding cannot supply. Those are not silent: `o2b brain doctor` prints `no exit: <code> - <reason>` once per reported code, and `--json` (and MCP `brain_doctor`) carries the same reasons in an additive `no_exit` object beside the issue streams - once per code rather than repeated on each record, because a reason is about a class. Every doctor code is one or the other; `tests/core/brain/doctor-exit-census.test.ts` enumerates them from the detector and fails on a code that is neither, so an unregistered code can no longer mean "nobody got round to it". The key and the lines are absent whenever every reported code has an exit, and on a clean vault.

Long-running operations (dream, `o2b search index | reindex | vector-backfill`, bridges discover, clusters run, architect, the machine-wide session sweep, the maintenance lane) run under a cooperative safeguard deadline: `safeguard_timeout_seconds` (default 600, `0` disables, env `OPEN_SECOND_BRAIN_SAFEGUARD_TIMEOUT`) with per-operation overrides like `safeguard_timeout_dream_seconds`. The session sweep's key is `safeguard_timeout_sessions_seconds`: it is the one operation whose cost is dominated by bytes rather than by candidates - hashing transcripts that live on somebody else's disk - so its budget is worth setting separately from the passes that walk the vault. A tripped deadline aborts at the next checkpoint - between atomic writes - and reports `{ok:false, timed_out:true}` on exit 1; maintenance-lane task results carry `timed_out` per task. The frozen-surface policy lives in `docs/stability.md`; the 0.x to 1.0.0 migration table in `docs/updating.md`.

**Watching one.** The same verbs take `--progress`, which writes one newline-delimited JSON record per checkpoint to **stderr** - `{"schema":"o2b.progress.v1","operation":…,"kind":…,"stage":…,"completed":N}`, where `kind` is `started`, `advanced`, `finished` or `stopped`, and `total` is present only where a denominator is known before the loop starts (the embedding phase knows its pending count; the index walk consumes a generator and cannot). A CLI progress stream never carries `refused` - no counter emits it; it is an MCP-only shape on a different transport, so a CLI reader that handles it writes dead code. `stage` is an identifier from the operation's own phase vocabulary, never a sentence. Stdout is untouched, so a `--json` payload is byte-identical with and without the flag, and `o2b search index --verbose` keeps its separate per-file stream unchanged - the two answer different questions. Progress is opt-in for the same reason `--verbose` is; when a stream cannot carry it the verb says `progress: not emitted (<reason>)` rather than writing into a buffer nobody will read in time. `o2b brain maintenance run --progress` forwards the stream of whichever task is running rather than counting its own four steps, so every record names the operation that emitted it. `o2b brain dream --step <s> --progress` reports under `dream` with the step's own name as the stage (`scan`, `heal-enrich`) rather than the five stages of a full pass, and runs under the same `dream` deadline: a step asked for on its own IS the run. Under `--json` a tripped deadline comes back as `{ok:false, step, timed_out:true, message}`, the same marker the staged actions and the inline pass carry. A full `o2b brain dream` pass on a machine where the brain store is in use reports two more stages after `finalize`, `topics` and `view` (topic planning and the render of the human view, which on a large store take most of the pass), and only then `finished`. Without `--progress`, the same pass on an interactive terminal prints one short line per stage it enters and one when it ends (`dream: scan`, `dream: plan (260)`, `dream: done`, or `dream: stopped in <stage> (timed-out)`) on stderr; a pipe, a script and `--json` get no extra output. The deadline is checked per file and per directory in `scan`, and per page in each of `heal-enrich`'s two loops. Two phases of `heal-enrich` cross no boundary of their own and are therefore not interruptible at all: the vault listing, which walks every page and parses its frontmatter in one call, and the one-shot title/alias phrase build. The listing is the first thing the step does, so the only checkpoint it has is the one immediately AFTER it; the phrase build is bracketed on both sides, so an already-elapsed budget refuses to pay for it. Either way a step already inside one of them runs it to the end before it can stop. `o2b search reindex --progress` opens a `lock` stage before it waits for the writer lock (that wait can be the length of a competing rebuild) and does not report `finished` until after the `swap` stage that renames the staging build over the live index - the run is not over when the build is. `o2b search vector-backfill --progress` reports under `reindex` too, because the pass IS that run's embedding phase on its own: a `plan` stage while it counts, then the shared `embed` stage with the pending count as its denominator.

Which emitters those verbs actually have is not taken on trust. `tests/cli/progress-emitter-census.test.ts` enumerates every `progressCounter(` call site in `src/` from the source, maps each to the entry point that reaches it, then RUNS each entry point against a fixture and requires records carrying that site's operation and stage to arrive with a terminator. A call site no entry point reaches is a failure, which is how `vector-backfill` - which had grown the whole spine in core with no flag to reach it - was found.

**Stopping one, and what Ctrl-C actually does.** This differs per verb, and the difference is a property of the operation rather than a gap in the wiring. A cooperative interrupt is delivered to a JavaScript signal handler, and a signal handler runs on the event loop; an operation that never yields to the event loop therefore cannot observe one, and merely _registering_ a handler would suppress the default terminate and make the keystroke do nothing at all.

| Verb                                                                                                                                                                                       | Ctrl-C / SIGTERM                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `o2b search index`, `o2b search reindex`                                                                                                                                                   | Stops the run at the next checkpoint - between files, between embed batches, never mid-write - and exits **130** (SIGINT) or **143** (SIGTERM). A stopped rebuild leaves the live index exactly as it found it, because the staging build is abandoned before the swap.                                                                                                                                                                                |
| `o2b search vector-backfill`                                                                                                                                                               | Stops **between embed batches** and exits **130** / **143**; vectors already written stay written, because each chunk commits as it is computed. The dry run and the planning query are synchronous SQLite between two awaits, so a keystroke landing there is not observed at a checkpoint - it ends the process on release instead, which is the same outcome the un-suppressed keystroke would have had.                                            |
| `o2b brain maintenance run`                                                                                                                                                                | Stops the lane at a task boundary and exits **130** / **143**. The lane journals the stop and releases its lease, so the vault is never left leased.                                                                                                                                                                                                                                                                                                   |
| `o2b brain dream` (including `stage`/`validate`/`apply`), `o2b brain bridges discover`, `o2b brain clusters run`, `o2b brain architect`, `o2b brain import-session --status \| --discover` | **Terminates the process immediately**, the ordinary shell behaviour. These passes are synchronous end to end, so no cooperative stop is possible and none is claimed. Every artifact they write is written atomically, so a killed pass leaves no half-written note - it leaves the vault as it was before the pass, or after the last completed write. Their deadline (`safeguard_timeout_*_seconds`, above) is the only cooperative stop they have. |
| `o2b search watch`                                                                                                                                                                         | Exits **0**, unchanged: stopping is how that command ends.                                                                                                                                                                                                                                                                                                                                                                                             |
| `o2b mcp` (both transports, since v1.50.0)                                                                                                                                                 | Stops accepting new requests, waits for the in-flight ones to a bounded deadline, closes, and exits **130** / **143**. It is the one verb here that calls `process.exit` rather than re-raising, because two `exit` hooks - the search-store WAL checkpoint and the lock release - do not run when a process dies by signal. See "Shutdown and draining" in [`mcp.md`](mcp.md).                                                                        |

`o2b mcp` exits **70** on an uncaught exception (since v1.65.0) after naming it on stderr: the served transports install a fault guard that survives, names, rate-limits and counts unhandled promise rejections, but an exception leaves the process state unknown, so the server exits - through `process.exit`, for the same two `exit` hooks - without draining. See "Background faults" in [`mcp.md`](mcp.md).

For the two verbs that do hold a handle, a second interrupt is not intercepted and falls through to the default handler, so a wedged run is always killable by pressing the key twice. And an interrupt that arrives while such a verb is in a region with no checkpoint - opening a store, writing a report - is not swallowed: the verb prints `interrupted: SIGINT arrived while … stopping now` and ends with the signal's code rather than returning 0. A run the operator stopped never exits 0.

## Lock and cache overrides (since v1.61.0)

Five environment variables tune how long a writer waits for a shared lock,
when the search index writer lock counts as abandoned, how long a snapshot
tool may run, and where the machine-local dedup cache lives. None of them has a
`_brain.yaml` key: they describe the host, not the vault.

| Variable                                        | Default                                                    | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPEN_SECOND_BRAIN_LOCK_WAIT_MS`                | `5000`                                                     | How long a write to shared ingest state (content manifest, plan checkpoint, session ledger, git record store) waits for its lock before it is refused with `ELOCKED`. A whole number of milliseconds; `0` means one attempt; anything else is an error. The one-second interactive wait is not affected. A name that another writer is releasing on Windows is created again over a settle window of about 40 ms, which is not part of this wait and happens at `0` as well. See [Source pipeline integrity](#source-pipeline-integrity-and-operator-tooling-since-v1340).                                                                                                                                                                                                                                                                                                                                                                                                  |
| `OPEN_SECOND_BRAIN_SNAPSHOT_TIMEOUT_MS`         | `900000` (fifteen minutes)                                 | How long one `tar` or `zstd` run of a Brain snapshot, a derived-store archive or a restore may take before it is killed and the snapshot fails naming the tool. The archive a snapshot writes on Windows and the archive every restore reads are handled in process and cannot be killed; for them it bounds how long a writer lock the caller holds is kept fresh meanwhile. A whole number of milliseconds above zero; anything else is an error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `OPEN_SECOND_BRAIN_SNAPSHOT_MAX_INFLATED_BYTES` | `536870912` (512 MiB)                                      | The most a gzip snapshot archive or derived-store archive may inflate to during a restore, in bytes. The gzip path inflates in memory (it is the path used where no `zstd` tool is available), so a restore refuses an archive that inflates past this, naming the variable; raise it for a vault whose `Brain/` tree is larger. A whole number of bytes above zero; any other value is an error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `OPEN_SECOND_BRAIN_WRITER_LOCK_STALE_MS`        | `60000` (one minute)                                       | The stale window of the search index writer lock: a lock whose holder has not refreshed it for this long counts as abandoned and the next writer takes it over. A live holder refreshes it every third of the window, from a worker thread while it is blocked in a bounded synchronous step (a `tar` or `zstd` run, an integrity scan, `VACUUM INTO`, an FTS rebuild, a migration), so a long snapshot, restore or rebuild keeps it; a holder stuck in such a step past its bound stops refreshing and is taken over one window later. Every process sharing an index should use the same value. Releases before this one always use one minute and ignore the variable, so a value below `60000` lets this process take over an older release's live lock: do not set one while an older release shares the index (a process that reads such a value warns about it once). A whole number of milliseconds from `1000` to `86400000` (one day); anything else is an error. |
| `OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR`             | the user cache directory, `open-second-brain/dedup-index/` | Where the signal dedup index cache is kept, one `<vault-digest>.json` per vault, outside the vault.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `OPEN_SECOND_BRAIN_DEDUP_CACHE`                 | on                                                         | `0` turns the dedup index cache off; every capture then walks the inbox, `processed/` and `archived/` in full.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

The automatic Brain upgrade worker takes no override: its lock is
`.open-second-brain/self-heal-upgrade.lock` in the vault, so a hook, the MCP
server and the worker agree on it whatever their temp directories are. A
file sync that does not ignore that folder carries the lock to every machine
of the vault, so the claim names its machine and process: only a live
process of this machine holds it (a claim another machine made, or one whose
process is gone, is taken over; an older release's bare token keeps its
one-hour rule), and the automatic store migration goes on without the
upgrade when the holder is not such a process.

## Vault scope

Single scope policy for every vault walker: `vault.ignore_paths` excludes, and the optional `vault.include_paths` allowlist narrows. A path is in scope when it is not excluded AND, if an allowlist is declared, under one of its roots. Absent, the allowlist changes nothing; an empty one is refused at parse time, because a list admitting no path is an off switch on indexing rather than a boundary. A dead include root is an error-severity `vault-include-missing-path` doctor finding — unlike a dead exclusion, it can leave the index empty.

Both keys share one grammar: a value with no slash is a bare name matched
at any depth, a value with a slash is a vault-relative path matched
exactly.

A fixed core of folders is never indexed or listed, whatever the two keys say: the
folder of the brain store, `.git`, `.hg`, `.svn` and `.jj`, and the folders
that keep keys, `.ssh`, `.aws`, `.azure`, `.gnupg`, `.kube`, `.docker` and
`.password-store`, at any depth and in any case of their letters. No
command, tool, pass or import changes a file there, except an export, which goes
where you name it;
`forget-source --include-originals` names an original it keeps for that
reason (`kept_originals` under `--json`). Only the check whether a
text names a private note may still look at the names and marks of Markdown
pages in them. A link that leads into one of them is not
followed; links to other places inside the vault are. The other defaults
(`node_modules`, `.obsidian`,
`.trash`, `.stversions`) are yours to give up with a list of your own.

```text
o2b vault status              Walks the vault under the active policy; reports include / exclude counts, the declared include roots, and which rule or polarity refused each excluded path
o2b vault inspect <relpath>   Point-check one vault-relative path; reports the scope verdict and which polarity refused it, the matched rule, source, whether the search index would admit the path, whether it exists on disk, and the write-binding verdict (none declared | admits | refuses)
o2b vault profile <sub>       Manage named multi-vault profiles (since v0.22.0): list | create <name> <vault> | switch <name>; pointer-based activation in profiles.json
o2b vault map [show]          Print the resolved vault-map role tokens -> folders (since v0.22.0), merging the operator-only `vault_map.document` brain setting over defaults (on a machine not yet switched to the brain store with the setting unset, Brain/_vault-map.yaml; a switched machine that migrated before the setting existed takes it once from the legacy archive its tree removal kept and stores it in the setting, unless the operator unset the setting); writes nothing otherwise
```

### Index admission joins the scope walk (since v1.46.0)

Scope is one question and index admission is another, and until v1.46.0 the
two walkers disagreed: the search indexer refused lane-owned paths and
`o2b vault status` did not, so status reported index coverage for files the
indexer skips. The scope walker now applies the same admission filter the
search walker has always applied, so the two answer alike.

This changes the counts `o2b vault status` prints for a vault that holds
the overwrite-only operational-state lane at `Brain/state/`. Admission
refuses that lane, because its rows are read directly and are
deliberately never surfaced through FTS, vector, or graph recall. The
filter applies whether or not the vault declares `vault.include_paths`; a
vault with no `Brain/state/` directory counts exactly as before.

A refused lane path appears under `excluded` with the reason
`not-admitted`, beside the two scope reasons that already existed. The
`reason` field on each excluded entry is that closed set:

| `reason`       | Refused by                                                                  |
| -------------- | --------------------------------------------------------------------------- |
| `ignored`      | a `vault.ignore_paths` rule                                                 |
| `not-included` | an allowlist is declared and the path is under none of its roots            |
| `not-admitted` | index admission, with no scope rule involved - `rule` and `kind` are `null` |

The walk records one entry per refused subtree root rather than one per
descendant, so `Brain/state` appears once and its files are not enumerated
separately. That is the same rule an ignore exclusion already followed.

`o2b vault inspect <relpath>` reports the two verdicts SEPARATELY, because
a path can be perfectly in scope and still never be indexed. `--json`
carries `status` plus `reason` for the scope verdict (`ignored`,
`not-included`, or `null`) and `index_admitted` plus `index_refusal` for
the admission verdict: `null` when the path is admitted, or one of these:

- `brain-store`: the folder of the brain store
- `fixed-core`: a version control or key folder
- `exact-state-lane`: `Brain/state/`
- `payload-store`: `Brain/.payloads/`
- `source-archive-store`: the archive of ingested sources
- `review-pending`: `Brain/pending/`
- `no-place-in-vault`: a link that leaves the vault or leads to its root

The human transcript prints an `index: not indexed (<reason>)`
line under an included path whose admission was refused, and prints
nothing there when the path is admitted.

## State surfaces (since v1.50.0)

```text
o2b state status              One row per declared state surface: where it resolved, whether it is reachable, which layer put it there
o2b state migrate --to <dir>  Plan the move of every in-vault state surface to <dir>; --apply --yes performs it, --dry-run is the explicit form of the plan
o2b state rollback --from <dir>
                              Put back what the migration's manifest binds and whose digest still matches; --to <vault> names a vault that has moved since, --config <file> the machine config the migration was given
```

All three take `--json` and `--config`; `status` and `migrate` also take
`--vault`.

Three questions an operator asks before they copy, migrate or delete a
vault had no surface that answered them: where each surface lives on this
machine, whether it is reachable, and which layer put it there. `o2b state
status` is that surface, and the `vault_health` MCP tool carries the same
value under `state_surfaces` - one report rendered two ways rather than two
hand-written copies.

### The catalogue and the two tiers

**45 declared surfaces**, printed whole. A row says what this build CAN keep
at that location, never that this machine has it; presence is the measured
half. They are grouped by what losing one costs, which is the first thing a
migration needs:

| Tier            | Meaning                                                              |
| --------------- | -------------------------------------------------------------------- |
| `derived`       | rebuildable from the vault, so deleting it costs time and not memory |
| `vault-content` | the memory itself, so a loss here is permanent without a backup      |

The tier is a RECOVERY story, not a location: `Brain/.state/anticipatory/`
sits inside the Markdown tree and is `derived` because deleting it costs one
recomputation, and the search index sits outside it and is `derived` for the
same reason. Whether a surface can hold memory CONTENT is a separate axis,
reported per row and counted in the summary line - 17 of the 45 can.

Only two overrides move anything: `OPEN_SECOND_BRAIN_SEARCH_DB` /
`search_db_path` relocate the search store and everything that follows it,
and `O2B_DEVICE_ID` / `device_id` select which shard of the log, the
truth ledger and every other per-device ledger this machine writes. The second is reported as provenance and
not substituted into the path, because it names a file inside a directory
the inventory reports at directory granularity. Every other row prints `at
its only location - nothing can move it`.

### Reachability is a tri-state, and it carries its reason

An unreadable surface is not an absent one. A boolean would have to spell "I
could not look" as `false`, which reads as "it is not there" at every call
site and sends an operator to recreate something that already exists under a
mode they cannot read.

| `state`     | Rendered as                                              | Meaning                                                           |
| ----------- | -------------------------------------------------------- | ----------------------------------------------------------------- |
| `present`   | `present`                                                | the probe found something at the resolved path                    |
| `absent`    | `absent - nothing has created it in this vault yet`      | absence is a state, not a failure                                 |
| `unchecked` | `NOT CHECKED - could not be probed (<errno>): <message>` | an `EACCES` on the parent, an `ELOOP`, an `EIO` from a dying disk |

`o2b state status` exits `0` whenever the inventory COMPLETED, including
over an `unchecked` row: turning a reporting verb into a gate would
duplicate `o2b doctor`. The probe falls back to `lstat` after `stat`, so a
surface whose root is a dangling symlink answers `present` rather than
`absent` - something IS at that path, and saying so is what carries it to
the migration check that knows how to explain a link.

### Migration refuses before it commits, and returns every reason at once

`o2b state migrate` runs every check and returns ALL of them; it never
short-circuits on the first refusal and never touches the filesystem while
planning. An operator who fixes a symlink only to be told about a held
writer lock, then about a full disk, learns their vault's problems one
interrupted migration at a time.

Seven refusal classes, each a distinct repair:

| Code                   | Refused because                                                                                                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `symlink`              | a bound path is a symbolic link. A migration copies bytes, so the link would arrive pointing at the OLD location and its target would silently stay behind; or a folder above it is a link that leads outside the vault, where the move would delete files |
| `special_file`         | a FIFO, socket or device node, which has no bytes to copy; copying it would produce a plain file that only looks like the original                                                                                                                         |
| `destination_occupied` | the destination exists and is not an empty directory, or could not be examined or listed. Merging would make the manifest unable to say which files this migration put there                                                                               |
| `insufficient_space`   | the destination filesystem has less free space than the plan needs, or its free space could not be measured at all                                                                                                                                         |
| `reserved_namespace`   | the destination is inside the vault, an ancestor of it, the filesystem root, or the home directory itself. Every comparison is made over the REALPATH, so a symlink cannot smuggle the state tree back into the vault it is leaving                        |
| `writer_lock_held`     | the search index writer lock is held by a live writer, or its state could not be determined. Bytes appended after this run hashed the index would land in neither copy - the one loss a digest cannot detect afterwards                                    |
| `unreadable_surface`   | a declared surface, a directory in the tree, or a file in it could not be probed, listed or read. A tree this run cannot enumerate cannot be bound by a manifest, and an unbound file is not restorable                                                    |

Every refusal names what was found AND the remedy. A surface an override put
outside the vault is not a refusal: it is reported separately as left where
it is, because migrating the vault does not move it.

**The dry-run ladder is `o2b brain upgrade`'s, verb for verb**, copied
rather than reinvented because an operator who has learned one destructive
verb in this CLI has learned all of them:

| Form                                        | Behaviour                                                                                                                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| bare `--to <dir>`                           | plans and prints; writes nothing                                                                                                                    |
| `--dry-run`                                 | the same plan, said explicitly. Mutually exclusive with `--apply`                                                                                   |
| `--apply --yes`                             | performs it                                                                                                                                         |
| `--apply` on a TTY                          | prints the plan, states how many files and bytes are about to MOVE and where the rollback manifest will be, and prompts; only `y` or `yes` proceeds |
| `--apply` under `--json` or a non-TTY stdin | refused - nobody can answer the prompt                                                                                                              |

Within the apply the same rule holds one level down. Every file is COPIED
and its landed bytes re-digested BEFORE any source byte is removed. A copy
that fails half way unwinds what it wrote - including the empty directory
skeleton, so the identical retry is not blocked by the abort - and leaves
the source exactly as it found it. Only once the whole tree has landed and
verified does the removal pass run, and it prunes only directories that are
now empty, so an operator's own file inside a state root keeps its parent
alive. Right before each removal both copies are read again: a file edited,
or whose copy was lost, while the others were being copied stays in the
vault, is named, and the command exits `1`. So does a file that could not be
deleted; the byte count printed is that of the files that were moved.

The destination gets `state-migration.json`: a schema version, the digest
algorithm, the source type, the absolute source and destination roots, the
minimal set of vault-relative directories covering every moved file
(`canonical_roots` - a declared surface nested inside another is absorbed by
the one that contains it, so no byte is bound twice), a byte count and a
SHA-256 per file, and one digest over all of it.

### Rollback needs `--from`, and takes `--to` and `--config`

`--from <dir>` is the directory a migration was moved TO - the directory
holding its manifest - and it is required. `--to <vault>` is optional and
answers a vault that has MOVED since: the manifest records an absolute
source root, and a rollback into a dead path recreated the directory, copied
into it, removed the destination copies and exited `0`, leaving the live
vault with nothing. A recorded root that is no longer a directory is
therefore refused BY NAME before a single entry is classified, and the plan
prints the recorded root beside the override either way, so restoring
somewhere else is something the operator reads rather than remembers typing.
`--config <file>` names the machine config whose `search_db_path` placed the
search index; after a migration run with `--config` the rollback needs the
same one, and every rollback command the migration prints carries it, the
one in its error message included.

The ladder is the migration's: a bare invocation (or `--dry-run`) plans and
prints, `--apply --yes` performs it, and `--apply` without `--yes` prompts
on a TTY and is refused under `--json` or a non-TTY stdin.

The two folders must lie apart. One folder under two names, or one inside
the other, is refused before anything is read, because a file could be its
own copy; move the folder with the manifest out of the vault and roll back
from its new place.

A rollback that stopped, or refused some files, is finished by running it
again: a file whose copy is gone and whose bound bytes are back in the vault
counts as restored.

Only what the manifest binds AND whose digest still matches goes back.
Everything else is refused by name and left exactly where it is: nothing
this verb can do makes an operator's later edit recoverable, so the one
thing it must never do is delete it.

| Code                     | Left alone because                                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `digest_mismatch`        | the destination copy has changed since the migration                                                                                                 |
| `missing_at_destination` | the manifest binds it, nothing is there now, and the vault does not hold the bound bytes                                                             |
| `source_diverged`        | something has written the source path since the migration                                                                                            |
| `unreadable`             | this run could not read one end of it, or saw it written meanwhile                                                                                   |
| `copy_not_removed`       | the file is back in the vault, but its copy could not be deleted; the next rollback removes it                                                       |
| `leads_outside`          | a symbolic link stands on the way to one end of it                                                                                                   |
| `not_a_state_path`       | no state of this tool lives there; a search index a setting had put there comes back when `OPEN_SECOND_BRAIN_SEARCH_DB` or `search_db_path` names it |

Every entry is measured AGAIN at apply time, because a plan is a statement
about the moment it was made. The manifest is removed only when there is
nothing left to refuse from either half - an incomplete rollback keeps it,
since the refused entries are the only record of where those bytes came
from.

A manifest that does not verify against its own digest, declares a schema
version this build does not read, or is not parseable JSON is refused rather
than repaired: a rollback driven by an edited manifest is a restore of
something nobody measured.

### Exit codes

| Code | Meaning                                                                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | the inventory completed, the plan was printed with no refusals, or the operation did what it was asked                                                        |
| `1`  | a REFUSAL: a migration that will not run, a rollback that left files behind, or a plan that could not be built                                                |
| `2`  | a usage error: a missing `--to` or `--from`, `--dry-run` with `--apply`, an unknown subcommand, or `--apply` without `--yes` where nobody can answer a prompt |

The split is the point. A refusal is an ANSWER - the command did what it was
asked and the answer is no - and a supervisor that cannot tell it from a
broken invocation retries the wrong one. A rollback that restored four of
five files exits `1` even though everything it DID do succeeded, because
"restored 4 of 5" is not a success.

## Discipline (daily logging)

```text
o2b discipline report         Render the daily report as plain Markdown to stdout; status ok | info | alert
```

`o2b brain doctor` reports the daily verdict as advice when discipline reporting is enabled. The first verdict for a vault and local date is cached for that day, so later imports or configuration edits affect the next day's verdict. It also names legacy Hermes jobs left by the removed installer. The uninstall plan lists those jobs without changing them; remove an unwanted job with `hermes cron remove <id>`.

## Partner (read-only, since v1.12.0)

Reports on external code-project partners. Strictly read-only: never installs, initializes, extracts, or mutates a partner index or the vault.

```text
o2b partner codegraph report  Resolve the in-scope code project and report the codegraph index state (no_project | absent | not_indexed | indexed with node/file/edge counts | error) plus a structural Cargo.toml workspace-member list. When indexed, runs a read-only, non-blocking graph-health gate (index.health) that flags empty-graph, collapsed-edges, dangling-references, self-loops, and cache-root-mismatch before labeling/import/recall trust the graph. Non-Rust projects report cargo_workspace: null with a reason. --vault sharpens the scan scope; --json emits the schema-versioned report; --fail-on-health exits 1 unless the index is present AND its health gate is clean, so a scheduled job can branch on it (without the flag the exit stays 0 whatever the report says)
o2b partner codegraph resync  Print a cron recipe that re-indexes the in-scope code project whenever its commit moves. --cron-template is REQUIRED (there is nothing else this verb does, and it never runs an indexer); --interval accepts <N>m|h|d and defaults to 6h; --format cron|systemd (default cron, since v1.65.0) prints the crontab line or a systemd user timer pair; --project names the repository instead of resolving it from the scan; --vault sharpens that scan. Output is text on stdout and nothing else: the emitted script aborts on a cache-root-mismatch health warning, aborts when jq is missing rather than matching the report loosely, skips quietly when the commit is unchanged, invokes codegraph itself, and records the commit in a stamp under ${XDG_STATE_HOME:-$HOME/.local/state}/open-second-brain only after a --fail-on-health check passes
```

Every write in the resync recipe is a shell command the operator's own
crontab runs on the operator's own host. Open Second Brain never installs,
initializes, or writes data for codegraph, and rendering the recipe creates
nothing - which is also why there is no maintenance-lane task that re-indexes
on its own.

## Search

```text
o2b search "<query>"          Hybrid full-text + semantic search across the vault
                              --property type=decision --property status=open
                              filters on frontmatter scalars (post-FTS phase)
                              --degree backlinks=0 / --degree outlinks>=5 filter by graph
                              cardinality (orphans, hubs; ops = != > >= < <=, ANDed)
                              --query-doc '<lanes>' separates intent/lex/vec/hyde recall lanes
                              --evidence-pack adds matched/missing term diagnostics, abstention text,
                              IDF-weighted coverage, per-token union records, and a completeness verdict
                              --since/--until scope recall by event time - frontmatter validity,
                              else the body-derived anchor, else mtime (ISO date/datetime,
                              today / yesterday / last week / last month, or 24h / 7d / 2w shorthand)
                              --include-superseded keeps superseded predecessors undemoted (history mode)
                              --verbose adds per-result why_retrieved reasons
                              --explain appends the retrieval decision trace and the memory trust
                              assessment (what the trust gate evaluated, surfaced and excluded, with
                              reasons); with the gate off it says so and names the switch that enables it
                              --json for structured output (includes reasons[])
                              --json carries retrieval_trail when the answer narrowed or came back
                              empty; the human transcript names the cause on the no-results line
                              total is the pre-truncation ranked pool, not the number of rows returned
                              Text in ideographs and in the syllabic scripts written with them is expanded for FTS recall without polluting returned content
                              --profile fast|balanced|thorough picks a recall preset; no profile leaves ranking unchanged
                              --disclosure cards returns compact cards (path, title, score, snippet, line range) instead of full content; default full
                              a hit names the section it stands in and its dates: filed (when the page came into
                              the brain), authored (when it was written, `unknown` when nothing states it) and,
                              where the text states one, content (when what it tells of took place), each with its source
                              with --since the answer ends with `dated before the window:` when the text search found
                              notes from before the start that name no end before it: at most three, newest first, with
                              date, source of the date, path and title; --json gives them as `before_window`
                              --match-mode all|any picks the keyword match breadth: all (default) requires every
                              term, any matches a note carrying any one term; typed AND/OR/NOT/NEAR stay dropped
o2b search expand             Drill one card: --chunk <id> (printed on the card) returns the fuller note and the raw chunk transcript, paged by --cursor; read-only
                              --visibility, --agent-scope, --session-scope and --project-scope repeat the card's search scopes: a page they withhold
                              from the search is refused here like an absent chunk (brain_search_expand takes
                              visibility, agent_scope, session_scope and project_scope)
                              --section <heading path> returns only this section with its subsections; take the path a
                              hit prints after `section:`. A path the note does not have is refused with exit code 2
o2b search properties         List the frontmatter keys a search can filter by, each with its types, its values and the
                              number of notes that hold each value; a count equals the notes that filter admits.
                              Without --key the ten most frequent values of a key are shown, --key K lists them all;
                              --min-count N leaves rarer values out
o2b search comments           List the closed HTML comments of the notes with path and line, those in code fences left
                              out; --text T keeps the comments that hold this exact text, case included.
                              Both listings are read-only, leave out the records of the brain store, and take
                              --visibility, --agent-scope, --session-scope, --project-scope, --limit (default 50),
                              --cursor and --json. A search for one of the two words alone is
                              `o2b search query properties` or `o2b search query comments`
o2b search feedback           Record explicit recall feedback for one result
                              (--query Q --result <path> --verdict up|down; one JSON event file
                              under Brain/search/feedback/, learned weights refresh deterministically)
o2b search weights            Show base weights, learned multipliers, event count, and bounds
                              --reset removes the derived learned-weights file (events kept)
o2b search focus set          Persist a 120-minute ranking focus (--query Q and/or --path P; --ttl-minutes N; --session S binds it to one session, since v0.37.0)
o2b search focus status       Show the active focus; --json emits { active, focus }
o2b search focus clear        Clear the persisted focus file next to the search index (--session S clears one session's focus)
o2b search reindex            Rebuild the SQLite + FTS5 index from scratch
                              (required after upgrading to v0.13.0 recall schema or v0.26.0 FTS content for ideographs and syllabic scripts)
                              A rebuild that cannot park the live index because both parked names
                              (.bak and .old) are held and neither can be released refuses BEFORE it
                              builds: the answer comes without a full build and no staging index is
                              written; one of the indexes is released when another one that passes
                              its check holds at least as many stored embeddings, a live index
                              that fails its check included; the refusal names the
                              o2b search set-aside command that frees a name
                              A parked index the rebuild keeps is named at the end (path, size,
                              why, and the step that releases it; --json kept_parked_indexes)
                              --force-cost bypasses the embedding cost gate for this run (since v0.36.0)
                              --embeddings computes vectors; --concurrency N, --db PATH, --verbose
                              Where indexed notes stand under a path that is there and cannot be read, the rebuild
                              stops before it embeds anything: exit code 1, INDEX_SOURCE_UNREADABLE, up to twenty
                              paths on stderr, and the live index stays as it was. --skip-unreadable publishes the rebuilt
                              index without those notes; it is refused with --cron-template, whose script
                              does not hold it
                              --cron-template prints a periodic-reindex cron recipe on stdout and
                              writes nothing at all (no index run, no file, no scheduler entry)
                              --interval <N>m|h|d sets that recipe's cadence, default 30m; an interval
                              cron cannot express (seconds, 60m+, 24h+, 28d+) is refused with the
                              reason rather than rendered as a schedule that means something else
                              --format cron|systemd selects the recipe's scheduler (default cron;
                              systemd prints a user .service/.timer pair, since v1.65.0);
                              --interval or --format without --cron-template exits 2 and runs no reindex
                              --self-heal <run-id> records this run's terminal outcome (or its
                              failure, by name) on the self_heal_reindex metrics surface under that
                              id; set by the detached post-upgrade rebuild, whose streams are all
                              ignored, and whose parent mints the id so the two rows pair without a
                              machine-local pid
                              --unrecorded marks such a run started by a request that may only read:
                              the same rebuild, with no metric row and no device id made for one
o2b search index              Incrementally update the index; --embeddings computes vectors, --progress watches it
                              Notes under a folder or file that is there and cannot be read stay in the index, and
                              the report names the path. For index, reindex and status --json lists such paths in
                              `unread` (path, kept, message; for a rebuild also left_out), absent when there are none
                              --force-cost bypasses the embedding cost gate (since v0.36.0)
                              --freshen <token> [--freshen-state <dir>] is the background run freshen on
                              read starts (since v1.76.0): lowered priority, no output, outcome in
                              <dir>/freshen-state.json; meeting another index writer is a skip
                              --unrecorded marks a run a request that may only read started: the
                              same run, with no metric row and no device id made for one
o2b search vector-backfill    Run the vector phase ALONE for indexed chunks that have no vector -
                              no vault walk, no re-chunking, no frontmatter pass (since v1.43.0).
                              Dry-run by DEFAULT: it counts the pending chunks, reports the
                              configured semantic capability tier, and contacts no provider.
                              --apply is the only path that reaches a provider or writes a vector
                              --force-cost bypasses the embedding cost gate for that run
                              --path <prefix> scopes the run to chunks under a vault-relative
                              prefix; repeatable, and validated like every other path prefix (an
                              unsafe prefix is refused by name). The pending census, the estimate,
                              the cost gate and the spend receipt all read the same scoped census,
                              so `--path Brain/preferences/` prices and embeds only belief notes.
                              The text report adds a `scope:` line and the next step it names keeps
                              the scope. On Windows a prefix that would need quoting is not
                              spliced into the advice: next_command is omitted and the text says
                              `next: rerun this command with --apply and the same --path flags`.
                              The prefix is a raw string prefix, not a directory: end a directory
                              with `/`, or `Brain/pref` also matches `Brain/preferences-old/`. A
                              leading `./` is dropped and `\` becomes `/`; an empty prefix is
                              refused with INVALID_INPUT. A prefix that matches no indexed
                              document is warned on stderr by name (`scope <prefix> matches no
                              indexed document`) rather than reported like a fully embedded
                              scope (since v1.72.0)
                              --progress watches it; Ctrl-C stops it between embed batches
                              --json emits dry_run, capability_tier, capability_code, chunks_total,
                              pending, embedded, retries, estimated_cost_usd, price_source, and
                              path_prefixes on a scoped run, plus unmatched_path_prefixes when a
                              prefix matches no document. Since v1.72.0 estimated_cost_usd is
                              null (never 0, never omitted) when the model's price is unknown, and
                              the text report prints `price unknown` for it. Since v1.72.0, when
                              the configured gate would refuse the run unforced, --json adds
                              gate_blocked: true and gate_reason (unpriced or over_cap), the
                              dry-run text report adds `cost gate: would refuse (<reason>); add
                              --force-cost or ...` naming the price pair or embedding_cost_gate_usd;
                              the next step it names stays unforced. An --apply run that
                              reached the provider adds spend {model, tokens, estimated_usd,
                              price_source, forced}, its receipt. Both are absent otherwise
                              Idempotent; an --apply run that wrote vectors appends one
                              vector-backfill Brain log event
o2b search event-anchor-backfill
                              Resolve the event anchors of indexed documents that have none: a
                              schema bump migrates the index in place and reindexes nothing, so a
                              document indexed by the previous build never gets one. Reads exactly
                              those documents (no vault walk, no re-chunking, no embedding
                              provider). Dry-run by DEFAULT: it reports how many documents have no
                              anchor; --apply resolves them and reports how many it examined and how
                              many declare an event time
o2b search status             Index status; an index on an older schema is upgraded in place (the
                              same upgrade the query path performs, keeping every stored embedding)
                              and then reported, so this verb never asks for a rebuild an upgrade
                              replaces; an index no in-place upgrade can repair (a newer schema than
                              this build, a corrupt file) keeps the rebuild advice, and so does an
                              in-place upgrade that fails - the failure that stopped it is kept as
                              the cause, while an index another writer holds stays a lock error;
                              parked_indexes lists each parked .bak/.old beside the index with its
                              size, whether a rebuild keeps it, why, and the step that releases it;
                              when the next rebuild is refused because neither may go, that step is
                              the o2b search set-aside command that frees a name
                              since v0.36.0 also reports the active embedding
                              signature (<provider>:<model>:<dimension>) and a refresh-cost estimate
                              Since v1.72.0 the estimate is null and printed as `price unknown` when
                              the model has no known price; --json adds refresh_price_source
                              (builtin, operator or unknown)
                              Since v1.64.0, once an index exists, status also prints
                              event_time: <with>/<documents> documents (earliest <ISO>, latest <ISO>,
                              <n> in the last 30 days); --json carries it as the event_time object
                              (documents, with_event_time, earliest, latest, recent_window_days,
                              in_recent_window)
                              Since v1.76.0 it prints freshen (every <n>s or off), index_age, index_behind,
                              last_freshen (completed <ts> (<n> changed) / failed <ts> (<n> in a row):
                              <error> / (none)) and freshen_backoff (until <ts>) while a backoff is
                              active; --json carries them as the freshen object (interval_s, index_age_s,
                              index_behind, last_outcome, last_run_at, last_changed, last_error,
                              failures, backoff_until)
                              index_behind is the measured number of documents the next incremental run
                              would add, update or delete, counted now by a stat-only walk diffed against
                              the index - an upper bound, since a touch-only file counts as changed.
                              It is measured only when
                              an index exists; a failed measurement prints (not measured) and serializes
                              null - never a fabricated zero
o2b search check              Pre-flight diagnostics: vault, index directory, SQLite/FTS5, the
                              vector extension, the embedding key, the provider, the vector ABI stamp
                              --integrity additionally runs a full PRAGMA quick_check over the index
                              file, on demand and regardless of the store's 24-hour interval gate.
                              Opt-in because the scan is linear in the index size (~22 ms per MB, so
                              about 30 s on a 1.3 GB index); the size and a time estimate are printed
                              on stderr before it starts and the time spent is reported after.
                              The verdict lands in the same integrity_checked_at / integrity_fault
                              cells the write-open gate writes, so a condemned file is refused by
                              every later read; a fault names o2b search reindex and exits 1.
                              A store that has never been scanned reports previous_full_check: never -
                              the absence of a fault is never reported as a pass.
                              --json adds an integrity object; without the flag the output is
                              unchanged and no index_state cell is touched
                              --no-probe skips the live embedding-provider call. The probe is on by
                              default, as it has been in every release that resolved a key; the flag
                              exists so a diagnostic can be run with no network at all.

                              Exit codes. `0` clean. `1` a machine fault or a condemned index, and it
                              keeps precedence: a provider verdict never masks one. `5` the embedding
                              provider is configured and was proved unreachable - it answered, and it
                              refused. `6` the probe did not complete, by its own clock or by the
                              outer budget; "I could not find out" is not "it is broken", and the two
                              are separate codes for that reason.

                              Code `5` is a behaviour change, and a breaking one: this verb exited `0`
                              over a provider it had already proved unreachable, so a script gating on
                              the exit code read it as healthy. It is deliberately the same number
                              `o2b install --check` uses for the same condition, and a test asserts the
                              two cannot drift. A provider that is not configured still exits `0` -
                              absent is not broken.

                              The `--json` key `provider_reachable` (a boolean, or null when unknown)
                              is replaced by `provider_probe`, a string from a closed vocabulary:
                              not-configured, reachable, unreachable, timed-out, skipped. The boolean
                              had to answer four questions with two values, so a provider that refused
                              and one that never answered were the same `false`.

                              Two censuses ride the report in EVERY state, because a check that could
                              not measure something must not answer with silence. `pending_vectors` is
                              the measured count of chunks with no vector - `{verdict: measured,
                              pending, chunks}`, or `{verdict: unrecorded, reason}` when the index is
                              absent or will not open, which is never reported as a count of zero. It
                              is what the reindex recommendation now gates on: a fully embedded vault
                              is told nothing, an index with no vectors at all is told to compute its
                              first ones, and a partially embedded index is pointed at
                              `o2b search vector-backfill`, whose dry run prices the work.
                              `embedder_record` is the record-vs-data audit: the dimension
                              `index_state` claims against the widths the `embeddings` rows carry and
                              the width `chunk_vec` declares. Its outcome is `complete` or
                              `contradicted` - a record the data itself disproves, which is a
                              different finding from ABI drift (the record disagrees with this build)
                              and from an unrecorded token (no claim was ever made).

                              Since v1.72.0, when no embedding key resolves, the report names where
                              it looked, by name only: `key_sources_checked:` lists the sources in
                              probe order (OPEN_SECOND_BRAIN_EMBEDDING_KEY, embedding_api_key, then
                              the env-key names of the registered profile `embedding_provider`
                              selects), and `key_present_under:` lists the other registered profiles
                              whose env key is set, or says `none`. --json carries
                              the same as `credential_sources` {consulted, present_elsewhere}. Only
                              names you declared are consulted (config keys and your provider
                              registry), no value is ever printed, and a configured setup's output
                              is unchanged. The recommendations also name an embedding model with
                              no known price (with the price pair to declare and what a positive
                              gate does with it) and a price pair that names a model other than the
                              active one.
o2b search restamp            Record this build's sqlite-vec version as the one the stored vectors are
                              accepted under - the repair for a drift confined to
                              embedding_vec_version, which is an ABI marker rather than a property of
                              any vector (two peers on different sqlite-vec builds each read the
                              other's index as drifted). Dry-run by DEFAULT: it prints the change it
                              would make and writes nothing. --apply writes that one index_state cell
                              and nothing else. It REFUSES by name when the recorded model or
                              dimension disagrees with this build - those describe the vectors
                              themselves, and repairing them needs re-embedding under a verified
                              identity, which is deferred by design; the refusal names
                              `o2b search reindex --embeddings` instead. No path contacts a provider.
                              --json emits dry_run, field, recorded, runtime, changed, applied
o2b search set-aside bak|old  Move a parked previous index (brain.sqlite.bak or .old) out of its parked
                              name, together with its -wal, -shm and -journal files, into a new folder
                              under set-aside/ in the index folder, under the writer lock. Deletes
                              nothing. Dry-run by DEFAULT: it prints what it would move and where;
                              --apply moves. It is the step `o2b search reindex` and
                              `o2b search status` print for a parked index no rebuild can release
                              (one that cannot be read, or one richer in stored embeddings than the
                              notes left in the vault can produce). It records the move inside the
                              new folder before the first rename, so a set-aside stopped part way is
                              finished by the next set-aside or the next rebuild. It refuses a name
                              that holds no parked index (decided again under the writer lock), a
                              folder that already exists, and a rebuild that stopped part way through
                              its swap may still need the parked set to put back (it names the
                              o2b search reindex of that index to run first). Takes --vault, --config, --db;
                              --json emits dry_run, from, folder, files
o2b search provider add NAME  Register an OpenAI-compatible embedding endpoint (since v0.36.0)
                              --base-url U --model M --env-key K (K is the env var NAME holding the key);
                              persisted to Brain/search/embedding-providers.json, resolved after built-ins
o2b search provider list      List registered provider profiles (--json for the array)
o2b search provider show NAME Show one registered profile (--json)
o2b search provider remove    Remove a registered profile by NAME
o2b search rerank-fit         Per-store reranker fit check (read-only diagnostic): samples real
                              recorded queries and correlates the reranker's scores with the base
                              retrieval signal. Reports fits (quiet), out_of_domain (low fit), or
                              inverted (negative) with a disable/swap recommendation; a rerankerless
                              vault reports inapplicable. --max-queries N --top-k K --json
o2b search rerank-eval        Rerank eval gate over a labelled dataset: runs the recall benchmark
                              with rerank off and with --kind local|decision-model|openai-compat
                              (default local) and reports hit@1/3/5/10 (up to --k), hit@k and MRR
                              for both, the deltas, per-query wins/losses/ties against off and the
                              recommendation (enable only on lift without a hit@k regression); for
                              decision-model also the run's calls by outcome, cost and latency.
                              --dataset PATH (required) --k N --compare-local --json. The
                              decision-model arm runs in enforce and needs an active decision-model
                              config; every query then sends its top candidates to that endpoint.
                              Dataset queries may carry an optional `lang` field (since v1.80.0,
                              non-empty string when present, default `en`, validated like
                              `answer`); the report adds a per-language split beside the overall
                              aggregates, each language folded with the same reduce over its
                              per-query rows, so a bilingual dataset shows per-script lifts the
                              blended number would average away.
o2b search schema export      Write the versioned search-query JSON Schema artifact
                              (schemas/brain/search-query.schema.json, $id
                              brain.search_query.v1, draft 2020-12) from the search-options
                              descriptor - the same table that derives the served brain_search
                              inputSchema and the o2b search CLI flags, so the committed artifact
                              cannot disagree with either. --stdout prints it instead of writing.
                              The file is derived, never hand-edited: regeneration is this verb,
                              and its $defs.search_query_document block is the grammar of the
                              line-oriented query-document program (intent/lex/vec/hyde lanes)
o2b search schema check       Re-derive the artifact and compare it with the committed file, so a
                              descriptor change that outgrew the file is named here and in CI
                              before anything trusts the stale one. The comparison is JSON
                              equality, not byte equality - the committed file carries the repo
                              formatter's layout, so only content can drift. Exit 0 clean ("search
                              schema: <path> matches the descriptor"; --json prints
                              {"ok":true,"$id":"brain.search_query.v1"}); exit 2 on drift, with
                              stderr naming which (the property set or the content) and the remedy
                              (run o2b search schema export and commit the result); exit 2 also
                              when the file is missing or unreadable. An unknown subcommand is a
                              usage error, also exit 2
```

`search_rerank_kind` is `openai-compat` (default), `local` or
`decision-model`. The `decision-model` kind reranks through the optional
decision model and its `decision_model_*` config; see
[`docs/decision-models.md`](decision-models.md). The `openai-compat` kind
sends an endpoint only the candidates that may leave this machine: no private
page, no page that repeats a private one, and no text of a `<private>`
region; an endpoint on another machine also gets no page whose visibility
[cannot be told](#private-text-and-embeddings). A candidate that is not sent
keeps its place in the order.

`o2b brain doctor` checks the rerank configuration (since v1.66.0)
whenever `search_rerank_enabled` is on with the `openai-compat` kind. The
check reads configuration only and sends no request:

| Code                               | Stream    | When                                                                                                                                                                                                                                                                                                                                                                          | Next command                      |
| ---------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `rerank-endpoint-unconfigured`     | error     | the base URL is missing, carries `user:password@` credentials or is not an accepted endpoint (the configured value is never repeated in the finding; `<search_rerank_base_url>` stands in for it), the model or the key is missing or blank, or `search_rerank_provider` names no registered profile and so left one of them empty, so every rerank-enabled search would fail | `o2b search rerank-provider list` |
| `rerank-model-sunset-announced`    | warning   | the configured model has an announced decommission date that is 90 days away or fewer, or already past                                                                                                                                                                                                                                                                        | `o2b search rerank-provider add`  |
| `rerank-model-sunset-unsurveyed`   | uncertain | the configured model is outside the shipped rerank decommission survey, so no statement was made about it                                                                                                                                                                                                                                                                     | none, with the reason printed     |
| `rerank-model-sunset-undetermined` | uncertain | the check ran and reached no verdict, for example because the survey is older than its horizon                                                                                                                                                                                                                                                                                | none, with the reason printed     |

The survey records model strings and the published notice each entry
rests on, never an endpoint: a hosted service shutting down while its
open checkpoints keep running elsewhere is not a model sunset, and is
reported at query time as `rerank-provider-unavailable` instead.

### The retrieval trail (since v1.46.0)

A search that came back with nothing used to say only `(no results)`,
which is the same sentence for an exhausted corpus and for an embedding
provider that could not answer. `o2b search --json` and the MCP
`brain_search` tool now carry a `retrieval_trail` key recording what the
retrieval actually did:

- `retrieved` - rows handed back, whether they rode `results` or `cards`.
  This is not `total`, which is the size of the ranked pool the window was
  cut from.
- `pool` - that ranked pool size, the same number `total` reports.
- `degraded` - the narrowings, in pipeline order. Each entry is a `code`
  plus an optional `detail` object carrying identifiers and integers only,
  never a provider message, a filesystem path, or your query text.
- `empty` - present only on a zero-result answer that no degradation
  accounts for, carrying `state`, `reason`, and `unknown_reason` when the
  state is `unknown`. When a lane degraded, that degradation IS the
  explanation, and claiming the corpus holds nothing would be a stronger
  statement than the search can support.

The key is **absent** on a healthy answer - rows came back and nothing
narrowed them - so an existing consumer's payload is unchanged.

`degraded[].code` is a CLOSED vocabulary. Every member is a stable
identifier safe to branch on, and each names its own lane in its own name,
so there is no separate lane field that could drift from it:

| Code                                 | The narrowing it reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index-stale`                        | the index was last updated more than ten minutes ago (`detail.ageSeconds`), so notes changed since then may be missing; `detail.behindCount` is the measured number of documents the next incremental run would add, update or delete, counted live under the same gate that fires the code by a stat-only walk diffed against the index - an upper bound (a touch-only file counts as changed), a measured zero rides too, and absent means not measured, never zero. The code still does not say a refresh is running: freshen on read starts a background run when it can, and starts none when it is off, a failed run is backing off, another run or writer holds the index, the index is read-only for this reader, or the run cannot be spawned                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `index-building`                     | there is no search index yet and a rebuild is building it, so this answer comes from what the rebuild has indexed so far (`detail.records`: brain store records indexed, `detail.percent`: share of the brain store read); a note or record not found may only not be indexed yet, so a caller must not read "no result" as "absent": retry after the build ends, or say the recall is partial. The warning says when the build started and its phase: the rebuild reads the brain store first, reporting the share read and the records indexed, then the vault's notes, reporting the records the store gave. It gives no time to go: the share read does not predict it. The first search on a machine whose index of the brain store does not exist yet, with no build running, starts the background build a session start starts and answers from it: it waits for the finished index while the build is short (a small vault is often built in that time), and once the build has run three seconds and its staging index can be read it answers from that instead; a build that cannot be read yet is waited for up to ten seconds for it to start and up to ten more while it prepares its staging index (about twenty seconds in all); a build that still cannot be read then is refused as being built ("the search index is being built ... try again in a moment"), and one that never started as just started |
| `store-catch-up-failed`              | the brain store catch-up before this read failed, so store records added since the last good catch-up may be missing; the failure itself is in the warning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `keyword-fts-match-empty`            | the query tokenised to an empty FTS match, so the keyword lane never ran                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `keyword-trigram-lane-fault`         | the trigram candidate lane could not be read; `detail.fault` carries that lane's own classification (`not_built`: the index has no trigram table yet, which the next index run builds once `search_trigram_prefilter_enabled` is on)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `semantic-embeddings-absent`         | the index holds no compatible embedding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `semantic-vec-extension-unavailable` | sqlite-vec is not loaded on this machine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `semantic-capability-blocked`        | the configured semantic capability blocks the vector lane; `detail.tier` names the rung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `semantic-cost-unpriced`             | the embedding model has no known price and `embedding_cost_gate_usd` is positive, so the query embed of a caller that is not local was refused before any provider call and the semantic lane did not run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `semantic-query-shortened`           | the query has 500 characters or more, or exceeds the embedding input window, so the semantic lane searched for its last question, or for its last sentence or its end when it asks none, while the keyword lane used all of it; `detail.queryChars` and `detail.embeddedChars` are the two lengths                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `semantic-query-truncated`           | the text to embed was longer than the effective embedding input window, so the semantic lane searched only the end of it; `detail.windowTokens` is the window                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `semantic-query-empty-fit`           | the instruction prefix alone fills the effective embedding input window, so no part of the query was left to embed and the semantic lane did not run; `detail.windowTokens` is the window                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `semantic-provider-unavailable`      | the embedding provider could not answer; `detail.category` carries the error category                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `semantic-empty-query-vector`        | the provider answered with an empty query vector                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `semantic-structured-lanes-skipped`  | a structured semantic lane was requested while semantic search is off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `semantic-embedding-abi-drift`       | the index carries embeddings written by another build; `detail.fields` counts the contradicted ABI fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `hybrid-degraded`                    | hybrid recall was asked for and the semantic lane did not run, so this answer is keyword-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `hybrid-deadline-exceeded`           | the composite hybrid path (embed, semantic top-k, rerank, second pass) outlived `search_hybrid_deadline_ms`, so the phases past the budget were cut; `detail.budgetMs` is the deadline, `detail.elapsedMs` the moment it fired                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `person-derived-ambiguity`           | a person form in the query reached several people only through derivation (an initial, a word order or an operator nickname), so nothing was expanded for it rather than guess one person; `detail` maps that form to the competing person ids, dot-joined                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `rank-cap-truncated-pool`            | the rank cap truncated the candidate pool; `detail.cap` is the cap that bit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `rerank-provider-unavailable`        | the configured cross-encoder reranker (remote endpoint or local model) could not answer, so the answer keeps the heuristic order; `detail.category` is one of `auth`, `quota`, `gone`, `rejected`, `transient`, `timeout`, `network`, `malformed`, `unclassified`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `rerank-model-sunset`                | the configured rerank model's announced decommission date has passed, so no rerank request was sent and the answer keeps the heuristic order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `relevance-floor-dropped-rows`       | the relevance floor dropped ranked rows; `detail.dropped` counts them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `source-session-capped-rows`         | the per-source-session pool cap (`search_pool_max_per_session`, since v1.83.0) dropped ranked rows whose source import session already held its share of the pool; when that left the window under-filled, the pool was re-widened once before this answer was cut; `detail.dropped` counts them against `detail.cap`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `scope-filters-dropped-rows`         | visibility, ownership, or session / project scope dropped ranked rows; `detail.dropped` against `detail.before`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `cross-vault-origin-failed`          | a cross-vault origin could not be searched; `detail.origin` is the origin label                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `cross-vault-chain-stopped`          | an origin answered confidently and the remaining origins were deliberately not searched; `detail.skipped` counts them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Members are not invented for conditions nothing reports, so every code
above has a producer on the search path today. `hybrid-degraded` is the
umbrella over the five `semantic-*` codes: they say why the lane did not
run, it says what the caller received.

The two `rerank-*` codes report the optional cross-encoder rerank (since
v1.66.0). Neither turns a search into an error: the answer keeps the
heuristic order, and the existing `rerank_degraded:` warning stays the
human signal for a failed endpoint. `detail.category` on
`rerank-provider-unavailable` is computed from the typed failure, never
from the provider's message:

| Category       | The failure it names                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`         | the endpoint answered 401 or 403                                                                                                          |
| `quota`        | the endpoint answered 402                                                                                                                 |
| `gone`         | the endpoint answered 404 or 410, the usual sign of a retired endpoint                                                                    |
| `rejected`     | the endpoint answered any other 4xx                                                                                                       |
| `transient`    | the endpoint answered 408, 429 or a 5xx. Some vendors also answer 429 for exhausted quota; the category is computed from the status alone |
| `timeout`      | the request outlived its timeout, including a 2xx body that stalled after the headers arrived                                             |
| `network`      | the request never reached a complete answer: refused connection, DNS, TLS, a redirect, or a body that broke while it was read             |
| `malformed`    | the endpoint answered, but the body was not JSON, carried the wrong number of scores, or an out-of-range or duplicate index               |
| `unclassified` | the rerank provider threw an error the cross-encoder did not type; it is named rather than folded into another category                   |

An answer carrying `rerank-provider-unavailable` is served but never
written to the query cache, so the next identical query asks the
endpoint again instead of replaying the failure. An answer carrying
`rerank-model-sunset` depends only on the build and the date, and is
cached as usual; the cache key carries the survey's review date, so a
build with a corrected survey does not replay the old answer. The sunset skip applies to the `openai-compat` kind
only: the `local` and `decision-model` kinds carry no model string to
look up.

The human transcript names the cause instead of printing a bare
no-results line. The first degradation wins, because the lanes push in
pipeline order and the earliest narrowing produced the ones after it:

```text
(no results: the sqlite-vec extension is not loaded, so the semantic lane could not run)
```

With nothing degraded, the corpus statement answers instead - and that is
a claim about this vault's index, not about your query. `state` is
`not_found`, `unknown`, or `did_not_happen`; an `unknown` state prints its
named reason in brackets (`index-absent`, `index-stale`,
`coverage-divergent`, `coverage-unavailable`, `index-instant-unusable`,
`embeddings-incomplete`):

```text
(no results: unknown [index-stale] - <the verdict's own reason>)
```

With neither a degradation nor a corpus statement, the line is exactly
what it always was. The English sentences belong to the transcript alone;
the machine surfaces carry codes.

### Private text and embeddings

An embedding provider on another machine is not sent private text. These
stay here and are found by their words, not by their meaning:

- pages marked `visibility: private`, or with an `access`,
  `confidentiality` or `sensitivity` mark that says `private`, `secret` or
  `confidential`;
- pages whose visibility cannot be told: an unreadable file, a quoted or
  unusually written key, a nested or unfinished value, `private` among
  other words in one value (`visibility: private, team` without brackets),
  a mark in a frontmatter block that stands after a title, a comment or
  another block, or in a file whose conflict markers stand around all of it.
  `o2b brain doctor` names these pages (`visibility-unclear`);
- a page that repeats another one, while that page is private, its
  visibility cannot be told, or it has a `<private>` region: a tension, a
  pledge, a distillation, the summary of an ingested source;
- the logs, the compiled digests, the lists the product writes over the vault
  (the page index, the bridge and hallway proposals, the clusters, the
  forecasts, the triggers, the reports of the nightly pass) and the records of
  the brain store;
- the text inside `<private>...</private>` on a page that is otherwise sent.

Other `visibility:` words, such as `team`, and an `owner:` do not make a
page private, here as elsewhere. A tag or an alias that happens to be one of
these words does not either.

The same rule decides what a reranker and a [decision
model](decision-models.md#privacy-what-leaves-the-machine) on another machine
are sent.

What this rule cannot do:

- It recognises a mark by the form of the frontmatter. A mark in a form that
  no frontmatter has is plain text of the page. `o2b search status` counts
  the pages that stay out; write `visibility: private` in a frontmatter block
  at the top of the file to be sure of a page.
- It holds back a page you meant to be open when its mark is written in an
  unusual way. Such a page is closed to a remote reader as well, who gets the
  answer a missing page gives; on this machine you read it as before. Write the
  mark plainly, for example `visibility: team`, or take it out to open the page.
- It does not know text that was copied by hand, or that an agent wrote in
  its own words into another page. Mark that page as well.
- A distillation or a summary whose source is an address, a file outside the
  vault or a deleted page is judged by its own mark.
- What an `@o2b` marker says has the visibility of its note, and is private
  inside a `<private>` region: the signal, the fact and the skill draft are
  written that way, and the rules and skills made of them keep it. This holds
  from the release that brought it. Signals, rules and skills written before
  are not changed; mark the ones that came from a private note.
- A request that is repeated after an error of the provider carries the text
  that was judged before the first attempt.

The address in `embedding_base_url` decides what another machine is. Only
`localhost`, `127.0.0.1` and `::1` are this machine; an address of the
local network or a tailnet is not. A loopback address counts as another
machine while a proxy variable (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`)
is set and `NO_PROXY` or `no_proxy` does not name that host or `*`; when
both are set, both have to. A redirect is never followed. With a provider on
this machine, the offline `local` one included, every page is embedded as
before.

A page that becomes private keeps the vector it has: it lies in the index
on this machine, and search shows the page only to a reader who may see
it. No new text of it is sent, so after an edit or a rebuild the page is
found by words. A page that becomes public is embedded by the next run
that computes embeddings. Text that an earlier release sent cannot be
called back; ask the provider about deletion.

`o2b search index`, `status`, `check`, `vector-backfill` and `o2b brain
doctor` say how many pages stay out and why, as a count without names, and
do not count them as missing. `--json` carries the count as
`embeddings_withheld` (index), `embedding_withheld` (status) or `withheld`
(check, backfill). A caller on another machine is told neither this count nor
the totals of chunks and vectors it could be worked out from. A page that was
edited after the last index run is not sent by a backfill: it waits for `o2b
search index --embeddings`, and the backfill counts it as
`changed_since_index`.

In a hybrid search a page that stays out is ranked by its words in place
of the missing vector, and its `reasons` say `semantic_stand_in`.

### Embedding settings

Embedding providers (since v0.36.0): `embedding_provider` accepts the
built-in `openai-compat`, the offline `local` feature-hashing embedder
(no cloud, no key, no model download; `embedding_dimension` default 256),
`disabled`, or any name registered via `o2b search provider add`.
`embedding_cost_gate_usd` (default 0 = off) refuses an embedding run whose
estimated spend exceeds it unless `--force-cost`. Since v1.72.0 a blank
(whitespace-only) value of the gate or of its env twin
`OPEN_SECOND_BRAIN_EMBEDDING_COST_GATE` fails config resolution with
`INVALID_INPUT` instead of reading as a gate of 0, and a blank
`search_rerank_min_score` is refused the same way.

Embedding prices (since v1.72.0). Every estimate names where its price
came from: `builtin` (the frozen price table, and the local embedder,
which is free), `operator` (declared by you) or `unknown`. Declare a price
for a model the table does not list, or correct a table price, with the
operator price pair:

```yaml
embedding_price_model: nomic-embed-text:latest
embedding_price_usd_per_mtok: 0.02
```

The env twins are `OPEN_SECOND_BRAIN_EMBEDDING_PRICE_MODEL` and
`OPEN_SECOND_BRAIN_EMBEDDING_PRICE_USD_PER_MTOK`, and they win over the
config keys as a pair: when either env twin is set, both halves come from
env and the config pair is ignored, so an env model never pairs with a
config rate. Set both keys or neither (a blank value counts as unset);
the rate is USD per million tokens, a plain non-negative decimal number
no larger than 1000000, and `0` declares the model free. A half pair, a
negative rate, a non-decimal rate (`0x10`, `1e3`, `Infinity`) or a rate
above 1000000 fails config resolution with `INVALID_INPUT` naming the key
or env variable that supplied it. The pair binds the price to one model
name (compared case-insensitively), so switching models never re-targets
it silently: `o2b search check` flags a declaration that names a model
other than the active one. A price is not part of the embedding identity,
so declaring or editing it never triggers a reindex. A loopback
`embedding_base_url` is not assumed to be free; declare `0` for a local
server that costs nothing.

An unknown price is reported as unknown, never as $0: the maintenance
banner, the backfill dry run and `search status` print `price unknown`,
the JSON estimates are `null`, and spend receipts carry `price_source`.
A fully embedded index has nothing pending to pay for, so `search status`
then prints no `refresh_cost_est` line and its JSON estimate is `0`.
Under a positive `embedding_cost_gate_usd`, an embedding run on a model
with no known price and pending chunks is refused with
`EMBEDDING_COST_UNPRICED`, because an unknown price cannot be checked
against a cap. The message names the model, both price keys and
`--force-cost`; the provider is never contacted. `--force-cost` passes the
refusal, and the receipt then records `forced: true`, `price_source:
unknown` and a null estimate. With the gate at 0 (the default) nothing is
refused.

Query embeds (since v1.73.0). Every paid query embed passes one gate: the
search lane (reached by `o2b search`, `brain_search`,
`brain_recall_feedback`, `brain_file_context`, `brain_eval`,
`brain_benchmark`, `brain_tune` and the recall-inject and gap-promote
hooks) and the `brain_context_pack` semantic belief order. Under a
positive `embedding_cost_gate_usd`, a caller that is not local is refused
the query embed of a model with no known price before any provider is
called. A search that asked for the semantic lane by name fails with
`EMBEDDING_COST_UNPRICED`; a hybrid search falls back to keyword-only,
says so in a warning and records `semantic-cost-unpriced` in its trail.
The message names the model and the price pair that clears the refusal,
and says only that the gate is positive, never its amount. The CLI runs
at local reach, so `o2b search` is not gated, as before. The hooks run at
remote reach: under a positive gate on an unpriced model they recall by
keyword only and name the code on their local audit line
(`retrieval_degraded`). Declare the price (`0` for a free self-hosted
model) to bring the semantic lane back.

The same gate chooses what of a long query is embedded. A query of 500
characters or more, or one longer than the model's input window, is
embedded by its last question; without a question by its last sentence,
without either by its end. A question or a sentence counts from two words
on. A line break ends a sentence, unless the next line begins in lower
case. The keyword lane still uses the whole query, and a query that is
one single sentence is shortened by the window only. When a query was
shortened, a warning says so, and the trail
records `semantic-query-shortened` with `detail.queryChars` and
`detail.embeddedChars`. A passage declared in a `vec:` or `hyde:` lane is
shortened by the window only.

The gate then fits this part to the model's input window before it is
sent. The effective window is `embedding_input_window_tokens` when set,
then the window the curated model table declares, then unknown; an
unknown window cuts nothing. The end of the part is kept. The cut counts the instruction prefix the
provider sends, is made at a code-point boundary under the conservative
token estimate, and is disclosed: a warning names the window and how much
of the query was embedded, and the trail records
`semantic-query-truncated` with `detail.windowTokens`. When the
instruction prefix alone fills the window nothing is embedded: an explicit
semantic search and the semantic belief order refuse with `INVALID_INPUT`,
and a hybrid search falls back to keyword-only with the trail code
`semantic-query-empty-fit`, which, unlike a cut, always means the
semantic lane did not run.
An answer refused by the gate is never cached, so declaring a price takes
effect on the next search. An answer cut to the window is cached under a
key that carries the effective window and the query prefix, so a repeated
long query is not embedded again, and a declared or changed window takes
effect on the next search.
`brain_context_pack` discloses `query_tokens` for the text actually sent,
instruction prefix included, and its omitted reach now resolves to remote
like every other reader.

`embedding_input_window_tokens`
(`OPEN_SECOND_BRAIN_EMBEDDING_INPUT_WINDOW_TOKENS`, since v1.73.0)
declares the input window, in the model's own tokens, of a model the
curated table does not list, or overrides the table's value. It is an
integer of at least 1; a blank value is refused rather than read as
unset. The chunk-window census of an index run and of `o2b search status`
reads the same window, so a declared window enables it for an uncurated
model. The
offline `local` embedder has no input window, so the key is refused with
`INVALID_INPUT` when `embedding_provider` is `local`.

`o2b search status --json` carries `held_chunks` - `{ total, items }`, each
item `{ path, chunk_index, estimated_tokens, window_tokens, reason }`, the
list position-ordered and capped at 20 with `total` naming the whole - only
while the index holds chunks under the ACTIVE embedding configuration; it is
absent when nothing is held, and records whose (model, window, signature)
key a config change released are not reported.

`embedding_extra_body` (`OPEN_SECOND_BRAIN_EMBEDDING_EXTRA_BODY`, since
v1.73.0) sends operator-declared fields with every embedding request to an
OpenAI-compatible endpoint, for a serving stack that needs a field the
provider does not send (a `dimensions` value, a truncation switch). The
value is one JSON object in one key, because the flat config format
cannot hold a nested map:

```yaml
embedding_extra_body: '{"dimensions": 512}'
embedding_dimension: 512
```

The owned request fields `model`, `input` and `encoding_format` may not
be set, in any spelling (case, `_` and `-`, fullwidth and zero-width
variants are folded before the comparison), and are refused by name with
`INVALID_INPUT`. A blank value, invalid JSON or a JSON value that is not
an object is refused the same way, naming the env variable or the key
that supplied it. Only `openai-compat` sends the body, so the key is
refused for any other provider; `disabled` sends nothing and is exempt. A
`dimensions` field changes the width the provider answers with, so it
requires `embedding_dimension` and must agree with it. The checks run on
the resolved config, so a programmatic override meets them too. The extra
body is not part of the embedding identity: declaring or editing it never
triggers a reindex. Some fields shape the vectors the provider returns
(a provider `task`, `input_type`, `normalize` or `truncate` switch); after
changing such a field, rebuild the vectors with
`o2b search reindex --embeddings` so new query vectors stay in the space
of the stored passages. Nothing triggers that rebuild on its own, and
`o2b search index --force` is not enough: an unchanged chunk keeps its
stored vector.

Vector carry-over (since v1.72.0). When a note is edited, a chunk whose
content did not change keeps its stored vector, provided the vector was
written by the model and dimension the index records. Only changed chunks
are re-embedded and paid for. A paragraph moved within the note is
carried too; a paragraph moved into another note is re-embedded.
`embedding_batch_tokens` (`OPEN_SECOND_BRAIN_EMBEDDING_BATCH_TOKENS`, since
v1.43.0) adds a per-request token budget beside `embedding_batch_size`: a
batch closes on whichever cap fills first, so a run of long chunks cannot
assemble a request past a provider's per-request token ceiling. The estimate
is the same one the cost gate uses, applied to the text as it will be sent
(instruction prefix included). With the key unset the field is absent and
batching is byte-identical to the fixed `embedding_batch_size` stride; a
single text whose own estimate exceeds the budget is sent alone rather than
dropped or split.
`embedding_concurrency` (`OPEN_SECOND_BRAIN_EMBEDDING_CONCURRENCY`, default 4)
bounds embedding requests in flight for one embedding identity - provider,
model and configured dimension - against one resolved endpoint, across the
whole process rather than one call. Two models configured against the same
host are two identities and therefore two budgets, so that host sees up to
`embedding_concurrency x identities` at once: size the knob against the
budget the provider actually meters. Two configurations that ask for
different values on the same identity and endpoint are refused by name
rather than reconciled to one of them.
`search_fusion_mode`
(default `linear`) may be set to `rrf` to fuse the keyword and semantic
lanes by reciprocal rank (`search_rrf_k`, default 60); `linear` keeps
ranking bit-identical.

FTS tokenizer (since v1.34.0): `search_fts_diacritics` (default `2`; also
`0`/`1`) sets the `unicode61 remove_diacritics` rule, and
`search_fts_stemmer` (default `none`; also `porter`) layers Porter
stemming over it. Unset keys keep the historical
`unicode61 remove_diacritics 2` clause byte-identically. An out-of-range
value is rejected loudly; the trigram prefilter's handling of ideographs and syllabic scripts is unaffected.
Changing either key only takes effect after `o2b search reindex` — there
is no implicit reindex.

Typed relations participate in ranking (relation polarity): a page whose
frontmatter declares `superseded_by:` is demoted when it matches and its
successor is boosted or pulled in, `contradicts:` surfaces warning-style
`why_retrieved` reasons on both endpoints without endorsement, and
`related` / `extends` / `depends_on` / `refines` grant a small bounded boost
between co-retrieved pages. Vaults without typed relations rank identically;
`search_relation_polarity_enabled: false` (or
`OPEN_SECOND_BRAIN_SEARCH_RELATION_POLARITY=false`) is the kill switch. Learned
recall weights are opt-in via `search_learned_weights_enabled: true` (or
`OPEN_SECOND_BRAIN_SEARCH_LEARNED_WEIGHTS=true`); multipliers stay within
[0.8, 1.2] and affected results carry a `learned_weights:` reason.

Structured recall query documents are line-oriented. `intent:` accepts
`neutral`, `exact`, `entity`, or `broad`; `lex:` accepts bare or quoted terms
and `-excluded` tokens; `vec:` and `hyde:` provide semantic text lanes when the
semantic layer is configured. Example:

```text
intent: entity
lex: "project alpha" -archived
vec: active implementation context
hyde: a note that explains the current project alpha decision
```

The fused ranking is sharpened by a recall-quality suite (v0.13.0), each
layer config-tunable and bounded:

| Config key                     | Env var                                          | Default | Effect                                                                                                                                        |
| ------------------------------ | ------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_mmr_lambda`            | `OPEN_SECOND_BRAIN_SEARCH_MMR_LAMBDA`            | `0.7`   | MMR relevance-vs-diversity tradeoff; `1` disables diversification                                                                             |
| `search_max_hops`              | `OPEN_SECOND_BRAIN_SEARCH_MAX_HOPS`              | `1`     | Link-graph traversal depth during recall; `0` disables                                                                                        |
| `search_hop_decay`             | `OPEN_SECOND_BRAIN_SEARCH_HOP_DECAY`             | `0.5`   | Per-hop score multiplier for traversal-surfaced docs                                                                                          |
| `search_max_expansion_per_hit` | `OPEN_SECOND_BRAIN_SEARCH_MAX_EXPANSION_PER_HIT` | `3`     | Cap on outbound links followed per node                                                                                                       |
| `search_pool_max_per_session`  | `OPEN_SECOND_BRAIN_SEARCH_POOL_MAX_PER_SESSION`  | `0`     | Cap on candidate-pool rows per source import session (else per note path); `0` off; a value at or above the query's pool width behaves as off |

Recall and ranking quality (v0.20.0), each tunable and bounded:

| Config key                  | Env var                                      | Default | Effect                                                                                                                                      |
| --------------------------- | -------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_recency_shape`      | `OPEN_SECOND_BRAIN_SEARCH_RECENCY_SHAPE`     | `0.8`   | Weibull recency curve shape (k)                                                                                                             |
| `search_recency_scale`      | `OPEN_SECOND_BRAIN_SEARCH_RECENCY_SCALE`     | `30`    | Weibull characteristic lifetime in days                                                                                                     |
| `search_recency_amplitude`  | `OPEN_SECOND_BRAIN_SEARCH_RECENCY_AMPLITUDE` | `0.05`  | Max recency boost at age 0; `0` disables the recency layer                                                                                  |
| `search_intent_enabled`     | `OPEN_SECOND_BRAIN_SEARCH_INTENT_ENABLED`    | `true`  | Re-weight ranking by structural query intent; `false` is neutral                                                                            |
| `search_synonym_enabled`    | `OPEN_SECOND_BRAIN_SEARCH_SYNONYM_ENABLED`   | `false` | Opt-in co-occurrence query expansion (language-agnostic)                                                                                    |
| `search_synonym_max_terms`  | `OPEN_SECOND_BRAIN_SEARCH_SYNONYM_MAX_TERMS` | `3`     | Cap on expansion terms OR'd onto the query                                                                                                  |
| `search_cache_enabled`      | `OPEN_SECOND_BRAIN_SEARCH_CACHE_ENABLED`     | `false` | Opt-in persistent query cache, gated by corpus generation                                                                                   |
| `search_cache_ttl_seconds`  | `OPEN_SECOND_BRAIN_SEARCH_CACHE_TTL`         | `300`   | Cache row time-to-live in seconds                                                                                                           |
| `search_chain_stop_enabled` | `OPEN_SECOND_BRAIN_SEARCH_CHAIN_STOP`        | `false` | Opt-in cross-vault early termination once an origin answers confidently                                                                     |
| `search_chain_stop_score`   | `OPEN_SECOND_BRAIN_SEARCH_CHAIN_STOP_SCORE`  | `0.8`   | Match-quality `[0,1]` threshold that triggers the chain-stop: the share of the query's IDF mass an origin covered, not its top result score |

`brain_context_pack` also accepts `max_chars_per_memory` and
`max_total_chars` (code-point caps). Pass `--lanes` to keep the legacy flat
items while also returning `directives`, `constraints`, and `consider` lanes
derived from polarity cues and page tier. Surfaced item bodies are guarded by
deterministic prompt-injection checks; filtered items return a placeholder and
`safety.reasons` rather than hostile note text. The read-only
`brain_pre_compress_pack` MCP tool returns a budgeted
top-preferences-plus-`active.md` addendum for a host runtime to inject
before a context-compression event, with the same safety report shape.

Entity-boosted retrieval and header-anchored chunking populate on the
next reindex and need no configuration. Every result carries a
`why_retrieved` list naming the scoring layers that ranked it.

Since v1.64.0 the index persists each document's resolved event-time
window (`event_time_min` / `event_time_max`, schema v13 - frontmatter
validity window, else the event anchor; one NULL side is a declared open
window) through the one shared rung order the query side also judges by,
so index time and query time cannot drift, and the store answers a
window census (declared, intersecting, and the rows still judged by
storage mtime) as one SQL aggregate over those bounds. The
migration is additive: existing rows keep NULLs - and a NULL window is
judged by storage mtime at query time exactly as before - until their
next content change or a `o2b search reindex` refreshes them. A
`pinned: true` page earns a bounded ranking boost (capped at 0.05,
reported as a `pinned` reason and breakdown entry; never an override of
the keyword lead). Only the candidates' pinned rows are read, and an
unpinned result carries no `pinned` breakdown key. `o2b search status`
reports the persisted windows on its `event_time` line.

Two opt-in ranking guards and one deadline join the suite:

| Config key                     | Env var                                          | Default | Effect                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_relational_rerank_pin` | `OPEN_SECOND_BRAIN_SEARCH_RELATIONAL_RERANK_PIN` | `false` | Rerank may promote a relational-origin candidate but never sink it below its pre-rerank order (the relevance floor is untouched)                                                                                                                                                                                                                                                             |
| `search_metadata_boost_gate`   | `OPEN_SECOND_BRAIN_SEARCH_METADATA_BOOST_GATE`   | `false` | A query whose keyword lane returned no hits contributes zero from every additive metadata/structural boost layer                                                                                                                                                                                                                                                                             |
| `search_hybrid_deadline_ms`    | `OPEN_SECOND_BRAIN_SEARCH_HYBRID_DEADLINE`       | `15000` | Wall-clock budget over the whole composite hybrid path (embed, semantic top-k, rerank, second pass); on expiry the abandoned embed and rerank requests are aborted, the search completes with what it has (keyword-only, or the pre-rerank order with exclusions, trust gate and the other post-rank phases still applied), reports `hybridDeadlineExceeded` and is not cached; `0` disables |
| `search_freshen_interval_s`    | `OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S`    | `60`    | Freshen on read (since v1.76.0): a search or a session start that finds the index older than this many seconds starts one background incremental `o2b search index` at low CPU and I/O priority, and answers from the index it has; `0` turns it off. See "Freshen on read" below                                                                                                            |
| `search_freshen_embeddings`    | `OPEN_SECOND_BRAIN_SEARCH_FRESHEN_EMBEDDINGS`    | `false` | Let that background run compute embeddings too (it costs money); off, it indexes keyword-only and leaves vectors to an explicit `--embeddings` run                                                                                                                                                                                                                                           |

Both guards are off by default and leave every score byte-identical;
the deadline is on by default because its lane budgets already summed
to more, and it bounds exactly the phases with no budget of their own.

### Freshen on read (since v1.76.0)

Nothing schedules index runs: no daemon, no OS timer, no Hermes job. A
search (every reading MCP tool, the recall-inject hook, `o2b search
query`) and a session start (`ensureVaultCurrent`) read the index's
`last_indexed_at`; when it is older than `search_freshen_interval_s`
(default 60 s, `0` turns it off), the reader answers from the index it
has and starts one detached `o2b search index --freshen <token>`, so the
next read sees the current vault. Only agent activity triggers it.

- **One run at a time.** The reader takes an exclusive claim,
  `<index dir>/freshen.claim`, and skips when another run holds it, an
  indexer holds the writer lock, or the index directory refuses the claim
  (a read-only mount, no permission). A claim older than ten minutes belongs
  to a run that died and is taken over by exactly one reader, under an
  exclusive takeover lock. A run that still meets another writer ends as
  a skip, not a failure.
- **Out of the way.** The child lowers its CPU priority and runs under
  `ionice -c3` on Linux or `taskpolicy -b` on macOS when the tool exists.
  It indexes keyword-only unless `search_freshen_embeddings` is on.
- **Cheap when nothing changed.** A run that added, updated and deleted
  no document skips link and alias resolution and writes almost nothing.
  A changed document rewrites only the chunks that changed, so a daily
  log that grows all day costs its appended tail per run.
- **Failures back off.** A failed run records its error in
  `<index dir>/freshen-state.json` and the next run waits 1 minute,
  doubling to an hour. `o2b search status` shows the last outcome and
  the backoff; `o2b doctor` warns with `freshen-failing` after three
  failures in a row. Runs that changed something or failed append one
  row to the `index_freshen` metrics surface.
- **Staleness is named.** A search over an index more than ten minutes
  old carries the trail code `index-stale` with `detail.ageSeconds`.
  The code names the age only; whether a background run started is not
  part of it (see the cases above where freshen on read starts none).
  The code is added when the answer is served, also on a query-cache
  hit, and is never stored in the cache.
- **Never a foreign vault.** Cross-vault and recall-source reads open
  other indexes read-only and never start a run there.

`o2b search watch` stays available for a foreground watcher, and the
cron recipes of `o2b search reindex --cron-template` and the maintenance
lane are still printed, but keyword freshness no longer needs them; a
scheduled run remains the way to compute embeddings periodically.

### Kind and property pushdown (since v1.80.0)

```text
o2b search query --kind page|section   narrow results to the page head (frontmatter plus the content before the first heading) or the heading sections under it
```

The v14 store migration adds a virtual `chunks.chunk_kind` column (`page`
for chunk index 0, else `section`) with taxonomy indexes, a bounded
`document_attributes` side table backfilled from each document's first
chunk, and sargable path-prefix predicates (`path >= prefix AND path <
prefix || U+FFFF`, with the caller prefix canonicalized, so a Windows
backslash prefix now matches the same rows the POSIX spelling does). A
`kind` filter pushes into the SQL of both lanes: the keyword lane filters
before `ORDER BY`/`LIMIT`, the semantic lane filters inside its overfetch
window. It is exposed as the MCP `brain_search`/`brain_query` `kind`
argument and the CLI `--kind`.

Promoted frontmatter keys push where the push is faithful to the live
filter's verdict. `type` pushes the scalar declared values as the one
normalized token the `page_type` column stores, `pinned` pushes only for
the value `true` (the column folds absent and not-pinned together, so any
other spelling judges the live frontmatter), and `visibility` pushes its
normalized tokens against the `visibility` column. `tags` stays a post-rank
live-file filter - the index's tag corpus is the inline tag links, which
cannot answer for the frontmatter array the live filter judges - and the
same holds for every non-scalar shape, such as a `type` the parser kept as
an array. The attributes side table deliberately does not carry the
promoted keys, so no key gains a second source of truth.

Other property keys narrow candidates instead of replacing the filter. A
filter on an unpromoted key runs a narrowing predicate against the bounded
`document_attributes` snapshot: a document whose stored rows prove the
mismatch drops out of the candidate pool in SQL, so a filtered query
hydrates and reranks fewer candidates, while a document the table cannot
speak for - no stored rows for that key, which is the standing answer past
the 64-key and 16-value bounds - stays in the pool and the post-rank
live-file filter judges it as before. The narrowing never decides the
answer: results stay identical to the post-rank-only filter, over a
smaller pool.

**The divergence this buys, stated plainly:** a pushed filter answers AS
INDEXED, not as the file on disk this instant. That is the same
relationship to the live vault every other indexed facet has - the content
itself is the indexed snapshot - but it is new for filters, so it is
documented rather than implied: a page whose frontmatter changed after the
last index run is judged by its indexed frontmatter until the next run
indexes it, while an unpromoted key judges the live file, and the narrowing
snapshot is arbitrated by that same live filter. A mixed filter map
straddles the tiers by design. Absent filters compile byte-identical SQL to
before this wave.

### Iterative recall (since v1.82.0)

The single self-correcting second pass generalizes into a bounded loop.
`search_iterative_recall_enabled` (`OPEN_SECOND_BRAIN_SEARCH_ITERATIVE`,
default off) lets gap-driven rounds run past it: each round re-measures
pool coverage, emits follow-up sub-queries from the uncovered rare-term
groups, merges what they recover into the same ranked pool, and stops on
coverage completeness, a round that recovers nothing, the marginal-value
stop the retrieval advisor already used, the round cap
(`search_iterative_recall_max_rounds` /
`OPEN_SECOND_BRAIN_SEARCH_ITERATIVE_MAX_ROUNDS`, default 2, clamped to 8)
or the composite deadline. With the knob off the outcome and the
query-cache keys are byte-identical; the cache suffix that separates
iterative rows exists only in the opt-in mode.

The deterministic coverage planner is the floor and needs no model. The
additive decider rounds ride the MCP `brain_search` tool as a plan/commit
round-trip, with no CLI mirror this wave: a call with `iterative: true`
whose measurable gaps survive the deterministic budget pauses with
`iterative.phase: "needs-llm-step"` - the decider envelope, the candidate
pool ids, the uncovered gaps and an opaque single-use round token - and
the caller re-invokes with `iterative_token` and `iterative_payload`
(`{evidence, subQueries}`), validated in full before any pull runs. A
replayed token refuses `token_used`, a mismatched one `token_mismatch`,
and a commit with the loop disabled is refused by name instead of reading
as a plain answer. The round-trip runs on the single-vault path only: any
iterative field beside `global: true` is refused at the argument layer.
Every loop that ran at least one round - a committed call, or a plain
final - answers with an `iterative` marker at `phase: "final"` carrying
the per-round records and the stop reason; a call the mode did nothing
for carries no marker at all.

### The graded surfacing key (since v1.82.0)

Recall admission has one shared calculator. The recall gate's
prompt-structural predicate stays the structural pre-tier with its named
short-circuits, and admission is graded from absolute match quality - the
IDF-weighted coverage a search outcome already reports - calibrated per
transport channel (`mcp`, `cli`, `hook`), each floor an exported module
constant at the hook's 0.35; the fused composite stays an ordering signal
and is never a threshold basis. `brain_recall_gate` and the recall-inject
hook's floor branches consume the same `{key, tier, admit, reason}`
decision, so a tier boundary answers with the same reason on every
channel, and the binary `{retrieve, reason}` projection survives
unchanged for existing callers. Gate telemetry under the existing
`recall_gate_telemetry` opt-in records the key, the tier and the channel
on measured decisions, and its summary counts by tier.

### The per-source-session pool cap (since v1.83.0)

One long imported session can otherwise fill the whole reranker-facing
candidate window with near-duplicate chunks, leaving the diversity
rerank nothing to spread across. The opt-in knob
`search_pool_max_per_session` (`OPEN_SECOND_BRAIN_SEARCH_POOL_MAX_PER_SESSION`,
default `0` - off) bounds how many rows one group may contribute to the
filtered candidate pool the caller's window is cut from: a row's group
is a non-empty `session_ref` frontmatter value on an imported signal
note, else a non-empty `session_id` on a handoff note, else - when the
note names neither - the row's own path, so all chunks of one note form
one group. The path fallback is what makes the common sources of
crowding capable at all: bench session notes (the LongMemEval and
LoCoMo converters write plain bodies) and multi-chunk single notes carry
no session frontmatter, and an unreadable file falls back to its path
for the same reason. Identity is read through the same frontmatter cache
the pool filters already use. Off (`0` or absent), results and
query-cache keys are byte-identical and no frontmatter reads are added;
with the knob on, the resolved value folds into the search fingerprint
so cached rows can never go stale. A per-query override
(`poolMaxPerSession`, alongside `mmrLambda`) rides the same plumbing and
is validated like the config key - a fractional, negative or non-finite
override is refused by name before the pipeline runs, and `0` forces the
cap off for that query - and a `--pin` on `brain bench memory` accepts
the knob by name (`{"recall":{"poolMaxPerSession":N}}`).

When the cap is active it runs after the caller's own filters (status,
property, degree, reach, visibility, ownership, session/project scope),
so only filter-passing rows consume a group's quota and the cap can
never surface a row those filters would withhold; and it widens the
candidate pool the way MMR and traversal already do, so the cap spreads
the window instead of merely truncating it sooner. A value at or above
the pool width the query resolves cannot drop a row and is treated as
off - the phase never runs - while the value still folds into the
fingerprint, so a change around that boundary can never serve a stale
cached row. When the cap's drops leave the window under-filled (and the
rank cap actually truncated the pool), one additional assemble pass runs
at a wider pool - wide enough to outrun the heaviest group the first
pass observed (`limit * (widestGroup + 1)`, beside the existing backfill
width) - so the window refills from the groups the cap did not exhaust
when the corpus holds the rows; a corpus that holds nothing outside the
heavy group still answers short, and the trail names the final pass's
numbers. Drops carry a `source-session-capped-rows` entry in the
retrieval trail's `degraded` list (see "The retrieval trail"), with
`detail.dropped` against `detail.cap`.

### The reserved visibility token (since v1.54.0)

```text
o2b search query --visibility <token>...   narrow results to pages declaring one of these visibility tokens
o2b search check                           reports how many indexed documents reserve themselves against remote
                                           reads, how many enumerated note-returning surfaces still do not consult
                                           the field, and how many documents hold no frontmatter the index measured
```

```text
o2b brain privacy-marker-restamp  [--apply] [--json] - stamp the reserved visibility token onto pages that declare their audience only through an informal privacy marker (access / confidentiality / sensitivity); dry-run default, additive, idempotent, never removes a token, never re-embeds
```

With `--apply`, a candidate whose frontmatter cannot be rewritten losslessly
is REFUSED, not stamped: a page whose frontmatter carries a line the
scanner drops, a comment line, an indented nested mapping, or a file that
cannot be re-read is reported in the verb's `skipped` list (JSON) and on
stderr with the reason, and its bytes stay untouched - `updated N of M`
never silently absorbs a refused page.

A vault page's `visibility:` frontmatter carries opaque, language-neutral
tokens, and ONE of them is reserved: a page declaring it is not readable
at `remote` reach. Reach is a transport fact rather than a caller
argument - stdio and every command in this CLI run at `local` reach,
because the operator is running this binary in their own shell against a
vault they can already open in an editor, while an HTTP bind is `local`
only on loopback. A CLI that withheld the operator's own reserved pages
from the operator would hide data from the only party entitled to it
while proving nothing to anyone.

The rule is enforced at three read roots - the ranked search pipeline,
the page walker, and the by-path and by-chunk-id read primitives - and an
architecture sweep fails the suite when a file under `src/mcp/`,
`src/cli/` or `src/openclaw/` reads a vault path directly without a
registered reason. `--visibility` keeps its existing meaning and can only
NARROW: it selects among the other tokens and cannot lift the reserved
one. The reserved token also dominates the other tokens on the same page:
a page tagged `visibility: [private, team]` is not returned for
`--visibility team` (before this fix, any one matching token lifted it).
A vault that never wrote the reserved token behaves exactly as it did
before.

What this boundary is, precisely: it is enforced against callers at
`remote` reach (a non-loopback HTTP bind). An agent on stdio or the CLI
runs at `local` reach, which is filesystem-equivalent access to the
vault, so the reserved token does not bind it beyond the `--visibility`
rule above. Whole-vault generated views (`o2b://preferences/active`,
`o2b://lessons`, `o2b://digest/latest`, `o2b://status`, and the brief and
digest views that render them) are not filtered by reach; `o2b search
check` counts them among the surfaces that do not consult the field.

Fail-closed, in both directions that matter. A page whose file cannot be
read - deleted, renamed, moved to a failing mount, or chmod'd between one
call and the next - is treated as declaring the reserved token at
`remote` reach, because an unreadable visibility claim is not the absence
of one; at `local` reach it is kept, since the operator is the party who
has to fix it. A withheld page is reported exactly as an absent one, and
no result count on a read surface states how many rows were withheld -
the only place the withheld population is named is the `o2b search check`
diagnostic above, which the operator ran deliberately at local reach.

Schema 12 adds `documents.visibility`, holding what the INDEX measured of
each page's frontmatter, and backfills it during the migration from the
frontmatter the index already stores - one table scan, no vault walk, no
reindex. The column reports; the live file decides. Three states are kept
distinct: the page's tokens, an empty list for a page that declares none,
and unmeasured for a document the index holds no frontmatter chunk for.
`o2b search check` reports the unmeasured population rather than counting
it as declaring nothing.

### A misspelled `visibility` key

A page with `visiblity: private` in its head is open to every reader, while
its author believes it closed. A key that is nearly `visibility` is
therefore refused when a note is created or updated, one by one or in a
batch, and in a write session. Nothing is written, and the answer names the
key and the word that was meant:

```text
frontmatter key "visiblity" restricts no reader: did you mean "visibility"?
```

- One edit away from `visibility` is always refused; two neighbouring letters
  that changed places count as one edit. Two edits away is refused when the
  key begins with `vis`, `viz` or `vsi`. `visible`, `viability` and
  `visibility_scope` are words of their own and are accepted.
- A key one edit away from `access`, `confidentiality` or `sensitivity` is
  refused only with a value that would close the page, such as `private`.
- A page head at the beginning of the body is asked in the same way, because
  such a head can close the page too.
- An update cannot set `visibility` either; the answer says to edit the note
  directly.

Pages that exist, and pages an import of a graph or a bundle writes, are not
refused. The page lint reports them as an error, `misspelled-visibility-key`,
so `o2b brain validate --paths <path>` exits 1.

### The content class (since v1.92.0)

```text
o2b brain bank-export --out <file>   [--include-prompt-derived]
o2b brain graph-export --out <file>  [--include-prompt-derived]
o2b brain okf-export --out <dir>     [--include-prompt-derived]
o2b brain export --format transcripts-jsonl --transcripts <file|dir>
                   --out <file>      [--include-prompt-derived]
```

Pages carry a `content_class:` frontmatter key that the server writes, the
same way the channel a record arrived on is written by the process that
received it and never named by the caller. The vocabulary is closed and
holds one member today: `prompt-derived`, stamped at creation on the write
paths that are definitionally material an agent produced from a prompt -
note writes that arrive over the MCP transport, the session import, and the
in-process report writers. A caller that sends the key has it dropped; an
operator-authored CLI write is never stamped.

Every shared export leaves class-marked pages out by default. The three
page-export verbs above split them out of the payload BEFORE it is
composed, so a marked page is absent from the export rather than redacted
inside it, and each omission is named on stderr with the page's path and
its class, so a smaller export is never a silent one. Passing
`--include-prompt-derived` carries the pages back in; the run says so on
stderr, because an operator who opted in deserves to see the opt-in
acknowledged where the copy is made. `o2b brain export` is the transcript
export, not a page export: it never drops vault pages, and its
`--include-prompt-derived` governs TRANSCRIPT CONVERSATIONS - a record
that carries the class is omitted and named by its `session_id`, the same
way the page verbs name paths (and only the `transcripts-jsonl` format
reads the flag; the other formats ignore it). The knowledge pack goes one
step earlier: a marked page is blocked by the selection step beside the
`visibility` and `owner` blocks and named in the pack's `blocked` list,
since a pack is a curated subset by design and offers no override.
The transcript format has a contract to export session material, so it
never applies the default quietly: a record that carries the class is
omitted and named, and a corpus the policy would empty is a refusal, never
an empty file.

Pages written before this shipped carry no `content_class` key, and
nothing rewrites them to add one - a stamp applied by a later pass would
describe the pass, not the writer. Absence of the mark is the documented
pre-stamp era: such a page is unmarked and keeps exporting exactly as it
did before this release. The vocabulary is closed on the write side and
forgiving on the read side: a hand-edited value this build does not know
reads as unmarked, because inventing an exclusion for it would let one
typo silently hide pages from every shared export.

## What leaves the machine unscanned (network egress)

Every export that writes a FILE - `brain export`, `brain explorer --export`,
`brain bank-export`, `brain graph-export`, `brain okf-export`,
`export-config`, `install --out` - runs the shared redactor over its bytes
before they land, and prints a notice on stderr when it removed something.
All of them but `install --out`, which writes a host's registration, also hide
[the words you declare](#words-you-declare-to-be-hidden).

**The widest of them is `brain export --format transcripts-jsonl`** (since
v1.50.0), and it is worth naming apart from the other six. The rest carry
vault artifacts an agent composed; this one carries whole recorded
conversations from whichever runtimes wrote them, which is where a key
pasted into a prompt actually lives. Three properties follow from that:

- its records are guarded **one at a time**, so a single oversized turn
  cannot push a machine's whole corpus past the redactor's scan window;
- it is the one call site that judges identifiers as FOREIGN. `session_id`
  and `turn_id` were named by the harness that wrote the transcript, so the
  guard's default narrowing - an argument about ids this vault constructs -
  does not cover them, and the full bare-token detector is used instead;
- a secret-shaped identifier refuses the whole export and **writes nothing**
  the operator can see, because the only file that exists at that point is
  an unnamed spool and it is deleted.

The registry entry is `brain-export` (renamed from
`brain-preference-export` when the third format joined), and it covers all
three of the verb's formats: the JSON and transcript forms are redacted as
TREES and serialised afterwards, llms-txt as text.

Five paths send vault-derived bytes to a NETWORK destination and are
**not** scanned. That is a stated exposure, not an oversight: redacting an
embedding input produces a vector for the placeholder rather than for the
text, so the chunk comes back unfindable while the index reports success.
The full decision record for each is `src/core/egress/registry.ts`, keyed
by the id below.

| id                               | verb                                     | what leaves                                                                                                                                                         | when it can happen                                                                                                                |
| -------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `search-embedding-openai-compat` | `o2b search index` / any reindex         | the BODY of every indexed chunk that may leave the machine ([private text stays](#private-text-and-embeddings)), plus any fields declared in `embedding_extra_body` | only once `search_embedding_endpoint` + an API key are configured; the endpoint is whichever host you name, including a local one |
| `search-embedding-zeroentropy`   | `o2b search index` (zeroentropy profile) | the same chunk bodies, private text left out the same way, to a second vendor's embed endpoint                                                                      | same gate, when that provider profile is selected                                                                                 |
| `search-rerank-cross-encoder`    | `o2b search --rerank`                    | the QUERY plus the top-of-pool candidate DOCUMENTS - vault text the embedding path may never have seen, chosen by relevance to what you just asked                  | only with a reranker endpoint configured                                                                                          |
| `brain-telegram-capture`         | `o2b brain telegram-run`                 | reply text POSTed to the Telegram Bot API; the `/catchup` reply is composed from vault content                                                                      | only while the runner verb is running; an install that never starts it never reaches this path                                    |
| `research-external-fetch`        | `o2b brain research`                     | an agent-composed search query (not a page body) to the configured research provider                                                                                | key-gated: with no key set every call is a typed `disabled` error                                                                 |

Semantic search, reranking, Telegram capture and research are all off
until you configure an endpoint, so a default install has no network
egress at all.

**Endpoint scheme.** The embedding (`embedding_base_url`) and reranker
(`search_rerank_base_url`) endpoints must be `https://`; plain `http://`
is accepted only for a loopback host (`localhost`, `127.0.0.1`, `::1`),
and none of the provider requests follows a redirect. A local server
on another machine - LM Studio on the Windows host seen from WSL, Ollama
on a LAN box, anything at a tailnet `100.x` address - has no certificate
to offer, so each endpoint has its own explicit opt-out:

```yaml
embedding_base_url: http://100.64.0.5:1234/v1
embedding_allow_insecure_http: true # OPEN_SECOND_BRAIN_EMBEDDING_ALLOW_INSECURE_HTTP
search_rerank_base_url: http://192.168.1.20:8080/v1
search_rerank_allow_insecure_http: true # OPEN_SECOND_BRAIN_SEARCH_RERANK_ALLOW_INSECURE_HTTP
```

Both default to `false`. An opt-out applies only to a base URL set in
the o2b config or environment, never to one supplied by a provider
profile registered with `o2b search provider add` (that registry lives
inside the vault, and a vault write must not be able to point an opt-out
at a new host). A process that uses one prints a warning on stderr once
per endpoint: chunk text, the query and the API key travel unencrypted,
so use it only on a network you trust. `tests/core/architecture/egress-census.test.ts` fails if a
sixth such path is added without a declaration, and fails if a declared
one is missing from this table.

One network path IS scanned: `decision-model-systemone`, the optional
decision model (`docs/decision-models.md`). It is off unless the operator
enables it in machine config and the named key variable is set. What leaves
is a masked, clipped state (for a rerank, the query plus the top candidate
passages as `P0..Pn`, never a page whose visibility is `private` or cannot be
resolved, nor a chunk that carries part of a `<private>` region) and the question texts; the whole body passes `redactForEgress`,
and a refused body is not sent. The same holds for
`decision-model-llm-emulation`, the optional uncalibrated route that sends
that state to an OpenAI-compatible chat model and only when the operator
names it (`docs/decision-models/providers.md`).

## Words you declare to be hidden

The built-in rules find what has the shape of a secret: a key, a token, a
password beside its name. They cannot know that a client's name or the name
of a server is confidential. You name such words yourself, on each machine:

```bash
o2b brain redaction add "acme*"
o2b brain redaction add "*.corp.example" --except "docs.corp.example"
o2b brain redaction check "The acme-billing job runs on db01.corp.example"
o2b brain redaction list
o2b brain redaction remove 2
```

`add` and `remove` are [the owner's commands](#the-owners-commands). `list`
and `check` are open to everyone, `check` shows a text as an export would show
it and which entry hid what, and no MCP tool reads or changes the list. Exit
codes: `0` done, `1` the list or the configuration cannot be used, the pattern
is there already or a limit of the list is reached, `2` a usage error or a
pattern or an exception that cannot be used.

**A pattern.** Letters and digits stand for themselves, in any case, and so do
`_`, `-`, `.`, `@`, `+`, `'` and `&` inside a word.

| Sign  | Meaning                                                                                                                            |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `#`   | one digit                                                                                                                          |
| `*`   | any run of letters, digits, `_` and `-`; at the beginning or the end of a word, or once between two pieces of it                   |
| space | white space between two words, or one `-`, `_` or `+`; `north wind` finds `north-wind`, and `NorthWind` needs a pattern of its own |

A match begins and ends where a word does, and `_` and `-` end a word too:
`acme` hides a part of `acme-billing` and nothing of `acmeish`. So each word of a
pattern begins with a letter, a digit or `#`, also behind a `*`: `acme` finds
`_acme` already, and `_acme`, `*-acme` and a `*` alone are refused. At the beginning
of a pattern a `*` ahead of `.`, `@`, `+`, `'` or `&` takes at least one character:
`*.corp.example` finds `www.corp.example`, and `corp.example` finds that name
wherever it stands. A `*` before or
behind another word leaves that word its place: `acme* corp` hides `acme-x-corp`
as a whole. Characters that
a link or a JSON text writes in another way are read first, so `acme` is found
in `Big%20Acme.md`. At least three letters or digits of a pattern stand for
themselves, or two when one of them is an ideograph, a sign that is a word of its
own. Such a sign needs no border, and no `*` stands in a word that holds one. In
other writings without spaces a word is found only where it stands alone; `check`
shows what is found. An exception may be shorter. A list holds at most 50 patterns with 16 exceptions each; a pattern or an
exception has at most 100 characters and four words, and all together have at
most 2000 characters. An exception takes back matches of its own pattern only:
no pattern and no exception makes the built-in rules hide less.

**Where the words are hidden.**

- In everything an export writes: `brain export`, `brain bank-export`,
  `brain board export`, `brain continuity export`, `brain explorer --export`,
  `brain graph-export`, `brain knowledge-pack export`, `brain okf-export` and
  `export-config`. Each spelling gets a number of its own for the whole
  command, `(redacted-1)`, `(redacted-2)`, in ids, paths, links and file names
  too, so a link still meets its page. `Acme` and `acme` are two spellings: a
  link written in other letters than its page gets another number. An encoded
  link gets the encoded form of its page's new name, `(redacted-1%29`. A field name
  that is one plain word stays, and a line on stderr says how many hold a
  declared word.
- In every call of a [decision model](decision-models.md), a model on this
  machine included.
- In what the brain stores beside your memory: the rows of the activity and
  session records, the details of the audit rows, parked tool results with
  their previews, stored payloads, and the last prompt kept beside the context
  prepared for a session. The words read `(redacted)` there. The
  names of pages, links, paths, ids, numbers and the names of agents, tools
  and projects stay, so that no row points at nothing, and so does a field that
  names a file, a source, a link or a time. A field such as `status` or `action`
  stays when it holds one word, and hides the word in a sentence. In a running
  text, a stored payload included, only the target of a link and the path of a
  note stay.

**Where they are not hidden.**

- Your memory itself is not changed: notes, rules, signals, the handoff note,
  the pinned context and the archive of sources keep the words, and so does a
  memory a host hands over, which a rule is made from, and the context prepared
  for a session, which quotes your memory. Tools answer with them, on
  this machine and over HTTP.
- An event of a session waits with its words, for a moment as a rule, in [an
  outbox](how-it-works.md#how-an-event-survives) only you can read, because a rule
  is made from it. One older than 14 days is deleted by a later capture of a
  session on the machine. The rows made from it hide them.
- A dream session gives your agent the texts it works on as they are, and an agent
  with a hosted model sends them to its provider.
- An embedding endpoint, a reranker, Telegram and a research provider get the
  same text as before; see [the table
  above](#what-leaves-the-machine-unscanned-network-egress).
- The name you give a knowledge pack with `--name` stays as you typed it, and
  an error message may repeat what was typed.
- The sealed bundle of `o2b brain secret export` keeps the names of its
  entries and the commands each may be used for, because an import needs them.
- The file `o2b install --out` writes is a setup of this machine and stays as it
  is.
- Words the program itself writes stay in two exports: the time of `brain board
  export` with the column, kind and state of an item and why it is listed, and the
  id, kind, time, speaker, mode of search and duration of a record in `brain
  continuity export`.
- A bundle written with `--force` over an earlier one leaves the files it does not
  write, with the text they had. `okf-export` and `knowledge-pack export` name them
  on stderr each time, and a pack with such a file fails its integrity check.
  Delete them before you share the folder, or export to an empty one.
- What was stored before you added a pattern stays as it is. An export hides
  the words in it.

**An export made with a list is no backup.** The hidden words cannot be
brought back from it. Copy the brain itself to back it up.

**Where the list is kept.** It is the key `secret_patterns` of the machine
configuration, a JSON list, and its value is hidden wherever the configuration
is printed. No variable, no brain setting and no file of the vault holds it, so
a synced vault or a project folder cannot change it, and another machine needs
its own list. `--config` and `OPEN_SECOND_BRAIN_CONFIG` reach another
configuration file, which has a list of its own. An agent with a shell can edit
that file.

**A damaged entry stops nothing.** An entry that was edited by hand and cannot
be used is skipped, an export says on stderr how many there are, and
`o2b brain redaction list` says what is wrong with each. `o2b brain doctor`
warns with `redaction-pattern-unusable` and the numbers of the entries. An entry
behind the limits of a list is not used either, and both name it. When the value
is no list at all, no declared word is hidden, the doctor and each export say so,
and `add` and `remove` refuse to overwrite it: write it as a JSON list on one line
of the file, or delete the key with its value. What stands on the lines
below the key, up to the next key, counts as its value: a list of JSON over
several lines is read, one of items that begin with `-` is no list of JSON and is
named like any other. A line with a colon that is no item, bracket or field of an
entry is a key of its own, an address such as `https://acme.example` too, so look
at `o2b brain redaction list` after you edited the file by hand. The next command
that writes the configuration puts the lines of the list on one and keeps their
words. An empty value with nothing below it is an empty list.

## Decision model (optional)

```text
o2b decision-model check      Config state: enabled, the provider chain in order
                              (decision_model_providers), each entry's base URL, pinned model,
                              the key variable's NAME and whether it is set (never the value),
                              per-use modes, vault opt-out, cost gate and today's spend,
                              processor terms, adapter and calibration, threshold tuning state
                              (with one warning per use whose enforce runs as shadow, naming
                              the model and the tuning command), choice option limit, licence
                              note for open weights with a commercial-use restriction.
                              --ping sends one request per configured provider over a
                              synthetic state (no vault content) and records each (use ping,
                              counted toward the cost gate). Exit 1 only for an invalid config
                              or when no configured provider answers the ping; a missing key
                              is exit 0 with a hint. --vault --config --json
o2b decision-model report     decision_model_call records per use: calls, outcome mix, p50/p95
                              latency, input tokens, cost, rerank shadow agreement (top-1, top-5
                              overlap, ordinary shadow records only), and a shadow section
                              naming the uses that run as shadow for want of stored thresholds.
                              --since DATE --use USE --vault --config --json
o2b decision-model eval       run --use USE grades the preregistered per-use eval over the
                              configured adapter (real spend; a promote writes the machine-side
                              tuning mark); list prints cached decision_model_eval_grade
                              records, oldest first. --use --since --vault --config --json
o2b decision-model thresholds fit --use USE derives the use's threshold from its labelled
                              report data against a false-action target (--target, default
                              0.05) and writes it for the answering model in
                              decision-thresholds.json next to config.yaml; writes nothing
                              when the data cannot decide. list prints the store by model and
                              use with per-vault overrides and kept history. set --model ID
                              --use USE --value N [--name NAME] [--vault PATH] writes one by
                              hand; nothing is ever deleted. --config --json
```

Off by default; a provider entry is active only when `decision_model_enabled:
"true"` AND the environment variable its key setting names is set. The
entries answer in the configured order (`decision_model_providers`, with
`decision_model_provider` as the one-entry form): a connection error or
timeout falls through to the next entry within the same budget, and every
record names the provider and model that actually answered. Config keys,
presets, privacy and the vault opt-out: [`docs/decision-models.md`](decision-models.md).

## Helpers

```text
o2b-hook                      Internal launcher invoked by hooks/hooks.json (Claude Code & Codex)
vault-log                     Shell mirror of brain_note (one-liner narrative milestones)
```

## Conventions

- Every CLI mutation that touches Brain takes a pre-run snapshot under `Brain/.snapshots/` with a SHA-256 sidecar manifest. `o2b brain rollback` aborts on drift unless `--force-rollback`.
- `o2b ... --json` exists on every read verb and most write verbs (the JSON payload mirrors the MCP tool's response shape).
- Root-level `--json` is inherited by every command parser; existing semantic JSON commands keep their native payloads, while other commands emit a redacted fallback envelope.
- `brain_pinned_context` manages the pinned note of the project it is called in, a transient current-task scratchpad loaded by `brain_context`; it is no learned preference. `o2b brain pinned-note show` prints it, and `show --shared` prints the note of an earlier version, which reaches no session. There is no command that moves or clears that one; a machine that still runs 2.7.1 clears it with, 2.7.1 only, `o2b tool-call brain_pinned_context --tool-arg operation=clear`.
- `--dry-run` is supported by every mutating verb that touches more than a single file (`brain merge`, `brain rollback`, `brain upgrade`, `brain import-claude-memory`, `update`, ...).
- `--vault` always overrides the profile path; useful for multi-vault hosts where the config-resolved default is not the right target.
