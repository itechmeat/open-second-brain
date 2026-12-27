# pulse-page Specification

## Purpose

The compact documents of the pulse board: a device-local JSON snapshot of the folded board on every machine, and one read-only Markdown page in the human view that the view writer machine keeps current and that is never read back as data.

## Requirements

### Requirement: Every machine keeps a snapshot of the board

Every machine on the brain store SHALL keep one JSON snapshot of the folded board in its device-local state directory, outside the vault and the store, never synced.

#### Scenario: Snapshot after a raise
- **WHEN** a snapshot written by 2.2.0 (schema 1) is found at the next rebuild after a raise
- **THEN** it is taken as no usable previous snapshot, the first rebuild is a baseline, and the file is replaced with one of schema 2 that lists the raised item under its project with its token

#### Scenario: Nothing in the vault or the store
- **WHEN** the snapshot is written
- **THEN** no file is created in the vault and none under the store root

### Requirement: The snapshot carries what a reader of the board needs

The snapshot of the board SHALL carry a schema version (2), the store id, the device, the time it was built, `language` `en` and `language_seeded` `false`, kept for a reader of an earlier release, the time of the newest change it reflects, every project with its work lines by session block and its items on the board, each item with its recent changes as `pulse-board` states; the index of every spelling is the file beside it.

#### Scenario: A snapshot of schema 1
- **WHEN** a snapshot written by 2.2.0 is found at the next rebuild
- **THEN** it is taken as no usable previous snapshot, the first rebuild is a baseline, and the file is replaced with schema 2

### Requirement: The snapshot is replaced atomically after every local change

After every board write on a machine the snapshot SHALL be rebuilt from the fold and replaced atomically, so a reader never sees a partly written file. A failure to write the snapshot SHALL NOT fail the board write; it SHALL be noted in the device-local hook audit and retried at the next board entry point. No change command and no page write SHALL follow a rebuild whose snapshot was not written; the changes are taken against the snapshot on disk, so the next written rebuild reports them once.

#### Scenario: A reader during a write
- **WHEN** a process reads the snapshot while another process replaces it
- **THEN** the reader parses a whole snapshot, the old one or the new one

#### Scenario: Snapshot write fails
- **WHEN** the snapshot file cannot be replaced during a board write that raises item `14` on a machine with a change command, and a later entry point can write it
- **THEN** the write's records are kept and the call answers `ok`; the command does not run for the failed rebuild; the later entry point writes the snapshot, and the command then runs once with item `14` as a change

### Requirement: A change that arrives by sync is noticed without a daemon

Every board entry point (each `brain_pulse` call, each `o2b brain pulse` run, the session start and prompt hooks, `brain_context`, the view writer's render pass) and the watch loop of `pulse-watch` SHALL first check cheaply whether any `pulse` shard of `shared`, any `settings` shard of `shared` or the page file changed since the snapshot was built or its next time-driven change has come, and only then fold and rebuild it.

#### Scenario: A shard arrives by sync
- **WHEN** a shard of another device's `pulse` stream arrives and the watch loop's next tick runs with no session on the machine
- **THEN** the snapshot is rebuilt, the page lists the other device's items, and no record is appended

#### Scenario: An order-only change (A11)
- **WHEN** only a `settings` shard changes the order of the projects and the watch loop's next tick runs
- **THEN** the snapshot and the page are rebuilt in the new order, and no board record was written

#### Scenario: Nothing changed
- **WHEN** a board entry point runs, no `pulse` or `settings` shard changed since the snapshot was built, each was settled at the build, the page exists, and no retention, stale or session-block time has passed
- **THEN** the refresh reports that it rebuilt nothing, and the snapshot file keeps its bytes and its modification time

#### Scenario: Time passes a retention date
- **WHEN** a closed item's retention ends and nothing else changes, and an entry point or a tick then runs
- **THEN** the snapshot is rebuilt without that item

### Requirement: A rebuild of the snapshot appends no record

A rebuild of the snapshot SHALL append no record and report to its caller whether it rebuilt; the renumber records of `pulse-board` are appended by the board write or by the watch check after the rebuild, never by the rebuild.

#### Scenario: A read that rebuilds

- **WHEN** a read rebuilds the snapshot of a board that holds a displaced item
- **THEN** no record is appended, and the renumber record is written by the next board write or watch check

### Requirement: A shard of another device is trusted only once its stamp has settled

The cheap check SHALL take a shard of another device as unchanged only when its size, modification time and change time equal those recorded at the build and those times were at least two seconds older than the build, the rule of the store's format document. A shard of this machine, which only grows, SHALL be taken as unchanged by equal size and times alone.

#### Scenario: A shard that arrived just before the build
- **WHEN** another device's shard arrives less than two seconds before the rebuild that lists it, and a board entry point runs again more than two seconds after the arrival with nothing new
- **THEN** that entry point folds once more and reports no change, and the next entry point rebuilds nothing

### Requirement: The refresh reads the board's stream whole or writes nothing

When a shard of the `pulse` stream of `shared` cannot be read whole, the refresh SHALL write no snapshot, run no change command and write no page. A read SHALL answer from what could be read and name the shard; a write SHALL be refused `incomplete-read`; the hooks SHALL answer from the snapshot on disk.

#### Scenario: An unreadable shard
- **WHEN** another device's `pulse` shard cannot be read and a prompt is submitted
- **THEN** the snapshot file keeps its bytes, no change command runs, and the hook's line, if any, comes from the snapshot on disk

### Requirement: The view writer renders one page of the board

On the machine that holds the view writer role, with a view folder configured, the board SHALL be rendered as `pulse.md` at the root of the view folder. The role SHALL be read from the `settings` stream of `shared` only. No other machine SHALL write the page. With no view folder, no page SHALL be written.

#### Scenario: A change on the view writer
- **WHEN** an agent on the view writer machine raises an item
- **THEN** `pulse.md` in the view folder lists it before the call returns

#### Scenario: A change on another machine
- **WHEN** an item raised on another machine arrives by sync and no board entry point runs on the view writer machine
- **THEN** `pulse.md` lists it within one interval after the records arrived

#### Scenario: A machine that is not the view writer
- **WHEN** an agent raises an item on a machine that is not the view writer
- **THEN** that machine writes no `pulse.md`

### Requirement: The page is rendered again whenever the board or the page changed

The view writer SHALL render the page after every written snapshot rebuild that changed the board, in every render pass of the human view, which rewrites the page when its bytes differ from the render, and at every tick of the watch loop that found a change, at the loop's start, after wake, at the next stale or retention boundary, on a writer hand-over and when the page file is missing.

#### Scenario: A deleted page (A11)
- **WHEN** the page file is deleted and nothing else changes
- **THEN** the next tick or entry point writes it again

#### Scenario: A partial sync
- **WHEN** a shard of the `pulse` stream cannot be read whole during a tick
- **THEN** the last complete page stays as it is, the loop retries at its next tick, and no conflict copy of the page appears

### Requirement: The page names the address of the web page

On the machine that serves the web page of `pulse-web` and writes the page of the board, the page SHALL name the address the web page is served at, read from the service's device-local state at render time, in one line of the header, in English; the line SHALL never carry the access token, and a wildcard bind SHALL be named as the loopback address of its family; when no service runs or the listener failed, the line SHALL be left out.

#### Scenario: The web address on the page
- **WHEN** the view writer machine also serves the web page at a bound address
- **THEN** `pulse.md` names that address in its header, and after the service moves to another port the next render names the new one

#### Scenario: The web address without the token
- **WHEN** the view writer machine serves the web page with `pulse_web_token` set, and again with a wildcard bind
- **THEN** the header names the address without the token, in the second case as the loopback address

### Requirement: The page follows the snapshot on disk

Each page write SHALL render the snapshot on disk at that moment, under the device-local page lock, so no writer puts an older board back over a newer page. A board write outside a render pass SHALL write the page only into a view folder that already exists and never create one.

#### Scenario: A board write before the first render into the default folder
- **WHEN** no view folder is configured, so the view goes to the vault's default folder, only its folder of an earlier release exists, and an agent raises an item
- **THEN** no folder is created, and the next render pass moves the earlier folder and writes the page into the new one

#### Scenario: A render pass holding an older snapshot
- **WHEN** a render pass took the snapshot, a board write in another process then wrote a newer snapshot and its page, and the render pass reaches the page
- **THEN** the page shows the newer board

### Requirement: The page shows every group

The page SHALL list every project, adopted or new, each with its work lines by session block and its items in the order of "The page has English fixed words and the layout of the owner", with token, kind, state, waiting, deadline, stale mark, summary and details, and SHALL name the time of the board's last change. The page SHALL never show an item's recent changes.

#### Scenario: A group of an unlinked repository
- **WHEN** the board holds a project of a linked folder and a project of a repository linked to no vault
- **THEN** the page shows both projects

#### Scenario: A rebuild with no visible change
- **WHEN** another device's shard that changes nothing on the board arrives, the snapshot is rebuilt, and the next render pass runs
- **THEN** the page keeps its bytes

### Requirement: Agent text on the page is literal

Every text an agent wrote (a summary, a work line, a meanwhile text, an answer) and the group's name SHALL be written on the page as literal text, so no image, link, HTML tag, comment or heading forms from a record. The details SHALL form the blocks and marks of the requirement below and nothing else: no image, no HTML tag, no comment, no code block with a language, no code, inline or in a block, that a plugin of the editor would run, and no link with another scheme than `https` or `http`.

#### Scenario: A record that never passed the write check
- **WHEN** a record that arrived by sync holds a summary `Pick ![](https://pulse.example.org/p.png)` and details `<img src="https://pulse.example.org/q.png">`
- **THEN** the page shows both texts with every image opener and tag inside a code span, so opening the page loads nothing

#### Scenario: Ordinary punctuation
- **WHEN** a record holds the summary `Fix: the page (v2.2.1). See docs, please.`
- **THEN** the page shows exactly that text, with no backslash

#### Scenario: Constructs that would form markup (A8)
- **WHEN** a record that arrived by sync holds a summary with `[x](http://e)`, `<b>`, `# h`, `- i`, `![[n]]`, `%%c%%`, `<!--c-->` and a run of backticks
- **THEN** each is on the page inside one code span and visible as text, and a CommonMark render of the page holds no link, heading, list item, tag or comment from it

#### Scenario: A backtick run
- **WHEN** a summary holds two backticks around a word
- **THEN** the run is written inside a code span fenced with three backticks, and the page shows both backticks

#### Scenario: Code a plugin would run
- **WHEN** a summary or the details hold a text that would stand on the page as code whose text, white space aside, starts with an equals sign or with a dollar sign and an equals sign: inline code, a highlight, math, or a code block, at the top, inside an item or inside a quote
- **THEN** no `code` element of the page read by a CommonMark parser starts with these signs, they stand before the code as character references, a code block that starts with them stands as one code span per line, and every character is shown

#### Scenario: A code block with a language
- **WHEN** the details hold a code block whose first line names a language
- **THEN** the code block on the page names none

#### Scenario: An address the editor could read marks in
- **WHEN** the details hold a link or a bare address with `[[`, `==` or a dollar sign in its path or query
- **THEN** the page holds these signs percent-encoded in the address, and the address on the page and the one written are the same when both are decoded

### Requirement: The page is protected

The page SHALL start with a line marking it as generated and saying that edits are overwritten. After every render it SHALL carry no write permission (read-only mode on Linux and macOS, the read-only attribute on Windows); the writer SHALL still replace it at the next render on every platform. When the view folder is the vault root, the note tools SHALL refuse to write `pulse.md` and its sync-conflict copies, as they refuse the other pages the view writer owns.

#### Scenario: Read-only after render
- **WHEN** the page has been rendered
- **THEN** its mode carries no write bit, and on Windows its read-only attribute is set

#### Scenario: Replaced while read-only
- **WHEN** the board changes while the page is read-only
- **THEN** the next render replaces the page and leaves it read-only again

#### Scenario: A note tool at the vault root
- **WHEN** the view folder is the vault root and an agent calls `brain_update_note` on `pulse.md`
- **THEN** the call is refused as a write into the human view folder

### Requirement: A hand edit is overwritten and never read

An edit of the page SHALL be replaced by the next render, and SHALL never produce a human correction, an addition, a replaced-version record or any board record. A conflict copy of the page that a sync tool made SHALL be left alone and never read.

#### Scenario: The owner edits the page
- **WHEN** the owner makes the page writable, edits a summary in it and saves, and the view writer's next render pass runs
- **THEN** the page shows the summary from the board again, and the store holds no `view-correction`, `view-addition` or `view-replaced` record for it

### Requirement: A note of the owner's own at the page path is left alone

A regular file at the page's path that does not start with the generated line SHALL be treated as the owner's own note (the view folder may be the vault root): the view writer SHALL never replace it, make it writable or remove it, SHALL not write the page while it is there, and a render pass SHALL report the page as refused, naming the note. A file that starts with that line is the page, edited or not.

#### Scenario: A note of the owner's own at the page path
- **WHEN** the view folder holds a `pulse.md` that does not start with the generated line, and a board write and a render pass run
- **THEN** the file keeps every byte and its mode, the page is not written, the pass and `o2b view render` report the page as refused naming the note, and once the note is moved away the next pass writes the page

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

### Requirement: The page has English fixed words and the layout of the owner

The fixed words of the page SHALL be English and record text SHALL be shown as stored: its title, its counts, every state and kind word, the label of the notices, the group name "Outside projects", the marks ("number is changing", "was", stale, waiting) and the notice line SHALL come from the one table of fixed words of `pulse-board`.

#### Scenario: Items in the user's language
- **WHEN** a project holds three open notices written in the user's language
- **THEN** the header counts them as "3 news", the label line reads "News: 3", and their summaries are shown as stored

### Requirement: The page has a header and groups

The page SHALL have this layout: one header line of counts (waiting for the owner, news, blocking work, closed recently) and the time of the last change; the groups in the order of the board (`pulse-board`, "Every reader of the board follows the owner's order"), "Outside projects" shown as one line when empty.

#### Scenario: Groups in the order of first appearance (A10)
- **WHEN** four projects are first written in the order C, A, D, B, no order of the projects is set and the board holds an unadopted 2.2.0 group
- **THEN** the page shows C, A, D, B, the old group under its old label, then "Outside projects"

#### Scenario: Outside projects when empty
- **WHEN** nothing is outside projects and no order of the projects names it
- **THEN** the page shows one line "Outside projects" last

#### Scenario: The header counts news apart
- **WHEN** the board holds two open questions, three open notices, one blocked item among the questions and four closed items
- **THEN** the header line reads "2 waiting for the owner, 3 news, 1 blocking work, 4 closed recently."

### Requirement: The lines inside a group have one order

Inside a group the page SHALL show the open items that are not notices in number order, then answered items that wait for the agent, then the notices, then work lines by session block, then the three most recently closed items and a count of the rest.

#### Scenario: A group with every kind of line

- **WHEN** a project has two open questions, an answered item, a notice, work lines and four closed items
- **THEN** its group shows the questions by number, the answered item, the notice, the work lines, three closed items and a count of one more

### Requirement: The open notices of a group stand under one label

The page SHALL show in each group one label line with the count of the open notices and every open notice under it, ordered by newest change first. An open notice's line SHALL show token, kind, agent and since when, with its details folded under it, and no state word, no waiting word, no deadline and no stale mark. A group with no open notice SHALL have no label line. Nothing on the page SHALL be ordered by name or by activity.

#### Scenario: The notices of a project under their label
- **WHEN** a project holds a question `osb3`, an answered approval `osb6` and the notices `osb1`, `osb2` and `osb5`
- **THEN** the page lists `osb3`, then `osb6`, then one line "News: 3", then `osb5`, `osb2` and `osb1`, each notice line with its token, the word `notice`, its agent and since when, and no state word

#### Scenario: Every open notice is listed
- **WHEN** a project holds fifteen open notices
- **THEN** the page lists all fifteen under "News: 15", since nothing on the page opens on request

#### Scenario: A notice recorded with a deadline
- **WHEN** a notice that 2.3.1 recorded with a deadline is open
- **THEN** its line shows no deadline

#### Scenario: A notice of a silent agent
- **WHEN** a notice and a question were raised four days ago by an agent that has written nothing in the project since
- **THEN** the question's line carries the stale mark and the notice's line does not

### Requirement: An open item line shows its state and no machine

An open item line SHALL show token, state, kind, blocked or continuing, the name of the agent that raised it, since when, deadline, stale mark, the meanwhile line when present, and the details folded under the item; it SHALL NOT show a device id or a machine name.

#### Scenario: No machine on an item line
- **WHEN** an item raised on another machine is shown
- **THEN** its line names the agent that raised it and holds no device id and no machine name

### Requirement: A closed item is one line

A closed item SHALL be one line: token, done or withdrawn with the date, kind, summary, the answer; no waiting state, deadline or stale mark; a notice that ended as done SHALL read as seen with the date.

#### Scenario: A closed item on the page (A9)
- **WHEN** the page holds a closed item
- **THEN** the closed item is one line that does not say it is waiting and shows no deadline or stale mark

#### Scenario: A notice the owner ended
- **WHEN** the owner marked a notice seen on 2026-12-02
- **THEN** its closed line starts with its token and reads "seen 2026-12-02"

### Requirement: A 2.2.0 writer is noticed on the page

While some device's newest board record is of a 2.2.0 kind, later than the first record of a current kind on the board and not older than seven days, the page of an updated machine SHALL carry one notice line, in English, saying that a machine still on 2.2.0 writes the board and should be updated.

#### Scenario: The notice line (A14)
- **WHEN** a 2.2.0 machine writes a record after the newest record of an updated machine
- **THEN** the next page carries the notice line; a write of an updated machine does not remove it; once that device writes a record of a current kind, or seven days pass, the next page carries none

### Requirement: The page heads a named project by its display name

The Markdown page SHALL head a project that has a display name by that name, rendered defensively and then through the literal renderer as every record text is; a project without one, an old 2.2.0 group and "Outside projects" SHALL be headed as before. The order of the groups and the items under each heading SHALL NOT change by a name.

#### Scenario: A named project
- **WHEN** the display name `My App` is set for the project of key `my-app`
- **THEN** the page's heading for the group is `## My App`, its items keep their tokens, and the groups come in the order they had without the name

#### Scenario: A name with markup
- **WHEN** a display name holds `[x](http://e)` and `<b>`
- **THEN** a CommonMark render of the page holds no link and no tag from it

### Requirement: The snapshot carries each group's display name

Each snapshot group SHALL carry `display_name`: the project's display name when the setting holds a valid entry for its key, else `null` for a project without a name, an old 2.2.0 group and "Outside projects". The snapshot SHALL read the setting beside the order, so a change of the `settings` shards alone rebuilds the snapshot and the page. A build that cannot read the `settings` stream whole SHALL keep the names of the snapshot on disk. The schema SHALL stay 2.

#### Scenario: A settings-only change
- **WHEN** only a `settings` shard that sets a display name changes and a board entry point or a watch tick runs
- **THEN** the snapshot and the page are rebuilt with the name, and no board record was written

#### Scenario: The settings cannot be read whole
- **WHEN** `my-app` is shown as `My App` and a rebuild runs while a `settings` shard cannot be read
- **THEN** the rebuilt snapshot still carries `display_name` `My App` for `my-app`

### Requirement: A snapshot built without a setting this release applies is rebuilt once

The snapshot SHALL carry `settings_applied`, the shared setting keys whose values the build applied (`pulse.project_order` and `pulse.project_names` in this release, with `pulse.language` listed for an earlier release only). The cheap check SHALL take a snapshot whose `settings_applied` is absent or lacks a key the running release applies as changed, whatever its stamps. A build that cannot read the `settings` stream whole SHALL write the list of the snapshot on disk, or none.

#### Scenario: The first entry point after the update
- **WHEN** a machine updated from 2.3.0 finds the 2.3.0 snapshot on disk, the stamps of every shard unchanged since it was built, and the settings hold a display name and an order
- **THEN** the first entry point rebuilds the snapshot with `display_name`, `project_order` and `settings_applied`, the page shows the name and the order, and the next entry point with unchanged stamps keeps the file

#### Scenario: An older release reads the new snapshot
- **WHEN** a machine on 2.3.0 reads a snapshot written by 2.3.1
- **THEN** it takes the snapshot as its previous one, as before this change

### Requirement: The Markdown page lists the projects in the owner's order

The Markdown page SHALL list the project groups in the order of the board (`pulse-board`, "The owner sets the order of the projects"), and SHALL place the heading of "Outside projects", also when it is empty, where that order puts it: among the named groups when the order names it, else last. The device-local snapshot SHALL carry the order in force as `project_order` (the canonical ids, absent when none is set), and its groups SHALL be in that order.

#### Scenario: "Outside projects" named first
- **WHEN** the order names `outside` first and nothing is outside a project
- **THEN** the page's first project heading is "Outside projects", with its heading alone, and the projects follow it

#### Scenario: The snapshot names the order
- **WHEN** an order is set and the snapshot is rebuilt
- **THEN** the snapshot's `project_order` lists the canonical ids in force and its groups come in the board's order

### Requirement: A snapshot built without the order is rebuilt once

The snapshot SHALL list `pulse.project_order` in `settings_applied`, the shared settings its build applied (the mechanism of change `pulse-project-names`), and a snapshot whose `settings_applied` is absent or lacks it SHALL be rebuilt at the next entry point whatever the stamps of its shards.

#### Scenario: A snapshot an earlier release built
- **WHEN** an order is set and the snapshot on disk, built by a release that did not apply the order, has every shard stamp unchanged
- **THEN** the next entry point rebuilds it with `project_order` and `settings_applied`, and the entry point after it keeps the file

### Requirement: Replaced notices are linked on the Markdown page

When an item on the Markdown page replaced open notices, its line SHALL be followed by a line naming their tokens (`Replaces: fx26, fx29`). In the closed tail, a notice ended by replacement SHALL read `replaced by <token>` with the date, never `seen`.

#### Scenario: Successor and replaced notice
- **WHEN** the Markdown page renders a successor `al3` that replaced `al1` and `al2`
- **THEN** `al3` is followed by the replaces line naming `al1, al2`, and `al1` in the closed tail names `al3` as its replacement with the date

### Requirement: The details of an item are drawn as blocks inside their quote

The page SHALL draw the details of an item as the blocks the web page draws, inside the item's quote, every line under `> ` and `>` alone between two blocks: a paragraph line by line; an ordered item as its author's number, a full stop and its text; an unordered item as a dash and its text; the lines and lists under an item under its text; a table, a code block, a quote and a small heading as Markdown of the page's own.

#### Scenario: Options written on one line
- **WHEN** an item's details are one line with an intro, seven options written "1) ... 2) ..." up to "7) ..." and a closing sentence
- **THEN** the quote holds the intro, an empty quote line and seven lines "> 1. ..." to "> 7. ...", the closing sentence on the seventh

#### Scenario: A date that starts with a number
- **WHEN** the details are "1. 5 May 2026" or "01. 02. 2026"
- **THEN** the quote holds one paragraph with the text as written, since a list needs two items

#### Scenario: The author's numbers and markers
- **WHEN** the details hold the lines "3) third" and "7) seventh", a blank line, and the lines "* a star" and "• a bullet"
- **THEN** the quote holds "> 3. third", "> 7. seventh", ">", "> - a star" and "> - a bullet", and no backslash

#### Scenario: Markup inside an item
- **WHEN** the details hold the line "- **bold** <b>x</b>" and the line "- # h"
- **THEN** the quote holds a list of two items, the first with bold text and the tag inside code spans, the second with the heading marker inside a code span

#### Scenario: The structure read by CommonMark
- **WHEN** details of random Markdown characters are written on the page and read by a CommonMark parser
- **THEN** the parser finds the blocks and marks the function read, and no other

#### Scenario: A rebuild with no visible change
- **WHEN** another device's shard that changes nothing on the board arrives, the snapshot is rebuilt, and the next render pass runs
- **THEN** the page keeps its bytes

### Requirement: What could form markup is written as code

By the page's literal rule ordinary punctuation SHALL be written as written, with no backslash before it, and a fragment that could form a heading, list, link, image, embed, HTML tag, comment, emphasis or code in Obsidian or CommonMark SHALL be written as one code span. The page's own fixed words SHALL never pass through the rule.

#### Scenario: Fixed words beside a record's text
- **WHEN** a work line of a record holds `Ship *v2* per [the plan](https://example.com/p)`
- **THEN** the page shows `- now: ` with a list mark of its own, and only the asterisks and the link of the record stand inside code spans

### Requirement: The marks in the details are the page's own

The page SHALL draw the marks the web page draws in the details of an item, bold, italic, inline code and links, as marks of its own. A bare address SHALL be written whole between angle brackets. The text between marks SHALL be written by the literal rule.

#### Scenario: A character beside a mark
- **WHEN** an emoji stands right behind an italic text, or a letter without upper and lower case right behind a bold text that ends in a tag
- **THEN** the page holds that character as a character reference, and the parser finds the mark
