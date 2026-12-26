# Dream

Dream turns what agents captured into a maintained brain: it promotes
repeated signals to rules, confirms, quarantines and retires rules by
their evidence, keeps topics, and writes summaries. Most of a pass works
on counts and rules. Some work needs a model; it waits in the dream work
queue (`o2b dream queue`) until something answers it, and no fixed rule
decides it meanwhile.

This page covers, in order: who owns dream, who answers its model work,
how it starts by itself, what waiting means, catch-up after missed days,
the dream agent, drafts, and the board. Every verb is in the
[CLI reference](cli-reference.md); the store side is in
[brain-store.md](brain-store.md#the-dream-owner).

## The dream owner

Every brain in the brain store has at most one dream owner: one agent
installation on one device. Only the owner's device runs a live pass;
every other device previews (dry runs answer everywhere) and refuses a
live pass with `dream_not_owner` before it asks a model or writes
anything.

1. **Who it is.** The installation that creates the brain (`o2b setup`,
   `o2b init`, `o2b store init`) becomes the owner when its agent name is
   known. With no agent name the brain has no owner, and the command says
   how to choose one. Attaching another machine, running init again and
   the store migration never change the owner.
2. **How to see it.** `o2b dream owner` (MCP `brain_dream_owner`) names
   the owner's device and agent, whether this machine is the owner, a
   pending transfer, the queue, the dream agent and the replay.
3. **How to move it.** `o2b dream owner --here` on the machine that should
   own dream. On the owner's device `--agent <name>` changes the agent at
   once; on another device it records a request that the owner's device
   hands over the next time it looks (a pass, `o2b dream owner`, a session
   start). `--here --force` takes the role at once when the old owner is
   lost; `--release` gives it up. A frozen brain, or one a store migration
   holds, grants no pending request until that ends; `--release` and
   `--here --force` still move the role. A release names the last day this
   device covered, so it is refused while a line that may hold a later day
   cannot be read: the refusal names the file, a pending request stays
   pending. In either case `o2b dream owner` and doctor say why. Restore or sync the
   file, let the next pass cover a day, or take the role on the other device
   with `--here --force`. The next owner, whether the release named it or
   nobody, waits until the day the release names has synced. If the old
   machine is gone for good and that day will never arrive, run
   `o2b dream owner --here --force` on the machine that waits: it goes on
   from the days it holds, and may evaluate a day again.
4. **Any agent on the owner's device** may start the pass; the gate is the
   device. The pass summary names the owner and the agent that started it.

A brain from before 2.0 has no owner record and runs live passes from any
device until you adopt it with `o2b dream owner --here` (see
[updating.md](updating.md#upgrading-to-200)).

## Who answers

1. **The decision model chain** (see [decision-models.md](decision-models.md))
   answers the seven closed questions whose use is set to `enforce` in
   `decision_model_uses`: which topic a record belongs to, whether a group
   deserves a topic, whether two topics are one, what kind of event a held
   record is, whether a question was answered, whether a milestone is done,
   whether a note belongs in the history.
2. **The dream agent**, your own agent started in a short session,
   answers everything else:
   1. the rollup summary of a fired rollup rung (a whole note);
   2. the title and goal of a new topic (`topic-wording`);
   3. every closed question whose use is `off` for the decision model, or
      all of them on a machine with no decision model. Its answer carries
      a confidence, and the use's threshold applies as for any answer;
   4. the task board's work (see [The board](#the-board)): the requests
      and promises in a session log, whether two cards are one piece of
      work, and whether a card belongs to a topic. No decision model use
      is registered for them, so only the dream agent answers them.

Both run before a live pass on the dream owner's device (`o2b dream
owner`), the decision model first. A new topic needs two answers: the
approval of its group and its wording. Until the wording exists the topic
is not created.

Who answers a kind of work, the question its executor is shown and the
shape of its answer are registered with the work itself (its `ask`): a
closed question names the decision model use whose mode lets the decision
model answer it, and one that names no use is answered by the dream agent
only. The decision model, the dream agent's session, `o2b dream queue` and
doctor all read that registration, so a kind of work with neither an ask
nor a text answer is reported as having no executor. The seven closed
questions above are asked, answered and shaped as before: the same
questions, the same answer shapes and the same uses.

## How dream starts

Nothing needs to be scheduled. The first session of a day on the dream
owner's machine starts the day's pass by itself:

1. **Where the check runs.** In the session start hook of the hosts that
   have one (Claude Code, Codex, Grok), on every start, resume, clear and
   compact; and in the MCP server at `initialize` and at the first tool
   call of a new UTC day, which covers every other MCP host and a server
   that lives for days. A host that reaches Open Second Brain without MCP
   or a hook (Pi through the command line, Aider through its context file
   and `o2b aider wrap`, OpenClaw through its own plugin) has no session
   entry: its passes come from another agent on the same machine, or from
   `o2b dream run`.
2. **What it costs.** On a closed day the check reads the machine config
   the session already loaded and one small record under the device state
   directory (`dream-trigger/<key>.json`), and returns. It opens no store,
   starts no process and asks no model. The same holds before the retry
   time, with automatic dream off, and on a machine that is not the owner.
3. **What it starts.** When a pass is due on the owner's device, the check
   makes a claim (a small file beside the record, created exclusively, so
   two sessions at the same moment start one worker), and starts one
   detached worker, `o2b dream run --claim <token>`. The session does not
   wait. On Linux and macOS the worker is started through a launcher that
   exits at once, so it is not a child of the session start hook: a host
   that ends a hook past its time limit together with the processes it
   started (Claude Code does) leaves the worker running. The worker runs the whole pass under the dream deadline, takes the
   pass lock itself, records the outcome and gives the claim back. Its
   error output goes to a small log in the store's device-local state
   (`dream/worker.log`, one header per attempt).
4. **A worker that died.** A claim older than the dream deadline plus two
   minutes, whose worker holds no pass lock, is a lost worker: the next due
   check removes it and records a failed attempt (doctor:
   `dream-worker-lost`); a later session starts a new worker after the
   retry time.

### What closes a day

A day (UTC, the day the pass started) is closed when a live pass ended
with no window behind, no window open, no source with a gap, and no queued
work that is ready, due and answerable by an executor this machine has
(the decision model for its question, or a verified dream agent). Any
other end leaves the day open and sets a retry time: one hour after the
first failure, doubling, at most one day; three failures in a row wait
four hours. Work that nothing on this machine can answer does not keep the
day open: the day closes, and the next session on the owner's machine and
doctor (`dream-work-unanswerable`) say what waits and what would answer
it.

Every live pass records the day the same way: `o2b dream run`, `o2b brain
dream`, the MCP `brain_dream` tool and the maintenance lane. A pass started
any other way therefore closes the day too, and the trigger never starts a
pass on a day another pass closed, nor while one runs. Each of them holds
the trigger's claim for its whole run, so two passes never overlap: a pass
started while another runs is refused before it asks any model, with an
error naming the running pass (`dream run claim busy`), as a second pass is
refused by the pass lock.

### Turning it off

Automatic dream is the shared setting `dream.auto`, on by default:

```
o2b brain settings set dream.auto false
```

A brain with no dream owner is never started. On one machine only, the
environment variable `OPEN_SECOND_BRAIN_DREAM_AUTO=false` keeps every
session there from starting a pass. `o2b dream status` and doctor
(`dream-auto-off`) say when it is off.

### A scheduled job beside it

A cron job or a scheduler task that runs `o2b brain dream` or the
maintenance lane keeps working. It records the day, and it holds the
trigger's claim, so the trigger and the job never run two passes at once:
one that starts while the other runs is refused. Only the trigger skips a
closed day: a session finds the day the job closed and starts nothing, but
the job, run after the trigger's pass closed the day, still runs a pass
(and asks the models for whatever work is ready). Such a job can be
removed.

### Other machines

A machine that is not the dream owner says nothing about dream at session
start, except one line, at most once a day, when the owner has covered no
window for more than three days: the owner's device and agent, its last
covered day, and the command that takes the role here (`o2b dream owner
--here`).

### Two brains on one machine

A pass works on the brain of the config it was given. With `--config <file>`
on any `o2b dream` verb, or an MCP server started with `--config`, every read
and write is of that file's vault and store, whatever
`OPEN_SECOND_BRAIN_CONFIG` names, and the agent a pass starts gets the same
config. What names a place directly still outranks the vault and store of
every config, a given one too: `VAULT_DIR`, the vault a linked project folder
names, and `OPEN_SECOND_BRAIN_STORE_ROOT`. Before a pass on another brain,
unset the variables and run it outside a linked folder. `--vault` names the
vault of the pass alone, not the store.

### What a pass never replaces

On a brain that is still served from its files, a retired rule or a consumed
signal can meet another text under its name. The text that is there stays.
The rule retires as `ret-<slug>-2`, the signal is kept as `sig-<date>-<slug>-2`
with the same id inside, and the log and the rules name them that way. A
retirement that cannot be written leaves the rule active and is reported as a
`retire-failed` warning with the reason. A consumed signal that cannot be renamed
stops the pass with an error that names it, before any rule is written.

### When nothing may be written

While the vault is frozen (`o2b brain freeze`), or a store migration, its
rollback or the removal of the legacy tree holds this machine, a pass is
refused before its first write, and so are a staged pass, a single step
that writes and a change of the work queue. No model is asked, no automatic
pass is started, and the refusal does not count as a failed day. Answers
already accepted in the queue wait and are applied by the first pass after
that.

### The state of the day

`o2b dream status` shows whether automatic dream is on, whether this device
is the owner, today, whether the day is closed and why not, the last run
with its outcome, and the retry time. Doctor reports `dream-day-open` when
the day has stayed open for more than one day, with the reason and the
retry time.

## Waiting

Work that needs a model waits until something can answer it. Nothing
decides it in its place:

1. A record whose topic question waits stays unassigned; a group whose
   approval or wording waits is not created as a topic; a summary that
   waits is not written.
2. Work on one chain or topic waits behind a stuck item; unrelated work
   goes on.
3. An item that fails its checks five times is parked;
   `o2b dream queue retry <id>` offers it again and
   `o2b dream queue cancel <id> --reason <text>` closes it, both on the
   owner's device.

`o2b dream queue`, `o2b dream owner` and doctor say per operation how many
items wait, the age of the oldest and why: `no-model` (no decision model
for the question), `shadow` (the decision model is asked and recorded,
but its use is in shadow mode), `needs-local-executor`, `retry-at`,
`not-reached` (the pass ended before it) or `no-executor`, each with the
action that changes it. For work of the dream agent `not-reached` says what
the agent's last run on this machine met: no time left in the pass
(`safeguard_timeout_dream_seconds`), a session that used all its time
(`dream_agent_budget_ms`), or a session that ended early for another reason.
Only work of the decision model names `dream.model_budget_ms`. Doctor adds
`dream-questions-waiting`, `dream-queue-no-executor` and
`dream-work-unanswerable`.

### The order of fallbacks

Before a live pass on the owner's device:

1. The decision model chain answers the closed questions whose use is
   `enforce`, one item per request, within `dream.model_budget_ms`
   (default 20000). Its providers fall through in their configured order.
2. The dream agent answers what is left that it may answer, with the
   verified `dream_agent_command`. When a session fails to start, exits
   with an error or answers nothing, one entry of
   `dream_agent_fallbacks` is tried, in order.
3. Whatever is still unanswered waits for the next pass.

## Catch-up after missed days

On a brain served from the brain store, a live pass works in windows of
one UTC day. When the owner's machine was off, the next pass replays every
missed day, oldest first: each past day is judged as at its end, today at
the moment of the run. A machine that was off for weeks therefore ends
where daily passes would have ended: trials, staleness and confidence are
judged day by day, and signals are not archived before the promotion they
qualified for was considered.

1. **Coverage is in the store.** A new owner continues where the old one
   stopped, after the old owner's last covered window has synced.
2. **A source with a gap stops coverage.** A shard that cannot be read
   completely is not treated as empty; doctor names it
   (`dream-replay-gap`).
3. **A budget can stop a pass between windows or inside one.** The next
   pass continues from there, and the day stays open until nothing is
   behind.
4. **Late records count from when they arrive.** A record that syncs late
   is never archived unseen and does not reopen a window already judged.
5. **The staged flow waits.** While windows are behind,
   `o2b brain dream stage`, `validate`, `apply` and `retriage` are refused
   with `dream_replay_behind`, naming `o2b brain dream`.

`o2b dream owner` and `o2b dream status` show the last covered window,
how many windows are behind, and the windows whose model work still
waits. A brain whose records still live in the legacy `Brain/` tree runs
its single pass as before; its first live pass after the move to the
store starts the replay.

## A rule retired before its use arrived

A use another machine recorded can arrive after the pass has retired the
rule for want of it. `o2b brain rules restore` lists such rules on a brain
served from the brain store: the pass takes its decision again for the time
of the retirement with the uses that are here now, and a rule it would have
kept is listed with the use that decides. The command writes nothing.
The owner restores exactly what was listed with `--apply --expect-hash
<hash>` ([an owner's command](cli-reference.md#the-owners-commands)).

1. The rule returns with its words, their author, its uses and its history.
   A confirmed rule and a trial used in time return confirmed; a rule in
   quarantine returns to quarantine. A trial whose deadline the owner moved
   returns to the trial, which then runs for at least one whole trial from
   the restore.
2. Its window without use starts at the restore, so the next pass does not
   retire it for the same reason. Later passes judge it as any other rule.
3. A rule retired for violations or as outdated, and a trial used only after
   its deadline, are listed as needing a decision and are not restored:
   state such a rule again when it still holds. A rule the owner retired or
   rejected, a merged one and a removed one are never listed.
4. `o2b brain doctor` counts the rules that can be restored.

A machine that has not received the restore, or runs an older release, can
retire the rule once more; the list then shows it again when it was used
since.

## A backlog of questions

A brain that has just moved to the store can hold hundreds or thousands of
questions for the dream agent at once (one per shared note in its history),
more than one pass a day answers. Answer them in one sitting with

```bash
o2b dream run --catch-up 30
```

It runs passes one after another, each giving the dream agent what is left
of the 30 minutes (its sessions follow one another while ready work lasts),
while at least two minutes are left and the previous pass's agent answered
something. Each pass is a whole pass: it produces the questions still to
ask, applies the answers and records the day. `--json` prints one document
listing the passes.

## Setting the agent

The command is a machine setting, never shared between machines:

1. `dream_agent_command`: a preset name, or a JSON array of strings, the
   program first and then its arguments. Nothing is split or quoted; the
   program is started without a shell.
2. `dream_agent_fallbacks`: a JSON array of preset names or such arrays,
   tried in order when a session fails to start, exits with an error or
   answers nothing (one fallback per run).
3. `dream_agent_budget_ms` (default 300000): the agent's time in one pass.
4. `dream_agent_items` (default 100): the items one session may take. A
   session that answered and stopped there is followed by another session
   of the same command while ready work and the pass's agent time last, so
   this bounds one session's context, not the pass.
5. `dream_agent_batch` (default 10): how many items one `dream_work_take`
   hands the session and one `dream_work_answer` call carries. Each item is
   still taken, rechecked, leased, validated and recorded on its own. `1`
   is the one-item protocol (one take and one answer per item, the task
   text and tools of earlier releases); set it when you want the session to
   see one item at a time. The number is a ceiling: a take ends earlier when
   its answer is full, see
   [How much one take hands out](#how-much-one-take-hands-out).
6. `dream_agent_private` (default on): off keeps items built from private
   records away from the session.

Each key has an environment twin (`OPEN_SECOND_BRAIN_DREAM_AGENT_COMMAND`
and so on). Set the command with `o2b dream agent set`, then verify it:

```bash
o2b dream agent set '["/path/to/agent", "--print", "{prompt}", "--mcp-config", "{mcp_config}"]'
o2b dream agent check
o2b dream agent show
```

The arguments may hold placeholders, filled for each run:

1. `{prompt}`: the session's fixed task;
2. `{mcp_config}`: the path of a file holding the one server of the run in
   the common MCP JSON shape (`{ "mcpServers": { "open-second-brain-dream":
   { "command", "args", "env" } } }`);
3. `{mcp_command}` and `{mcp_args_json}`: that server's program and its
   arguments as a JSON array, for an agent that takes a server inline.

`check` starts a real session exactly as a pass would, against two canary
items in a throwaway store under the device state directory (removed
afterwards; nothing reaches your brain). It passes only when the session
took both items, answered them correctly and finished, within 120 seconds,
and then records the command as verified by its hash, with the agent, the
model the session named and the program's version. A command that was
never verified, or that changed since, is not used for real work. When
the check fails it says what the session did: whether it started, whether
it listed the tools, and the calls it made.

No presets ship in this version. A preset is offered only for an agent
whose non-interactive form was run by the check on a development machine,
and that form must restrict the session to the one server it is given. An
agent's own login lives in its own home directory, and the development
check could not use it there, so every agent is configured with a full
command for now.

## What a session can and cannot do

The session's only Open Second Brain server is `o2b mcp --tool-profile
dream-executor` (see [mcp.md](mcp.md)). It has three tools,
`dream_work_take`, `dream_work_answer` and `dream_work_finish`, no
resources and no prompts, and it works only for the live run the worker
created: a device-local run record holding the hash of a token handed to
the session's server. The agent recorded on every answer is the worker's
name for the command it started; the model is what the session says it
is, and cannot be checked.

### How much one take hands out

An agent host does not show its model a tool answer of any length: Claude
Code moves one above 50,000 characters into a file, which a dream session
cannot open, and other hosts cut it. So the answer of a take is at most
38,000 bytes, measured as it is sent, with every escaped character counted:

1. A batch ends where the next item no longer fits. That item is not leased
   and comes with a later take.
2. An item larger than one answer is handed out in parts, one per take. Each
   part says which part it is and of how many, and that a cut text goes on in
   the next; the pieces in order are the whole text. The session answers the
   item once, after its last part; an answer before that is refused and
   nothing is recorded. The parts count as one item of `dream_agent_items`.
3. An item that would need more than eight parts has its longest texts
   shortened in the middle, with the number of characters left out written at
   that place. One that still does not fit, by the number of its entries, fails
   with that reason and is parked after five attempts, as any failed item.
4. A large item that came back without an answer gives way to everything else
   that is ready. A session hands out one of them all the same, once half of
   its time or of its items is used, so they are reached also where small work
   fills every session. The one handed out longest ago comes first, so each
   gets its turn. A session that ends before that half, and one of a single
   item (`dream_agent_items` of 1), hands one out only when nothing else is
   ready.
5. When the lease of an item ends between two of its parts, the session goes
   on with other work, and the item is handed out again from its first part.
   The same holds when the session's server is started again between them.

The three tools also declare `anthropic/maxResultSizeChars`, which Claude Code
reads. Nothing depends on it: a host that does not know it gets the same
answers.

### What ends a session

The worker ends the session when its time or item budget is spent, and
releases what it still holds; whether the pass is complete is the
worker's decision, not the session's. The session's process carries a
marker (`OPEN_SECOND_BRAIN_DREAM_RUN`): every hook exits at once, nothing
is captured, and no dream starts from inside it. Its task begins with the
line `open-second-brain-dream-session <run id>`, so its transcript is
skipped by a later import too. The marker grants nothing.

What else the agent's own tools can touch (files, shell, network) is that
agent's configuration: the command line you set is your statement of it.
Isolation on the Open Second Brain side holds regardless.

A session costs your agent's subscription. Private evidence is shown to
your own agent on your own machine; an agent that fronts a hosted model
sends it there. Turn `dream_agent_private` off to keep private items from
the session.

## Drafts

Every text answer is kept with its author. The shared setting
`dream.apply_drafts` decides when it is applied, and is
[yours alone](cli-reference.md#the-owners-commands) to set:

1. `auto` (default): the next pass applies it. A rollup summary is written
   to its note under `Brain/rollups/` with `written_by`, `written_by_model`
   and `written_by_item` in the frontmatter; a wording creates the topic,
   whose record names the agent and the model.
2. `review`: the answer waits in the state `awaiting-review`. List the
   waiting text with `o2b dream queue --state awaiting-review`, then
   `o2b dream queue approve <id> --as-owner` (the next pass applies it) or
   `o2b dream queue reject <id> --reason <text> --as-owner` (nothing is written and
   the item is closed with the reason). Both are your judgment and
   [yours alone](cli-reference.md#the-owners-commands); at your own
   terminal they run without `--as-owner` too.

Right before an accepted rollup summary is written, the pass reads again
what it was written from. Answers about the board and the topics are checked
by their own steps, which are not part of the count below.

1. A source that was removed or retired since is gone from the input. The
   answer is not written, its item is closed, and an item over the sources
   that are left waits instead. With no source left the item is cancelled.
2. A source that became private makes the note private. A machine that does
   not hold the private part of the store cancels the item and writes nothing.
3. While a part of the store cannot be read, or has not arrived, the
   answer waits for the next pass.

A summary over summaries leaves out a lower one that was closed without a
result. The pass reports how many answers it left out: `left out` on its
`model_work` line, `model_work.skipped` in its JSON. Three limits stand:

1. The input is the set of the sources, so a rule whose words changed does
   not ask for its summary again.
2. A source removed between the reading and the write is not seen by that
   pass.
3. When a pass was stopped after it wrote a note and before it recorded
   that, and the source is removed before the next pass, the item is closed
   and the note stays.

## The board

A pass keeps this machine's task board (`o2b brain board`) after topic
planning and before the view is rendered. It needs no model, writes
nothing on a dry run, and runs only on the dream owner's machine (on a
brain with no owner, on the machine that runs the pass), only on that
machine's own board, and only where the machine holds the private
partition; a machine without it gets no board step and no board line in
the summary. Each part runs on its own: a part that fails is a warning
in the summary's board part with the code `board-step-failed` and the
part's name, never the failure's own text, and the other parts and the
rest of the pass still run.

1. **Expiry.** An Inbox candidate with no record for
   `board.inbox_expiry_days` (default 30) goes to history as expired. An
   accepted card never expires.
2. **The quiet question.** A card in To do, Doing or Waiting, or one
   deferred until a condition, with no record for `board.quiet_days`
   (default 30) gets one question; its status does not change. The
   question offers three commands: keep (`o2b brain board ack <id>`,
   which starts a new quiet period), defer (`o2b brain board defer <id>
   --until <date>`) and close (`o2b brain board close <id> --reason
   cancelled`). A card deferred until a condition can be neither
   deferred again nor closed before it is back, so its question offers
   two: keep, and bring back (`o2b brain board reopen <id>`). The card is asked again only after another full quiet
   period. Any later record on the card that is not itself a proposal (a
   move, an edit, a note, a claim) answers the question as well, and a
   new quiet period starts there. While a shard of this machine's board cannot be read, no
   question is raised and nothing expires; the next pass that reads it
   decides.
3. **Due-soon triggers.** A shared pledge, obligation occurrence or
   milestone that is overdue or due within `board.due_soon_days` raises a
   `board_due` trigger, at most `board.trigger_daily_cap` (a positive
   integer, default 3; it has no "off" value) a day; a card never raises
   one. On a brain with no owner only the view
   writer's machine raises them. While a trigger page cannot be read, none
   is raised, and the summary's board part warns `board-triggers-withheld`
   with the number of such pages.
4. **Relayed quotes.** A request captured live keeps its quote as
   relayed: the server cannot read the running session. When that
   session's transcript is on this machine, the pass looks for the quote
   in it with the same check a capture uses; a quote found stays as it is,
   and a card whose quote is in no turn gets a `quote-missing` mark, shown
   by `o2b brain board why <id>`. Nothing moves.
5. **Session logs.** The pass looks at the session logs of this machine's
   hosts and admits a log to this store only when its working directory
   is a folder linked to this store's vault, or when the vault already
   recorded the session (its session import ledger or its session
   lifecycle); logs of other workspaces are withheld. Dream sessions are
   skipped, and at most twenty logs are taken a pass, oldest first. The
   summary's board part says how many logs of this machine were admitted
   for this machine's board and how many were withheld, and never names a
   path.

   The logs are read before the pass, in at most half of the time the pass
   has left (`safeguard_timeout_dream_seconds`; ten minutes when that limit is
   off). What the agent's accepted answers point to is read first, so an
   answer is applied however long the history is. The rest of that time goes
   to finding new logs. When it ends early, what was read is used, the board
   part says that only a part of the logs was read, and the next pass goes on
   from there.

   One new log takes at most half of the time that is left when its turn
   comes, so a long one keeps none of the logs after it waiting. The first
   log of a pass that is too long for its time is offered as far as it was
   read, and the following passes offer the rest. When a pass does not reach
   the next turn of that log at all, it says so in the warning
   `board-log-not-reached`, and the next pass reads another long log before
   it. The warning may come once in a while, when a pass spent more of its
   time on the agent's answers, and the log goes on in a later pass; when it
   comes in every pass, raise `safeguard_timeout_dream_seconds`.

   Logs never offered before are read first. So when a new log too long for
   its time comes every day, older long logs can wait without a warning. A log
   that gives no turn at all takes half of the search time in each pass and is
   named by the same warning. In both cases raise the limit; move away a log
   that cannot be read at all.

   A relayed quote is checked only by a pass that looked at every log of the
   machine, because a log not looked at could hold the quote. On a machine
   with so many logs that every pass ends its search early, relayed quotes
   stay unchecked, and no card gets a `quote-missing` mark, until
   `safeguard_timeout_dream_seconds` leaves time for all of them.

   Which logs of Claude Code are looked at: a log's format is decided
   from its head, the first twenty complete lines of the file within one
   mebibyte, because the host writes metadata lines above the first
   message line. The roots are the `projects` folder of `CLAUDE_CONFIG_DIR`
   when that variable names one (a relative value is the working
   folder's), then `~/.claude/projects`, then the `projects` folder of
   every sibling profile folder in the home, a `.claude-` name such as
   `~/.claude-one` whose `projects` is a directory, in name order, then
   the folders the machine setting `claude_session_roots` names (or its
   environment twin `OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS`, a JSON array
   of absolute directories, for example
   `claude_session_roots: '["/srv/claude/projects"]'` in the machine
   config); the same folder is never walked twice, and nothing else of
   the home is scanned: a `.claude-backup` without a `projects` folder
   is no root and no problem. See the machine settings of
   [the board](board.md).

   A log a hook was handed the path of is offered although no root names
   it. The session lifecycle keeps, per session id, the transcript path
   its hook payload named, in a device-local index of the dream owner's
   machine (`board/session-paths.json` beside the board's scan ledger;
   paths, session ids and times only, never the text of a session, and
   never synced), and the enumeration offers the logs it names once,
   beside the logs under the roots. The index is a hint, never an
   authority: a path it names is offered only when the path is absolute,
   its file name is `<session id>.jsonl` for the session it is kept
   under, its own name is no symbolic link, its real path is a regular
   file outside the vault, the store and the view folder, its first
   lines are a Claude Code log of that same session, and this store
   holds the session lifecycle record of that session, which the hook
   writes before the index entry. The log is then read at the real path
   those checks judged, never again through the path the hook was
   handed; a log a root also finds is offered under the root's spelling,
   and is still read at that real path, where its offer is hashed too.
   These checks guard against mistakes (a stale entry, a profile
   folder that moved, a link changed under the hook), not against a
   program running as you: the index is a private file of your own
   device state, and a program that could write it, or fake a hook
   event, could already read every file you can. The index is
   neither read nor written when the device state lies inside the vault,
   the store or the view folder, nor while the machine config, which may
   name the view folder, cannot be read. It is a cache the hooks learn
   again: an unchanged path is refreshed at most once a day, and a
   changed path is written at once; past two thousand sessions, or past
   one megabyte, the oldest entries go. A hook spends at most a quarter
   of a second on it, waiting included, and skips the write past that.
   A log that moved or was deleted is offered from nowhere and named
   nowhere; its entry goes when it ages out or the session's next event
   names the new path. The index leaves with the private partition: the leave
   removes it, and so does the purge that runs when that partition is
   lost; a leave that cannot remove it, or that meets a hook still
   writing it, is refused and the partition stays held until a later
   leave can.

   A log keeps the progress the board recorded for it when a root of
   this release spells it otherwise: when a `~/.claude-*` folder now
   names a folder you declared in `claude_session_roots`, a log imported
   under the declared spelling is still admitted, and a log already
   offered is offered only its new turns, never again from its first.
   Nothing recorded is rewritten. A new offer of such a log is hashed at
   the file whose turns it offers, so a link of the recorded spelling
   that changed meanwhile is found as a changed log when the offer is
   served. An import of a log writes its entry under the spelling the
   roots give now, and refreshes every entry the import ledger already
   holds for the same file under another spelling.

Candidates come only from session logs on the dream owner's machine.
Sessions of other machines reach their own boards through live capture
there, never through this machine's pass.

The quiet questions show to readers at local reach only: the session
start notice, `o2b brain digest`, `brain_brief view=digest` and
`o2b://digest/latest` read locally, `o2b brain morning-brief` and
`brain_brief view=morning` read locally. A reader over a remote
transport sees none, the JSON digest never holds them, and so neither
does the digest's report snapshot. They come the longest quiet first.
The digest and the morning brief list at most ten, then one line with
the number left and the command that shows them all,
`o2b brain board show --slice stuck --board common` (the stuck slice of
the common board lists every card whose question is pending, whatever
folder it is run in). The session start notice names at most three and
the number left; when it does not fit beside a dream digest, it names
fewer, then drops the line with the number left, then its head, and the
dream digest's own text and its pointer stay whole. A title is data wherever it is printed: it is one
line, with `<` and `>` escaped and no backtick. Where an agent reads the
questions (the session start notice, the MCP tools and the resource), the
titles stand inside one untrusted-content fence, and the command lines
below it name only the card's identity; the CLI quotes each title on its
line. A notice that only quiet questions make pending is
shown once a UTC day on each machine, and again that day after a new
quiet question opens: the day it was last shown, or the day a session
start found no quiet question, is kept in this machine's own state for
the store, a date and nothing else, and a state that cannot be read or
written means the notice is shown.

### Work for the dream agent

On the dream owner's machine (on a brain with no owner, none at all),
the pass also queues three kinds of board work in the dream work queue,
for that machine's own board. Only the dream agent answers them.

1. **Candidates in a session log** (`board-candidates`). Each admitted
   log gets one item for its next range of turns, from the first turn
   not yet scanned to the end of the log, cut at 60000 characters. The
   agent reads the user and assistant turns of the range and answers with
   the work the person asked for or the agent promised, each with quotes
   copied from the turns. The next pass checks every quote in the log
   with the check a capture uses and puts each candidate in Inbox (or
   joins it to the card it was captured as); an answer with one quote
   that is not in its turn writes nothing at all. Under
   `dream.apply_drafts: review` the answer waits for
   `o2b dream queue approve <id> --as-owner` like any other text answer.
2. **Two cards that may be one** (`board-same`). Two open cards (Inbox
   included) of one project, or both without one, whose titles hold at
   least half of the longer title's words in common. `same` adds a merge
   proposal on both cards, shown by `o2b brain board why <id>`; it never
   merges them, and acknowledging it (`o2b brain board ack <id>`) keeps
   both. `different` writes nothing. At most twenty such questions are
   open at a time, the oldest pairs first.
3. **A card that may belong to a topic** (`board-route`). An open card
   with no topic and an active topic of this machine, shared or private,
   whose name, goal or open milestone titles share a word of four
   characters or more with the card's title; at most three topics for a
   card, the most shared words first, and at most twenty such questions
   open at a time, the oldest cards first. The card's project and the
   topic's scope play no part. `yes` sets the card's topic and nothing
   else; `no` writes nothing.

The words of a title are those of its compared form (case folded,
spaces and punctuation at the ends dropped) as the runtime's word
segmenter cuts them, the way a quote is checked: there is no word list
and no rule of one language. A number is a word; a title with no word
(only punctuation) pairs with nothing; a title in a script written
without spaces is cut by the segmenter's dictionary, whose words are
often shorter than four characters, so such a card is seldom asked
about a topic.

A pair or a route that was answered, or a merge proposal that was
acknowledged, is not asked again while its titles (and the topic's
name) stay as they are; a change of either asks again. `board.capture:
off` does not stop the last two kinds: they ask about cards that exist.

### What a queue item holds

A queue item of the board holds no text of a session or of the board.
A `board-candidates` item names the log, the session, the range of
turns, the number of bytes it covers and a hash of those bytes. A
`board-same` or `board-route` item names its cards and topic by their
ids. The text the agent reads (the turns, the titles, the topic's goal)
is read on the producing machine at the moment the item is handed to
the agent, and is never stored with the item. The agent's answer is
stored in the private partition: for the two closed questions it is the
chosen option and the names of the agent and its model, no title.

An item whose subject changed before it is handed is closed as stale
(`cancelled`, "subject gone"), which is no failure of the day: a log
whose covered bytes changed or that is gone, a log the session adapter
no longer reads up to the end of the range, a card retitled, moved to
Done or routed meanwhile, a topic renamed or no longer active. The
turns of a closed `board-candidates` item are offered again from the log
as it is now; a closed question is asked again at a later pass when it
still holds.

### When turns count as scanned

A turn counts as scanned only after an answer that covered it was
applied, or ended in the terminal path below. Until then its log gets no
second item, and an item cancelled for any reason (by a person, as
stale) leaves its turns to the next offer. This machine keeps what it
scanned of each log in its own state, never in the store.

### An answer that cannot be applied

An answer the board cannot apply is no error: the item is finished with
the single effect `rejected:<reason>`, nothing is written to the board,
no later pass applies it again, and for `board-candidates` the range
counts as scanned, except after `log-changed` and `other-device`. The
reasons:

1. `malformed-answer`, `unknown-field`, `turn-outside-range`,
   `answer-too-large`, `too-many-candidates`, `too-many-quotes`: the
   answer's shape or bounds;
2. `quote-missing`, `generated-source`: a quote not found in its turn,
   or a quote of generated text (a tool's output, a turn the host wrote,
   or a board copied into a turn, which shows a card's identity);
3. `log-changed`: the log was gone or changed when the answer was
   applied; its turns are offered again;
4. `stale`: a card or topic of a question changed since it was asked;
5. `other-device`: a second barrier only, since another machine never
   applies the item (below); its turns are offered again.

A failure of the apply itself (a write that fails, a board shard that
cannot be read, a log not read before the pass) leaves the answer
accepted, and the next pass applies it.

### The board's work stays on its machine

Every piece of board work in the dream work queue belongs to the machine
that produced it. Another machine, even one that holds the private
partition and becomes the dream owner, never takes, serves, rechecks or
applies it: `o2b dream queue` there lists it by its operation and state
only, with no subject, and counts it apart from its own waiting and
ready work. An answer accepted on the producing machine stays accepted
until that machine's next pass applies it.

An item whose machine never comes back (one retired with
`o2b store device retire`, or one that stopped running passes) is not
ended by anything: retiring a machine does not touch the dream work
queue, and the queue ends no item by its age. Such an item stays listed
apart; end it with `o2b dream queue cancel <id> --reason <text>` on the
dream owner's machine.

An answer accepted before `board.capture` was switched off is still
applied by the next pass; the setting stops new session logs from being
offered, not the answers already given.

## Status and doctor

`o2b dream owner` shows the queue and the dream agent: the command,
whether and when it was verified, and the last run (the agent, the model,
the items answered and how it ended, or why no session started, such as
`no-time` when the caller had too little time left). Doctor reports
`dream-agent-unset`, `dream-agent-unverified`, `dream-agent-failed` and
`dream-drafts-waiting`, and `dream-queue-no-executor` when neither the
decision model nor the dream agent can answer an operation.
