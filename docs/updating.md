# Updating Open Second Brain safely

Open Second Brain installs into version-rotating plugin caches (Claude Code:
`~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`; Codex: a local or
git marketplace snapshot). **An update must never break an existing install or
the agent.** This document is the contract that guarantees it, for both
operators and any agent that edits the plugin.

Some commands named here are the owner's alone, `o2b brain repair undo` and
`withdraw`, `o2b brain rules classify`, `o2b install --allow-writes --apply`
and `o2b brain settings set` of `repairs.off` or
`migration.silent_device_days` among them. They run at your terminal as they
stand. In a script, or behind the shell prefix of an agent's session, add `--as-owner`
([the owner's commands](cli-reference.md#the-owners-commands)).

## The shared MCP process across an update

With `OPEN_SECOND_BRAIN_SHARED_SERVER=on` (off by default on every system;
`docs/mcp.md` "Shared server") the pulse watch service runs inside a shared
MCP process, and with a forwarder in the install the sessions of a machine
config share that process. Without the variable both stay apart, whatever `mcp_shared_server`
in the machine config says. An update hands that process
over without ending a session:

1. New sessions go to the new version's process at once: the installed
   version is part of the socket's name, so a session started after the
   update never reaches the old one.
2. `o2b update` asks every shared process of an older version of this
   install (same code root and machine config) to hand over. Each stops
   accepting, moves its socket to a name of its own where it answers only
   control requests, releases its lock, stops its watch module, serves the
   sessions it has until they end, and exits. Each of those sessions is
   told once, at its next session start, that a restart runs the new
   version, and `o2b doctor` names the processes still serving with the
   same advice. The run
   prints one `shared MCP process:` line (`shared_mcp` in `--json`): which
   processes handed over and how many sessions each still serves. A dry
   run hands nothing over; a process of another install or of the current
   version is left alone.
3. When one of them ran the watch module, the watch service starts again
   at once for the new version, as a session start would start it (shared or by itself, by the switch of the
   shell that runs the update and the machine setting; always shared where the
   installer's unit is on the machine), so the
   board is watched again within a second, and a change is delivered once:
   the new service's first check finds what the old one already wrote.
   Where the installer's unit held the old process, the old process exits
   with 75 after its last session and the unit starts the new version,
   which takes over from the one the update started.
4. The same step removes what no process holds in the socket folder: a
   socket nothing answers on, and the lock, start lock, log and, on Windows, an
   address that was never put in place (`s-<digest>.sock.<pid>.tmp`) of a key
   whose lock and start lock no process holds (a forwarder starting a
   process holds the start lock) and no handed-over process still serves;
   it removes them while it holds both locks. `o2b doctor` names a socket
   that is left (`shared_mcp`). In a runtime folder whose path is so long
   that a handed-over process cannot bind a name of its own, nobody can tell
   whether one still serves: the lock and log stay there, and the run says so.

`o2b uninstall --apply-local` drains every shared process of this install
(its watch module with it), those that handed over and still serve
sessions among them, and removes their sockets, locks and logs before it
removes the machine-local config.

An update from 2.6.2 or earlier has no shared process to hand over: those
releases have none, so this step reports nothing to do.

On Windows, close every session that shares a process before you update the
package. The system does not let a running program be replaced, so the package
manager may stop at `o2b-forward.exe` or leave the old one, and an update
beneath an open session has not been tried there.

## Upgrading to 2.8.0

No migration is needed: nothing in your brain is rewritten, and no step has to
run before the first session of the new version.

Install the new version on every machine that shares the brain, the way you
installed it ([For operators](#for-operators) has the commands; `o2b update`
alone fetches no version). Then restart what is running: run `o2b update`, then
quit and start every agent session that is open; a reconnect or a resume is not
enough. Restart the gateway of Hermes (`hermes gateway restart`) and of OpenClaw
(`openclaw gateway restart`), and every server you started yourself with
`o2b mcp --transport http`. Until then such a process works by the rules of
2.7.1. The hooks are registered as in 2.7.1, so Codex asks for no new trust; when
you come from an older version, trust them again (`/hooks` in the Codex CLI).

### What happens by itself

- The start text of a session, and the answer of `brain_context`, hold the rules
  that fit the project. A rule that is certainly about another project is left
  out, and a rule in doubt is delivered. The text says how many were left out and
  how to see them. A machine that is not on the brain store gets every rule.
- A subagent gets a text of its own, without the pulse board.
- A pinned note belongs to the project it is written in and ends after 14 days,
  or after the number of days the write names. A client over HTTP or on another
  machine has none: its read is empty and its write is refused. Adding to a note
  that has ended starts a new text, and the answer says so.
- With a decision model and a daily limit on the brain store, no paid request is sent while a file
  of its ledger is missing or cannot be read, since the daily limit cannot be
  judged then ([Accounting](decision-models.md#accounting)).
- The default tool profile stays `full`.

### What can need you

1. **The note you had pinned.** Up to 2.7.1 one pinned note served all projects.
   It is delivered to no session any more, and nothing moves it.
   `o2b brain pinned-note show --shared` prints it; let an agent pin again, in
   its project, what still matters. No command of this version clears it. A
   machine that still runs 2.7.1 does, 2.7.1 only, with
   `o2b tool-call brain_pinned_context --tool-arg operation=clear`. With 2.8.0
   the same command clears the note of the project you are in.
2. **A machine that is not on the brain store.** Where the memory lies in files
   under `Brain/`, a new pinned note is refused, and the answer says so. Run
   `o2b brain migrate-store` there when you want pinned notes
   ([Moving an existing install](brain-store.md#moving-an-existing-install)).
   `Brain/pinned.md` stays readable with the command of step 1.
3. **Agent sessions that work for another session.** When you or a script start
   some, set `OPEN_SECOND_BRAIN_SESSION_ROLE=child` in their environment. Without
   it nothing changes for them. A tool profile that `o2b install` wrote does not
   widen the tools of such a session. What it does:
   [Sessions that work for another session](how-it-works.md#sessions-that-work-for-another-session).
4. **Scripts that call `brain_context`.** One that needs the rules of all
   projects passes `scope` `all`. One that reads the pinned note takes its text
   from `content`, or from `brain_pinned_context`, which returns it alone: the
   field `pinned` holds no text any more.

### A return to 2.7.1

Nothing has to be undone in the brain. Do this before you install 2.7.1:

- **Only when you chose the tool profile `working`:** set `full` wherever you
  chose it, then run `o2b install --target <host> --apply` for each host. 2.7.1
  and earlier refuse `working`: their servers do not start, and `o2b install`,
  `o2b brain doctor` and commands that write can fail.
  [The working profile](mcp.md#the-working-profile) lists the places. For the
  same reason keep it out of the `Brain/_brain.yaml` of a shared vault while one
  machine is on 2.7.1 or earlier; `o2b brain doctor` warns of it there.

After the return:

- 2.7.1 delivers the old pinned note to every session again, unless you cleared
  it there. The notes of projects stay in the store; 2.7.1 delivers none of them,
  but finds them when somebody searches for their words.
- A record of the check of quotes that was still waiting is not read by 2.7.1. It
  keeps the file for 14 days, then removes it and says so in a notice. An update
  before that records it.

## Upgrading to 2.7.1

Install the new version on every machine that shares the brain, the way you
installed it ([For operators](#for-operators) has the commands; `o2b update`
alone fetches no version). Then restart what is running: run `o2b update`, then
quit and start every agent session that is open; a reconnect or a resume is not
enough. Restart the gateway of Hermes (`hermes gateway restart`) and of OpenClaw
(`openclaw gateway restart`), and every server you started yourself with
`o2b mcp --transport http`. Until then such a process works by the rules of
2.7.0. The hooks did not change since 2.7.0, so Codex asks for no new trust; when
you come from an older version, trust them again (`/hooks` in the Codex CLI).

Then do steps 1 and 2 of the next part on every machine. The rest is for you only
when you use what it names.

### A command that decides contested facts

The command that decides contested facts, `hygiene.resolver_cmd`, counts from
the configuration of this machine alone. A line in the settings of a brain no
longer does. Nothing moves it for you.

Do steps 1 and 2 on every machine, also when you never set this command. Steps 3
and 4 are for you only when you want one to run:

1. Run `o2b brain doctor`. It names a line of the brain that sets
   `hygiene.resolver_cmd`, and the line `brain_hygiene_resolver_cmd` of this
   machine's configuration, with the file and the line number. If it stops with
   `doctor failed` and a setting that is `got string("5")` or the like, an
   earlier version put quotes around that value. Take them away in the line
   `brain_<block>_<field>` of this machine's configuration and run it again. It
   can pass a `true`, a `false` or a path that was changed the same way without a
   word, so look at the other `brain_*` lines you wrote by hand too.
2. Delete a line `brain_hygiene_resolver_cmd` that you did not set.
   The move of a machine to the brain store could write one in an earlier
   version, and it looks like a line written by hand.
3. If you want the command to run, look at what the doctor names, then type it
   once on each machine that should run it:
   `o2b brain settings set hygiene.resolver_cmd "<command>"`. A command with
   arguments is one text, so keep the quotes. It is
   [the owner's command](cli-reference.md#the-owners-commands): a script of yours
   adds `--as-owner`. A machine whose configuration has
   the line you want already needs nothing. Where the configuration holds
   another command, the call fails, names the line and writes nothing: change or
   delete that line first.
4. When every machine is done, the line in `Brain/_brain.yaml` can go.

Until then contested facts wait for review, and `o2b brain hygiene` says so.
Details: [Commands a setting names](cli-reference.md#commands-a-setting-names).

### Secrets are confirmed on each machine

The commands a stored secret may be handed to, the variable it is handed in and
its stored value are confirmed on each machine now. You have something to do
only when you use `o2b brain secret run` or the tool `brain_secrets` with `run`,
and one of these holds: your secrets lie in the vault, this machine ever took
any of its state over from one, or a secret stands under a variable that is
refused now (below).

1. Run `o2b brain secret list`. It shows each secret with its variable, its
   allowed commands and `confirmed here: yes` or `no`.
2. Look at what each one that says `no` may start, then type for the ones you set
   that way `o2b brain secret confirm <name>`. It is
   [the owner's command](cli-reference.md#the-owners-commands).
3. Do the same on every machine that runs commands with them.

What you set on a machine is confirmed there. What you import is confirmed when
it is your own call, at your terminal or with `--as-owner`; an import an agent
runs is stored and waits for your confirmation. Either prints each entry with
its variable and its commands. A machine that began with the brain store and
never took state over from a vault has nothing to confirm; there only a secret
under a refused variable needs a step.

Whatever changes a secret elsewhere asks once more: another variable, another
list of commands and another value. So when you replace a key on one machine,
confirm it again on every other machine that shares the vault and runs commands
with it. Where the secrets lie in the vault itself, a vault that moved to
another folder asks again too. `$secret:`
references in the configuration work as before. The record is a file of the
machine, `confirmed-secrets.json` in the state folder, and goes with no vault,
store or backup. Where the state folder itself lies inside the vault or the
brain store, for example when your home folder is the vault, nothing can be
confirmed and no command can be started with a secret; `o2b brain secret set`
says so. Move the state folder out with `XDG_STATE_HOME` (`LOCALAPPDATA` on
Windows). The same holds while the configured place of the brain store is
refused; then correct `store_root` or `OPEN_SECOND_BRAIN_STORE_ROOT`.

A secret in a variable that steers a shell, a loader or a runtime cannot be
confirmed or used. These are single names such as `PATH`, `HOME`, `PAGER`,
`NODE_OPTIONS` and `TAR_OPTIONS`; names that begin with `LD_`, `DYLD_`, `BASH_`,
`BUN_`, `CARGO_BUILD_`, `CARGO_TARGET_`, `COR_PROFILER`, `CORECLR_`, `GIT_`,
`LUA_INIT`, `NPM_CONFIG_`, `PERL5`, `PYTHON` or `XDG_`, unless they end in
`_TOKEN`, `_PASSWORD`, `_KEY` or `_SECRET`; and names that end in `_ASKPASS`,
`_CMD`, `_COMMAND`, `_PAGER`, `_EDITOR` or `_BROWSER`. Store it under another
variable with `o2b brain secret set <name> --env-var <OTHER>`, and give the value
and the allowed commands (`--allow`) again, since no command shows a stored
value. A bundle of an earlier version that holds such a secret imports the
others, names it and exits 1; the bundle still holds it.

`brain_secrets` with `run` answers at local reach only.

## Upgrading to 2.7.0

Do the steps under "After the update" in the entry of this release in
[`CHANGELOG.md`](../CHANGELOG.md), in their order. They cover the new version
and the version of Bun, the commands of an install from the npm registry and of
your agent hosts, project links, settings in a project's `.env`, everything that
has to be restarted, the rules and private marks to look at, the access to
settings files and snapshot archives, notes that hold `locked: true`, and
scripts of yours: changed exit codes, and `--as-owner` for
[the owner's commands](cli-reference.md#the-owners-commands). This section has
the detail for the steps that need more than a line, in the same order.

### The hooks of the Codex plugin

The Codex plugin has a new hook at the session start, and fewer at the session
end. Codex skips a new or changed hook until you have trusted it, and
`codex exec` skips it without a word. Review and trust the Open Second Brain
hooks after the update: `/hooks` in the Codex CLI, **Review hooks** in the
desktop app.

### The pulse watch service

**The pulse watch service gets a new unit.** On Linux, `o2b update` or
`o2b install --target <host> --apply` writes it with `KillMode=process` and
restarts the service, so that a restart of it no longer ends background work of the
sessions. The update leaves a unit with settings of your own (a drop-in
folder, a setting this product does not write) as it is: add the line there
yourself. It also leaves the unit while its earlier process still serves
sessions, which only an install that had sharing switched on before can have:
run `o2b update` again once they have ended.

### Rules

This release takes retired rules off the Rules page. Up to 2.6.4 a rule
with any record in the private partition (the private history a brain
gathers beside the shared version the pages show) was retired, confirmed
or forgotten in that partition whole, while the pages read the shared
partition only. So a retired rule stayed on `rules.md` under "Not yet
classified" for good (classification sees it retired and never offers
it), a rule confirmed later never appeared, and the page counted more
rules than `o2b brain status`.

**What changes.** The whole write still goes where its privacy puts it.
For a rule the pages show, the same write now also records the rule's
state where the pages read it: its status word and the times it became
so (`status`, `confirmed_at`, `retired_at`, `unconfirmed_until`,
`expiration_date`), and, when the rule is forgotten, a removal that names
only the rule. Neither carries the rule's words, a reason, a link, a
scope or anything that names a private record, and nothing is added for
a rule only the private partition holds (also one that reuses the id of
a rule forgotten in private) or for a rule you marked private
(`visibility: private` and its kin), not even its removal. A write that
changes no state adds nothing, unless it is your own change of a state
an agent set to the same value: then it is recorded as yours. A state
record never makes a rule exist: it cannot bring back a rule another
machine forgot meanwhile. Nothing is added either while this machine
cannot read the store whole (a shard it cannot read, or a record whose
body has not arrived yet, also one written after the point a resumed
dream pass reads up to), since what it misses may be the mark that
makes the rule private, nor when something about the rule, or a part of
the store this machine did not hold, arrived after the read the write
was decided from (a batch of retirements checks this for each rule
before it uses what it read at the start); the repair below carries the
state once the read is whole and current. A write to the store an
explicit configuration names decides this from that store, never from
the default one.

**What the first start does.** The repair pass of the new version runs
the new store rule `rule-states-follow-rules`, after
`rule-subjects-follow-rules`. For each rule the pages show whose status
or times in the whole store differ from what the pages read, because
the change sits in private (and you did not mark it private), it writes
a copy of that state to `shared`: the fields that differ, taken from the
record that decides each of them, with its status word, ranked as that record's writer (an
agent's), at that record's place in the store, so a change made later,
also one that reaches this machine only after the copy, still wins. A
copy never makes a rule exist. The original stays where it is and wins
over the copy where both are read. A retirement whose reason or words
hold a `<private>` region is copied too: the copy holds only the status
and times, so nothing of those words reaches `shared`. A second pass
writes nothing.

**What you see afterwards.** At the next render the retired rules leave
`rules.md` and About me, and rules confirmed in private appear, except the
ones listed below. Once those are settled, the number of rules on
`rules.md` matches the confirmed count of `o2b brain status`. On the next
start the agent raises one notice that a repair
changed what the pages show.

What it leaves for you, listed with the reason for each rule in the
result of `o2b brain repair run --json` (the `work` of each rule):

1. A rule whose state you changed yourself while the change sat in
   private: no product record carries your authority, so the repair does
   not copy it. For a retirement, delete its line from `rules.md` (or
   About me); that retires it where the pages read it. For another state,
   such as a confirmation, set it again.
2. A rule forgotten in private that the pages still show, also when a
   rule only the private partition holds reuses its id since: a repair
   never forgets anything, so it stays on the page, and nothing of the
   private rule is copied onto it.
3. A rule whose state in private holds a value that is no status word or
   time: the repair copies the rest of its state and leaves that value;
   change the rule's state again to write it where the pages read it.
4. A rule whose state is held by a stronger record where the pages read
   it: change the rule's state again to write it there.

**How to undo.** `o2b brain repair undo --rule rule-states-follow-rules`
takes back the copies; the pages return to what 2.6.4 showed, and the
rule leaves those rules alone from then on.

**Rule subjects.** The same rule decides where a rule's subject goes: a
rule that a removal in private ended, whose id a rule only the private
partition holds reuses, is no longer taken for a rule the pages show,
so the subjects of the private rule stay in private. A subject that
`rule-subjects-follow-rules` already copied to `shared` for such a rule
stays there; `o2b brain repair undo --rule rule-subjects-follow-rules`
takes back every copy of that rule. A subject copy written from now on
also names the device of the subject it copies, so a classification
another machine wrote at the same moment, which beat that subject, beats
the copy too; a copy 2.6.4 wrote is read as before.

**What needs you.** Update every machine of the store, the machine that
writes the human view first: an older release does not read the copies
(it rejects their product authority and applies nothing), so its pages
keep the retired rules, and until it is updated `o2b brain doctor` may
report the preference digest of the shared partition as divergent
between it and an updated machine (`store-digest-divergent`): the two
fold the copies differently. An older release also reads the state
record a write adds as an ordinary rule record: a machine that has not
been updated can show a rule another machine forgot again, without its
words, when such a record was written before the forget reached the
writing machine. The finding ends once both run this release
and their older digests age out (seven days). Quit and start every host
process so its sessions write the new way.

**Confirmed rules and `o2b brain bank-import`.** Up to 2.6.4 an import of
a bank bundle without `--trusted-restore` set every rule of the bundle
back to unconfirmed, also the ones this brain held as confirmed. In a
brain on the store the next dream pass could then retire such a rule at
once: a rule recorded on the command line kept the deadline of its first
day, which had passed. A rule recorded again after that could not be read
(`must be a finite number`, `preference missing field: retired_at`). Now:

1. An import without `--trusted-restore` leaves a rule this brain holds as
   confirmed, in quarantine or pinned as it is. With the same words and
   scope the rule is listed as kept and the exit code stays 0. With other
   words or scope the row is listed as failed and the exit code is 1.
2. A rule you retired stays retired, listed as failed: one you rejected,
   and in a brain on the store also one you merged into another or whose
   line you deleted from a rules page. A tombstoned rule stays too, whoever
   tombstoned it.
3. `--trusted-restore` takes the status, the pin and the words of the
   bundle, and brings back a retired or rejected rule. It counts as your
   own decision, so an agent hands the command to you instead of running
   it, and the command refuses in an agent's shell. In your own terminal it
   runs as before; elsewhere, a script of yours included, add `--as-owner`.
   Before, a brain on the store reported such a rule as restored and kept
   the words, the pin or the rejection you had recorded. Whose rule it is
   does not change: a rule an agent recorded stays an agent's rule.
4. A rule you forgot stays forgotten in a brain on the store, with
   `--trusted-restore` too, and is listed as failed. To have it again,
   record it yourself, as below. A brain in files keeps no trace of a
   forgotten rule, so there an import brings it back.
5. An unconfirmed rule has the deadline it was given when it became
   unconfirmed. This holds for the rules a brain already has: one that was
   reset and is not retired yet gets the rest of its trial period.
6. A rule you recorded again after its retirement can be read, without a
   command.

**Fix** for confirmed rules lost this way: update every machine of the
store first, since an older release still retires them. Then, with the
bundle or another one from before the loss, run `o2b brain bank-import
<file> --trusted-restore`, with `--as-owner` outside your own terminal.
It brings a rule back whether it is on trial
again or retired already. Read before you run it:

- The bundle also brings back every rule it holds that was rejected or
  retired since it was made. With `--json` the command lists the restored
  rules under `preferences.restored`; reject the ones you do not want. In
  a brain in files `o2b brain reject` refuses a rule that was retired
  before (`retired already exists`): move the page it names out of
  `Brain/retired/` first.
- What you set on a rule since the bundle was made and the bundle gives no
  value for stays in a brain on the store: an expiry date, a privacy mark,
  notes, an owner, aliases, a scope, a commitment. The command names what
  stays for each rule (`preferences.fieldsStanding` with `--json`; the
  notes are the field `text`). A brain
  in files keeps less: a rule loses its scope, its aliases and the text
  you added to its page, and one that was retired is written anew from the
  bundle, also without its privacy mark, its expiry date, its owner and its
  commitment. Set them again, the privacy mark first; the page in
  `Brain/retired/` still shows them.
- A rule that is not retired and whose revision in this brain is higher
  than in the bundle, or the same with other words or another scope, is not
  restored: the row fails as `revision_conflict` and the exit code is 1.
  Record it again by hand, as below.

Without a bundle, record each rule again: `o2b brain feedback --topic
<topic> --signal positive --principle "<words>" --force-confirmed`. A rule
that is still on trial has to be rejected first, with `o2b brain reject
--id <id> --reason "recorded again"`, or the command answers that the rule
exists already. The words and the scope of a retired rule are still in the
brain: `o2b brain query --preference <id>` shows them. Give the scope again
with `--scope`, and the pin with `o2b brain pin`. Where `o2b brain reject`
answers `retired already exists`, the first point above has the way out.

**Let the sync finish before an import.** On a machine that has not
received your confirmation or your rejection yet, an import does not know
of it and writes the rule as new. When the machines have met, a rule you
confirmed can then be on trial again.

### Private text

**A remote embedding provider no longer gets private pages.** This concerns
you only when semantic search is on and its provider is on another machine.
Private pages, pages whose visibility cannot be told, pages that repeat one
of these, the logs, the page index and other lists of notes, and the records of
the brain store are found by words from now on, not by meaning;
vectors that exist are kept. `o2b search status` prints how many pages stay
out. Text that earlier releases sent cannot be called back: ask the provider
about deletion. A provider on this machine works as before,
unless a proxy is set for it: then name its host in `NO_PROXY`. The same holds
for a decision model on this machine and private records. Details:
[Private text and embeddings](cli-reference.md#private-text-and-embeddings).

**Signals from private notes.** In a brain that still keeps its memory as files
under `Brain/`, an `@o2b` marker in a private note now makes a private signal.
Signals, rules and skill drafts that an earlier release made of such markers
stay as they are. If you put markers into private notes, look through
`Brain/inbox/` with its folder `processed/`, and `Brain/preferences/`, and add
`visibility: private` where the text came from one.

**Private names on open pages.** In the same kind of brain, earlier releases
could write the name of a private page, or words of it, on an open one. What
changes by itself and what is left to you:

- `Brain/preferences/`: the lines under "Recent applications" and "Recent
  violations" that name a private note go at the next nightly pass, not at the
  update. Run `o2b brain dream` once before the next `o2b search index`, or the
  index still reads the old lines. A note that was deleted since cannot be
  judged any more; look for such a line yourself.
- `Brain/retired/`: a page that is there is not written again. Where an open
  rule was merged into a private one, remove the `superseded_by` field and the
  line that starts with "Superseded by", or add `visibility: private`.
- `Brain/triggers/`: nothing to do. The folder is closed to remote readers and
  is not sent anywhere; `brain_trigger` still answers.
- `Brain/decisions/candidates/` and `Brain/projects/arch/`: drafts and lists of
  decisions made while the digest of the repository was private stay open. Add
  `visibility: private` to them. New drafts take the mark of the digest.
- `Brain/entities/` and `Brain/handoffs/`: add the mark where an entity took
  over the text of a private one, or a handoff lists a private note. In
  `Brain/entities/`, a "Sources" list can name a private note as well.
- `Brain/inbox/` and `Brain/inbox/processed/`: the `entities:` line of a signal taken
  from a conversation can name a private entity. Take the id out or add the mark.
- `Brain/reports/`: add the mark to a report that cites a private page.
- `Brain/obligations/`, `captured/` and `Brain/sources/`: earlier releases filed
  a private capture as an open page when `o2b brain inbox-drain --apply` ran.
  Add the mark to such a page. From now on a private capture stays in the inbox.
- Notes with a "Related (repair-lane)" section, a `related:` field or links the
  nightly pass set, and rules derived from a private rule: where one names
  something private, take the name out or add the mark. The commands do not
  write such a link again.

**Pages closed to remote readers.** A page whose visibility cannot be told, for
example because the key is quoted or the frontmatter block is not finished, is
now closed to a reader on another machine as a private page is. Until now it
was open to such a reader, so look at what those pages hold if you serve your
brain to others. `o2b brain doctor` on the machine of the brain counts them and
names the first five (`visibility-unclear`), also when the memory is in the
store alone. To open such a page, write the
mark plainly, for example `visibility: team`, or take it out. To keep it closed,
nothing is needed: when the product writes the page again, it sets a plain
`visibility: private` in place of a mark it could not read. On this machine
nothing changes.

A closed page is not read elsewhere, but some signs of it remain there: a few
figures count it, a write to its name is refused, and an open page that links to
it is shown as you wrote it. Where a name alone tells too much, keep it off open
pages and choose another file name.

**Private parts of open pages.** The text between `<private>` and `</private>`
is no longer shown to a reader on another machine; until now it was. Look at
what such parts hold if you serve your brain to others: what was read before
cannot be called back. The page itself stays open, and a search for a word of
the part still finds it. Run `o2b search index` after you mark a part, so that
the search follows. An agent on another machine can no longer replace the text
of a page that holds such a part; it can add to a note, and the rest is changed
on the machine that keeps the page. Nor can it delete such a page. If such an
agent edited your notes before, look for `***PRIVATE***` in them: there it wrote
over a part it could not see, and `o2b brain writes` shows the write. On this
machine you see what you saw.

### A frozen brain, and misspelled keys

**A brain an administrator froze.** Where an administrator froze a brain with
an earlier release (`sudo o2b brain freeze`) and your writes fail with a
permission error since, let the administrator freeze and unfreeze it once more
with this release: the clock of the store is yours again after that. Where the
error names a folder of the log, the folder `clock`, a folder below `locks` or a
file in them, that freeze was the first write of the brain: give the folder back
with `sudo chown -R <your account> <folder>`, where the account is the one that
uses the brain, not that of the administrator.

**A misspelled `visibility` key.** A key that is spelled wrongly, such as
`visiblity: private`, sets no mark. New notes with such a key are refused from
now on. Pages that exist stay as they are, and the page lint reports them as
`misspelled-visibility-key`. To look at pages by name, run `o2b brain validate
--paths <path>`, which exits 1 for such a page, and correct the key in the note.

### New choices

**A host that may only read.** `o2b install --target <host> --read-only
--apply` gives a host one server that refuses every call that writes, and
`o2b update` keeps that choice. A version from before the flag does not: when
an older `o2b` on the same machine runs its own update or install, it writes
both entries again, and its server refuses to start on the new entry. Update
every copy of `o2b` first
([what it does and does not do](cli-reference.md#a-host-that-may-only-read)).

**Words you declare.** With `o2b brain redaction add` you name words that
exports and stored activity rows hide. Rows and results that were stored
before you added a word keep it
([which places](cli-reference.md#words-you-declare-to-be-hidden)).

## Upgrading to 2.6.4

2.6.4 brings the classification of your rules to the pages. In 2.6.3 a
rule's subject (whom it is about) was written to the private partition
whenever the rule had any private history, while About me and `rules.md`
read the shared partition only. A brain that has run for a while holds
most of its rules in both, so the rules its repair and its agents
classified stayed under "Not yet classified" and About me stayed nearly
empty.

**What changes.** A subject now lives where its rule is shown: in
`shared` for a rule the shared partition holds, in `private` for a rule
only `private` holds. Every new classification (an agent's batch,
`brain_feedback` with `about`, your own classification on the command
line) is written there, and so are the holds and strikes of the later
check.

**What the first start of 2.6.4 does.** The new version starts a repair
pass at the first session start, as 2.6.3 did. Its new store rule
`rule-subjects-follow-rules` runs in the detached worker after
`rules-without-subject` and copies each subject that sits in `private`
for a rule `shared` holds to `shared`: the same answer, ranked as the
agent's or the product's it was, with its writer, time and repair
provenance kept, and its hold from About me when it had one. A copy
stands at the time of the classification it copies, so a classification
made later, also one that reaches this machine only after the copy, still
wins, and a hold that arrives later is copied at the next pass. The
original stays where it is. A second pass can still write: a project
subject is copied only once `shared` names its project, and the copies
of the first pass can name a project there for the first time, so the
rules of that project the first pass held back are copied by the next
one. A pass after that writes nothing.

**What you see afterwards.** At the next render (a session start renders
at most once an hour) About me holds the rules classified as about you,
and `rules.md` files the others under their projects and under the
environment. On the next start the agent raises one notice that a repair
changed what the pages show.

What it leaves for you, listed with the reason for each rule in the
result of `o2b brain repair run --json` (the `work` of each rule; `o2b
brain repair status` shows only how many targets each pass found and
wrote):

1. A rule you classified yourself with 2.6.3 whose classification sat in
   `private`: no product record carries your authority, so the repair
   does not copy it. Classify it again (`o2b brain rules classify`); 2.6.4
   writes it where the pages read it.
2. A rule classified under a project whose name `shared` does not hold
   yet but a private source does (a private topic's project, any subject
   in `private`, which may sit there because a write marked its name
   private, or the rule's own private words), in whatever case, width,
   accents or separators (a name of one letter and symbols, or of symbols
   only, as it is written): the name stays out of `shared`, so the rule
   stays under "Not yet classified". It moves once `shared` names the
   project (a pulse board project or a shared topic of that name). The
   same holds for a `brain_feedback` write whose project the write marks
   private: its subject goes to `private`, and so does a later
   classification of that project.

**How to undo.** `o2b brain repair undo --rule rule-subjects-follow-rules`
takes back the copies; the pages return to what 2.6.3 showed. The undo of
a 2.6.3 run or of an agent's batch (`--run <id>`) now takes back the
copies of what it wrote as well.

**What needs you.** Update every machine of the store, the machine that
writes the human view first: a 2.6.3 view writer reads a copy as the
weakest subject (so an older agent's subject of the same rule in `shared`
still wins there) and does not apply a copied hold. Quit and start every
host process so its sessions run 2.6.4.

## Upgrading to 2.6.3

2.6.3 brings existing brains in line by content repairs and changes what
several pages show. The update itself asks nothing of you on a machine
that runs 2.6.2; from 2.6.1, one step of 2.6.2 still applies (the last
item below).

**What `o2b update` does.** It brings your agent hosts in line with the
version that is installed, runs a store migration only if one is still
owed (none is owed between 2.6.x releases), re-points the commands on
PATH, and keeps the pulse watch service running. It runs no content repair.

**What the first start of 2.6.3 does.** A session start of the new
version (also a resume, a clear or a compaction in a new host process), or
the start of a full-scope MCP server of the new version once its first
tool list is answered, compares the repair fingerprint. A device that ran
2.6.1 or 2.6.2 has none, so the first start begins a pass at once:

1. In the foreground, the one device-local rule `obsolete-local-files`
   moves `decide-asked.json` into `repairs/attic/<date>/` in the device's
   state folder (kept fourteen days). This costs a file move.
2. In a detached worker, which the session does not wait for, the store
   rules run in this order: `leaked-test-samples`, `rules-without-subject`,
   `topics-by-project`. On the machine that writes the human view, the
   worker renders the view first when a repair is about to write, so your
   own page edits are read before any repair. The worker reads what the
   rules need once, keeping only what they need (on an invented store of
   about 700 MB a pass peaks below 1 GB), then gives the rules a budget of
   10 s for their own work; the read does not count against it.
   A rule the budget did not reach is owed, and the next session start
   starts another pass. Each rule handles at most 500 targets per pass;
   the rest are found by a later pass, at the first start at least an hour
   after it once anything else changed the store, and a day after it at
   the latest. A rule that fails backs off one hour, doubling to
   twenty-four.
3. The pass records the device's release in the store, so the session
   start of another machine of the store still on an older release says
   once that it should be updated.

Nothing of this runs without a brain store: on a vault-only machine, or
with `O2B_REPAIRS_OFF=all`, no rule runs.

**What you see afterwards.** The two sample decisions a test run left in a
real store, with their review obligations, are gone from `decisions.md`,
its year pages, the history week and the task board. Rules whose words
name one project or hold machine text are filed under that project or
under the environment on `rules.md`; the rest wait for agents, who
classify them in small checked batches. Old topics of the personal scope
show their project and a hub page `hubs/<project>.md`, and topics nobody
touched in 30 days read as dormant. When a repair changed what a page
shows, the next session start asks the agent to raise one notice on the
pulse board; without an agent session, no notice is raised.

The rest is the normal render of this version, not a repair, and comes at
the next render (a session start renders at most once an hour, and the
dream pass renders too): About me holds only rules classified as about
you, so it shows only its introduction and its last line until rules are
classified; `rules.md` lists every rule; the fixed words of every page are
English; topic pages move to `topics/<name>/<name>.md`. An edit you made
on a page an earlier version rendered is not read in: it is kept for
`o2b view recover`, and the page is rendered fresh. Recover such an edit
and make it again on the new page.

**How to undo.** `o2b brain repair undo --rule <id> --as-owner` (or `--run <id>`
from `o2b brain repair status`) takes back what a store rule wrote. The
file `obsolete-local-files` moved has no record to undo: copy it back from
`repairs/attic/<date>/` within fourteen days if you need it. To stop the
repairs: `o2b brain settings set repairs.off all --as-owner` on every machine of the
store, `O2B_REPAIRS_OFF=all` in one environment.

**What needs you.**

1. Quit and start every host process so its sessions run 2.6.3, as after
   every update; a session of an earlier process is refused writes until
   it restarts.
2. Update the machine that writes the human view last: an earlier release
   on that machine still names topic pages by their day.
3. Update every machine of the store: until then the session start of the
   updated ones says which device runs an older version.
4. Nothing for the shared MCP process: it stays off unless you set
   `OPEN_SECOND_BRAIN_SHARED_SERVER=on`.
5. From 2.6.1 only: the Codex hooks changed in 2.6.2, and Codex skips a
   changed hook until it is trusted again, so review and trust the Open
   Second Brain hooks (`/hooks` in the Codex CLI, **Review hooks** in the
   desktop app); `codex exec` skips an untrusted hook without a word. From
   2.6.2 the hooks are unchanged.

## Upgrading to 2.3.1

2.3.1 changes what applies an update of the Claude Code plugin and how
the commands on PATH follow it.

**Only a new host process applies an update or a rollback.** Claude Code
starts a session's hooks and tool servers from the plugin folder of the
version that was installed when its process started (`$CLAUDE_PLUGIN_ROOT`),
and keeps that folder for the life of the process. A reconnect of the
servers (`/mcp`), a resume, a clear or a compaction inside the same process
starts the same folder again, so the session keeps its old version.

After `claude plugin update open-second-brain@open-second-brain` (or an
install of an earlier version):

1. Quit every running host process and start it again: every Claude Code
   window, terminal session and background session. A reconnect or a
   resume is not enough.
2. The first session of the installed version moves the commands on PATH
   (`o2b`, `o2b-hook`, `o2b-mcp`, `vault-log`) to that version: `o2b --version` shows
   it from then on.
3. On a machine that runs the pulse board's watch service, run
   `o2b update` once after that session, so the service runs the installed
   version too: it restarts a service that the installer's unit runs, and
   says `restarted` once the new service names the installed version. A
   service a session started (no unit) is left as it is, and the update's
   `pulse watch service:` line names the command to stop it; the next
   session start then starts the installed version. The checks run before
   anything is changed in an existing unit, which the update rewrites,
   restarts or removes only once it has established that the unit serves
   the same brain store: the unit's store is read from the unit's own file
   (the environment it records and the machine config it names, with that
   config's vault), never from the shell `o2b update` runs in, so a store
   root or a vault set only in that shell changes nothing, and a relative
   path the unit records is read from the folder its service starts in
   (the home for a systemd user unit, `/` for a launchd agent), not from
   the folder the update runs in. A unit that
   serves another store (a machine with two stores) is left as it is, and
   so is one whose store, or this update's, cannot be established: no
   initialized store for this update, a unit that cannot be read, is not
   this product's or was edited with settings this product does not
   write (another setting, section or value form, a continued line, or a
   drop-in folder). A running unit is changed only when this store's
   watch state names its main process: when the manager cannot say
   whether it runs, or the state is missing or names another process, it
   is left as it is with one line; a stopped unit of this store is
   rewritten and started as before. Each such line names `o2b install --target <host> --apply` with
   the right machine config as the way to install the unit for a store on
   purpose. When the service ran before the update and answers no more
   after it while the manager does not answer either, the update exits 1,
   says that the manager did not answer, and names the command that starts
   the service. A unit whose service runs a version newer than the update's,
   or whose main process is not the service this store's state names, is
   left as it is too.
4. A machine whose commands on PATH lead to a checkout (a Codex
   marketplace clone, a Hermes server checkout) does none of this: its
   update replaces the checkout in place.

**An outdated session says so.** From 2.3.1 on, a session whose own hooks
run another version than the one installed for its working folder opens
every session start with one line, also with no vault, and gives it once
more on its next prompt:

```text
Open Second Brain 2.3.2 is installed, this session runs 2.3.1: restart the session to run 2.3.2. A reconnect of the servers or a resume in the same host process keeps 2.3.1.
```

The line names no direction, so it reads the same after a rollback. Its
tool servers refuse every write with `server_outdated`, judged by the
host's install record for their working folder
([`mcp.md`](mcp.md#the-outdated-server-refusal-server_outdated)). A host
whose hooks run through the launcher below (Codex and the adapter hosts)
runs the installed version in its hooks while its server may still be
older: no hook there prints the line, and its agent learns of an outdated
server only from the server's `server_outdated` refusal.

**A checkout whose source files moved says so on its next write.** A tool
server started from a checkout remembers the paths under `src/` and
`hooks/` listed in `package-files.txt` at its code root. When a later list
no longer holds one of those paths, the server refuses its next write with
the `server_outdated` restart message and the reason that source files of
the checkout were removed or moved, and refuses every later write until the
session restarts. Reads are not checked this way: a read that loads a moved
file lazily can fail until the session restarts. Added paths, size lines,
a reordered list and paths outside `src/` and `hooks/` change nothing, and
a list that cannot be read, including one missing a size-ceiling line,
counts as unchanged.

**Sessions of 2.2.0 and 2.3.0 keep their code.** A session of an earlier
release that outlives the update runs and writes with its own version,
may start dream passes, runs its vault maintenance at each of its session
starts and prints no line. Until the first session of 2.3.1 has moved the
commands on PATH, its session start can also point them back at its own
folder. Quitting those processes is the only protection.

**The commands on PATH follow a launcher.** For a plugin-cache install,
`~/.local/bin/o2b`, `o2b-hook`, `o2b-mcp` and `vault-log` (the `.cmd` files
of that folder on Windows) now lead to a launcher of the same name in
`open-second-brain/launcher` of the user data folder (`$XDG_DATA_HOME`, by
default `~/.local/share`, on Linux and macOS; `%LOCALAPPDATA%` on
Windows). The launcher runs `scripts/<name>` of the version folder its
`pointer` file names, and nothing else. Only the installed version moves
the pointer. A session start sets it to its own folder when no pointer
exists, or when the host's install record names that folder: the `user`
entry, or else the entry of the session's project (an install for one
project only follows the last session started there). `o2b install-cli`
and `o2b update` run from that folder set it too. While the record cannot
be read, a session start only repairs a missing or dead pointer, and only
with a version at least as new as the one the dead pointer named. A
session of an older version leaves a pointer that works alone, so it can
no longer move the commands back.

When the host removed the folder the pointer names before a session of
the installed version started, the commands stop with one line on
standard error (exit 127 on Linux and macOS, 9009 on Windows; `o2b-hook`
exits 0 with the same line, so no hook blocks):

```text
Open Second Brain: the version this launcher names is not installed (<root>); start a session of the installed version or run its scripts/o2b install-cli
```

(`<root>` is the folder the pointer names, `no pointer` when the file
is missing, or `an unusable pointer` when it does not hold exactly one
absolute path on one line; the Windows line names no root and names
`scripts\o2b.cmd install-cli`.) Start a session of the installed version, or
run `scripts/o2b install-cli` from its folder under `~/.claude/plugins/cache/`.

The launcher folder and its pointer are this product's own files (mode
0700 and 0600 on Linux and macOS). A launcher whose folder or pointer is
another user's, or another user could change (writable by its group or by
others), or whose pointer is a symbolic link, runs nothing, as root too,
and says so in one line naming `install-cli`, which resets the modes.

`o2b install-cli` run from a plugin-cache folder also moves entries that
lead to a checkout to the launcher. On a Codex or Hermes machine whose
commands lead to its checkout, run `o2b install-cli` only from that
checkout.

**The machine config is private to its user.** On Linux and macOS
`o2b doctor` fails on a machine config that group or other users can
access, until it is narrowed (`chmod 600 <path>`); `o2b update` narrows
such a file itself and says so in its `machine config permissions:` line.
See [the brain store](brain-store.md) for every writer's mode.

## Upgrading to 2.1.0

2.1.0 adds a task board ([board.md](board.md)). Nothing needs to be run or
moved; this is what you notice:

1. **Agents are asked to record open work.** The memory rules of every host
   now ask the agent to capture a session's next steps, the requests of
   yours it did not finish (in your words), its promises and what waits for
   someone else, with the `brain_board` tool. Cards appear on the board as
   they do; `brain_session_checkpoint` turns its next steps into cards too.
2. **Sessions in a project start with up to three ready titles.** A session
   whose directory is a linked directory, or a git repository without any
   link, starts with a `## Ready on the board` block holding the titles of
   that project's ready cards on this machine. A session with no project
   gets nothing.
3. **Every card is private and stays on the machine that created it.** The
   board is written to this machine's own shards of the private partition
   and is served at local reach only: another machine of yours starts with
   an empty board, a remote agent gets one fixed refusal, and a machine
   without the private partition has no board.
4. **Nothing of the board is written into the view folder by default.** The
   vault board is off. With `board.vault_board: on` the view writer writes
   `board.md`, `board.base`, `board-cards/` and `board-projects/` into the
   view folder, or `o2b-board.md`, `o2b-board.base`, `o2b-board-cards/` and
   `o2b-board-projects/` when one of those names is already a file of yours.
   These files are views: they show the shared pledges, obligations and
   milestones only, never a card, and an edit of them is replaced at the
   next render and kept recoverable with `o2b view recover`.
5. **Obligation pages gain `last_due`.** Every completion now records the
   due date it completed. A completion before the due date moves the next
   due date past that occurrence, for `o2b brain obligation done` and the
   `brain_obligation` tool too: a daily obligation due tomorrow and
   completed today is next due the day after tomorrow, not tomorrow again.
6. **"Show the board" may open a browser page or Obsidian.**
   `o2b brain board open`, or asking your agent to show the board, writes
   an HTML page into this machine's own state folder and opens it in your
   browser, on a desktop session of this machine (a remote shell or a
   session without a display gets the text); with the vault board on, a
   board of shared items only may open in Obsidian instead.
7. **Projects are named by their key.** The board names a project by the
   key of its directory name (`My App (v2)` is `my-app-v2`), so two
   directories with one name are one project.

The settings that switch each part off, set with
`o2b brain settings set <key> <value>`:

| Part | Setting |
| --- | --- |
| Capture by agents and by the dream pass | `board.capture off` |
| Ready titles at session start | `board.session_cards 0` |
| The vault board | `board.vault_board off` (the default) |
| The item notes and `board.base` of the vault board | `board.vault_notes off` |

Opening a page is a setting of each machine: `board_open_command: none` in
the machine config (or `OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND=none`) opens
nothing, and `board_surface: text` (or `OPEN_SECOND_BRAIN_BOARD_SURFACE=text`)
keeps the board in the text answer.

## Upgrading to 2.0.2

2.0.2 renames the folder the readable pages are written into: the vault's
`o2b-memory/` folder is the default now, and the `brain-view/` folder of
2.0.1 is renamed to it by the machine that writes the view, with no command
to run and nothing to move by hand. A machine whose `view_target` names
another folder keeps that folder, and a `brain-view/` folder that holds a
file of your own keeps its name: the pages are written into `o2b-memory/`
and one line says which file stayed where it was.

## Upgrading to 2.0.1

2.0.1 finishes the move from 1.x by itself and makes the brain reach every
machine through the vault's own sync. Update each machine and start an
agent session on it. At a start, in the background, in this order:

1. **The brain moves into the store.** With a vault and no `store_root`,
   the brain store lives in the vault's hidden folder
   `.open-second-brain-store/`, so the sync you already use carries it to
   your other machines, provided it carries hidden folders. A machine
   still on the `Brain/` tree imports it, as a first machine or, when the
   store has arrived from another machine, as a later one that adds only
   what it alone has.
2. **The pages are written** into the vault's `brain-view/` folder
   (`about-me.md`, weekly history, decisions, topics), unless
   `view_target` names another folder or `none`. The folder was renamed
   to `o2b-memory/` in 2.0.2; see
   [Upgrading to 2.0.2](#upgrading-to-202).
3. **The legacy tree leaves.** `Brain/` and `.open-second-brain/` move
   into a dated archive in the machine's device-local state, never
   deleted, as soon as every machine that wrote them has switched or is
   retired and their records have arrived: on a brain only one machine
   used, in the same update. Each machine removes its own copy; a sync
   tool that propagates deletions removes it on the others first.

The session start tells this story in plain words, in at most one line a
day: that the brain moved, what blocks the next step (a failure, a store
outside the vault, or a store that has not arrived), or which machine the
tree still waits for. `o2b status` and `o2b brain doctor` show the full
state every time.

### A machine that switched on 2.0.0

2.0.0 kept the store of a machine that switched at the per-user folder
outside the vault (`~/.local/share/open-second-brain/store` on Linux),
which nothing syncs, so no other machine ever received it. 2.0.1 does not
move it by itself: a move that races running agent sessions, processes of
the old release and the sync tool cannot be made safe at a session start.
Until it moves, the machine keeps using that folder, its session start
says so once a day, and `o2b status` and doctor (`store-outside-vault`)
say it every time. The other machines wait for it and name it.

To move it, on that machine:

1. Close every agent session (Claude Code, Codex, Hermes, OpenClaw and
   any other client that runs Open Second Brain) and wait for running
   `o2b` commands to finish.
2. Optionally look first: `o2b store move-into-vault --dry-run` prints
   where the store goes, how many files it copies, what the vault folder
   holds now, and whether anything still writes the store.
3. Run `o2b store move-into-vault`.

The command refuses, and changes nothing, when the store is not at the
default folder outside the vault (a `store_root` you set is never moved),
when no vault is configured, or while anything writes the store (an
append, a dream pass, the automatic migration or removal): it names what
writes and asks you to close the sessions; it never waits. Otherwise it
copies every file into the vault folder, compares every byte, binds the
machine to the new folder, compares again, and commits: the store id,
record ids and device id stay the same, and the old folder is kept as an
inactive recovery copy that is never written again. It prints how long it
took and where the recovery copy is. On the 410,000-record brain this was
tested with, a 429 MB store moved in about two seconds.

A crash at any step leaves the old folder in use; run the command again.
A process of an older release that kept running and wrote to the old
folder after the move leaves those records there: the session start says
so, and `o2b store move-into-vault` (or `--carry`) carries them over,
once. A store with another id already in the vault folder is never merged
with this one: the command stops and says so. Details:
[brain-store.md](brain-store.md#the-store-moves-into-the-vault).

### What can need you

1. **A machine that never updates.** The tree waits for it, and the daily
   line names it with the day it was last seen. A machine silent for 30
   days is retired by itself; one that is gone for good sooner:
   `o2b store device retire <device>`.
2. **A sync tool that skips hidden folders.** Obsidian Sync does: the
   store cannot arrive, and the waiting machine says so. Move the store to
   a folder another tool syncs, on every machine, in the order of
   [Moving the store out of the vault folder](brain-store.md#moving-the-store-out-of-the-vault-folder):
   first copy it out of the vault folder on the machine that holds it and
   check that `o2b store path` prints the same store id with `store_root`
   set, then set `store_root` on each other machine only once the folders
   have arrived there and it prints that id too. A machine whose
   `store_root` points at an empty folder makes a new store with another
   id.
3. **Private records.** Every machine that receives the vault with its
   hidden folders receives the store's `private/` partition too, as it
   received the private pages of the legacy `Brain/` tree. Setting
   `store_root` does not stop that:
   a machine that must not hold private records keeps
   `.open-second-brain-store/private/` out of its vault sync before it
   receives the vault, and deletes a copy that already arrived (see
   [brain-store.md](brain-store.md#syncing)).
4. **Two machines that create the store at once.** A vault with an
   identity marker (`Brain/vault-id.json`, which every 1.x `o2b init`
   wrote) gives both the same store id. Without one, they agree only when
   both hold the same oldest log shard; let one machine migrate and sync
   the store before starting the other.

A machine with `store_root` set, or with no vault, keeps its store where
it is. `auto_legacy_removal: false` keeps the tree until you run
`o2b brain migrate-store --remove-legacy`; `auto_store_migration: false`
keeps every step off. The recovery copy of a moved store is not removed
by itself. Delete the old folder by hand only once every agent session
that ran before the move has ended, `o2b store move-into-vault --carry`
says nothing waits there, and the vault store has synced to your other
machines: lines an older process wrote there after the move exist nowhere
else until they are carried.

## Upgrading to 2.0.0

2.0 makes dream a property of the brain instead of one agent's schedule,
and treats every supported agent the same. Most of the upgrade happens by
itself; four things need a decision from you, and two breaking changes
affect Hermes users.

### 1. Install the new version

1. A plugin or clone install takes the new version by the host's own plugin
   update or a pull of the clone, then `o2b update` (see "For operators"
   below).
2. A registry install takes the new version with
   `bun add -g open-second-brain`. Doctor then reports each host
   registration that is older than the running version, with the repair
   command `o2b setup --target <host> --apply --yes`.
3. Upgrade every machine that shares a brain before you rely on the dream
   owner: an older binary does not know the owner gate. Upgrade one machine
   first, and let its brain-store migration finish and sync before you
   upgrade the others, or set `auto_store_migration: false` on the others
   until then.

### 2. The store migration

A machine that still keeps its brain in the vault's `Brain/` tree moves it
into the brain store on its own: the session start and the MCP server
start hand the move to one background worker after its dry run. `o2b
update` runs the same migration when one is pending (skip it with
`--skip-store-migration`). What it does, and when a person has to step
in: [brain-store.md](brain-store.md#automatic-migration).

From 2.0.1 the rest follows by itself too, with no command to run: the
pages appear in the vault's view folder (`brain-view/` in 2.0.1,
`o2b-memory/` since 2.0.2) and the legacy tree leaves
once every machine has switched (see
[Upgrading to 2.0.1](#upgrading-to-201) and
[brain-store.md](brain-store.md#the-removal-without-a-command)).

### 3. Choose the dream owner

A brain from 1.x has no dream owner record. Until you adopt it, live
passes run from any device as before, with the `non-primary-dream-run`
warning when a declared `primary_agent` differs from the caller. Adopt it
on the machine that should own dream:

```bash
o2b dream owner --here --agent "<agent-name>"
```

From then on this is a breaking change: a live pass on any other device
(`o2b brain dream`, its staged `stage`, `apply`, `discard` and
`retriage`, `--step heal-enrich`, `brain_dream`, the maintenance lane's
dream task) is refused with `dream_not_owner` instead of warned about.
Dry runs still answer everywhere. Doctor names a declared `primary_agent`
as the requested owner (`dream-owner-unbound`). `o2b brain set-primary
<name>` now changes the owner's agent on the owner's device and refuses
elsewhere.

### 4. The rule that no longer decides

In 1.x a fixed rule routed records to topics, named new topics and stood
in for an unanswered closed question. In 2.0 it does not (breaking):

1. A closed question waits in the dream work queue until the decision
   model or the dream agent answers it.
2. A new topic is created only when its group is approved and its title
   and goal are written by the dream agent.
3. A rollup summary is written by the dream agent; the model step a 1.x
   pass printed and lost is now a queued item.

To get answers, set and verify a dream agent on the owner's machine
(`o2b dream agent set`, `o2b dream agent check`; no presets ship), and
optionally configure a decision model for the closed questions. Until
then, doctor reports `dream-agent-unset`, `dream-questions-waiting` or
`dream-queue-no-executor`, and `o2b dream queue` shows what waits and why.
Model-written text is applied by the next pass by default; set
`dream.apply_drafts` to `review` to approve it first, with `--as-owner`
outside your own terminal. See
[dream.md](dream.md).

### 5. Dream starts by itself

The first session of a day on the owner's machine starts the day's pass;
no scheduler is needed. A cron job or a Hermes job that runs `o2b brain
dream` or the maintenance lane on the owner's machine keeps working: both
record the day, so at
most one of them does the day's work, and the job can be removed. To turn
automatic dream off, set the shared setting `dream.auto` to `false`, or
`OPEN_SECOND_BRAIN_DREAM_AUTO=false` on one machine. `o2b dream status`
shows the state of the day.

A pass after a silence now replays the missed days one at a time
(see [dream.md](dream.md#catch-up-after-missed-days)). One rule changes on
the way (breaking): evidence confirms a trial only when its event time is
not after the trial's deadline. A rule whose first applied evidence came
after its trial window retires as expired, although that evidence still
counts in its totals.

### 6. Hermes users: the two breaking changes of agent parity

1. **Scheduler recipes no longer read `~/.hermes/.env`.** The scripts the
   recipes print source the Open Second Brain env file
   (`${XDG_CONFIG_HOME:-$HOME/.config}/open-second-brain/env`) and print
   crontab and systemd forms only. A schedule that relied on the Hermes
   env file needs `OPEN_SECOND_BRAIN_ENV_FILE` set to that file, or its
   keys copied into the Open Second Brain env file.
2. **`o2b discipline install` and `o2b discipline uninstall` are
   removed**, with the packaged report script and the Telegram format.
   `o2b discipline report` prints plain Markdown, and doctor reports its
   verdict as advice. Jobs the removed installer left in Hermes call the
   removed script and fail on their next run. Doctor and the uninstall
   plan list them and change nothing; remove an unwanted job with
   `hermes cron remove <id>`, or schedule `o2b discipline report` with a
   scheduler recipe.

The uninstall plan lists Hermes steps only when a Hermes integration is
installed. The optional Hermes digest delivery job is described in
[hermes-cron.md](hermes-cron.md).

## Upgrading from 0.x to 1.0.0

1.0.0 is the first major release and ships exactly one breaking
change: the 18 hidden MCP alias tools left over from the token-diet
consolidation are removed. They were already absent from `tools/list`;
since 1.0.0 calling one through `tools/call` answers an INVALID_PARAMS
tombstone naming the replacement instead of executing. Everything else

- CLI verbs, config keys, on-disk formats, the search schema ladder -
  is unchanged and now formally frozen under the stability policy
  ([`docs/stability.md`](stability.md)).

Migrate by switching each removed name to its consolidated tool with
the matching `view` argument; every other parameter keeps its old name
and meaning:

| Removed tool              | Replacement                                        |
| ------------------------- | -------------------------------------------------- |
| `brain_digest`            | `brain_brief` with `view: "digest"`                |
| `brain_daily_brief`       | `brain_brief` with `view: "daily"`                 |
| `brain_morning_brief`     | `brain_brief` with `view: "morning"`               |
| `brain_weekly_synthesis`  | `brain_brief` with `view: "weekly"`                |
| `brain_monthly_review`    | `brain_brief` with `view: "monthly"`               |
| `brain_operator_summary`  | `brain_brief` with `view: "operator"`              |
| `brain_timeline`          | `brain_analytics` with `view: "timeline"`          |
| `brain_attention_flows`   | `brain_analytics` with `view: "attention_flows"`   |
| `brain_belief_evolution`  | `brain_analytics` with `view: "belief_evolution"`  |
| `brain_concept_synthesis` | `brain_analytics` with `view: "concept_synthesis"` |
| `get_active_schema_pack`  | `schema_inspect` with `view: "active_pack"`        |
| `list_schema_packs`       | `schema_inspect` with `view: "packs"`              |
| `schema_stats`            | `schema_inspect` with `view: "stats"`              |
| `schema_lint`             | `schema_inspect` with `view: "lint"`               |
| `schema_graph`            | `schema_inspect` with `view: "graph"`              |
| `schema_explain_type`     | `schema_inspect` with `view: "explain_type"`       |
| `schema_review_orphans`   | `schema_inspect` with `view: "orphans"`            |
| `reload_schema_pack`      | `schema_inspect` with `view: "active_pack"`        |

`o2b brain doctor` scans your vault-side surfaces (Brain notes, root
instruction files such as `CLAUDE.md`/`AGENTS.md`, installed
`.claude/skills/`) and warns with the exact replacement for any stale
reference it finds (`removed-tool-reference`).

## Upgrading to 1.91.0

No step is required. This release is additive: a new one-off pledge page
family, two new MCP tools, a new section on the today dashboard, and three
opt-in machine-local config keys whose defaults leave an unchanged install
byte-identical. Two existing outputs gain members, and one opt-in hook joins
the UserPromptSubmit row set; all four changes are written here rather than
left to be discovered at the terminal.

**A new page family: one-off pledges at `Brain/pledges/<slug>.md`.** A pledge
is a promise read in prose: a title, a promise text, a due date, the source
page it was read from, and evidence quotes the kernel verified against that
source at write time, so a stored quote is one the source contained when the
pledge was written. The frontmatter keys are `title`, `created_at`, `due`,
`source`, `evidence`, `promised_to`, `fulfilled`, `agent`, plus `visibility`
inherited from the cited source page when it carries one; the word
`commitment` keeps meaning the epistemic tier and appears nowhere in this
family. `promised_to` is a new relation token in the shared vocabulary, so the
existing frontmatter-relations ingest projects counterparty edges with no new
projection code. Search admission of the new directory is automatic. Removing
a pledge archives it under `Brain/pledges/archive/` with a collision suffix.

**Two new MCP tools, `brain_pledge` and `brain_intake_pledges`.** The first is
direct CRUD over the family - `add`, `fulfill`, `list`, `show`, `remove` -
mirroring the `brain_obligation` operation shape. The second is the extraction
intake: the agent posts typed pledge extractions citing one source page, the
kernel validates every item before writing anything (a batch with one invalid
item writes no page), commits idempotently, anchors counterparty names
server-side against canonical-scope entities, and reports names that anchor
nowhere instead of storing them. The batch is capped by name: at most 100
pledges per intake, at most 32 counterparty names per pledge, and no
counterparty name longer than 200 characters - a batch over a cap refuses
whole. The kernel never calls a model. Both tools answer at the caller's
reach: below local reach a withheld pledge page reads exactly as an absent
one.

**A pledges section joins the today dashboard, and two existing outputs gain
members.** `o2b brain today` and `brain_brief` `view="today"` now render a
`## Pledges` section between obligations and open loops - due-sorted open
pledges with an overdue flag and days-until-due - and the rendered totals gain
the lines `Pledges:` and `Pledges overdue:`. The `--json` envelopes gain the
same data additively: the `totals` object carries two new keys,
`pledgesTotal` and `pledgesOverdue`, and the `brain_brief` `view="today"`
response gains a `pledges` member beside `obligations`. Consumers that
enumerate these objects see the new keys; nothing existing changed value or
moved. A page the caller may not read drops from the section before totals are
derived, identical to absent.

**The counterparty brief hook is opt-in and off by default.** With
`counterparty_brief_enabled: "true"` in the machine-local main config (or the
env override `OPEN_SECOND_BRAIN_COUNTERPARTY_BRIEF_ENABLED`; the default is
off), a UserPromptSubmit hook reads each submitted prompt and, when it fires,
injects one `additionalContext` block: at most three shareable items
about a counterparty the prompt names - open pledges promised to that entity
first, then recent non-private preference pages whose bodies anchor it - each
carrying its source page. It fires only when ALL of the following hold: the
prompt contains at least one token from the operator-declared
`counterparty_brief_triggers` list (a comma-separated machine-local main
config key in the operator's own language; nothing ships a built-in word
list, and an absent or malformed list keeps the brief inert); exactly one
canonical-scope entity matches the prompt by name or alias (zero or several
matches abstain); and it is the first qualifying prompt of the session - the
injection ledger suppresses repeats, so later turns in the same session emit
nothing. A page whose visibility carries the reserved `private` token never
surfaces whatever the caller's reach, and a prompt without a real session id
never writes the ledger. The hook is registered for Claude Code, mirrored
for Codex, and included in the Grok hook install; flag off keeps its stdout
byte-identical to an install without it.
To turn the brief off, set `counterparty_brief_enabled: "false"` or clear the
trigger list; per-hook detail lives in `hooks/README.md`. One limit stated
plainly: a readable page may name a private page in its own words, and they
are not rewritten.

**`brain_context_pack` gains an opt-in `entity_facts` section, off by
default.** With `entity_facts_context_pack: "true"` in the machine-local main
config (or the env override
`OPEN_SECOND_BRAIN_ENTITY_FACTS_CONTEXT_PACK`; the default is off), the pack
response gains a conditional `entity_facts` member: the canonical-scope
entities anchored from the pack query, at most three, each listing only the
ids of candidates the pack already kept whose bodies anchor it, so the
section is a rollup over work the pack already did and never a second recall
lane. An entity page the caller's view refuses reads as absent, so a
withheld entity never surfaces its rollup. With the key off - the default -
packs are byte-identical to the previous release, and the other consumers of
the same core are untouched.

## Upgrading to 1.84.0

No step is required. Hybrid search now starts its semantic lane before the
keyword lanes run and joins it where the serial await stood, so the query
embed is hidden behind the keyword work; results, warnings and the
query-cache keys are byte-identical, and no configuration changes. The new
surfaces are additive options: `search --explain` reports `overlapped_ms`
(how much of the embed round trip the keyword lanes hid) only while the
flag is on, and the bench latency family reports the same figure only for
runs whose questions attempted the semantic lane. One absence is expected:
a warm query-cache hit serves the answer before the lanes start, so the
timing sink never fires and a cached answer's `--explain` output carries
neither `overlapped_ms` nor `semantic_attempted`; a fresh keyword-only run
still reports `overlapped_ms: 0` and the semantic attempt as false.

**`brain_context_pack` accepts `packing_policy`, strictly opt-in.** The new
MCP argument lets a caller name which candidate population claims the pack's
existing `max_tokens` budget first - the preference-derived pages
(`facts_first`) or the retired pages (`retired_first`) - and a policy against a
vault where one lane holds no candidate is refused by name. Omitted, it
changes no bytes of any response, receipt, telemetry record or prompt-prefix
metric; named, the response gains a `packing` accounting object and the
receipt and telemetry budget metadata gain a `packing_policy` member of the
frozen two-value vocabulary. There is no CLI flag and no config key - the
knob rides the MCP tool only, following the `query_mode` parity precedent.

**Standing-instruction facets are opt-in on the attention flow
evaluation, strictly read-only.** Callers that evaluate the
`standing_query` action keep the legacy `pref-<slug> (scope)` output
byte for byte unless they name `standingInstructionFacets`; named, a
surfaced preference whose `evidenced_by` evidence joins to a signal
`session_ref` gains a first-mention annotation, and preferences whose
join does not resolve stay unannotated rather than implying an origin.
No preference is admitted that the plain lane would not already deliver,
and the lane performs zero writes. The new `standing_instruction` bench
category exists to measure that join; runs without such questions
produce byte-identical reports and output.

## Upgrading to 1.83.0

Nothing below needs a migration step. Every new surface in this release

- the per-source-session search pool cap, the usage-ordered skill
  offers, the seeded LongMemEval sampling flags - ships default off and
  is byte-identical when off, so an existing install behaves exactly as
  before until an operator opts in. The one exception is written here
  rather than left to be discovered at the terminal.

**The first `o2b install --check --target opencode` after the host
writes an `mcp.servers` object reports `drift`.** OpenCode V2 hosts read the native `mcp.servers` config
shape, and the opencode adapter now registers there when that object
exists instead of always writing the legacy top-level `mcp` key. An
install that never sees an `mcp.servers` object is unaffected - the
legacy shape stays byte for byte what earlier releases wrote. When the
host (or the operator) adds the object to a config this integration
previously owned, verification - which works by re-construction - no
longer reproduces what is on disk, so the check drifts once. **Fix:**
`o2b install --target opencode --apply --yes` (or `o2b update`). Add
`--force` only when it says that you changed our entries by hand: it
writes them again over your change. The re-apply registers the two
servers under `mcp.servers` and removes the shadowed legacy copies of
its own two keys from the top-level block; user-authored config is never
touched.
Details in [`install/opencode.md`](../install/opencode.md#config-shape-since-v1830).

## Upgrading to 1.76.0

No step is required. Searches and session starts now keep the search
index current on their own: an index older than a minute gets one
background incremental run. If you scheduled `o2b search index` or
`o2b search reindex` only to keep keyword search fresh, that job can go;
keep it if it computes embeddings. To turn the background runs off, set
`search_freshen_interval_s: "0"`.

## Upgrading to 1.73.0

No step is required unless you set a positive `embedding_cost_gate_usd`
on a model with no known price, run a model the curated table does not
list, or want to send extra request fields to your embedding endpoint.

**Hooks and MCP searches under a positive gate fall back to keyword-only
and say so.** The query embed of a search that is not at local reach
(every MCP tool and the recall-inject and gap-promote hooks) now passes
the same price gate as the embedding runs of 1.72.0. With a positive
`embedding_cost_gate_usd` on a model with no known price, a hybrid
search answers keyword-only and records `semantic-cost-unpriced` in its
trail, a hook names the code on its local audit line
(`retrieval_degraded`), and an explicit semantic search fails with
`EMBEDDING_COST_UNPRICED`. `o2b search` at the CLI runs at local reach
and is unchanged. Declare the price of a self-hosted model to keep the
semantic lane:

```yaml
embedding_price_model: nomic-embed-text:latest
embedding_price_usd_per_mtok: 0
```

`brain_tune` now refuses to save a winner measured without the semantic
lane, and recall feedback on such a search no longer moves the learned
weights.

**Declare the input window of an uncurated model.** Of a query longer
than the model's input window, and of any query of 500 characters or more,
the last question is embedded, else the last sentence, else the end
(`semantic-query-shortened`). A part that is still longer than the window is
cut to it (`semantic-query-truncated`). For a model the curated table does
not list the window is unknown and nothing is cut to it; set
`embedding_input_window_tokens` to the model's window (in its own
tokens) so long queries are cut and disclosed instead of truncated or
refused silently by the server. The key is refused for the `local`
provider.

**Extra request fields need `openai-compat`.** `embedding_extra_body`
takes one JSON object, is sent only by the `openai-compat` provider
(refused for others, inert for `disabled`), refuses `model`, `input` and
`encoding_format`, and a `dimensions` field needs `embedding_dimension`
set to the same width.

**Upgrades refuse a file edited after the plan was read.**
`o2b brain upgrade --apply` and the automatic upgrade worker now apply
the plan they computed. When a managed file changed in between, nothing
is overwritten: re-run `o2b brain upgrade --dry-run` and apply the new
plan. Under `--apply --json` a refusal prints
`{ "ok": false, "error", "run_id", "drifted" }`. In the `--dry-run --json`
plan, a file that does not exist yet still reports `before_size: 0`.

`brain_recall_feedback` gains an additive `degraded` array, and
`brain_context_pack` in `semantic` mode resolves an omitted reach to
remote and counts the instruction prefix in `query_tokens`.

## Upgrading to 1.72.0

No step is required unless you set a positive `embedding_cost_gate_usd`,
left a numeric search setting blank, or an integration reads the JSON embedding cost estimates, which can now
be `null` whatever the gate (see below).

**A positive cost gate now refuses a model with no known price.**
Before this release, a model missing from the built-in price table was
priced at $0, so a gate never stopped it. Now its price is `unknown`,
and an embedding reindex, maintenance reindex or vector backfill with
pending chunks on that model is refused with `EMBEDDING_COST_UNPRICED`
while the gate is positive. This affects local servers (Ollama, LM
Studio, llama.cpp) and any model the table does not list. Run
`o2b search check`: it names the model and the keys to set. Declare the
price once to restore unattended runs:

```yaml
embedding_price_model: nomic-embed-text:latest
embedding_price_usd_per_mtok: 0
```

`0` declares the model free; use the provider's real rate otherwise.
`--force-cost` (MCP `force_cost`) passes a single run without a
declaration. With the gate at 0, the default, nothing is refused.

**Unknown prices read as unknown.** Where an estimate used to print
`$0.0000` for an unlisted model, the maintenance banner, the backfill
dry run and `search status` now print `price unknown`, and the JSON
estimates (`estimated_cost_usd`, `estimated_usd`, the status refresh
estimate) are `null`. A consumer that read `0` as free must treat `null`
as unknown. The backfill's `estimated_cost_usd` used to be omitted for an
unknown price and is now always present. Spend receipts, the
`maintenance_spend` metric, the backfill JSON and the status JSON gain
`price_source` (`refresh_price_source` on status); journal rows written
before this release list their price source as `unrecorded`.

**Edits re-embed less.** An edited note keeps the vectors of its
unchanged chunks, so the next embedding pass pays only for what changed.
Nothing needs reindexing to benefit.

`o2b search vector-backfill` gains a repeatable `--path`, and
`brain_context_pack` gains `query_mode: "semantic"`; both are additive.

**Blank numeric settings and long feedback queries are refused.** A
whitespace-only `embedding_cost_gate_usd` or `search_rerank_min_score`
(in config or through its env twin) used to read as 0; it now fails config
resolution with `INVALID_INPUT`, so remove the key or give it a number.
`brain_recall_feedback` now enforces its advertised 2000-character `query`
cap and refuses a longer query with `INVALID_PARAMS`.

## Upgrading to 1.71.0

No step is required. Three changes are visible to an operator who runs
with `recall_inject_enabled` on, and one to every Claude Code and Codex
install.

**The recall brief no longer repeats notes within a session.**
`recall_inject_dedupe` (env `OPEN_SECOND_BRAIN_RECALL_INJECT_DEDUPE`)
defaults to `true`: with a host that sends a `session_id`, a note span
already shown in the session, by an earlier brief or by the SessionStart
digest, is not injected again until the next SessionStart, and a prompt
whose candidates were all shown before abstains with
`all_already_injected`. Set `recall_inject_dedupe: "false"` (or `"0"`) to
restore the previous behaviour. See "Session dedupe and slices" in
[`decision-models/recall-inject.md`](decision-models/recall-inject.md).

**The recall caps are configurable.** `recall_inject_max_notes`,
`recall_inject_max_chars`, `recall_inject_time_budget_ms` and
`recall_inject_confidence_floor` keep their previous values as defaults;
an out-of-range value keeps the default and is named (by its env
variable when it came from the env) as `config_invalid` on the audit
line.

**Recall slices are opt-in vault policy.** A `recall_inject:` block in
`Brain/_brain.yaml` is new and absent from the generated template; a vault
without it recalls exactly as before. A malformed block makes
`_brain.yaml` fail to load, and the recall decision then ends in `error`
with fault `retriever_failed` until the file is fixed. The contract is in
[`cli-reference.md`](cli-reference.md).

**A new `reground-deliver` hook is registered.** The Claude Code and
Codex hook manifests run it on every `PostToolUse` and `UserPromptSubmit`
event. It does nothing unless `reground_parts_enabled` is on (default
off), and it checks that flag before resolving the vault. Turn the flag
on to have an oversized SessionStart payload split into parts instead of
emitted whole; the keys and the receipt fields are in
[`cli-reference.md`](cli-reference.md) and
[`observability.md`](observability.md).

**Hook-state files are private and some are renamed.** The per-session
files under `.open-second-brain/hook-state/` are now written with mode
`0600`, because the re-grounding queue holds parts of the SessionStart
payload. Existing files become private on their next write; a file never
written again stays as it was until the prune removes it. A session id
that is not already a lowercase slug (one with upper case, separators or
more than 64 characters) now gets a file name with a hash suffix, so two
such ids no longer share a file. Claude Code and Codex session ids keep
their file names. A host that sends other ids starts its hook state
afresh once after the upgrade: once-per-session nudges can repeat in an
open session, and the old file is pruned after seven days.

The last-good SessionStart snapshot under
`.open-second-brain/inject-cache/` and the search session focus file are
written with mode `0600` as well, and setting a focus answers
`INVALID_INPUT` when a directory on the way to the focus file is a
symbolic link. A search `path_prefix` that starts with a drive letter is
now refused with `INVALID_INPUT`, like one containing `..` or starting
with `/`.

## Upgrading to 1.70.0

One step is required for Hermes users: update the `o2b` CLI and the
Hermes plugin together. Seven changes are visible to an operator or a
client.

**Update `o2b` and the Hermes plugin together.** The Hermes plugin now
launches its MCP bridge as `o2b mcp --harness hermes`, and an `o2b`
older than 1.70.0 refuses `--harness` as an unknown flag, so the bridge
does not start; the bridge's stderr in the gateway log names the flag.
The `o2b` links that `scripts/o2b install-cli` creates follow the
plugin; an `o2b` installed some other way must be updated as well. The
Claude Code plugin's two MCP registrations gain `--harness claude-code`
in the same release, so they need no step.

**Hermes settings come from the profile on a multiplexed gateway.** With
`gateway.multiplex_profiles: true`, `VAULT_DIR`, `VAULT_AGENT_NAME`,
`VAULT_TIMEZONE`, `OPEN_SECOND_BRAIN_CONFIG` and
`OPEN_SECOND_BRAIN_MCP_TIMEOUT` are read from each turn's profile scope
(the profile's `.env`), no longer from the gateway process environment.
A profile that relied on the launch profile's environment now falls
through to the Open Second Brain config chain instead; move such a
setting into that profile's `.env`. The gateway log names each ignored
variable once with a WARNING. A single-profile gateway is unchanged.
See "Multiple Hermes profiles" in [`install/hermes.md`](../install/hermes.md).

**`hermes open-second-brain config` prints the settings source first.**
The first line is now `settings_source: ...`, naming the source this
command resolved from (`profile scope (multiplexed gateway)`, or
`process environment` with a note that a multiplexed gateway reads each
profile's `.env`), and `config_path:` follows it; when no profile
scope is bound, the named error replaces the path. A script that reads
`config_path:` from the first line must look for it by name. On a
multiplexed gateway each profile identity (vault, agent name, timezone,
config path and timeout) gets its own `o2b mcp` child, so the gateway
runs more child processes, and a child whose identity changed (for
example after an edited `.env`) stays alive until the gateway exits. A
call with no bound profile scope reports a `ProfileScopeError` naming
the variable, and `prefetch` omits the vault reminder for that turn with
one WARNING.

**Scoped operator rules.** Files under `Brain/standing-rules/project/`,
`Brain/standing-rules/harness/` and `Brain/standing-rules/host/` are
now rendered for the matching project, harness and device, after the
operator standing rules, in the SessionStart hook (project and host
only) and in `brain_context`, for a local caller only. A vault without
the directory renders exactly as before. The block is charged against
`active.inject_budget_chars` and capped by the new
`active.scoped_rules_max_chars` (default 2,000); the hook receipt's
`budget` block gains `scoped_rules_chars`, and `brain_context` gains an
optional `scoped_rules` key. Every write path now refuses paths inside
`Brain/standing-rules/`. See "Scoped operator rules" in
[`how-it-works.md`](how-it-works.md).

**`o2b mcp --harness <id>`.** A new optional flag naming the harness;
an unknown value exits `2`. `--host-target` now also stands in for it
when it is absent, and a refused `--host-target` value is now echoed as
a JSON string with its control characters escaped, as a refused
`--harness` value is; a script that matches the raw value on stderr must
match the quoted one.

**More brief and doctor counts answer at the caller's reach.** Below
local reach `brain_brief` `view="today"` no longer lists an open loop
or obligation from a page the caller cannot read, `view="monthly"`
counts from the events the caller may see, `view="operator"` computes
its doctor and digest counts, top actions, verification entries and
trust verdict from what the caller may see, and the `brain_doctor`
removed-tool warning cap, `uncertain` cap, stale-dependency counts,
concept-gap and contradiction detectors and instruction-file warnings
leave out what the caller cannot read, and the `brain_doctor` `repair`
preview plans from the same checks. `brain_obligation`,
`brain_intention`, `brain_health`, `brain_trigger` scans,
`brain_stale_scan`, `brain_review_candidates`, `brain_intent_review`,
`brain_retention`, `brain_tension` and `brain_context_receipts` answer
the same way. A local caller and the CLI see no change.

**A remote client runs only a dry dream.** Below local reach (an HTTP
bind on a non-loopback interface) `brain_dream` serves a dry run and
refuses a real pass, a step and the staged lifecycle, and
`brain_maintenance` refuses `run`; schedule them on the vault's own
host (`o2b brain dream`, `o2b brain maintenance run`, or a stdio or
loopback client). The lifecycle (including the chain tip), expire,
evidence, feedback, derived-fact, decision, label, scaffold, dead-end,
diarize, hygiene refresh and anticipatory-context tools treat a page the
caller cannot read as absent, and a write aimed at such a page is
refused before anything is written.

**Derived pages keep the visibility of their sources.** A preference
the dream pass drafts from signals reserved with `visibility`, or that
supersedes or rebuts a reserved record, now carries the strictest
`visibility` of those sources, and a tension page carries the stricter
`visibility` of its two source notes, refreshed when it is detected
again. Such pages were written without a `visibility` line before, so
they may now be withheld from a remote caller.

## Upgrading to 1.69.0

No step below is required. Ten changes are visible to an operator or a
client.

**CSV, TSV and HTML files are planned by default.** `o2b brain
batch-plan` and `brain_ingest_batch_plan` now discover `.csv`, `.tsv`,
`.html` and `.htm` files beside the Markdown and plain-text ones, and a
planned file of one of these formats carries its `format`. The plan id
of a tree holding such files therefore changes, and a resume checkpoint
written for that tree before the upgrade no longer matches it; a tree of
Markdown and plain-text files plans exactly as before. An `extensions`
override is honoured as before.

**PDF, Office, EPUB, RTF and image files are named, not counted.** A
`.png`, `.pdf`, `.docx` or another file of a format the registry names
but does not extract moves from the `unclassifiable` counts to
`skipped_non_extractable`, one entry per file with reason
`format-not-extractable` and the format as `detail`, so
`skip_reason_counts` gains the `format-not-extractable` key and the plan
id of a tree holding such files changes too. A reader that summed
`unclassifiable` sees fewer files there and finds them in
`skipped_non_extractable`.

**Ingesting an HTML, CSV or TSV source adds a derived section.**
`brain_ingest_source` writes a `## Parts` section (HTML headings and
their line spans) or a `## Table` section (the rows as fenced plain
text) onto the summary page of an in-vault source of these formats,
with `source_format`, `source_content_hash` and, for a table, five
`table_*` frontmatter keys, and returns `parts` or `table`. The first
ingest after the upgrade of a CSV, TSV or HTML source already ingested
rewrites its page once with the new section and keys. Text and Markdown
sources are unchanged. A leading frontmatter block in such a source is
not data: it is never rendered as a table row or as text. Table cells
and headings pass the redactor; see [`mcp.md`](mcp.md) for what it
catches and what it does not.

**A summary page carries its source's visibility, and a re-ingest keeps
the operator's.** A summary page with a derived section takes on its
source's `visibility`, so a source an operator reserved yields a summary
page reserved the same way. When both the page and the source declare
tokens, the page gets the audience both the operator and the source
allow; when they share none, the page is withheld below local reach. An
operator-set `visibility` on any summary page used to be dropped when
the source was ingested again; it is now kept, the way `created_at` is,
for every source format. A byte-order mark before a frontmatter block
no longer hides that block, on any page.

**`brain_recall_gate` accepts `turn_id` and bounds its correlation
arguments.** The optional argument (at most 512 characters) the Hermes
plugin sends was refused by the closed input schema; it is now accepted
and recorded on the `gate_telemetry` record. A `turn_id`, `session_id`
or `telemetry_host` longer than its bound (512, 512 and 200 characters)
is now refused with `INVALID_PARAMS` before the gate runs, with
telemetry on or off; it used to be dropped from the telemetry record
without a word, and not checked at all with telemetry off.

**Multi-line prompts that start with a command name are now admitted.**
The recall surfacing gate skipped a prompt whose first word is a command
name such as `git` or `ls` as a shell command, even when the prompt went
on over more lines. Such a multi-line prompt now retrieves. A
single-line prompt that starts with a command name is still skipped as
`shell_command`.

**The daily and weekly briefs and the recall verdict answer at the
caller's reach.** Below local reach the daily and weekly `brain_brief`
views leave out rows and source pointers that only a record the caller
cannot read accounts for, recompute `events_by_kind` and `vault_delta`
from the events the caller may see, take no report snapshot and show no
`delta`. The empty-search coverage verdict of `brain_search` and
`brain_recall_gate` counts a root as reached only through a page the
caller can read, so it no longer flips on a root that holds only pages
the caller cannot read.

**More readers treat a page or record the caller cannot read at its
reach as absent.** Below local reach the daily log pages are no longer
served by the generic page readers (`brain_search` and every tool that
reads a page by path). `brain_analytics` `view="timeline"`,
`view="belief_evolution"` and `view="concept_synthesis"`, the today,
digest and `brain_event_trace` views, `brain_claims`, `brain_backlinks`,
the `o2b://backlinks`, `o2b://log`, `o2b://topic` and `o2b://preference`
resources, `brain_query` with `since`, `topic` or `preference`,
`brain_moc_audit` and every `brain_doctor` finding answer at the
caller's reach. `brain_search_by_source` and `brain_delete_by_source`
honour the reach of a derived summary page, and a `brain_ingest_source`
below local reach leaves a summary page the caller cannot read
untouched. An entity intake of a source reserved against remote reads
records no `source_content_hash`. The `brain_doctor` findings
`orphan-evidence` and `malformed-evidence-range` gain `sources`, and
`removed-tool-reference` gains `path` (vault-relative on the wire); the
messages are unchanged. A local caller and the CLI see no change. See
[`mcp.md`](mcp.md) for the full list.

**Private regions open more readily.** An open `<private>` tag whose
attributes hold a `<`, or that never closes, now opens a region, in the
redactor, the session-recall externalisation and the continuity
redaction alike; the text after it is hidden or flagged private where
it used to pass. Private regions and table cells are now redacted in
linear time.

**Architecture notes name the edges a link cannot carry.**
`o2b brain architect` no longer says that no module depends on another
when every declared edge touches a module whose name a link cannot
carry: it lists those edges as code spans, so an overview or module note
in that state reports `updated` once.

## Upgrading to 1.68.0

No step below is required. Six changes are visible to an operator or a
client.

**Architecture notes gain dependency regions and one owned frontmatter
key.** `o2b brain architect` now reads dependency manifests at the root
and at each module. On an existing project the first run appends a
`module-dependencies` region to the overview and a `dependencies`
region to each module note, so it reports those notes `updated` once.
A module note whose manifest depends on another module gets a
`depends_on` frontmatter key that the generator owns and rewrites on
every run; a value typed under that key is replaced. `--json` gains a
`manifests` list. A malformed root `package.json`, which used to be read
as no manifest at all, is now reported `malformed`, and the `detail` of
every malformed manifest is a fixed reason such as `invalid JSON`, not
the parser's message. A dependency name that cannot be written into a
note is counted as `unrepresentable` instead of listed, and a module
whose directory name a link cannot carry is named once on the overview
and left out of every link and edge. See
[`how-it-works.md`](how-it-works.md).

**The pre-extractor reads Terraform.** `o2b brain pre-extract` and
`brain_ingest_source` with `pre_extract` now return seeds for `.tf` and
`.tfvars` files, which used to report `extracted: false`.

**Credentials in import specifiers are redacted.** In every family's
`imports` seeds, the userinfo of an http(s) or `git::` specifier (a
`user:password` pair such as `https://user:pass@host/m.js`, or a bare
token such as `git::https://<token>@github.com/o/r.git`) and the value
of a named credential query parameter (`sshkey`, `token`,
`access_token`, `password`, `signature`, the S3 and GCS access-key and
signing parameters) are replaced, the query parameter also on a
specifier that is not a URL, such as `git@host:org/repo.git?sshkey=...`.
A conventional login such as `ssh://git@` is kept. A credential in a
path segment, a fragment or an unnamed query parameter is not
recognised. Specifiers without credentials are unchanged; a specifier
longer than 2048 characters is replaced whole. With `pre_extract`,
`brain_ingest_source` skips a source larger than 1 MiB and says so.

**A remote search with no match no longer states index counts.** The
answer of an empty `brain_search` and of `brain_recall_gate` below local
reach carries no coverage receipt, since its counts include pages the
caller cannot read: a `not_found` names the index time only, and an
`unknown` gives a fixed reason for its `unknown_reason`. A local caller and the
CLI keep the receipt.

**More tools treat a record the caller cannot read at its reach as
absent.** A remote client now gets, for such a record, exactly the
answer an absent one gets from `brain_context`, the
`o2b://preferences/active` resource, `brain_pre_compress_pack`,
`brain_brief` `view="digest"` and `view="morning"`, the
`o2b://digest/latest` and `o2b://lessons` resources, `brain_health` and
the `brain_doctor` repair plan and apply. The first three now always
hand a remote client a render stamped with the file's `generated_at`
instead of the file's bytes. A remote `view="digest"` takes no report
snapshot and shows no delta, and a remote `view="morning"` shows no
pending-triggers section and marks no trigger delivered. The `o2b://preferences/active`
resource also follows the owner gate under
`integrity.owner_scope_delivery: fail`, as `brain_context` does. A local
caller and the CLI see no change.

**Remote search no longer returns the compiled digest pages.**
`Brain/active.md` and `Brain/lessons.md` compile preferences and dead-ends
that may reserve themselves against remote reads, so `brain_search` and the
other generic page readers withhold both pages from a remote client. The
active digest stays available remotely through `brain_context`, the
`o2b://preferences/active` resource and `brain_pre_compress_pack`, each
rendered without the records that client cannot read. Local search is
unchanged. See the 1.68.0 entry in [`CHANGELOG.md`](../CHANGELOG.md).

## Upgrading to 1.67.0

No step below is required. Six changes are visible to an operator or a
client.

**A distilled quote that does not verify loses its quotation marks.**
`brain_distill_source` and `o2b brain distill` now check every quoted span
in a claim against the block it cites, or the whole source. A span the
source does not hold is written without its two quotation marks and named
in the result's `quotes` report; the words stay and the write lands. Pass
`strict_quotes: true` (or `--strict-quotes`) to refuse such a write instead,
with `error.data.code` `quote_unverified` over MCP and exit 1 on the CLI.
See "Source distillation" in [`mcp.md`](mcp.md).

**New frontmatter keys appear only on pages that are not `full-local`.**
`capture_scope`, `capture_scopes` and `excerpt_hash` are written for a
source that is `bounded-local` or `url-only`, and `quotes_verified` /
`quotes_unquoted` only when a claim holds a quoted span. A distillation,
ingest summary or research report over local sources is written
byte-identical to before.

**A claim or a research title that spans more than one line is refused.**
A distillation claim holding a line break, or more than 1000 claims in one
call, is refused, and so is a `brain_research_report` title holding a line
break. Both used to be written as given.

**Links inside a fenced block are masked up to its own closing fence.**
Wikilink extraction and search indexing close a fenced block only on a run
of its own character at least as long. Links inside a tilde fence are no
longer extracted, and a longer fence holding a shorter backtick run no
longer leaks the rest of its content as links. An inline code span closes
only on a backtick run of its own length, and a backtick run with no closer
is plain text that hides no link after it. Such a vault may show different
backlinks and link hits after its next index pass.

**The `capture-scope` hygiene detector is on by default.** A default
`brain_hygiene` or `o2b brain hygiene` scan may report new warnings on an
existing vault where a distillation, ingest summary, research report or
canonical entity cites only URLs. The findings propose review and never
change a page. Callers that pin the default detector list see the new id
at the end. See [`cli-reference.md`](cli-reference.md).

**More tools treat a page the caller cannot read at its reach as absent.**
A remote client now gets, for such a page, exactly the answer an absent
page gets: `brain_delete_by_source`, `brain_note_lifecycle`,
`brain_append_note`, `brain_update_note`, `brain_write_batch`,
`brain_note_history`, `brain_tiers`, `brain_event_trace`,
`brain_agent_query`, `brain_agent_diff`, `brain_diarize`,
`brain_design_note`, `brain_dream`, `brain_idea_discovery`,
`brain_procedural_memory`, `brain_doctor`, `schema_inspect` and
`brain_writes plan_revert` leave it out of their lists and counts or
refuse it as missing, and the `brain_hygiene` `link_integrity` block
reports `measured: false` with reason `reach`. A local caller and the CLI
see no change. See the 1.67.0 entry in
[`CHANGELOG.md`](../CHANGELOG.md).

## Upgrading to 1.66.0

No step below is required. Three changes are visible to a client or an
operator.

**Every JSON-RPC error answer now carries `error.data`.** It is always an
object with a string `code` (for example `unknown_argument`,
`vault_frozen` or the default `invalid_params`), and an `isError` tool
result carries its code on `_meta["open-second-brain/error"].code`. The
error messages and text blocks are unchanged, so a client that matched
prose keeps working; a client that asserted `"data" not in error` sees the
new member. The Hermes bridge exposes the code as `BridgeError.code`. See
"Tool errors" in [`mcp.md`](mcp.md).

**An install with an enabled `openai-compat` rerank sees one query-cache
miss per query.** The cache key now carries the rerank sunset survey's
review date, and an answer whose rerank endpoint failed is no longer
cached, so the next identical query asks the endpoint again. Every other
install keeps its cache keys.

**`o2b brain doctor` checks the rerank configuration.** With
`search_rerank_enabled` on and the `openai-compat` kind, a missing or blank
base URL, model or key now fails the doctor as
`rerank-endpoint-unconfigured`, and a model with an announced
decommission date warns. A model outside the shipped survey is reported
as uncertain (`rerank-model-sunset-unsurveyed`), which says only that no
statement was made about it. The check reads configuration only and sends
no request. See the rerank doctor table in
[`cli-reference.md`](cli-reference.md).

## Upgrading to 1.65.0

No step below is required, and an existing install sees no change in what
the maintenance lane runs.

**Custom maintenance lane tasks are a new opt-in.** An install can declare
its own upkeep commands in the machine config file
(`maintenance_custom_<name>: <command>`, with optional `_cwd` and
`_timeout_seconds` keys); they run only once `maintenance_custom_tasks: true`
(env `OPEN_SECOND_BRAIN_MAINTENANCE_CUSTOM_TASKS`) is set, after the four
built-in tasks and under the same gates. Without the switch nothing runs,
and `o2b brain maintenance status` says so when keys are declared. A task
runs from the running user's home directory unless it declares `_cwd`
(the vault only when named), its environment drops every variable whose
name declares a credential (`*_API_KEY`, `*_TOKEN`, `*_SECRET` and the
like) while keeping `PATH`, `HOME`, `LANG`, `LC_*`, `TZ`, `TMPDIR` and
`O2B_VAULT`, and the declared timeouts (default 120 s each) together stay
within 1200 s of the 30-minute lease. See the maintenance lane in
[`cli-reference.md`](cli-reference.md).

**The lane can print its own schedule.** `o2b brain maintenance run
--cron-template` prints a cron recipe, or a systemd user timer with
`--format systemd`; it installs nothing, so an existing hand-written cron
line keeps working as it is.

**`o2b discipline install` writes the Hermes jobs file of the running
user.** The default moved from a fixed path under the root user's home to
`~/.hermes/cron/jobs.json`. On a host where Hermes runs as root the path is
the same; on any other host the install used to fail and now works.
`O2B_HERMES_JOBS` still overrides it.

**A served `o2b mcp` exits 70 on an uncaught exception** and survives an
unhandled promise rejection, naming it on stderr. A supervisor that treated
every exit of the server the same way can now tell a fault (70) from a
signal (130 / 143). See "Background faults" in [`mcp.md`](mcp.md).

## Upgrading to 1.64.0

No step below is required. Two changes are visible to a nightly cron, and
one is an on-disk migration that applies itself.

**The maintenance lane's reindex can spend embedding budget, but only
when you opt in.** By default the quiet-window reindex stays keyword-only
and contacts no provider, exactly as before. Set `maintenance_embeddings:
true` (env `OPEN_SECOND_BRAIN_MAINTENANCE_EMBEDDINGS`) and the reindex
requests the embedding phase whenever the resolved semantic config can
reach a provider. The spend is announced before the pass (the
pending-spend estimate), receipted after it (the `maintenance_spend` metrics surface and the task
row), and a positive `embedding_cost_gate_usd` refuses the phase unless
`--force-cost` (MCP `force_cost`) is set for that run. The gate's default
is 0, which means OFF - a vault that wants the leash must set a positive
value. Leaving `maintenance_embeddings` unset (or `false`) keeps the old
behaviour outright, whatever provider the config can reach.

**A maintenance task killed at its safeguard deadline exits 6, not 1.** A
cron script that treated every non-zero exit as a broken pass now sees 6
for a pass that merely did not finish; 1 still means a task failed and 7
still means a streak refusal, with a proved failure outranking a timeout
and a timeout outranking a refusal in the same run.

**The search index migrates to schema v13 on the next open.** Two nullable
columns (`event_time_min` / `event_time_max`) and a `pinned` flag join the
`documents` table; the migration is additive and no reindex is required.
Existing rows keep NULLs until their next content change refreshes them,
and a `o2b search reindex` fills every row eagerly. A vault that reindexes
nothing behaves byte-identically.

## Upgrading to 1.58.0

No step below is required for a vault that uses none of the named
features. Each one refuses something an earlier release accepted, so a
script, a config or an agent routine that relied on it stops with a named
error rather than a silent change.

**Plain-http embedding and rerank endpoints are refused.** The embedding and
rerank base URLs must be `https`, except for a loopback host. A local server
on another machine (LM Studio on the Windows host seen from WSL, Ollama on
the LAN, a tailnet address) needs the per-endpoint opt-out in the operator
config or environment:

```yaml
embedding_allow_insecure_http: true # OPEN_SECOND_BRAIN_EMBEDDING_ALLOW_INSECURE_HTTP
search_rerank_allow_insecure_http: true # OPEN_SECOND_BRAIN_SEARCH_RERANK_ALLOW_INSECURE_HTTP
```

Both default to false, apply only to a base URL from the config or the
environment (never to one from the in-vault provider registry), and warn
once per endpoint. The refusal names the switch.

**An unknown tool profile stops the server.** `o2b mcp` with a
`--tool-profile` or `mcp_tool_profile` naming a profile that does not exist
exits `2`, naming the value, where it came from and the known profiles. It
used to serve the full tool surface. **Fix:** correct the profile name.

**`bank-import` resets every preference row by default.** Untrusted is the
default: each row lands `unconfirmed`, unpinned, at low confidence, on a
fresh trial window dated from the restore, including a row the bundle
already marked unconfirmed, and the run names every row it reset. **Fix:**
for a backup you vouch for, pass `--trusted-restore`, with `--as-owner`
outside your own terminal. (Releases after 2.6.4
leave a rule this brain holds as confirmed, in quarantine or pinned, and a
rule you retired, as they are; see "Upgrading to 2.7.0".)

**OKF import strips machinery frontmatter unless `--trusted`.** The bundle's
`producer` field no longer decides it. Without `--trusted`, `_status`,
`owner`, `origin_channel` and the other machinery keys are stripped, and only
`--trusted` admits the `Brain/sources/` and `Brain/reports/` lanes. A
round trip of your own export needs `--trusted` to stay lossless.

**Labels and attributes refuse `Brain/` machinery and non-Markdown files.**
`o2b brain label`, `o2b brain attr`, `brain_labels` and marker write-back
accept a Markdown note, and under `Brain/` only pages in `sources/`,
`reports/` and `distillations/`. A marker whose target is refused is reported
as `refused` and left unconsumed.

**Write sessions commit only into agent page lanes.** `brain_write_session`
and `o2b brain session open --target` accept a target under
`Brain/sources/`, `Brain/reports/`, `Brain/distillations/`, `Brain/notes/`
or `Brain/decisions/panels/`. Any other path under `Brain/` is refused with
`target-reserved`, and the commit refuses a target that a symbolic link
carries outside those lanes. **Fix:** point the session at one of those
lanes.

**A folder named `brain` in any letter case is treated as `Brain/`.** Note
writes and graph import compare the first path segment case-folded, the way
macOS and Windows resolve it, and refuse it as they refuse the machinery root.
On a case-sensitive filesystem a separate top-level user folder spelled
`brain` or `BRAIN` is refused for writes. **Fix:** rename that folder.

**Remote callers no longer see private session rows.** Over a remote
transport, `brain_session_grep`, `brain_session_describe`,
`brain_session_expand` and `brain_idea_lineage` answer a continuity row
flagged `private` as if it did not exist, and the three session recall
tools do the same for a session summary built from one. Local callers are unchanged. **Fix:** read those rows from a local
session.

**Every search index is rebuilt once.** The chunker now counts text of the
scripts written without word spaces, and of the syllabic scripts written
with them, per character, and the index records
the `chunker_version` it was cut under. The first start after the update
rebuilds each existing index in the background, as described under
[Vault state migrates itself](#vault-state-migrates-itself). Short notes in
any language chunk as before. A note long enough to span several chunks may
split at slightly different points in every language, because the overlap
between chunks now counts toward the chunk cap. With embeddings on, the
chunks that changed are re-embedded, so expect one round of embedding calls
for multi-chunk notes and for text in the scripts above. Nothing to run by
hand.

**`brain_secrets run` allowlist patterns match the argv element by element.**
Each space-separated token of an `--allow` pattern matches one argument, a `*`
inside a token globs within that argument, and a trailing `*` token stands
for one or more further arguments. A pattern that relied on matching across
the joined command line, such as `tool*` for `tool sub --flag`, now matches
only a single-element argv. **Fix:** write it as `tool *`.

**`brain_update_note` refuses `visibility` and `origin_channel`.** A
frontmatter update carrying either key fails with `reserved_frontmatter_key`.
Edit them in the file.

## Upgrading to 1.50.0

Nothing below needs a migration step. Two of the four change what an
existing script or supervisor sees, so they are written here rather than
left to be discovered at the terminal.

**The first `o2b install --check` after upgrading reports `drift` on a
target installed by an earlier release.** A generated registration now
carries `--host-target <runtime>` on both server entries, and the entry of
the one host that declares a tool ceiling also carries `--tool-profile catalog`. Verification works by re-construction, so
an entry written by 1.49.0 no longer equals what this build would write.
Every target that writes an MCP command line gains the flags, and the ones
whose `verify` compares the entry byte for byte will say so. (`aider`, `generic` and `pi`
write no MCP command line and are unaffected; a Codex installed through
`codex mcp add` is also unaffected, because there `verify` checks only that
the two tables are still declared, the CLI's own serialisation having no
published grammar to compare against.) **Fix:** `o2b install --target <name> --apply`, or
`o2b update`, which now hashes the payload AS WRITTEN and so stops reporting
"up-to-date, payload unchanged" for a target whose host dimensions moved.
The catalog profile is not cosmetic: without it that host silently
drops every tool past its 40-tool ceiling.

**`codex` joins `copilot-cli` as a target that can exit `5`.** `o2b install
--check --target codex` now asks `codex mcp list` what the host has
registered instead of only reading `$CODEX_HOME/config.toml`, so a Codex
that has not loaded a correct configuration is reported as
`mcp-unreachable` and exits `5` rather than `0`. A script that treated a
zero exit as "everything is fine" for Codex was reading a file comparison
as a liveness answer. **Fix:** restart Codex when the configuration is
right (the check says so); `--apply` when it is not.

**A running `o2b mcp` server no longer dies instantly on SIGTERM.** Both
transports now stop accepting, wait for in-flight requests to a **10 000 ms**
deadline, close, and exit 130/143. A supervisor with a shorter kill timeout
than that will escalate to SIGKILL where it previously saw a clean exit; the
`GET /health` body gains `"status": "draining"` and `in_flight` so the wait
is observable. **Fix:** raise the supervisor's stop timeout, or lower the
deadline with `O2B_MCP_DRAIN_MS` (a non-negative number of milliseconds; a
value that is not one is refused rather than silently defaulted).

**`o2b brain export --format` accepts a third value.** `json` and
`llms-txt` are unchanged byte for byte. `transcripts-jsonl` is additive and
requires `--transcripts <file|dir>`; a `--format` typo is still exit `2`,
now listing three names instead of two.

## Upgrading to 1.49.0

1.49.0 is a MINOR release that nevertheless changes behaviour for input
and vaults that 1.48.0 accepted. [`docs/stability.md`](stability.md) lists
"tightening validation so previously accepted input is rejected" as a
breaking change, so each one is written here rather than left to be
discovered at the terminal. Nothing below needs a migration step; they all
need a reader.

**A recall-gate call that passed `scores` alone is now refused.**
`brain_recall_gate` and `brain_context_pack` decide the adequacy level
from `match_quality` (a search outcome's `idf_weighted_coverage`) and no
longer derive one from the scores, because the keyword lane is min-max
normalised inside its own candidate set and its top row is pinned at the
configured weight however well it matched. The two arguments now stand or
fall together: `scores` without `match_quality`, or `match_quality`
without `scores`, answers `INVALID_PARAMS` naming both. The tool schema
states the pairing as `dependentRequired`, and the verdict now echoes
`match_quality` back so the quantity that decided the level travels with
it. **Fix:** send both, taking `match_quality` from the search outcome's
`idf_weighted_coverage`. Omit both to get the structural gate alone, which
is unchanged.

**An unreadable preference file now fails the verb instead of being
skipped.** `collectExportRows` used to `continue` past a `pref-*.md` it
could not parse, so an export silently omitted rules - and an export that
omits a rule reads exactly like a vault that never had it. It now collects
every failure in the directory (one run names them all) and refuses. Three
verbs that exited 0 on such a vault now exit **1** with
`N preference file(s) could not be parsed …`:

- `o2b brain export` (the two preference formats, `json` and `llms-txt`,
  with or without `--out`; the `transcripts-jsonl` format added in 1.50.0
  reads no vault and so reads no preference file either)
- `o2b brain bank-export`
- `o2b brain explorer --export <path>` - and nothing is written

`o2b brain doctor` reports the same files. **Fix:** repair or remove the
named files, then re-run. A vault with no malformed preference is
unaffected.

**`o2b brain bank-import` is deliberately NOT in that list.** It calls the
same collector against the DESTINATION vault, to learn which topics its
existing rules already claim. A pre-existing malformed rule there has
nothing to do with the bundle being carried, so the import proceeds on the
rules it could read and prints `topic-key check incomplete: <path> …` for
each one it could not - the topic-key collision list beside it is a
partial answer, not an empty one. The rows still restore, and the exit
code is still governed by the bundle's own failed rows.

**`o2b brain explorer` (live mode) refuses to start on an unparseable
Brain file.** The live server re-reads the vault on every request, so the
refusal is applied once at boot: a browser showing a silently smaller
graph is the same lie as a written file. Previously the server started and
served the incomplete graph. **Fix:** the refusal names every file;
repair or remove them.

**`o2b brain explorer --export` output content changes.** The exported
HTML now passes the shared egress redactor before the template
substitution, so a preference whose text contains a credential-shaped
value exports with a placeholder in place of it, and stderr carries a
one-line notice when anything was removed. Byte-for-byte comparisons of
exports across this boundary will differ on vaults that contain such
values; a vault that contains none produces the same document.

**`o2b brain feedback --json` mirror fields.** When a shared namespace is
configured, the payload carried a single `mirror` string. It now carries
`mirror` plus an optional `mirror_reason`, and the vocabulary changed:

| 1.48.0                                | 1.49.0                                         |
| ------------------------------------- | ---------------------------------------------- |
| `mirror: "ok"`                        | unchanged                                      |
| `mirror: "failed"` for an I/O failure | unchanged, plus `mirror_reason`                |
| `mirror: "failed"` for a self-mirror  | `mirror: "misconfigured"` plus `mirror_reason` |
| `mirror: "off"`                       | the key is absent entirely                     |

A self-mirror - `shared_namespace` resolving to the origin vault - is
decided before any I/O and is repaired by editing one config key, while
`failed` is a write that was attempted and raised; reporting them
identically sent the operator after the wrong fault. `off` was never
producible: no caller ever emitted it, and the absence of a mirror is
expressed by the key not being there. **Fix:** a consumer switching on
`mirror` must handle `misconfigured` and must not expect `off`.

**Four thresholds now measure something different for an unchanged
config.** No threshold VALUE changed; what each compares against did. The
recall-inject floor (`RECALL_INJECT_CONFIDENCE_FLOOR`), the recall-adequacy
verdict (`recall_adequacy_sufficient` / `recall_adequacy_weak`), the
gap-loop auto-close floor (`GAP_LOOP_AUTO_CLOSE_FLOOR`) and the cross-vault
chain stop (`search_chain_stop_score`) all compared their constant against
a result SCORE. The keyword lane is min-max normalised within its
candidate set, so the top row of any non-empty recall scored exactly
`search_keyword_weight` - shipped at 0.6, identical to
`recall_adequacy_sufficient`. Every keyword recall graded
`sufficient / proceed`, `weak` and `insufficient` were unreachable, a gap
task auto-closed on a hit of any quality, and the chain stop meant
opposite things under the two fusion modes (unreachable in `linear`,
always met in `rrf`). All four now read IDF-weighted coverage, which is
absolute and pool-independent. **Expect different outcomes from the same
numbers**: recall-inject abstains more often on weak matches, adequacy
verdicts span all three levels, gap tasks stay open on a poor hit, and a
configured chain stop starts firing (or stops firing) where it did not.
If you tuned any of these against the old behaviour, re-tune them against
`idf_weighted_coverage`, which `o2b search --evidence-pack` reports.

## For operators

`o2b update` fetches no version: it brings your hosts in line with the one
that is installed. Get the new version the way you installed it:

```bash
# Install from the npm registry
bun add -g open-second-brain@latest
o2b update

# Clone
git -C <clone> pull
o2b update

# Claude Code
claude plugin update open-second-brain@open-second-brain   # then quit and start every Claude Code process

# Codex
codex plugin marketplace upgrade        # git marketplaces
codex plugin add open-second-brain@open-second-brain   # re-stage local marketplace
# then trust changed hooks: /hooks in the Codex CLI

# Hermes (server: the plugin dir is a symlink to the checkout)
hermes plugins update open-second-brain
hermes gateway restart

# OpenClaw
openclaw plugins update open-second-brain
openclaw gateway restart
```

Grok Build has no update of its own: update the install its `o2b` comes
from, then run `o2b update`.

`o2b update` writes the entries of a host again when an earlier version wrote
them, and keeps what you changed by hand: it names the entry and exits 4, and
`o2b update --target <host> --force` writes ours again. Before a change the
file of the host is copied beside itself as `<file>.bak.<milliseconds>`. A
host you registered for another of your brains stays with it, except a Copilot
CLI that is connected through its own command line: that one is registered
anew for the brain of the update, and no copy is made. The update also names
the command that starts the pulse watch service, and exits 1 unless 4 or 3
applies, when that service ran before it and does not run after it.

Only a new host process applies an update or a rollback of the Claude
Code plugin: after the update, quit and start every Claude Code process.
A reconnect of the servers (`/mcp`) or a resume in the same process keeps
the version that process started with, and its session start says so in
one line. The commands on PATH follow at the first session of the
installed version (see [Upgrading to 2.3.1](#upgrading-to-231)).

Hermes scans the new tree before it keeps an update. Releases up to 2.0.2
scan `caution` under Hermes 0.23, so their update asks for a confirmation
(`--force` accepts it); later releases scan `safe` and need nothing. See
[`install/hermes.md`](../install/hermes.md#update).

A Codex marketplace add or upgrade replaces the clone wholesale, so the
clone arrives without `node_modules`. No step follows: the first `o2b`
call, tool server or hook notices the missing dependency tree and starts
one `bun install --frozen-lockfile --production`; everything else that
starts meanwhile waits for it. If it cannot run - no network, or a clone
your account may not write to - a command exits nonzero and names what to
run instead: `bun install --frozen-lockfile` inside the clone, by its
owner, or `bun add -g open-second-brain` for your account alone. A hook
goes on without the packages, and for the next five minutes the hooks do
not wait again. See [`install/codex.md`](../install/codex.md).

You do **not** need to delete or re-create any `~/.local/bin` symlink by hand.
The hooks of a new host process run the installed version on their own. For
a plugin-cache install the global `o2b`/`o2b-hook`/`o2b-mcp`/`vault-log`
entries lead to the launcher, whose pointer the first session start of the installed
version moves; entries of an earlier release that still lead into a cache
folder are moved to the launcher at that start. If you ever want to force
it explicitly, run it from the installed version's folder:

```bash
o2b install-cli      # idempotent: moves the pointer and re-points Open Second Brain entries
```

`o2b install-cli` only touches its own (Open Second Brain) symlinks or dangling
links; it never overwrites a real file or a symlink owned by another tool.
Run from a plugin-cache folder that is not the installed one, it changes
nothing, exits 1 and names the installed folder's `scripts/o2b install-cli`.

### Vault state migrates itself

You also do **not** need to run `o2b search reindex` or `o2b brain upgrade`
after an update. On the next start of any runtime (the `o2b mcp` server boot,
which Hermes/Claude Code/Codex all spawn, and the Claude Code SessionStart
hook), `ensureVaultCurrent` brings an already-initialised vault current,
hands-off:

- a stale `_brain.yaml` / `_BRAIN.md` is migrated (snapshot-backed, additive;
  user content untouched) by a detached worker, so the server answers its
  first request and the hook returns without waiting for the planning, the
  pre-apply snapshot or the rewrite. One worker runs per vault per machine:
  the caller claims a lock file before the spawn and the worker releases it.
  A failed attempt is recorded (`o2b doctor` check `self_heal_upgrade`,
  `o2b brain status`, `o2b brain upgrade --dry-run`) and the next automatic
  attempt waits a cooldown (one hour, doubling per consecutive failure, at
  most 24 hours) instead of running again on every start;
- a machine that still keeps its brain in the legacy `Brain/` tree moves it
  into the brain store: a detached `o2b brain migrate-store --auto` worker
  runs the managed-file upgrade above first, then the dry run, then the
  migration, resuming an interrupted one. One worker runs per vault per
  machine; a failed attempt leaves the machine on the legacy layout, is
  reported by `o2b doctor` and the session start, and waits the same
  cooldown before the next try; a run that stopped after it switched the
  machine is finished by the next start, whatever the setting below says
  (finishing it is not a new migration), and a machine rolled back by hand
  stays rolled back. An item the dry run cannot parse,
  or an entry with no destination, stops it before anything is created,
  and the doctor names the manual command. With several machines on one
  vault, update one first and let its migration sync before the others.
  `o2b update` runs the same step in the foreground
  (`--skip-store-migration` skips it once), and
  `auto_store_migration: false` in the machine config turns it off for that
  machine (any value other than `true`, `1`, `yes` or `on` turns it off
  too, and the environment variable can only turn it off). How it works, and how to roll back:
  [`docs/brain-store.md`](brain-store.md#automatic-migration);
- once every machine of the migration cohort has switched or is retired,
  the legacy `Brain/` tree leaves the vault by itself (a background worker
  started by the session start or the MCP server start runs
  `o2b brain migrate-store --remove-legacy`, with every refusal of that
  command); while one is still on 1.x, the session start names it once a
  day. `auto_legacy_removal: false` keeps the tree until you remove it by
  hand ([`docs/brain-store.md`](brain-store.md#the-removal-without-a-command));
- a stale-schema or missing search index is rebuilt in the **background** (a
  detached reindex), so startup never blocks; and as a safety net the search
  read path self-heals a stale/missing index on first query;
- an index whose chunks were cut by older chunking rules (its `index_state`
  `chunker_version` is missing or older than the running chunker's) is rebuilt
  the same way, once. Unchanged notes are otherwise never re-chunked, so
  without it a chunking fix would never reach them. The first start after the
  update that introduced the stamp (the #186 fix for text of the scripts written
  without word spaces) rebuilds every existing index once; with embeddings
  on, that re-embeds whichever chunks changed.

A schema bump makes every session that starts afterwards find the index stale
at once, so the spawn is checked against the index writer lock first: a rebuild
that can already be seen to lose is not started at all. That check reads an
instant and cannot exclude anything - the writer lock still does that - so a
child can still lose a real race, and it now says so. Every detached rebuild
records what it decided and how it ended on the `self_heal_reindex` metrics
surface (`docs/metrics.md`), because the child runs with its streams pointed at
nothing and a failure would otherwise be reported nowhere.

It is **state-driven, not version-stamped.** Each step keys off actual on-disk
state - the search index `schema_version` and `chunker_version`, the
`_brain.yaml` pending-changes plan, directory existence - rather than a "last
version" marker (both index cells live in the per-device index, not the
vault, and describe what that index holds). This is
deliberate: a vault is often synced across devices (Syncthing), so a stamp
written into the vault would let one device mark the work done and make another
skip its own per-device step (the search index is per-device). State checks are
cheap reads on every start; only a real migration does work, and the approach
also handles interrupted migrations and downgrades. Any per-device version note
lives outside the vault and is for logging only, never for gating. The one
per-device record that does gate, the failed-upgrade marker under
`.open-second-brain/`, only ever delays a retry after a failure; it never marks
an upgrade done.

The manual `o2b search reindex` / `o2b brain upgrade` commands still exist for
explicit use; auto-migration just reuses their logic.

## Content repairs

When a release changes what correct content is (a page meant to show only
one kind of rule, a sample a test run leaked into a real store, a file an
earlier version left on the machine), the existing brains are brought in
line by content repairs, on a conveyor, without anyone running a command.

A repair is a rule: an invariant over the folded content plus the way to
restore it. It is not a step run once per store. "Done" is never recorded
as a flag: a rule is converged where its detection finds nothing. So when
another machine, still on an older release, syncs in records of the old
shape after a repair ran, the next pass finds them and repairs only them.

What runs where:

1. Nothing runs at install time.
2. A session start and a server start compare a small device-local
   fingerprint: the product version, the rule registry's hash and the
   names, sizes and times of the shards the rules read. Unchanged, nothing
   runs, with two exceptions: a pass that left work owed (a rule the
   budget did not reach, or one in back-off) is started again at the next
   start, and a rule whose verdict changes with time alone (a topic's
   quiet period) looks again a day after the last pass. Changed shards
   alone start a pass at most once an hour; a new release starts one at
   once, and so does a device that has no fingerprint yet (one that ran a
   release before 2.6.3). On a store of ten thousand records the unchanged
   check measured 0.35 ms (median of 25, one Linux machine). Nothing runs
   on a machine without a brain store.
3. When it changed, the device-local rules run in place and the store rules
   go to a detached worker, one per store per machine, under its own lock.
   The worker reads what its rules need, then gives them a wall-clock
   budget per pass (10 s) for their own work; the time spent reading the
   store does not count, so a large store's read does not leave the later
   rules waiting. A rule handles at most 500 targets per pass; the rest
   are found by a later pass: the first start at least an hour after it
   once anything else changed the store, and a day after it at the
   latest. A rule that
   fails backs off one hour, doubling to twenty-four; the other rules go
   on. A rule that needs another to converge first names it. A store
   rule whose read is not whole (a shard that cannot be read, or a record
   of a kind it reads whose body has not arrived yet) writes nothing in
   that pass and reports `incomplete-read`; a later pass runs it. So does
   a rule about to write records about a preference when a record about
   one of them, or a partition, arrived after its read.
4. On the machine that writes the human view, the worker first looks
   without writing; when a repair is about to write, it renders the view
   first, which takes in your edits of the pages before any repair runs.
   A repair never edits a page: pages follow by the normal render.

What a repair may do by itself: reclassify, annotate, hide (quarantine),
and move rebuildable device-local files aside (kept fourteen days). It
never deletes: no tombstone, ever. It never overrides the current effect
of something you wrote yourself; such a case is left as it is and named as
a proposal. Every record it writes carries the product's authority (an
agent's, when an agent did the work) and the rule, the rule's version and
the run that wrote it.

What you see: one line in `o2b brain doctor`, the rules and the journal of
runs in `o2b brain repair status`, and, once per release and only when a
repair changed what your pages show, one notice on the pulse board (the
next session start asks the agent to raise it, in the language it speaks
with you; without an agent session there is no notice). Nothing asks you a
question.

To undo: `o2b brain repair undo --run <id> --as-owner` or `--rule <id>` (with
`--target <target>` for one target; `--dry-run` first names them). What
those repairs wrote no longer counts, and the rule leaves those targets
alone from then on. Anything you changed by hand after the repair stays.
A file a rule moved aside has no record to undo: it waits in
`repairs/attic/<date>/` of the device's state folder for fourteen days,
and you copy it back by hand.

To stop: `o2b brain settings set repairs.off all --as-owner` (or the ids of rules,
separated by commas) stops them on every machine of the store;
`O2B_REPAIRS_OFF=all` stops them in one environment. `repairs.off` is
yours: an agent's record of it counts for nothing, `brain_settings`
refuses it to an agent, and the command refuses a call that is not yours.
An undo of a run also takes back the same repair another machine made of
the same target before the two synced.

Store requirements: when a repair needs every machine to stop writing an
old shape, the newest release writes a requirement into the store naming
the version that may write a record kind. A release from this one on that
is older than a requirement keeps reading, does not write that kind, and
tells you to update (at session start and in `o2b brain doctor`). Each
release also notes in the store which version each device runs, so the
session start says once which device runs an older one. Releases before
this mechanism cannot be taught: the repairs fix what they write when it
syncs in.

The rules a requirement is held to:

- Only a release writes one (its repair worker, product authority), and
  only you withdraw one: `o2b brain repair withdraw <rule>` ends it on
  every machine, and no release publishes it again. The command refuses a
  call that is not yours; no agent tool writes the record.
- A requirement that no release could have written (another authority or
  writer, a version that does not parse, a minimum version above the
  release that wrote it, a name that is not a record kind) is ignored and
  shown by `o2b brain doctor` (`store-requirement-ignored`); it blocks
  nothing.
- The records a machine needs to keep itself coherent are never gated:
  every record of the settings stream (settings, the view writer's and the
  dream owner's claims and releases, device records, the requirements and
  their withdrawals) and the undo records.
- One requirement per rule: of two machines' different requirements for
  one rule, the last in the store's record order holds, the same on every
  machine once they synced.
- The machine keeps the requirements themselves in its device-local
  folder, not a verdict for one version, so a downgrade keeps the gate; it
  reads them again at a start whenever the settings changed, also with
  every repair switched off.

The repairs of the releases since 2.6.3:

- `leaked-test-samples`: records a test run wrote into a real store (a test
  fixture's writer name with the fixture's fixed clock, written more than a
  day later than the time they state) are quarantined: they leave
  `decisions.md`, the history week and the task board.
- `rules-without-subject`: confirmed rules with no subject. Those that name
  exactly one project the store knows are filed under that project, those
  that hold machine text (a path, a link, a command line, a version, a file
  name) under the environment; none is ever filed as about you. The rest
  are offered to agents in small checked batches: the session start
  points one out at a pause in your work, and an agent may take the next
  one after it.
- `rule-subjects-follow-rules` (since 2.6.4): a subject that sits in
  `private` for a rule the shared partition holds is copied to `shared`,
  where the pages read it; see "Upgrading to 2.6.4".
- `rule-states-follow-rules` (since 2.7.0): the state of a rule the shared
  partition holds (retired, confirmed, and when) that sits in `private` is
  copied to `shared`, where the pages read it; see "Upgrading to 2.7.0".
- `obsolete-local-files`: `decide-asked.json`, which no release reads any
  more, is moved aside from the device-local folder.
- `topics-by-project`: topics an earlier release made, and every topic
  after them. A topic of the personal scope you did not make, whose
  records name exactly one project, joins that project; an active topic
  nobody touched in the quiet period (30 days) whose status you never set
  reads as dormant until anything is recorded on it. Nothing is closed or
  merged: small topics of one project that look like one are asked about
  in the nightly queue. See [topics.md](topics.md), "Old and quiet topics".

### How to add a repair

1. Write the rule under `src/core/repairs/rules/<id>.ts`: a new immutable
   id, `since` (the release that ships it), `scope`, `kind`, `cost`,
   `writes`, `after`, `reads`, `olderReaders`, `summary`, a pure and
   bounded `detect`, a deterministic `plan` (no tombstone kind, no record
   of the owner's authority). A changed logic is a new id. A read of a
   large stream (the log) names what it keeps, so a pass never holds the
   whole stream in memory: `held` keeps only the records a topic holds,
   `keep` only the records a test of the record passes (a signature).
2. Add it to `REPAIR_RULES` in `src/core/repairs/registry.ts`.
3. Add its golden fixture `tests/core/repairs/fixtures/<id>.ts` (a small
   invented store with the defect, the targets, and where it applies, an
   older machine's late records and a record of the owner's authority) and
   register it in `tests/core/repairs/conformance.test.ts`.
4. Run `bun test tests/core/repairs/`: the conformance suite holds the rule
   to idempotence, two-machine convergence, late older records, the owner's
   records, no tombstone, undo, the dry run, privacy and older readers.
5. Document it in the list above, in `src/core/store/FORMAT.md` if it adds a
   record kind, and in the CHANGELOG.

## Why updates used to break (and no longer do)

`hooks/hooks.json` previously invoked the bare `o2b-hook` launcher through a
`~/.local/bin` symlink that `o2b install-cli` pinned to a *versioned* cache
directory. When Claude Code rotated that directory on update, the symlink
dangled, the launcher resolved an old checkout, and it `exit 2`-ed — the one
hook exit code that blocks the agent. Every prompt was rejected until the user
deleted the symlink by hand. That manual step is exactly what this design
removes.

## Invariants — REQUIRED for any change to hooks, the launcher, or install-cli

If you are an agent (or human) editing `hooks/`, `scripts/o2b-hook`,
`scripts/o2b`, or `src/cli/install-cli.ts`, you MUST preserve all of these.
**A later update must always be able to repair an install made by an earlier
version — never assume a clean prior state.**

1. **Resolve version-currently, never version-pinned.** Resolve the launcher
   via `$CLAUDE_PLUGIN_ROOT` first (Claude Code sets it to the version
   installed when its process started and reads `hooks.json` from that
   version in every new host process; a reconnect, a resume, a clear or a
   compaction inside one process keeps it, so a correct command shape here
   repairs an already-broken install at the first new host process after the
   next update), then the script's own realpath, then `$O2B_PLUGIN_ROOT`.
   Never hard-code a version, a cache path, or a stored absolute path that a
   future update will orphan; the launcher's `pointer` is the one stored root,
   and only the installed version writes it (item 3).
2. **Hooks fail soft — never block.** `scripts/o2b-hook` and every
   `hooks.json` command must `exit 0` on any internal error (unresolved hook,
   missing Bun, missing launcher). Never `exit 2`; never let a hard
   `command not found` be the only outcome. A broken hook must degrade to a
   no-op, not a bricked agent.
3. **Self-heal conservatively, and follow the pointer.** For a plugin-cache
   install the entries on PATH lead to the launcher, which runs what its
   `pointer` names, and only the installed version moves it: a session start
   sets it to its own folder only when it is missing, when the host's usable
   record installs that folder for the user (with no `user` entry, the
   `project` or `local` entry of the working folder or its nearest parent:
   a project-only install), or, while the record cannot be
   used, when the pointed root is gone and its path names a version not
   newer than the running one; `o2b install-cli` and `o2b update` follow the
   same rule. A session of an older version never moves it. The automatic
   entry repair of a session start and of `o2b update` may re-point only
   dangling links or Open Second Brain `scripts/<name>` links under a
   plugin cache; it must never touch a real file, a foreign tool's symlink,
   or a stable-directory install (e.g. a server checkout under `/srv/...`
   shared by Hermes/Codex). An explicit `o2b install-cli` is run on
   purpose and reclaims every Open Second Brain `scripts/<name>` link, a
   stable checkout's included, for the install it runs from: it still
   never touches a real file or a foreign tool's symlink, and a machine
   whose commands lead to a stable checkout runs it only from that checkout.
4. **Codex has no plugin-root env var.** Keep the PATH `o2b-hook` fallback so
   Codex (and any runtime without `CLAUDE_PLUGIN_ROOT`) still works.
5. **Post-upgrade migration is state-driven and best-effort.** `ensureVaultCurrent`
   must key off actual on-disk state (index `schema_version`, `_brain.yaml`
   pending plan, dir existence), never a stamp written into the (possibly synced)
   vault. It must never throw and never block startup - slow work (reindex) runs
   detached in the background. Any new manual-after-upgrade step a future change
   introduces must be folded into `ensureVaultCurrent` so the user never runs it.
6. **The settings files of the start folder steer nothing.** Every start of our own code hands Bun
   the flags of `scripts/_bun-precheck.sh` right after `run`, so no `.env`,
   `bunfig.toml`, `tsconfig.json` or `.npmrc` of the project a host opened is
   read. Use only flags the lowest supported Bun accepts, in the
   `--flag=value` form: a refused flag would stop every hook.

These properties are locked by tests; do not weaken them:

- `tests/hooks/o2b-hook.test.ts` — fail-soft + `$CLAUDE_PLUGIN_ROOT`-first resolution.
- `tests/hooks/hooks-json-shape.test.ts` — every command is version-current, has a PATH fallback, and ends with `exit 0`.
- `tests/cli/install-cli.test.ts` — idempotent reclaim and conservative self-heal.
- `tests/scripts/start-folder-flags.test.ts` - every starter carries the same flags, and no file of the start folder reaches a command or a hook.
- `tests/scripts/launcher-bootstrap.test.ts` — the launchers re-install the
  dependency tree a marketplace replacement removed, degrade to a named
  manual command when the install cannot run, and add nothing when the tree
  is present.
- `tests/core/search/self-heal.test.ts` — search rebuilds a stale/missing index on read.
- `tests/core/maintenance/ensure-current.test.ts` — state-driven migration, idempotent, never throws.
- `tests/core/maintenance/self-heal-reindex.test.ts` — the herd is thinned against the writer lock, and a detached rebuild's outcome is readable.
