# topics Specification

## Purpose

Topics give the user one readable place per area of work (an initiative, a project, a sub-project, a personal matter) where the goal, decisions, open questions and history of that area live, kept current by agents without the user curating every line.

## Requirements

### Requirement: Topic page

Each topic SHALL be a folder `topics/<name>/` in the human view holding a required page `<name>.md` and optional companion files, `<name>` the slug of the topic's first title. The page SHALL use a fixed section order: title, one-line description, status, the day the topic was made, goal, milestones, decisions, open questions, log (newest first), weeks, related. Empty optional sections SHALL be omitted.

#### Scenario: New topic page shape
- **WHEN** a topic is created with a title and a goal
- **THEN** its folder contains `<name>.md` with the title, the one-line description, `Status: Active`, the day it was made, the goal and a related section, and no empty optional sections

#### Scenario: Page stays scannable
- **WHEN** a topic has more milestones, decisions or log entries than the page budget allows
- **THEN** the oldest done milestones and log entries move to the companion archive page `<name>-archive.md` linked from the related section, and the topic page stays within its budget

#### Scenario: A held decision is a decision item
- **WHEN** a topic holds a decision an agent recorded with the decision kind (`brain_decision`), and no decision model gave the topic an item for it
- **THEN** the topic page shows it as a decision item derived from that record when the page is rendered, marked when it resolved an open decision and with its outcome once one is recorded, and it leaves the page when the assignment or the topic is undone

### Requirement: The name of a topic page is its own on every file system

A name another topic made earlier holds (compared as a file system that ignores case compares names), a name of another page of the view, a name ending in `-archive`, a device name Windows reserves (`con`, `aux`, `com1` and the like), or an empty slug (`untitled`) SHALL take the tail of the topic's id, so no two pages of the view share a file name on any file system.

#### Scenario: A page under an earlier release's name moves
- **WHEN** the view holds `topics/<date>-<slug>/topic.md`, an earlier release's page, with an edit the user made on it and a file of the user's in its folder
- **THEN** the first render of this release reads the edit into the topic's records, moves the user's file to `topics/<name>/`, writes `<name>.md`, and leaves no old folder behind

#### Scenario: A line added on a page under its earlier name
- **WHEN** the user added a free line on a topic page under an earlier release's name, or hid a line there, and the page moves to its new name
- **THEN** the page under its new name shows the line, or keeps it hidden

### Requirement: The name of a topic page holds no date and no space

No date SHALL be part of the folder or file name. No page SHALL be named `topic.md` or `archive.md`. No page name SHALL contain a space.

#### Scenario: A title with a space

- **WHEN** a topic is opened with a title of two words
- **THEN** its folder and page take the slug of the title, with no space and no date

### Requirement: Topic status lifecycle
A topic SHALL have exactly one status from `Active`, `Waiting`, `Blocked`, `On hold`, `Done` and `Closed`. `Done` SHALL carry a resolved date. A topic with no new event for a configurable quiet period SHALL be offered to the user for a status decision rather than changed automatically.

#### Scenario: Quiet topic
- **WHEN** an `Active` topic has had no event for longer than the quiet period
- **THEN** the next brief or digest asks the user whether to keep it, put it on hold, mark it done or close it, and the status is unchanged until the user answers

### Requirement: Topic events as the write path
Agents SHALL change a topic only by recording topic events in the brain store, from one fixed list (`topic-create`, `topic-rename`, `topic-status`, `topic-goal`, `decision`, `open-question`, `question-resolved`, `log-entry`, `milestone`, `milestone-done`, `assign`, `unassign`, `merge`, `split`, `link`, `undo`). Agents SHALL NOT write a topic page directly.

#### Scenario: Agent records a decision
- **WHEN** an agent records a decision for topic T
- **THEN** a `decision` event naming T is appended to that agent's own shard, and no file in the human view is written by that agent

#### Scenario: Direct page write is refused
- **WHEN** an agent calls a note-writing tool on a path inside a topic folder
- **THEN** the call is refused with a message naming the topic event tool to use instead

### Requirement: Topic pages are rendered by the view writer
A topic page SHALL be rendered as a pure function of the topic's records. Pages SHALL be written only by the view writer device named in the shared settings. While the view writer is offline, pages SHALL stay as they are and no other device SHALL write them.

#### Scenario: Two machines record events for one topic
- **WHEN** agents on two machines record events for topic T before either sees the other's
- **THEN** after both files reach the view writer, it renders one page of T containing both events in clock order, and no sync conflict copy of that page exists

#### Scenario: View writer offline
- **WHEN** the view-writer laptop is closed for a week
- **THEN** no other machine writes topic pages, agents keep recording topic events, and doctor on the other machines reports the silent writer and the command to move the role

### Requirement: Stable topic identity
Each topic SHALL have an immutable id. The title SHALL be a display value. The folder and page name SHALL be fixed by the first title for the topic's life. Renaming a topic SHALL keep its id, its page name and every reference to it.

#### Scenario: Rename
- **WHEN** the user renames topic T
- **THEN** its title changes, its folder and page name stay, its id stays, and events recorded before the rename still belong to it

### Requirement: Human edits win
A user edit to a topic page SHALL be detected by the view writer before every render, merged three ways against the last rendered text (kept in the store), and recorded as a human event in the store before the page is rewritten. A human event SHALL take precedence over any agent or decision-model event that touches the same item.

#### Scenario: User rewrites the goal
- **WHEN** the user edits the goal on the topic page and an agent event later proposes a different goal
- **THEN** the rendered page keeps the user's goal, and the agent's proposal appears as an open question attributed to the agent

#### Scenario: User edit on the phone
- **WHEN** the user edits a topic page on a phone that only syncs the human view
- **THEN** the view writer records the edit as a human event and the next render keeps it

#### Scenario: Edit races a render
- **WHEN** the phone's edit to a topic page arrives while the view writer is rewriting that page
- **THEN** either the pre-rename check catches it, or the resulting sync-conflict copy is ingested as a human edit; in both cases the user's text is in the next render and no copy is left behind

### Requirement: Log entries are earned
Only corrections, decisions made outside the normal flow, blockers, reframings and rejected approaches (with the reason) SHALL produce a log entry of the topic. A log entry recorded as routine progress SHALL stay in the store and SHALL NOT appear on the page.

#### Scenario: Routine progress
- **WHEN** an agent records a log entry of the class `routine`, that it ran the tests and they passed
- **THEN** the event is stored but the topic page gains no log entry

### Requirement: The log shows the notes the topic holds
The log of a topic page SHALL list, beside the earned entries and the lines the user wrote there, the notes the topic holds, by the day each happened, the newest 30. Those past that number and those judged not readable by the history step SHALL be counted with the command that lists them all, `o2b topic show <topic> --held`. A held rule SHALL be counted, never listed, and nothing private SHALL appear.

#### Scenario: More notes than the page lists
- **WHEN** a topic holds 34 readable shared notes
- **THEN** its page lists the newest 30 in the log and says that four more are held, with the command

### Requirement: Milestone completion needs evidence or the user
A milestone SHALL be marked done only by the user, or by an agent that cites verifiable evidence. A decision-model verdict alone SHALL only propose completion.

#### Scenario: Decision model thinks a milestone is done
- **WHEN** the milestone-done verdict is positive but no agent cited evidence
- **THEN** the page shows the milestone as open with a "looks done, confirm" marker, and the status stays open

### Requirement: Automatic grouping during dream
The topic-planning step of dream SHALL run only on the dream owner's device, and on a brain with no dream owner only on the view writer's, where, with no answer to apply, it creates and routes nothing. It SHALL route unassigned events to existing topics and SHALL create a new topic only when related unassigned events cross a configured threshold and come from at least two sessions. Each automatic create, route or move SHALL be undoable and SHALL be listed in the dream report. An undo SHALL be a synced human record that every machine honours.

#### Scenario: New topic from a cluster
- **WHEN** enough unassigned events about one subject accumulate in one project, as lasting, living work
- **THEN** dream creates a topic with a drafted title and goal, links the events, lists the creation in its report, and the user can undo it with one command

### Requirement: A new topic is opened only for lasting, living work

A topic SHALL be something large that grows over time, such as a product feature, not the subject of one note. Rule signals SHALL NOT count toward these numbers and SHALL NOT open a topic by themselves. A split of an existing topic SHALL keep its own rule. The settings SHALL be shared, store-native and set by the operator only.

#### Scenario: Rules alone
- **WHEN** five fresh rule signals of one subject come from five sessions on five days
- **THEN** no new-topic question is asked

#### Scenario: Undo an automatic move
- **WHEN** the user undoes an automatic route of event E to topic T
- **THEN** E is unassigned, a human event records the undo, and later dream passes do not route E to T again

### Requirement: A new topic is asked about above a bar of notes, sessions and days

Besides the record and session thresholds, a group of unassigned records SHALL be asked about as a new topic only when all of these hold at the time of the question: its notes and decision events number at least `topics.new_min_notes` (default 3); they come from at least `topics.new_min_note_sessions` sessions (default 3) on at least `topics.new_min_note_days` distinct UTC days (default 3); and the newest of them is no older than `topics.quiet_days` (default 30).

#### Scenario: Work spread over days
- **WHEN** a group holds notes from three sessions on three distinct days, the newest of them two days old
- **THEN** a new-topic question is asked about it

### Requirement: A group below the bar waits for nothing

A group of unassigned records below the bar for a new topic SHALL stay unattached in the history and SHALL be looked at again on every pass; nothing SHALL be frozen and nothing SHALL wait on a question.

#### Scenario: Old imported records
- **WHEN** a group of related records was written months ago and nothing newer joined it
- **THEN** no new-topic question is asked, and the pass summary counts the group as below the bar

#### Scenario: An old group wakes up
- **WHEN** an old group below the bar gains fresh notes on later days
- **THEN** the next pass asks about it

### Requirement: A routing question has a limited life

A routing question unanswered after two runs that served routing questions or 72 hours since it was first asked, whichever ends later, or answered too unsure to decide, SHALL be dropped: the record SHALL stay in the history, held by no topic, eligible for grouping, and SHALL NOT be asked about again. No routing question SHALL fall back to a best word-overlap match or to a catch-all topic.

#### Scenario: Unanswered routing questions
- **WHEN** a week's records each wait on a routing question that two nightly runs did not answer, 72 hours after they were asked
- **THEN** the questions are closed, the records are held by no topic, and five related records among them from two sessions form a group asked about as a new topic

### Requirement: A routing question offers topics of the record's own scope

A routing question SHALL offer only active topics of the record's own scope (its project's, else personal) and SHALL NOT be asked for a record that names its topic.

#### Scenario: Another project's topic
- **WHEN** a record of project P shares a topic's subject words and the topic is project Q's
- **THEN** no routing question offers that topic

### Requirement: No rule becomes a topic item

A topic item SHALL be derived only from notes and decision events, never from a rule (signal). An item a model derived from a rule SHALL NOT be shown on a topic page or in the topic tool's `show` (its page or its items), SHALL NOT give a word to the topic head a routing question matches records by, SHALL NOT be asked about as an open question a record resolves, and SHALL stay in the store.

#### Scenario: Rule-derived item
- **WHEN** a topic holds a rule and an earlier pass derived a decision item from it
- **THEN** the topic page shows no line of that item, the store still holds its record, and the page says one rule was learned there

### Requirement: A topic page counts the rules learned in its records

The page of a topic SHALL say in one fixed line how many distinct rules were learned in the records the topic holds, several captures of one signal counting once.

#### Scenario: One signal captured twice

- **WHEN** a topic holds two records in which the same signal was captured
- **THEN** the fixed line of its page counts one rule

### Requirement: Merges and splits are proposed
Merging two topics and splitting one SHALL be proposed to the user and applied only after the user confirms.

#### Scenario: Two machines run dream at once
- **WHEN** dream runs on the dream owner's device and on another machine over the same unassigned events
- **THEN** only the dream owner's device creates topics, and exactly one topic exists for the cluster

#### Scenario: One busy session does not make a topic
- **WHEN** many related events come from a single session
- **THEN** no topic is created until the subject recurs in another session

#### Scenario: A migrated history keeps its sessions
- **WHEN** the store migration imports related events of one agent, written without a session on several days, and dream plans topics
- **THEN** each event counts in the session of the day and device its legacy item was written on, and the events form a topic by the ordinary thresholds; written on one day, they stay one session and form none

#### Scenario: Two topics look the same
- **WHEN** the same-topic verdict is positive for topics A and B
- **THEN** the brief proposes the merge, and both topics stay unchanged until the user confirms

### Requirement: Topics on request
The user SHALL be able, through an agent, to create a topic, move material into a topic, rename it, change its status, merge or split topics, and archive a topic. Each request SHALL be recorded as a human event.

#### Scenario: User asks for a topic
- **WHEN** the user says to start a topic for a personal matter with a stated goal
- **THEN** a topic with that goal exists in the human view after the next render, and the request is stored as a human event

### Requirement: Topic scope
A topic SHALL belong to a project scope or to the personal scope. Agents SHALL see the topics of their current project scope by default, and cross-project topics only on request.

#### Scenario: Agent in another project
- **WHEN** an agent works in project P
- **THEN** topic heads from project Q are not injected unless the agent searches for them or the user links the topics

### Requirement: A project's identity

One rule SHALL name the project of a working folder for every reader and writer that needs one: the records a session writes, topic scopes, project hubs, the session start, the scoped rules, the pulse board and the task board. It SHALL be the first that applies: the nearest `.o2b-vault.json` that names the serving vault and is not in a refused folder; else the git repository the folder is in, by its remote's name, else by the name of its main folder; else no project.

#### Scenario: A repository with no remote

- **WHEN** a session works in a git repository without a remote and without a pointer
- **THEN** the project is named by the repository's main folder

### Requirement: A repository is named by its remote

Where no pointer applies, a git repository, read from its files, SHALL be named by the repository name of its network remote (`origin`, else its only remote), so every worktree and every clone is one project.

#### Scenario: Two worktrees and a clone
- **WHEN** an agent writes notes in two worktrees of one repository and in a clone of it on another machine under another folder name, with no link
- **THEN** every note carries the same project, the repository name its remote names

### Requirement: A pointer names a project outside the refused folders

A `.o2b-vault.json` SHALL name a project only when it is not in a folder the rule of a project's identity refuses, by its `project` field, else by the linked folder's name; a pointer in the home folder SHALL name no project. A pointer's `project` field SHALL name the project at once.

#### Scenario: A pointer in the home folder

- **WHEN** the home folder holds a `.o2b-vault.json` that names the serving vault and a session works there
- **THEN** the session has no project

### Requirement: Included git configuration counts within bounds

A remote an `[include] path` file of the repository's config defines SHALL count, at most ten files deep, each file read at most once and at most 32 files and 1 MiB in all for one resolution; a conditional include SHALL NOT be followed.

#### Scenario: A remote in an included file

- **WHEN** the config of a repository includes a file by `[include] path` that defines `origin`
- **THEN** the project is named by the repository name of that remote

### Requirement: Some folders name no project

A folder in no repository SHALL name no project, and a repository whose folder or whose caller's worktree is the home folder, a file system root, a temp folder or lies inside the vault, or whose `.git` leads to no git directory, SHALL name none; a machine with no vault SHALL name the project by the same rule.

#### Scenario: An arbitrary folder
- **WHEN** an agent writes a note in a folder that is in no repository and under no pointer
- **THEN** the note carries no project

### Requirement: Only the key of a project is stored or shown

Only the project's key SHALL be stored or shown: never a path, a host, an owner, a credential, a remote address, or a query, fragment or config comment of a remote, also when the query follows the host with no path.

#### Scenario: A remote with a credential

- **WHEN** the remote address of a repository holds a user name and a credential
- **THEN** only the project's key is stored, and neither is shown

### Requirement: An upgrade keeps the groups of the boards

Upgrading SHALL rename, split or move no group of the pulse board or the task board: where the key the release before this rule gave a folder outside a pointer (its repository's main folder name, by that release's own naming rules) differs from the key the rule of a project's identity gives and the pulse board holds a project of it, or the task board a card of it, that surface SHALL keep naming the folder by it; the key of that rule SHALL name only a project that surface holds no group of yet.

#### Scenario: An upgrade keeps the groups
- **WHEN** a store written by the release before holds pulse items and cards of a clone `checkout-a` whose remote names `atlas`, and an agent works there and in its worktree after the upgrade
- **THEN** its new pulse items and cards join `checkout-a`, and a repository with no group yet takes its remote's name

### Requirement: The working agent grows topics

`brain_note` and `o2b brain note` SHALL take an optional topic naming an open topic (not done, closed or merged away) of the caller's project, or of the personal scope for a caller in no project, by its page name, title or id. Such a note SHALL be attached at once with the agent's authority, without a nightly question, and the topic's activity SHALL move with it. A name SHALL never create a topic.

#### Scenario: A feature grows over days
- **WHEN** an agent writes notes naming the topic of the feature it works on, on eight days of a month
- **THEN** the topic holds every one of them, its page links each week they fall in, and no new topic opens for them

### Requirement: A topic name is looked up in the caller's scope

A topic name that names no open topic of the caller's scope, or several, SHALL write nothing, and the answer SHALL list the open topics of the scope; a name SHALL be looked up by id, then page name, then the slug of a title, the first that names one topic. A refusal SHALL give the id of each listed topic whose name another open topic has. A machine that writes notes to the vault's day log SHALL refuse a topic before writing.

#### Scenario: An unknown name
- **WHEN** an agent names a topic its project does not have
- **THEN** nothing is written, no topic is created, and the answer lists the project's open topics

### Requirement: The assignment of a private record stays private

An assignment of a private record SHALL be written to the private partition, whatever topic it names, and so SHALL its removal and its move by a split, also when only a private assignment of it remains on the machine.

#### Scenario: A private note names a shared topic

- **WHEN** a private note is written with a shared topic
- **THEN** its assignment is written to the private partition

### Requirement: The answer names the note and its topic

The answer to a note SHALL name the note's record id, attached or not, and the topic the assignment named (the one the planned topic was merged into, when it was merged away meanwhile).

#### Scenario: The planned topic was merged away

- **WHEN** the topic a note names is merged into another while the note is written
- **THEN** the answer names the note's record id and the topic it was merged into

### Requirement: The session start lists the living topics of the project

The session start SHALL list the active, waiting and blocked topics of the session's project within the digest's budget for topic heads, with one line saying when to name a topic.

#### Scenario: A session in a project with topics

- **WHEN** a session starts in a project with one active and one closed topic
- **THEN** the session start lists the active one and says in one line when to name a topic

### Requirement: Old and quiet topics are repaired, never closed

A content repair SHALL give a topic of the personal scope that the owner did not create the one project its records name (by at least two records, or by its only one), and SHALL mark an active topic with no topic record in the quiet period, whose status the owner never set, dormant. The repair SHALL close, merge, hide or delete nothing.

#### Scenario: The first batch
- **WHEN** a topic an earlier release made holds notes stamped with project P and nobody touched it for forty days
- **THEN** it reads as a dormant topic of P on P's hub, and an agent's note naming it makes it active again

### Requirement: A shared topic is judged from its shared records alone

A shared topic SHALL be judged from its shared records alone (the records it holds, whether it was merged away, its activity, the day it went quiet, the owner's status), so no private record reaches a shared repair record.

#### Scenario: A private record of a shared topic

- **WHEN** a shared topic is quiet in its shared records and a private record of it is new
- **THEN** the shared repair record is written from the shared records alone

### Requirement: A dormant topic is active again with a newer record

A dormant mark SHALL carry the full clock of the newest activity the repair saw; a dormant topic SHALL read as dormant on its page and its hub, SHALL be left out of the session start and of nightly routing, and SHALL be active again as soon as any topic record of it is newer, by the full clock, than that activity.

#### Scenario: A record after the mark

- **WHEN** a topic record newer than the clock of the dormant mark is written
- **THEN** the topic is active again on its page and in the session start

### Requirement: Small topics that share words are asked about as merges

Small topics of one project, one of them dormant, whose heads share words SHALL be asked about as possible merges in the nightly queue.

#### Scenario: Two small topics

- **WHEN** a project has two small topics whose heads share words, and one is dormant
- **THEN** the nightly queue holds a question about their merge, and the repair merged nothing

### Requirement: The owner's undo of a topic repair holds

The owner's undo SHALL take either repair of a topic back and exempt the topic from it; a copy of the repair another machine made before it saw the undo SHALL be taken back by the next pass. An undo cut off between its writes SHALL stay selectable, so running it again finishes it.

#### Scenario: An undo and a late copy

- **WHEN** another machine repaired the topic before it saw the owner's undo
- **THEN** the next pass takes that copy back

### Requirement: A store without changes is looked at again after a day

A store nothing changed SHALL be looked at again for topic repairs a day after the last pass.

#### Scenario: A quiet store

- **WHEN** nothing in the store changed since the last pass a day ago
- **THEN** the next pass looks for quiet topics again
