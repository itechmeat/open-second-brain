# pulse-page Specification Delta

## ADDED Requirements

### Requirement: An index of every spelling sits beside the snapshot

An index of every spelling that can name an item (every former spelling, 2.2.0 forms included) SHALL be kept in a file of its own beside the snapshot, `pulse/spellings.json` in the device-local pulse state directory, never synced. Each item's metadata SHALL be stored once, its summary cut to 120 code points, and each spelling SHALL map to the item ids it names, archived items included. The index SHALL be checked apart from the snapshot, so a snapshot without an index file stays valid.

#### Scenario: An archived item is resolved by the hook
- **WHEN** an item is archived and the owner types `=osb4 ?`
- **THEN** the hook's line shows the item as archived, read from the snapshot and the index on disk, and no record is written

#### Scenario: A former spelling after a rename
- **WHEN** project `gf` is renamed to `fx` and the owner types `=gf4 ?`
- **THEN** the hook's line shows the item now called `fx4`

#### Scenario: Snapshot after a raise
- **WHEN** an agent raises an item on a machine on the store
- **THEN** the snapshot file has `schema` 2 and lists the item with its token, kind, state, waiting and summary under its project, and the index file beside it holds its token, mapped to the item's id, with the item's metadata once

#### Scenario: A snapshot without an index
- **WHEN** the snapshot of the previous build, written with no index file, is found at the next entry point and the prompt holds no reply line
- **THEN** the snapshot is kept as valid until a change rebuilds it, the hook reads the missing file as the empty index, and the next rebuild writes the index file

### Requirement: The page is written in the board language with the layout of the owner

The page SHALL be written in the board language: its title, its counts, every state and kind word, the group name "Outside projects", the marks ("number is changing", "was", stale, waiting) and the notice line SHALL come from the language tables of `pulse-board`. The page SHALL have this layout: one header line of counts (waiting for the owner, blocking work, closed recently) and the time of the last change; project groups in the order of first appearance on the board, then unadopted 2.2.0 groups under their old labels, then "Outside projects" last, shown as one line when empty; inside a group open items in number order, answered items that wait for the agent, work lines by session block, the three most recently closed items and a count of the rest. An open item line SHALL show token, state, kind, blocked or continuing, the name of the agent that raised it, since when, deadline, stale mark, the meanwhile line when present, and the details folded under the item; it SHALL NOT show a device id or a machine name. A closed item SHALL be one line: token, done or withdrawn with the date, kind, summary, the answer; no waiting state, deadline or stale mark. Nothing on the page SHALL be ordered by name or by activity.

#### Scenario: Groups in the order of first appearance (A10)
- **WHEN** four projects are first written in the order C, A, D, B and the board holds an unadopted 2.2.0 group
- **THEN** the page shows C, A, D, B, the old group under its old label, then "Outside projects"

#### Scenario: A closed item on the page (A9)
- **WHEN** the board language is the user's language and the page holds a closed item
- **THEN** the closed item is one line in the user's language that does not say it is waiting and shows no deadline or stale mark

#### Scenario: No machine on an item line
- **WHEN** an item raised on another machine is shown
- **THEN** its line names the agent that raised it and holds no device id and no machine name

#### Scenario: Outside projects when empty
- **WHEN** nothing is outside projects
- **THEN** the page shows one line "Outside projects" last

### Requirement: A 2.2.0 writer is noticed on the page

While some device's newest board record is of a 2.2.0 kind, later than the first record of a current kind on the board and not older than seven days, the page of an updated machine SHALL carry one notice line, in the board language, saying that a machine still on 2.2.0 writes the board and should be updated.

#### Scenario: The notice line (A14)
- **WHEN** a 2.2.0 machine writes a record after the newest record of an updated machine
- **THEN** the next page carries the notice line; a write of an updated machine does not remove it; once that device writes a record of a current kind, or seven days pass, the next page carries none

## MODIFIED Requirements

### Requirement: Agent text on the page is literal

Every text a record holds (a summary, a work line, the details, an answer, a reason, the project's name) SHALL be written on the page through the pulse renderer, so that ordinary punctuation is written as written, no backslash stands before ordinary punctuation, and a fragment that could form a heading, list, link, image, embed, HTML tag, comment, emphasis or code in Obsidian or CommonMark is written as one code span. Details SHALL be written as literal text line by line, each line under the prefix `> ` (`>` for an empty line). The renderer's own fixed words SHALL never pass through the rule. Other users of the shared escape are untouched.

#### Scenario: A record that never passed the write check
- **WHEN** a record that arrived by sync holds a summary `Pick ![](https://pulse.example.org/p.png)` and details `<img src="https://pulse.example.org/q.png">`
- **THEN** the page shows both texts fully visible as text, each construct inside a code span, so opening the page loads nothing

#### Scenario: Ordinary punctuation
- **WHEN** a record holds the summary `Fix: the page (v2.2.1). See docs, please.`
- **THEN** the page shows exactly that text, with no backslash

#### Scenario: Constructs that would form markup (A8)
- **WHEN** a record that arrived by sync holds a summary with `[x](http://e)`, `<b>`, `# h`, `- i`, `![[n]]`, `%%c%%`, `<!--c-->` and a run of backticks
- **THEN** each is on the page inside one code span and visible as text, and a CommonMark render of the page holds no link, heading, list item, tag or comment from it

#### Scenario: Details line by line
- **WHEN** an item's details hold the lines `## Plan`, `- first` and `<img src="x">`
- **THEN** the page shows three lines under the item, each starting with `> `, with `##`, `-` and the tag inside code spans, and no heading, list or image forms

#### Scenario: A backtick run
- **WHEN** a summary holds two backticks around a word
- **THEN** the run is written inside a code span fenced with three backticks, and the page shows both backticks

### Requirement: Every machine keeps a snapshot of the board

Every machine on the brain store SHALL keep one JSON snapshot of the folded board in its device-local state directory, outside the vault and the store, never synced. It SHALL carry a schema version (2), the store id, the device, the time it was built, the board language and whether it is seeded, the time of the newest change it reflects, every project with its work lines by session block and its items on the board, each item with its recent changes as `pulse-board` states; the index of every spelling is the file beside it.

#### Scenario: Snapshot after a raise
- **WHEN** a snapshot written by 2.2.0 (schema 1) is found at the next rebuild after a raise
- **THEN** it is taken as no usable previous snapshot, the first rebuild is a baseline, and the file is replaced with one of schema 2 that lists the raised item under its project with its token

#### Scenario: Nothing in the vault or the store
- **WHEN** the snapshot is written
- **THEN** no file is created in the vault and none under the store root

#### Scenario: A snapshot of schema 1
- **WHEN** a snapshot written by 2.2.0 is found at the next rebuild
- **THEN** it is taken as no usable previous snapshot, the first rebuild is a baseline, and the file is replaced with schema 2

### Requirement: A change that arrives by sync is noticed without a daemon

Every board entry point (each `brain_pulse` call, each `o2b brain pulse` run, the session start and prompt hooks, `brain_context`, the view writer's render pass) and the watch loop of `pulse-watch` SHALL first check cheaply whether any `pulse` shard of `shared`, any `settings` shard of `shared` or the page file changed since the snapshot was built or its next time-driven change has come, and only then fold and rebuild it. A rebuild SHALL append no record and report to its caller whether it rebuilt; the renumber records of `pulse-board` are appended by the board write or by the watch check after the rebuild, never by the rebuild.

#### Scenario: A shard arrives by sync
- **WHEN** a shard of another device's `pulse` stream arrives and the watch loop's next tick runs with no session on the machine
- **THEN** the snapshot is rebuilt, the page lists the other device's items, and no record is appended

#### Scenario: A language-only change (A9, A11)
- **WHEN** only a `settings` shard changes the board language and the watch loop's next tick runs
- **THEN** the snapshot and the page are rebuilt in the new language, and no board record was written

#### Scenario: Nothing changed
- **WHEN** a board entry point runs, no `pulse` or `settings` shard changed since the snapshot was built, each was settled at the build, the page exists, and no retention, stale or session-block time has passed
- **THEN** the refresh reports that it rebuilt nothing, and the snapshot file keeps its bytes and its modification time

#### Scenario: Time passes a retention date
- **WHEN** a closed item's retention ends and nothing else changes, and an entry point or a tick then runs
- **THEN** the snapshot is rebuilt without that item

### Requirement: The view writer renders one page of the board

On the machine that holds the view writer role, with a view folder configured, the board SHALL be rendered as `pulse.md` at the root of the view folder after every written snapshot rebuild that changed the board, in every render pass of the human view, which rewrites the page when its bytes differ from the render, and at every tick of the watch loop that found a change, at the loop's start, after wake, at the next stale or retention boundary, on a writer hand-over and when the page file is missing. The role SHALL be read from the `settings` stream of `shared` only. No other machine SHALL write the page. With no view folder, no page SHALL be written. On the machine that serves the web page of `pulse-web` and writes this page, the page SHALL name the address the web page is served at, read from the service's device-local state at render time, in one line of the header, in the board language; the line SHALL never carry the access token, and a wildcard bind SHALL be named as the loopback address of its family; when no service runs or the listener failed, the line SHALL be left out.

#### Scenario: A change on the view writer
- **WHEN** an agent on the view writer machine raises an item
- **THEN** `pulse.md` in the view folder lists it before the call returns

#### Scenario: The web address on the page
- **WHEN** the view writer machine also serves the web page at a bound address
- **THEN** `pulse.md` names that address in its header, and after the service moves to another port the next render names the new one

#### Scenario: The web address without the token
- **WHEN** the view writer machine serves the web page with `pulse_web_token` set, and again with a wildcard bind
- **THEN** the header names the address without the token, in the second case as the loopback address

#### Scenario: A change on another machine
- **WHEN** an item raised on another machine arrives by sync and no board entry point runs on the view writer machine
- **THEN** `pulse.md` lists it within one interval after the records arrived

#### Scenario: A deleted page (A11)
- **WHEN** the page file is deleted and nothing else changes
- **THEN** the next tick or entry point writes it again

#### Scenario: A machine that is not the view writer
- **WHEN** an agent raises an item on a machine that is not the view writer
- **THEN** that machine writes no `pulse.md`

#### Scenario: A partial sync
- **WHEN** a shard of the `pulse` stream cannot be read whole during a tick
- **THEN** the last complete page stays as it is, the loop retries at its next tick, and no conflict copy of the page appears

### Requirement: The page shows every group

The page SHALL list every project, adopted or new, each with its work lines by session block and its items in the order of "The page is written in the board language with the layout of the owner", with token, kind, state, waiting, deadline, stale mark, summary and details, and SHALL name the board language and the time of the board's last change. The page SHALL never show an item's recent changes.

#### Scenario: A group of an unlinked repository
- **WHEN** the board holds a project of a linked folder and a project of a repository linked to no vault
- **THEN** the page shows both projects

#### Scenario: A rebuild with no visible change
- **WHEN** another device's shard that changes nothing on the board arrives, the snapshot is rebuilt, and the next render pass runs
- **THEN** the page keeps its bytes
