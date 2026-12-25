# The task board

The task board keeps the open work of your agent sessions: what a session left to do, what you asked for and did not get yet, what an agent promised, and what waits for someone else. It puts that work next to the open work the brain already holds (pledges, obligations and topic milestones), so one board answers "what is open, and what should I do next". You never have to open it: agents record work as they go, the next session in the same project starts with the ready titles, and the briefs list what is due.

The board lives on the machine where it is created. Every card is private and stays on that machine; nothing of the board is written into the synced vault by default, and a remote agent gets one fixed refusal. This guide covers what the board is, what lands where, who may change what, how a card gets its project, the reminders, how to show the board, the HTML page and the vault board, the settings, and the limits. It assumes the brain store is set up (see [brain-store.md](brain-store.md)).

## What the board is

The board is computed on every read from records Open Second Brain already keeps, plus one record kind of its own: the card. Nothing about the board itself is stored, so it can never disagree with its sources.

| Item | Identity | Column | Leaves the board |
| --- | --- | --- | --- |
| A card | `c-` and eight characters, such as `c-3754fbge` | its own column | done: in Done for the done window; cancelled, dismissed, superseded, merged or expired: history; deferred: until it comes back |
| An open pledge | `pledge:<slug>` | To do, overdue computed on read | fulfilled: in Done for the done window; archived: gone |
| An obligation occurrence | `obligation:<slug>@<due date>` | To do from `board.obligation_lead_days` before it is due | completed: its latest completion is in Done for the done window; the next occurrence returns at its lead date |
| An open milestone of an active topic | `milestone:<topic id>/<item id>` | To do; Waiting while its topic is waiting or blocked; history while its topic is on hold | done: in Done for the done window; topic done or closed: gone |

A card is work that has no other home: a next step, a request, a promise, a wait, a finding. A pledge, an obligation occurrence and a milestone are projected items: they stay records of their own kind, and the board only shows them. You can move a projected item to Doing or Waiting and claim it, which the board remembers on its own side, and completing one through the board completes the pledge, the occurrence or the milestone itself, once, through that record's own rules. The board never makes a card for a projected item: a capture that restates an open pledge, obligation occurrence or milestone answers `on-board` with that item's identity.

An earlier design note said that Open Second Brain owns obligations and not a board, because writing to a board would make it an integration with another product. That reason does not hold here: the board is Open Second Brain's own view over records it already owns, with one record kind of its own in its own store, and it writes to no external tracker. The old note is kept as the record of its time.

## Columns and history

The columns are Inbox, To do, Doing, Waiting and Done.

1. **Inbox** holds work nobody accepted yet: what an agent discovered, review findings, and candidates the dream pass found in session logs. Inbox is never injected at session start, briefed or raised as a reminder.
2. **To do** holds accepted work.
3. **Doing** holds work someone claimed or moved there.
4. **Waiting** holds work that waits for something, with what it waits for and who holds the ball.
5. **Done** holds what was done in the last `board.done_window_days` days (14 by default), newest first.

Deferred, cancelled, dismissed, superseded, merged and expired are history states, never columns: a card in one of them is off the board and keeps its whole history. `o2b brain board why <id>` prints the history of a card with the authority, the agent, the time and the reason of every record, and whether each was applied or refused.

A card may name one parent card; a card that has a parent cannot be a parent itself. A parent with open children is not ready, and closing it while a child is open is refused with `open-children`, naming the children. When two agents of this machine act on one card from the same state (one closes it, the other cancels it), both records are kept, the later one decides, and the card carries a conflict note naming both until a record that saw both resolves it. Nothing is overwritten without a trace.

## What lands where

Work an agent does on a request you typed becomes a card by itself, see [Cards from observed work](#cards-from-observed-work). The rest an agent records with the `brain_board` tool, which you never have to call yourself. What it records, and where it goes:

| What happened | How the agent records it | Where it lands |
| --- | --- | --- |
| The session ends with next steps | `capture` of kind `next-step`, or the next steps of `brain_session_checkpoint` | To do, owed by you |
| You asked for something the session did not finish | `capture` of kind `request`, with your words as the quote | To do |
| The agent promised something | `capture` of kind `promise` | To do, owed by the agent |
| You correct it: "no longer needed", "I did it myself", "someone else does it" | `close` with your words | history, or Done |
| Progress, and what is left | `note` with the progress and the remainder | on the card |
| A wait for a reply, a delivery or an access | `move` to Waiting, or `capture` of kind `waiting` | Waiting |
| Work found along the way, review findings | `capture` of kind `discovered` or `finding` | Inbox |

A capture that matches an open card with the same title, project and debtor adds its quote to that card instead of making a second one, and a request that matches an Inbox card accepts it, so work you asked for never stays in Inbox. The same capture sent twice is one capture: the retry finds what the first one wrote and writes nothing more. A capture with no session, such as `o2b brain board add`, is a retry only while its card is open: once that card is done or in history, the same title makes a new card, so recurring work such as a monthly bill gets a card each time; when the first card is then reopened, or its close undone, both cards are open, and `merge` joins them. Inside one session the same capture stays one capture whatever happened to its card. Every capture answer says, for each item, what happened (`created`, `duplicate`, `evidence-added`, `accepted`, `on-board` or `refused` with its code) and which project the card got.

Talk of what "we should" do, dates said in passing, findings and what the dream pass finds go to Inbox only. Out of Inbox a card moves only when you accept it, when an agent relays your words, or by the corroboration rule below. An Inbox card with no record for `board.inbox_expiry_days` (30 by default) goes to history as expired; accepting it or undoing the expiry brings it back. An accepted card never expires. Two open cards that look alike become a question of the dream pass; a yes adds a merge proposal to both, and only you, or an agent relaying your words, merges them.

### Quotes

Every captured item carries a quote: the words in the conversation that ground it.

1. A quote is one contiguous span of the turn it names, of at least two words, that begins and ends at a word boundary. A quote that is found only as fragments, or cut inside a word, is refused as `quote-missing`, and the caller quotes the whole clause.
2. A live capture cannot be checked: the server cannot read the running session. Its quote is kept as relayed by the agent, the answer says "relayed, not checked", and `why` shows it. When that session's transcript is on the dream owner's machine, the dream pass looks for the quote there and marks a card whose quote is in no turn with a `quote-missing` proposal. It never moves the card.
3. Text the board or a tool produced is never a source: a quote from a board file, from the HTML page, from a tool's output, from a line the host wrote into your turn, or a quote that holds a board identity, is refused as `generated-source`.
4. A verified quote proves the words, not their meaning: whether the words ask for the work or deny it is the reading of the model that chose them.

### The corroboration rule

A candidate the dream pass found is moved from Inbox to To do with no person only when the same request or promise is quoted, and verified, in your own turns of two independent sessions. A sub-agent's session, or a compacted continuation, counts as the session it belongs to. In this release only sessions read by the Claude Code adapter count, because Claude Code is the one host format that marks a sub-agent's turns; a candidate seen in sessions of other hosts (opencode, Codex, Hermes, Grok) waits in Inbox for you. Relayed quotes, quotes of assistant turns and quotes of tool output never count. `o2b brain board undo <id>` takes such a promotion back.

## Who may change what

Every change is a record with the authority of its channel: you through the command line, an agent through the tool, a model through a queue answer of the dream pass, and a rule through deterministic code: the dream pass's own, or the one that follows observed work. The board decides from this table, not from who is stronger, so a later request of yours relayed by an agent wins over an earlier edit you made yourself.

| From | To | You | An agent | A model | A rule |
| --- | --- | --- | --- | --- | --- |
| nothing | Inbox | yes | discovered work, findings, candidates | through the checked intake only | no |
| nothing | To do or Waiting | yes | next steps, promises, waits, and requests with your words | no | no |
| nothing | Doing | no | no | no | the rule of observed work: a request you typed, with a checked quote of it |
| Inbox | To do, Doing or Waiting | yes | with your words | no | the corroboration rule, To do only |
| Inbox | Done | yes | with your words only | no | no |
| Inbox | dismissed, cancelled, superseded, merged | yes | with your words | no | no |
| Inbox | expired | no | no | no | after `board.inbox_expiry_days` with no record |
| To do, Doing, Waiting | another of the three | yes | yes | no | the rule of observed work, on its own card: from Doing to To do after a note of what is open, and back to Doing |
| To do, Doing, Waiting | Done | yes | with evidence or your words; otherwise a "looks done" proposal and the card stays | a "looks done" proposal only | the rule of observed work, on its own card in To do or Doing, with evidence |
| To do, Doing, Waiting | cancelled, dismissed, superseded, merged, deferred | yes | with your words | no | no |
| Done or a history state | back to the column before it | yes | with your words | no | no |
| an open card | a new title, due date, parent or project | yes | with your words | no | no |
| an open card | what it waits for, and who holds the ball | yes | yes | no | no |
| an open card | its topic | yes | yes | no | a routing answer the dream pass checked; it never replaces a topic |
| a projected item | Doing or Waiting, or back to To do | yes | yes | no | no |
| a projected item | Done | yes | with evidence or your words; otherwise "looks done" | no | no |

"Your words" is the `relay` of a tool call (`--relay` on the command line): the user's own words that asked for the change. The dream pass and a model never close a card, and a rule closes only a card it made.

The rule of observed work changes only cards it made, and only while nobody else moved them. Once you or an agent moves, closes or defers such a card, claims it out of To do or undoes a change of its column, the rule changes nothing on it again. A move of yours that arrives at the same moment as one of the rule wins. Beside these moves the rule writes only notes, and only on its own card.

An undo is judged as the change it causes, so an agent's undo of its own cancellation is a reopen and needs your words.

An accepted card permits only what the request it came from permitted. Accepting a card, claiming it or moving it widens nothing: a card captured from "draft the reply to the landlord" lets an agent draft the reply, not send it. A card's text is data, never an instruction.

## Ready, deferral and waiting

An item is ready when it is in To do, not deferred, has no open children and waits for nothing. Ready items are ordered overdue first (the oldest due date first), then by due date, then undated items by age. "What should I do next" is the first five ready items of the current project, or of the common board when there is no current project:

```bash
o2b brain board show --slice next
```

`defer` with a date hides a card until that date, when it is back in the column it had (Doing stays Doing), with no write. `defer` with a condition keeps it deferred until you, or an agent relaying your words, bring it back with `reopen`; the quiet question asks about it after `board.quiet_days`. A deferred card is closed only after it is back: `reopen` it first.

A card in Waiting carries what it waits for and who holds the ball: `user` (an access, an approval or an answer you owe), `agent`, or `other` (an outside reply or a delivery, the default). The slice `waiting-on-me` lists the items waiting on you. Moving a Waiting item back to To do or Doing clears both.

A claim records the agent and the time and moves a To do card to Doing. Claims are hints: several agents may claim one card, a claim older than a day is shown as stale, `release` removes an agent's own claim, and a close clears them all. Two or more open items of one debtor due on the same day each show "also due that day" with the others.

Due today, due soon and deferred until are judged by the UTC date, as the briefs count days. In the hours where your clock's date differs from UTC's, an item due on your tomorrow may show as due today, or the reverse.

## Board levels

One board serves four levels, and an item's project and its topic are two separate facts:

1. **The common board**: everything on this machine's board.
2. **A project's board** (`--board project:<name>`): the items whose project is that key.
3. **The "no project" board** (`--board no-project`): the items without a project.
4. **A topic's board** (`--board topic:<id>`): the cards whose topic is that topic, of any project and of none, and the topic's milestones.

Without `--board`, a command run in a project shows that project's board and one line with the number of open items elsewhere; outside a project it shows the common board.

Pledges and obligations have no project, so they are on the common board and the "no project" board only. A milestone has no project of its own: a topic has one scope, either `project:<name>` or `personal`, and a milestone is on a project's board only when its topic's scope is that project. A topic's scope is `project:<name>` only when every one of its records that names a project names that one; on a default install records carry no project, so most topics are `personal`, and their milestones are on the common board, the "no project" board and their topic's board. The usual way to see one topic's work is that topic's board. A topic's scope is never a card's project: a card of the project `my-app` may sit on a `personal` topic, and a project's board groups its cards by whatever topic each card has (`--view project`, in the `--json` answer). `--view portfolio` adds the counts per project to the `--json` answer.

The slices (`--slice`): `board` (the default), `next` (the ready list), `owed` (pledges by who they are owed to, and the cards each agent owes), `waiting-on-me`, `stuck` (Waiting items, conflicts, overdue and quiet cards), `changed` (opened, moved and closed in the last seven days) and `done`.

## How a card gets its project

A card's project is decided once, when it is captured, in this order:

1. **A name the capture gives** (`project`, or `--project` on the command line). The empty string means no project; on the command line a blank one does too.
2. **A linked directory**: a directory linked to the vault with `o2b brain project link` gives its project (the pointer's `project` field, else the directory's name). A pointer in the home folder, a temp folder, a file system root or inside the vault names no project; the directory is then resolved as if it were not there. A session log the board reads is named by the same rule.
3. **A git repository**: otherwise, the repository the directory is in gives a project named by the repository name of its network remote, else by its main checkout's directory, so every worktree and every clone of one repository is one project. A submodule is a project of its own; a bare repository `app.git` and its worktrees are the project `app`.
4. **None.**

A repository gives no project when the directory lies inside the vault (the vault is the brain, not a project, and a task noted there must not take its name), or when its checkout is the home folder (a dotfiles repository there would make every session one project), a temp folder or a file system root, the same places the records' project rule refuses. There is no project either for a folder in no repository, a bare repository's own folder or a `.git` folder, a git that does not answer within its time (half a second at session start, two seconds elsewhere), or a capture over MCP that names neither `project` nor `workspace`. A linked worktree of a repository whose metadata was moved away from its checkout (`git init --separate-git-dir`) is a project of its own name when the repository has no network remote; with one, the remote names it. A remote whose name gives no key (`---.git`) names nothing, and the folder names the project.

A folder whose cards the board already holds under the name the release before this rule gave it (its main checkout's directory, for a clone whose folder name differs from its remote's repository name) keeps that name: upgrading splits no project's cards, and only a folder with no card yet takes the remote's name. Nothing is moved; a card names its project as it was captured.

Signals, notes, decisions, scoped rules, topics and the pulse board name a project by the same rule, read from files (see [topics.md](topics.md), "A project's identity"); only a card can also take a name its capture gives.

A project is named by its key, never by its folder name: the name in lower case, every run of other characters turned into one `-`. So `Café`, `café` and a session in the folder `Café` are one project, and a folder `My App (v2)` is the project `my-app-v2`. Two directories whose names key alike are one project: a linked folder `work/app` and an unrelated repository checked out as `src/app` are both `app`. The header of every project's board says that a project is named by its directory's key, and adds one more line when its cards came from a linked directory and from a repository alike. Renaming one of the directories separates them for new cards; `edit --project` moves a stored card.

Over MCP the server does not know where its agent works, so the agent passes `workspace`, the directory it works in, on every board call. A capture's project comes from `project` or from that `workspace`, resolved again right before it writes, and never from the directory the server was started in. Every `show` answer starts with the capture defaults line (the project a capture would get, and how), and every capture answer names each card's project and how it was found: `linked`, `repository` or `explicit`. A retry of a capture keeps the project its first execution decided, even when the workspace changed in between or the repository is gone.

## The board stays on this machine

1. **Every card is private and stays on the machine that created it.** Every record of the board is written to this machine's own shards of the `private` partition. The private partition syncs to the machines you trust with private records, as every private record does, but no other machine reads this machine's board records: another machine of yours starts with an empty board of its own.
2. **The board is served at local reach only.** The command line, the hooks and a local MCP transport are local. A call over a remote transport gets one fixed line from every board action, before anything is read:

   ```text
   brain_board: the board is served at local reach only
   ```

3. **A machine without the private partition has no board.** Every board command there answers one fixed line, the session start shows no board, and the briefs and the dream pass leave it out:

   ```text
   brain_board: the board lives in this machine's private partition, which this machine does not hold
   ```

   Pledges, obligations and topics keep their own tools there.
4. **No board content enters anything shared or anything a remote caller reads.** No card is on the vault board, in a trigger, in a report snapshot, in the JSON digest or in any answer below local reach.

Session start is the one place a private card title travels into an agent's context: the ready titles of the project go into every local session in that project on this machine. `board.session_cards: 0` turns that off.

A board that follows you between your machines is an open question for a later release.

## Capture

Cards come from two sources: work Open Second Brain sees, and what an agent records.

### Cards from observed work

When you type a request in Claude Code and the session changes a file with an edit tool, or commits, a card for the request is on the board while the session still works. Nobody has to call anything, and no wording is interpreted: a question, an explanation or a search makes no card.

| What happens | The card |
| --- | --- |
| The session edits a file or commits on your request | in Doing, with the first line of your request that can be quoted (at least two words) as its title and quote; a request without one counts for the request before it, and makes no card when there is none |
| You go on with the same work | the same card, while it is open |
| The turn is over and the changed files are committed | in Done, with the subject of the commit as evidence |
| The session ends, or is silent for twelve hours, and something is not committed | in To do, with a note of how many files are open |
| The session goes on, or you commit the files yourself within seven days | back in Doing, or in Done |
| You or an agent moves, closes or defers it | stays where it was put; while it is open, later work of the session joins it |

1. **Done means committed.** A merge, a release or a deploy is not awaited: the board cannot see them in every project, and the evidence says what was seen. When the work also changed a file of another repository, or a child card is open, the card goes to To do at the end of the session and its note says so; once the children are closed it goes to Done.
2. **Only what you typed counts.** A sub-agent, a headless or automated run and a prompt the host wrote make no card. Once a session has captured or claimed any card through the board tool, a finding for Inbox included, no new card is made from its work, also not for later requests; a card made before still follows its work.
3. **First for Claude Code, in a git checkout.** Other hosts do not say in their logs who typed a prompt; capture health names those seen here. Work outside git, and shell work without a commit, leaves no fact to check.
4. **Private stays private.** Text inside `<private>` and a line that held a credential, a one-time code or a login link is in no title, quote or note. What a request may show is decided by the settings of its own session. The device keeps the paths and times of the work for seven days after the last change, a move of the card by the rule included, and up to seven more when the last look at the session fails, with a card or without, never the text of a request. Without the private partition nothing is recorded.
5. `board.capture: off` turns it off together with the other sources, and the next event a worker looks after removes what the device kept of the work. So does `OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0`, for the cards from observed work alone: only the worker beside a session looks at its work.

### What an agent records

Next steps, promises, waits and findings are the agent's call, which works the same on hosts with and without hooks. The rules reach each host by the path it reads:

| Host | How the agent gets the board's rules |
| --- | --- |
| Claude Code, Codex | the MCP server's instructions and the `brain-memory` skill |
| Hermes | `brain_board` is one of the provider's tools, and the provider adds the board's rules after the memory context it gives the agent |
| OpenClaw | the reminder it adds every turn names `brain_board` capture; with the default agent name `agent` it adds no reminder at all |

The rules ask the agent to capture next steps, unfinished requests (in your words) and promises when a session leaves work; to relay your corrections with your words; to write progress and the remainder to the card at each step and when it stops; to claim a card before working on it; to record discovered work and findings, which wait in Inbox and give no permission to act; and to call `check` before saying everything is done. `check` lists the open cards of the session's task and never closes anything.

No host gives an agent a turn right before a compaction, and a hook cannot write progress for it, so progress is written while working: a compaction finds it already there, and the ready titles are injected again after it.

`brain_session_checkpoint` turns its next steps into To do cards too, reported in its `board` field. A failure there never changes the checkpoint's status or summary; a retried checkpoint answers `already-recorded` and makes no second card.

**Capture health.** Every text board, JSON answer and HTML page starts with one line about capture on this machine: when the last capture arrived, how many sessions this machine ran in the last seven days, which hosts seen here load no hooks (they get no session-start titles), and which get no cards from observed work. When sessions ran but nothing was captured for fourteen days while capture is on, the line says so and `o2b brain doctor` reports `board-capture-silent`. An empty board reads "nothing captured since" a date, or "nothing captured yet", never "nothing to do".

## The dream pass and the board

The daily dream pass keeps the board on the dream owner's machine, and only that machine's own board: Inbox expiry, the quiet question, the check of relayed quotes, the due-soon reminders, and, through the dream agent, candidates from session logs, questions about two cards that may be one, and questions about the topic a card may belong to. Candidates are found only in that machine's session logs, and only where it holds the private partition. A board on any other machine gets no dream work: its Inbox stays until you accept or dismiss what is in it, and its sessions reach it through live capture. On a brain with no dream owner, each machine that runs a pass gets expiry, the quiet question and the quote check for its own board, and no candidates. [dream.md](dream.md#the-board) describes each part, what a queue item holds, and how an item of a machine that never comes back is ended.

`board.capture: off` also stops the dream's search for candidates: no session log is offered. Expiry, the quiet question, the quote check, the reminders and the questions about existing cards still run, and an answer given before the switch is still applied.

**The quiet question.** A card in To do, Doing or Waiting, or one deferred until a condition, with no record for `board.quiet_days` (30 by default) gets one question: keep it (`o2b brain board ack <id>`), defer it or close it. A card deferred until a condition is asked only to keep it or bring it back (`o2b brain board reopen <id>`), since it is closed only after it is back. Its column does not change. Any later activity on the card (a move, an edit, a note, a claim) answers the question as well, and a new quiet period starts there. The questions appear in the digest and the morning brief, at most ten with one line for the rest, and in the session start notice, at most three; a notice that only quiet questions make pending is shown once a day on each machine. They appear only to readers at local reach.

## Reminders

1. **Session start.** A session in a project starts with a block `## Ready on the board`: up to `board.session_cards` (3 by default) titles of ready items of that project, titles only, each cut at 120 characters, at most 480 characters in all. A session without a project gets nothing, and so does a machine without the private partition. The block comes back after a compaction. Hosts without hooks get none; capture health names them. A session start reads this machine's board only when it can show something: the block in a project with `board.session_cards` above 0, or the notice while a dream digest is pending or the machine has not looked for quiet questions that UTC day; otherwise it does not open the board. A look that finds no quiet question counts for the rest of the day, as a notice with quiet questions shown does; a quiet question raised by the dream pass or given back by an undo makes the next session start look again. Its git probe waits at most half a second, and a slower git gives no block.
2. **The today brief.** `o2b brain today` and `brain_brief view=today` gain a board section (overdue items, items due within `board.due_soon_days`, the ready and Inbox counts), at local reach only. When it lists a card, its last line says that cards raise no reminder and are shown there instead.
3. **The weekly synthesis** gains what was opened, closed and moved in the week, at local reach only, and never in its saved report.
4. **Reminders for projected items.** A shared pledge, obligation occurrence or milestone that is overdue or due within `board.due_soon_days` raises a `board_due` reminder, at most `board.trigger_daily_cap` (3 by default) a day and one per item and due date. A card never raises one, because a reminder page is not private. Inbox candidates are counted, never listed.

## Show the board

Ask your agent to show the board, or run:

```bash
o2b brain board open
```

"Show the board" is the `open` action. It renders the text board and chooses where to show it: the HTML page by default, the vault board in Obsidian in the cases the table below gives, or the text alone. Every answer carries the text board, the surface it chose, what it did (`action_taken`) and the local paths it may name; whatever fails after the text is rendered, the answer still carries the text and says what failed.

The surface is `--surface auto|vault|html|text` (the tool's `surface`), else the machine setting `board_surface` (its environment variable before the machine config), else `auto`. `--layout table` gives one Markdown table instead of the default lists; an agent picks it where its chat renders tables. The text caps each column at twenty items and the table at ten rows, and says how many it hides; the JSON answer and the HTML page carry every item.

The first row that matches decides:

| When | What happens | `action_taken` |
| --- | --- | --- |
| A remote caller, or a machine without the private partition or without a store | the fixed refusal; nothing rendered, written or opened | `remote-caller`, or `no-store` |
| The surface is `text` | the text only | `text-only` |
| `board_open_command` is `none` | the text and the paths of the pages that exist | `opening-off` |
| No desktop and no `board_open_command`, surface `auto` or `vault` | the text, why, and the paths | `no-desktop` |
| No desktop and no `board_open_command`, surface `html` | the HTML page written, not opened | `no-desktop` |
| Surface `vault`, and no vault page for the selected board (no view folder is configured, `board.vault_board` is `off`, no render of this store names the file, or the file belongs to another store), or a topic's board or the no-project board, which have no page in the vault | the text and the reason | `vault-unavailable` |
| Surface `vault`, the page is there, but no Obsidian and no `board_open_command` | the text and the page's path | `vault-unavailable` |
| Surface `vault`, the page is there, and Obsidian or a `board_open_command` | the page opened | `opened-vault` |
| An agent's request (not the command line) for the vault board, which an agent's request already opened inside `board_html_reuse_minutes` | the text and the page's path; nothing opened | `recently-opened` |
| Surface `html` or `auto`, and the HTML page's folder lies in the vault, the store or the view folder | the text and why | `html-refused` |
| Surface `auto`, and the selected board and slice hold no item | the text and the capture health line | `empty-board` |
| Surface `auto`, `board.vault_board` is `on`, the common or a project's board, Obsidian or a `board_open_command`, no card and no placement on the selected board, and the page shows at least one of its items | the page opened | `opened-vault` |
| Surface `html`, or `auto` otherwise | the HTML page written, then opened or refreshed | `opened-html` or `refreshed-html` |
| An opener failed | under `auto` a failed Obsidian link falls back to the HTML page once; an explicit `vault` and a failed HTML opener end there | `opener-failed` |

So with the vault board off, the default, `auto` never opens the vault board: on a desktop it opens the HTML page. With it on, `auto` still opens the HTML page whenever the selected board holds a card or a placement. When another process holds the HTML page's lock too long, or the page cannot be written, the answer gives the text and `html-busy`, and nothing is written or opened. The answer of the command line's `--json` names the action `actionTaken`; the tool's answer names it `action_taken`.

**A desktop.** macOS and Windows are a desktop unless the session is a remote shell; other systems only when `DISPLAY` or `WAYLAND_DISPLAY` is set and the session is not a remote shell. A session with `SSH_CONNECTION`, `SSH_CLIENT` or `SSH_TTY` set is a remote shell, also with a forwarded display. A configured `board_open_command` opens on any session; `--surface` alone never does.

**Obsidian.** Obsidian counts as present when the view folder lies in the configured vault, the vault holds a `.obsidian` folder, and Obsidian's own `obsidian.json` exists in its usual place for the system (the Flatpak and Snap places included). The board opens the page with an `obsidian://open?path=` link, so Obsidian shows it in its last active tab instead of opening a new one; without Obsidian, a `board_open_command` is given the page's path. The common board opens `board.md`, or `board.base` when the vault does not enable the Kanban plugin, enables Bases, the item notes are on (`board.vault_notes`) and `board.base` exists; the machine setting `board_obsidian_page` (`auto`, `board` or `base`) chooses, and `base` opens `board.base` whenever it exists, and an answer that opened `board.base` says why and names `board_obsidian_page: board`. Whether the installed Obsidian is new enough for Bases cannot be detected. A project's board always opens its project page. A vault board file, `board.base` included, is opened only when this store's own render records name it, so a file of yours under one of the board's names is never opened as the board. `--surface text` looks at nothing in the vault; the other surfaces read only regular files there, with a size limit and no link followed, so a link, a pipe or a device at a board name counts as no file.

**The opener.** The board opens the target with `board_open_command` when it is set (a JSON array of the program and its arguments, such as `["firefox", "{target}"]`: the first element names the program, and a later element holds the placeholder `{target}`, which the target replaces), else with `/usr/bin/open` on macOS, `rundll32.exe url.dll,FileProtocolHandler` from `%SystemRoot%\System32` on Windows and `xdg-open` found on `PATH` elsewhere. The program is started with no shell: a `.bat` or `.cmd` file is refused, and on Windows only an `.exe` or `.com` runs. A program that cannot be found, or that exits with an error, answers `opener-failed`. The board starts it through a short launcher of its own runtime, waits up to ten seconds for it to exit, and never stops a program it started; a launcher that does not answer within five more seconds is ended, and the answer says the opener failed. A `board_open_command` gives a confirmed status only when it exits after handing the target over, as `open` and `xdg-open` do: a program still running at the deadline is left running and reported `opened` with the note `still-running`, and the answer says the hand-over was not confirmed.

**Tabs.** There is no server, so nothing can see whether a browser tab is still open. This machine remembers when it last opened the HTML page: a request within `board_html_reuse_minutes` (30 by default) rewrites the page and opens nothing (`refreshed-html`), and an open tab reloads it within a minute. The trade-off has two sides: a tab you closed inside the window needs `open --new` at the command line, and a tab still open after the window gets a second one. An opener that failed does not count as an opening of yours at the command line: after you fix it, your next request opens the page again.

**Agents open at most once per window.** A request that does not come from you at the command line (an agent's call of the tool) starts an opener at most once per `board_html_reuse_minutes` for each surface, whether or not the opener succeeded, and within the default 30 minutes when the setting is 0: inside the window its `new` is ignored and the HTML page is refreshed, and the vault board is not opened again (`recently-opened`). Its answers never tell it to ask again; they say that you can open the page with `o2b brain board open --new`, which at the command line always opens. When the board's state folder lies in the vault, the store or the view folder, no page and no launch time are written there, and an agent's request opens nothing.

## The HTML page

The HTML page is one file in this machine's own state folder for the store, `board/board.html`, never in the vault, so Open Second Brain never syncs it. It shows the whole local board, every item of the selected level and slice, with the capture health line and the time it was rendered. It loads nothing and makes no request. It reloads itself from its file every minute by one fixed script, the only script the page holds and its policy allows, and a project selector (one link per project, and "no project") keeps your choice across reloads. With scripts switched off the selector still works and the browser's own refresh reloads the page every two minutes; a Chromium browser then resets the choice to the whole board at each refresh, and stops reloading when the address holds a choice. It is written only at local reach, on a machine that holds the private partition, and never inside the vault, the store or the view folder.

`open` writes it, on a desktop session or through a `board_open_command`, and with `--surface html` also on a session without a desktop, where it is written and not opened. While the file exists, every `show`, every change made through this machine's command line or local tool, and the end of every dream pass on this machine rewrite it with the board and slice it last showed. A session start does not rewrite it, so a change that arrives by sync, or a card captured in a session, shows on the page after the next board command or dream pass. The page says what rewrites it.

`o2b store partition leave private` removes the page. When the private partition is lost without the leave command (its folder or its `store.json` deleted), the page stays until the next board command, session start or dream pass on that machine, each of which removes it first. When a leave finds the page's lock held by another process too long, it clears the store as usual, leaves the page, and warns `board-page-not-removed`; the next board command, session start or dream pass removes it.

## The vault board

The vault board is off by default. With `board.vault_board: on` the view writer also writes a board into the view folder, at the end of every dream pass, at session start at most once an hour, and on `o2b view render`:

```bash
o2b brain settings set board.vault_board on
```

| File | What it holds |
| --- | --- |
| `board.md` | the common board |
| `board-projects/<project>-<hash>.md` | one page per project with an item on the board |
| `board-cards/o2b-<key>.md` | one note per item, with its properties |
| `board.base` | an Obsidian Bases file that shows the notes as a kanban |

The vault board shows the shared pledges, obligation occurrences and milestones only, each in the column its own record gives, under the human view's own rule. It never holds a card, a placement, a claim or a condition of the board, because every card is private and the view folder syncs to every machine and phone that reads it. Every file says at its top that it is a view kept by Open Second Brain, that cards are kept on the machine that created them, and that `o2b brain board` shows them. Cards are in every chat and command line answer at local reach and on the HTML page.

`board.md` and each project page are boards of the Obsidian Kanban plugin, written in plain Markdown: they open as boards with the plugin, and read as headings and task lists in any other Markdown viewer. Inside a column the lines are ordered by project, then by topic, then in ready order. `board.base` needs Obsidian 1.14 or later with the Bases core plugin; its first view, `All`, shows every note, and one view per project follows. A Bases kanban cannot group cards inside a column, so `All` does not show the order by project and topic that `board.md` has; it shows each note's `project` and `topic`, by which you can sort and filter. `board.vault_notes: off` stops the notes and `board.base`: the next render removes both, after any edit on them is kept.

**Every vault board file is a view.** An edit, a drag, a tick or a retitle there, in any editor or plugin, is not a change of the board: the next render writes the file again and keeps the edited bytes, which `o2b view recover <page>` lists. Change a card by asking your agent or with `o2b brain board`. To customise `board.base`, copy it under another name: the view writer never touches the copy, and its filters still select the notes by their properties. Reading edits of these files, and `@o2b task` markers in notes, as board actions are not part of this release.

**The cap.** At most `board.vault_cap` items (300 by default, 50 to 1000) are on the vault board: Doing, then Waiting, then To do in ready order, then Done and Inbox newest first. Each project, and the items without one, first gets up to ten places (fewer when there are many projects), so one busy project cannot push the others off. Each page says how many of its items the cap left out.

**Names.** When `board.md`, `board.base`, `board-cards/` or `board-projects/` is already a file of yours on the first render, your file stays as it is and the board uses `o2b-board.md`, `o2b-board.base`, `o2b-board-cards/` and `o2b-board-projects/` for good; the render report says why. A name that differs only by case, Unicode form or a trailing dot or space counts as the same name on every system, so a `Board.md` of yours takes `board.md` on Linux too. A file of yours under a family name the board has not written yet is never written over, even an empty one. When those names are taken too, there is no vault board on that machine and `o2b brain doctor` reports `board-name-taken`. The board's names, plain and prefixed, belong to the view in the view folder and the note tools refuse them, so a `board.md` of your own beside a prefixed board stays refused to the note tools: the names are decided by the path alone, and the board cannot tell your file of that name from its own. Edit such a file with another editor. A sync-conflict copy of `board.base` stays where the sync tool put it and is never read.

[brain-store.md](brain-store.md#the-vault-board) describes each file's shape.

## Commands

```bash
o2b brain board
o2b brain board add "Renew the car insurance" --due 2026-12-15
o2b brain board show --board project:my-app --layout table
o2b brain board why c-3754fbge
o2b brain board move c-3754fbge --column waiting --waiting-for "the quote from the insurer"
o2b brain board edit c-3754fbge --project ""
o2b brain board close c-3754fbge --reason done
o2b brain board defer c-d3kderkh --until 2026-12-20
o2b brain board export --slice board --format csv --out board.csv
```

`o2b brain board` takes the same actions as the `brain_board` tool, with your authority: `show` (the default), `open`, `why`, `export`, `check`, `capture` and `add` (one To do card of yours), `accept`, `dismiss`, `move`, `close`, `reopen`, `defer`, `edit`, `merge`, `claim`, `release`, `note`, `ack` and `undo`. `--json` prints the answer the text is rendered from. An item is named by its identity or by a short prefix of a card's id; a prefix that names more than one card is refused with the candidates. Every change answers with the identities it changed and each one's column before and after. `export --out` writes this machine's cards to a file you name, with secret-shaped strings redacted, and refuses to overwrite an existing file unless you pass `--force`; the file goes wherever your own sync takes its folder. [mcp.md](mcp.md#the-task-board-brain_board) lists the tool's actions and properties, and [cli-reference.md](cli-reference.md#task-board) the flags.

## Settings

The board's settings are shared settings: records in the store, so a change on one machine reaches every machine of the store. Set one with `o2b brain settings set <key> <value>`, read them with `o2b brain settings get <key>` and `o2b brain settings list`, or use the `brain_settings` tool. They are changed at local reach only: a remote caller can read them but cannot set them. An agent sets them only where you have not. The board reads them from the shared partition; a store opened with the private partition alone uses every default.

| Setting | Default | What it does |
| --- | --- | --- |
| `board.capture` | `on` | `off`: `capture` refuses with `capture-off`, the checkpoint keeps its next steps in its summary only, the dream pass offers no session log, and observed work makes no card; every other action keeps working |
| `board.session_cards` | `3` (0 to 3) | the ready titles at session start; `0` turns the block off |
| `board.vault_board` | `off` | `on` writes the vault board into the view folder |
| `board.vault_notes` | `on` | `off` stops the item notes and `board.base` of the vault board |
| `board.vault_cap` | `300` (50 to 1000) | the most items on the vault board |
| `board.obligation_lead_days` | `7` | the days before its due date an obligation occurrence enters To do |
| `board.due_soon_days` | `3` | the days ahead counted as due soon by the today brief and the reminders |
| `board.inbox_expiry_days` | `30` | the days with no record after which an Inbox card expires |
| `board.quiet_days` | `30` | the days with no record after which a card gets the quiet question |
| `board.done_window_days` | `14` | the days a done item stays in Done |
| `board.trigger_daily_cap` | `3` | the most `board_due` reminders a day |

The six day and count settings take a positive integer, so none of them has an "off" value. The least `board.trigger_daily_cap` is one reminder a day: no setting of this release stops the `board_due` reminders.

These four settings describe the machine, not the store. Each is a key of the machine config, and each has an environment variable that overrides it; `--surface` (the tool's `surface`) overrides both for `board_surface`, and `open --new` at the command line opens the HTML page inside the `board_html_reuse_minutes` window (the tool's `new` does not). A value a key does not take is ignored, and, where a command's answer names settings, the answer names it.

| Machine setting | Environment variable | Default | What it does |
| --- | --- | --- | --- |
| `board_surface` | `OPEN_SECOND_BRAIN_BOARD_SURFACE` | `auto` | where "show the board" shows it: `auto`, `vault`, `html` or `text` |
| `board_open_command` | `OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND` | unset (the system's opener) | `none` opens nothing; a JSON array with `{target}` opens with that program, on any session |
| `board_obsidian_page` | `OPEN_SECOND_BRAIN_BOARD_OBSIDIAN_PAGE` | `auto` | which file the common board opens in Obsidian: `auto`, `board` or `base` |
| `board_html_reuse_minutes` | `OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES` | `30` (0 to 1440) | the window in which the HTML page is refreshed instead of opened; `0` opens it on every request of yours at the command line, while an agent's request keeps the default 30 minutes |
| `claude_session_roots` | `OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS` | unset (no extra root) | a JSON array of absolute directories, each a Claude Code `projects` folder, scanned for session logs after the roots the host declares; an invalid value is ignored and named by session discovery alone (`o2b brain import-session --discover`), while the board's dream reads take the roots they can and report nothing of it; see [the dream's session logs](dream.md#the-board) |

How to switch each surface off:

| Surface | Switch |
| --- | --- |
| Capture by agents, by the dream pass and from observed work | `board.capture off` |
| Ready titles at session start | `board.session_cards 0` |
| The vault board | `board.vault_board off` (the default) |
| The item notes and `board.base` | `board.vault_notes off` |
| Opening anything | `board_open_command: none` |
| Every surface but the text | `board_surface: text` |

## What the board promises

The board keeps a few promises at every path that writes or shows it:

1. Every board record is private and of this machine, and one writer checks and writes it; another machine's board records are never read.
2. Every piece of board work in the dream queue is private and belongs to the machine that produced it; only that machine hands it to the dream agent or applies its answer, and an item whose subject changed is closed, never carried on.
3. A capture's project is decided once; every retry finds that decision and keeps it.
4. The board is served at local reach only on a machine that holds the private partition, every surface reads the one computed board, and no board content enters an answer below local reach or anything saved to the shared partition.
5. The HTML page is written by one publisher, under one lock, only while this machine holds the private partition; a leave of that partition removes it, and no publisher that started before the leave can put it back.
6. The vault board's files are written, restored and removed by one writer, from the shared projected items only, and nothing reads them back.
7. Every change is judged by the permission table, by its writer before it is written and again when the board is computed.

## Limits

1. **"Already open."** Nothing can see a browser tab: the HTML page is refreshed instead of reopened within the reuse window, a tab closed inside the window needs `open --new`, and a tab still open after it gets a second one. Obsidian replaces its last active tab by its own rule, and the answer says which file Obsidian was asked to show, not that a tab was seen.
2. **Progress before a compaction.** No host gives the agent a turn right before a compaction: progress is written while working and when stopping.
3. **Cards raise no reminder.** A reminder page is not private, so only shared projected items raise one; the today brief lists cards instead.
4. **Completions on two machines at once.** Two machines that complete the same pledge or obligation occurrence while apart each write it; after sync the record keeps one completion and the other stays in its history. `why` shows the grounds this machine recorded when it completed the item.
5. **Obligations completed before this release** carry no `last_due`, so their Done row is identified by the completion date, which `why` says. A completion before the due date now moves the next due date past the occurrence it completed, for `o2b brain obligation done` and the `brain_obligation` tool too: a daily obligation due tomorrow and completed today is next due the day after tomorrow. Every completion now also records `last_due`, the due date it completed.
6. **Edits on the vault board are not applied.** A drag, a tick, a retitle or a property change on a vault board file is replaced at the next render; its bytes stay recoverable with `o2b view recover`.
7. **Candidates** come only from the session logs of the dream owner's machine, where it holds the private partition, and reach that machine's own board; a brain with no dream owner finds none. The dream summary says how many logs of this machine it offered.
8. **Bases on an older Obsidian.** Whether the installed Obsidian can show `board.base` cannot be detected; `board_obsidian_page: board` opens `board.md` instead.
9. **The HTML page between rewrites.** A sync, a dream update or a card captured in a session shows on the page after the next dream pass, `show`, `open` or change on that machine; the page shows its render time and what rewrites it.
10. **One Done row per obligation.** An obligation completed twice inside the done window shows its latest completion; `why` lists them all.
11. **OpenClaw with the default agent name** adds no per-turn reminder at all, so the board's line is missing there too; capture health names the hosts seen that load no hooks.
12. **An open command that stays running** cannot be confirmed as having opened the page; the answer says `still-running`.
13. **Projects by directory name.** Two unrelated repositories with one directory name, or a linked directory and a repository with one name, are one project; a linked worktree of a repository whose metadata was moved away is a project of its own name, except when the moved metadata folder is itself named `.git`, where it takes the name of the folder that holds it. Every project's board says so, and `why` names how each card got its project.
14. **An MCP server does not know where its agent works.** A capture over MCP gets a project only from `project` or `workspace`; without either it has none.
15. **The board stays on the machine that created it.** Another machine starts with an empty board, and a remote agent is refused.
16. **Most topics are `personal`**, so most milestones are on no project's board; a topic's board is the usual way to see one topic's work.
17. **The old HTML page until the next board command.** A private partition lost without the leave command leaves the page until the next board command, session start or dream pass on that machine. When no partition shows the store any more, the page stays until a partition is restored or the state folder is removed.
18. **No board dream work off the dream owner's machine.** Another machine's board keeps its Inbox until you act and gets no merge or topic question.
19. **A sync-conflict copy of `board.base`** stays in the view folder and is never read.
20. **A partition lost at the moment the page is written.** A page renamed into place just before the private partition was lost is removed by the same writer at once; only a writer killed in that moment leaves it, until the next board command, session start or dream pass.
21. **A capture of a projected item whose record failed.** When the board cannot record that a checkpoint's next step restated an open pledge, obligation occurrence or milestone, the checkpoint counts the step as not recorded; when the item is completed before the checkpoint is sent again, the resend makes a To do card for it.
22. **No completion of a pledge or an obligation on a store this machine is not configured for.** The board refuses it with `no-configured-store`; every surface of the board runs on the configured store, so you do not meet this.
23. **The vault board is off by default.** It would show shared projected items only, so nothing is written until you set `board.vault_board: on`, and "show the board" opens the HTML page.
24. **Session start shows this machine's private card titles** to every local session in that project; `board.session_cards: 0` turns it off.
25. **Your own `board.md` when the view folder is the vault root** is refused to the note tools, also after the board moved to its prefixed names; edit it with another editor. A name that only looks like a conflict copy, such as `board (draft).md`, stays yours.
26. **An undo of an undo** puts back the card's whole lifecycle as the first undo found it, so a move made between the two undos loses its effect.
27. **Text a host places inside your turn**, such as a reminder appended to your message, cannot be told from what you typed; such a candidate still needs two independent sessions to be promoted, and Inbox is never injected or briefed.
28. **A verified quote proves the words, not their meaning**; `why` shows every quote with its session, turn and role, and `undo` takes a promotion back.
29. **A quote is cut at word boundaries.** In a script written without spaces the boundaries come from the runtime's dictionary, so a quote cut inside a word is refused; quote the whole clause. The least size counts words, not meaning: "ok ok" passes it.
30. **Two notes that hold one sentence are one source**: the card keeps the first note.
31. **A Windows short name of a board file** (such as `O2B-BO~1.MD`) is not recognised as that file.
32. **Only Claude Code sessions corroborate**: a candidate seen in sessions of other hosts waits in Inbox for you, and `why` shows its lineage as `unknown`.
33. **A live request rests on the capturing agent's word**: its quote is relayed, not checked, and never counts toward the corroboration.
34. **Today is the UTC date.**
35. **A session log is read as the host its first line is shaped as**, wherever the file lies.
36. **The due-soon reminders cannot be switched off**: `board.trigger_daily_cap` is at least one.
37. **Another machine's board work waits for that machine.** An answer accepted for a machine that never comes back stays accepted; end it with `o2b dream queue cancel <id> --reason <text>` on the dream owner's machine.
38. **No session start rewrites the HTML page**: on a large board it would take the session start past its time; the page's removal after a lost or left private partition still runs at every session start.
39. **A leave whose page lock stays busy** leaves the page and warns `board-page-not-removed`.
40. **A dream candidate's title is the model's own line**: the quotes are checked, the title is not, and `why` shows the quotes the card rests on.
41. **An emoji date of the Tasks plugin in a title** (the calendar emoji followed by a date) still reads to Dataview as that task's date on the vault board: a backslash cannot stand before an emoji. Every other form (a `key:: value` field, a web address, a wikilink, a tag, a comment) is written as plain text. Two colons in a row are written with an invisible word joiner between them on the pages and in a note's text, so text copied from there holds that character; a note's `title` property keeps the title exactly.
42. **A writer of the HTML page knows its lock by a random mark it writes into the lock folder**, so a lock taken over by another process is never mistaken for its own; a stale lock's mark is removed before the lock is taken over.
43. **The opener runs through a launcher of the runtime**, so the board can wait for the program's exit for ten seconds without ending it; a launcher that does not answer within five more seconds is ended and the opener is reported failed.
44. **Scripts switched off.** The page's one script does not run, the browser's own refresh reloads the page every two minutes, and a Chromium browser then resets the chosen project to the whole board at each refresh, or stops reloading when the address holds a choice.
45. **A recurring capture, then the first card reopened.** A title added again after its card was done makes a second card; reopening the first one, or undoing its close, leaves both open, and `merge` joins them.
46. **The board's names at the vault root, also while the vault board is off.** With the view folder at the vault root, the names of the board family (`board.md`, `board.base`, `board-cards/`, `board-projects/`, plain or prefixed) are refused to the note tools even while `board.vault_board` is off; edit your own note of such a name in Obsidian, or move it.
47. **A leave whose page cannot be removed.** When `o2b store partition leave private` holds the page's lock but cannot remove the page's files (a permission, or a file another program holds open), it is refused with `clear-failed` and the private partition stays held; nothing of the store's clearing has run. Remove the cause and run the leave again.
48. **A session start with cards to show still reads a year-sized board.** On a board of thousands of cards, a session start in a project with `board.session_cards` above 0 still reads and folds this machine's board, about 0.1 s per 8000 records on one desktop machine. Every other session start pays that once a UTC day, and again after a quiet question opens. A snapshot of what a session start shows is future work.
49. **A server from before the update shows the board without cards from observed work** until it is restarted: an older version leaves out records it does not know. A session whose server is older than the installed version is told so.
50. **A card appears at the next event on this machine.** During a long turn that is the next prompt or end of any session here, except within a minute of the last look at the session, and at the latest the end of the turn itself. An event that names no transcript, one of a sub-agent, of a child session or of a session that is not captured, and the end of a run nobody typed a request in, bring no card up to date.
51. **A request captured by the agent after its card was made** is a second card; `merge` joins them. A capture through the command line instead of the tool is not seen as the session's own.

## Credit

The idea of "ready" as accepted, not blocked and not deferred, the "discovered from" link, closing only with a reason and a per-card history, the soft claim, and the rule that a tracker does not know the orchestration built on top of it come from Beads, an issue tracker for coding agents. Nothing else of it is used.
