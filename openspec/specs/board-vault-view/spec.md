# board-vault-view Specification

## Purpose

The board in the vault view, as a view only and under the view's existing rule for private content: `board.md` (the common board) and one page per project that read as a board in any Markdown viewer and with the Obsidian Kanban plugin, one note per item with properties, and `board.base` for the Obsidian Bases kanban view, all written by the view writer from the `shared` partition. Every board record is private and stays on the machine that wrote it, so these files hold the shared projected items only (shared pledges, obligation occurrences and milestones of shared topics) and never a card. Nothing on them is ever read back as a board action: an edited file is restored at the next render and its bytes stay recoverable.

## Requirements

### Requirement: Only the view writer writes the vault board

Only the machine that holds the view writer role SHALL write the board family (`board.md`, the project pages, the item notes in `board-cards`, `board.base`), during its render pass (a dream pass's end, a session start at most hourly, an explicit view render), from the `shared` partition as every view page is, without needing the private partition. A render with nothing changed SHALL rewrite no file. No other code SHALL write, move or remove a board family file.

#### Scenario: Another machine

- **WHEN** a machine that is not the view writer renders the view
- **THEN** none of the board family's files is written there

#### Scenario: Nothing changed

- **WHEN** the view writer renders twice with no record written in between
- **THEN** the second render changes no board family file's bytes or modification time

#### Scenario: One writer in the source tree

- **WHEN** the source tree is searched for code that writes, renames or removes a path of the board family
- **THEN** only the board family's renderer does, and a second writer fails the census test

### Requirement: The board files are owned names of the view

The board family's names (`board.md`, `board.base`, the `board-cards` and `board-projects` folders and the names written in them, their sync-conflict copies and temp files) SHALL be names the view owns: the note tools SHALL refuse to write them wherever the view folder is, the vault root included, and SHALL leave every other name alone. A family name that exists without a render of this store SHALL never be overwritten: the family SHALL use its prefixed names for good and say why.

#### Scenario: An agent writes the board through a note tool

- **WHEN** the view folder is the vault root and an agent writes `board.md` through the note tool
- **THEN** the write is refused

#### Scenario: Other files at the vault root

- **WHEN** the view folder is the vault root and an agent writes `boards.md` and `projects/board.md` through the note tool
- **THEN** both writes are allowed

#### Scenario: The user's own board.md

- **WHEN** the view is enabled on a vault root that already holds the user's `board.md`
- **THEN** the user's file is unchanged, the board family is written as `o2b-board.md` and its siblings, and the render report names why for each prefixed file

### Requirement: Every board file says that it is a view

Every board family file SHALL say in one line at its top that it is a view kept by Open Second Brain, that it holds the shared commitments only, and that cards are kept on the machine that created them and are shown by `o2b brain board`: the pages and the notes in a frontmatter property, `board.base` in a comment on its first line. Nothing on a board family file SHALL be read as a board action or as a correction of the view.

#### Scenario: The line at the top

- **WHEN** the writer renders `board.md`, a project page, an item note and `board.base`
- **THEN** each carries that line at its top, in the view language

#### Scenario: A drag in the Kanban plugin

- **WHEN** the user drags a pledge's line to Doing on `board.md` in Obsidian and the writer renders
- **THEN** the pledge's column on every surface is unchanged, no record of any kind is written from the file, and `board.md` shows the shared items' state again

### Requirement: An edited board file is restored and kept recoverable

A board family file whose bytes are not one of the writer's own renders of it (an edit in any editor, a save by the Kanban plugin, a drag in Bases, a write by an agent through any tool, a sync-conflict copy of a Markdown file) SHALL be kept as a replaced version, recoverable with `o2b view recover`, with no record derived from it, and SHALL then be written again from the board's state. A deleted line, note or page SHALL be written again and close nothing; a typed line SHALL create nothing.

#### Scenario: An edited board.md

- **WHEN** the user retitles a pledge's line on `board.md` in a plain editor and the writer renders
- **THEN** the pledge keeps its title, the edited bytes are listed by `o2b view recover`, and `board.md` holds the shared items' state

#### Scenario: A conflict copy

- **WHEN** a sync tool leaves a conflict copy of an item's note and the writer renders
- **THEN** the copy's bytes are recoverable, the copy is taken out, and no record is derived from it

#### Scenario: A conflict copy of the Bases file

- **WHEN** a sync tool leaves a conflict copy of `board.base` and the writer renders
- **THEN** the copy stays where it is, nothing reads it, and no record is derived from it

#### Scenario: An agent's tool rewrites an item note

- **WHEN** an agent renames a note named in a pledge's title and the link retargeting rewrites that pledge's item note
- **THEN** the pledge is unchanged, and the next render writes the note from the pledge's state

#### Scenario: A deleted line and a typed line

- **WHEN** the user deletes one obligation's line on `board.md`, types a new line `- [ ] call the bank`, and the writer renders
- **THEN** nothing is completed, closed or created, and the page shows the shared items' state again

#### Scenario: An interrupted render

- **WHEN** a render stops after a file is renamed into place and before its render record is written, and the next pass runs
- **THEN** the file is recognised as the writer's own render and is not kept as an edit

### Requirement: Replaced bytes keep their privacy and the user's files stay

The replaced bytes of a board family file SHALL go to the partition of the view's existing whole-file privacy verdict for an edited page (`editIsPrivate`), as for every other view page, with no rule of the board's own; on a writer that cannot hold the private partition, a file whose verdict is private SHALL be left in place, unread, and reported as refused in the render report. A note in the family's folders that the writer never rendered SHALL be left where it is.

#### Scenario: A private edit on a writer without the private partition

- **WHEN** the user adds a `<private>` region to `board.md` and the view writer does not hold the private partition
- **THEN** nothing is written, the file stays as the user left it, and the render report lists it as refused

#### Scenario: A private edit on a writer that holds the private partition

- **WHEN** the user adds a `<private>` region to `board.md` and the view writer holds the private partition
- **THEN** the replaced bytes are kept in the private partition, recoverable, and the file is written again from the shared items' state

#### Scenario: A note created from a Bases column

- **WHEN** the user creates a note in `board-cards/` with a Bases column's plus button
- **THEN** no card or item appears and the note stays where it is

### Requirement: The family retires only its own files

The board family SHALL retire its own files, in its own pass: a note or project page that the writer rendered and whose item or project left the vault board SHALL be kept as a replaced version when edited and then removed. The view's generic retirement SHALL never retire a board family file. A pass that could not read every source SHALL retire nothing.

#### Scenario: The generic retirement leaves the family alone

- **WHEN** the view pass runs its generic retirement before the board family renders
- **THEN** every live project page and item note is still in place and unchanged

#### Scenario: A project with nothing left

- **WHEN** the last item of a project leaves the vault board
- **THEN** its page is removed and its last bytes are recoverable

### Requirement: The view pass counts the board files as its own

The view pass SHALL report every board family file it wrote, restored or refused, so a pass is idle only when every page and every board family file is unchanged.

#### Scenario: A pass that only restored a board file

- **WHEN** the user edited `board.md`, every other page is unchanged, and the pass runs
- **THEN** the render report lists `board.md` as written, and the pass records no idle heartbeat

### Requirement: board.md is a Kanban plugin board in plain Markdown

`board.md` SHALL hold only: frontmatter with `kanban-plugin: board`, the view line and the page's identification properties; one second-level heading per column in board order, the Done lane marked complete; one task line per item with its escaped title, its facts and, when notes are on, a link to its note. It SHALL hold no comment, introduction, table, archive section, settings block, capture-health line, other heading or count in a heading.

#### Scenario: The plugin opens the page

- **WHEN** `board.md` is opened in Obsidian with the Kanban plugin enabled
- **THEN** it shows five lanes holding the items in the columns the board has

#### Scenario: A plain viewer

- **WHEN** `board.md` is opened in a Markdown viewer that knows no plugin
- **THEN** it shows the columns as headings and the items as tasks with their titles and due dates, and with notes on, every item's note is one link away

#### Scenario: A lane heading with a count

- **WHEN** the board renders a column of twelve items
- **THEN** its heading carries no number in parentheses, which the plugin would read as a card limit

#### Scenario: Identification without a comment

- **WHEN** the plugin saves the page
- **THEN** the view line and the identification properties survive, because they are frontmatter keys that are not plugin settings

### Requirement: Items are grouped by project and topic without headings

Within each column of a board page, lines SHALL be ordered by project, items without a project last, and then by topic, items without a topic last, with the project and topic named in the facts and no heading other than the five lanes. The board family files SHALL be the human view's one exception to its rule that pages carry no frontmatter.

#### Scenario: Grouping without headings

- **WHEN** To do holds milestones of two topics scoped to two projects, milestones of a `personal` topic, and pledges and obligations
- **THEN** the lines of each project are together, those of each topic together within it, the items without a project after every project, and the page has no heading but the five lanes

### Requirement: A page per project

Each project with at least one item on the vault board SHALL have a page in the `board-projects` folder in the same format as `board.md`, holding that project's items, under a file name made from the project key and a hash of the key, so that no two projects share a file under case folding and no name is refused by a file system.

#### Scenario: One item on two pages

- **WHEN** a milestone of a topic scoped to a project is done and the writer renders
- **THEN** both `board.md` and the project page show it in Done

#### Scenario: Two keys equal in their first forty characters

- **WHEN** two projects whose keys are the same in their first forty characters and differ after them each have a milestone on the vault board
- **THEN** they have two different page files on every system

#### Scenario: A hand-written project and its folder

- **WHEN** a shared topic whose scope names the project `Café` has an open milestone
- **THEN** its project page's frontmatter names the project `café`, under the file name the key gives

#### Scenario: The note link from a project page

- **WHEN** item notes are on and a project page lists a milestone
- **THEN** the milestone's note link resolves from the project page to its note file, under the plain and the prefixed names alike

### Requirement: Card text is written as literal text

Every title, condition, project or topic name and quote written to a board family file SHALL read as the literal text: Markdown and HTML characters escaped, line breaks collapsed (or, in a note's body, each line kept behind its prefix), and no tag, date trigger, inline field, link, comment, math span or HTML formed from record text. Two colons in a row SHALL never stand side by side in a written line, frontmatter included.

#### Scenario: A title holding markup

- **WHEN** shared pledges are titled `[open](javascript:x)`, `#tag`, `<b>x</b>` and `due @{2026-01-01}`
- **THEN** each shows as that literal text on one line, and no link, tag, HTML or date trigger forms

#### Scenario: A title holding comment and math characters

- **WHEN** a shared obligation is titled `cost 5$ %% draft %%` and the page is opened in Obsidian
- **THEN** the whole title shows as text

#### Scenario: A title holding a Dataview inline field

- **WHEN** a shared pledge is titled `Report (due:: 2099-12-31)` and the board and its note are opened in Obsidian with Dataview
- **THEN** no line of `board.md` or of the note, frontmatter included, holds `::` (the text has the word joiner reference `&#8288;` between the colons, the frontmatter the escape `\u003a` for the second), the note's `title` property reads `Report (due:: 2099-12-31)`, and Dataview neither indexes nor renders a `due` field from the title

### Requirement: One note per item with fixed properties

Each item on the vault board SHALL have a note in the `board-cards` folder whose frontmatter holds the view line, the identification properties, the identity, `title`, `status`, `kind`, and when they apply `project`, `topic`, `due`, `waiting_for` and the item's marks, each as the item's own record gives it; its body SHALL hold the item's own description, evidence quotes and completions as quoted text, and no board record.

#### Scenario: An item note

- **WHEN** an open milestone of a shared topic whose status is `waiting` is rendered
- **THEN** its note has `status: Waiting`, the topic's condition, the topic, and a body with what the milestone's own records hold

#### Scenario: A multi-line quote with markup

- **WHEN** a shared pledge's evidence is three lines and holds `# heading`
- **THEN** each line of the quote is in the note's body behind its quote prefix, as literal text

### Requirement: Card note names are safe on every system

A card note's file name SHALL be derived from the item's identity only: a fixed prefix, a fixed-length key of lower-case letters and digits, and `.md`. It SHALL never be derived from the title, SHALL never change for one identity, and SHALL differ for two identities under case folding.

#### Scenario: A title no file system accepts

- **WHEN** a shared pledge is titled `con: a/b <draft>?` in a non-Latin script
- **THEN** its note is named by its key alone and is created on Windows, macOS and Linux alike

### Requirement: A Bases file shows the notes as a kanban

`board.base` SHALL select the notes by their identification properties and SHALL hold a kanban view of all items grouped by `status` with the columns in board order and a kanban view per project on the vault board. Like every board family file it SHALL be restored when it differs from the writer's render.

#### Scenario: The base in Obsidian

- **WHEN** `board.base` is opened in Obsidian 1.14 or later
- **THEN** the item notes appear as cards in five columns in board order, and each project has its own view

#### Scenario: A customised base

- **WHEN** the user added a view to `board.base` and the writer renders again
- **THEN** the file holds the writer's version, the user's version is recoverable, and a copy of the base under another name is left alone

### Requirement: The vault board is capped

At most `board.vault_cap` items (300 by default) SHALL be on the vault board, one selection for the whole family: first each project, and the items without a project, get up to ten of their items, fewer when the cap is shared by more groups; then the order Doing, Waiting, To do in ready order, Done newest, Inbox newest, identity last fills the rest. `board.md` SHALL hold the selection, each project page its project's part, and each page SHALL say how many of its items were left out.

#### Scenario: A large board

- **WHEN** the shared items hold 500 milestones of one project with the default cap
- **THEN** 300 notes, `board.md`, the project page and `board.base` are written, and both pages say 200 items are not shown

#### Scenario: A busy project

- **WHEN** project A has 500 shared milestones in To do and project B has three shared milestones in Waiting, with the default cap
- **THEN** B's three items are on `board.md` and on B's own page, and A's page says how many of its items are not shown

#### Scenario: Ties at the cap

- **WHEN** the 300th and 301st items are both in To do with the same due date and age
- **THEN** the one with the lower identity is shown, on every render and machine

### Requirement: Done and history on the vault board

The vault board SHALL show in Done only items done within the done window, and SHALL never show history states. A pass that could not read every source SHALL write and retire no board family file.

#### Scenario: An archived pledge

- **WHEN** a pledge shown on the vault board is archived and the writer renders
- **THEN** its line and its note are gone, the store still holds the pledge, and the note's last bytes can be recovered

#### Scenario: A partial read

- **WHEN** a pass cannot read one shard of the store
- **THEN** no board family file is retired or rewritten in that pass

### Requirement: The vault board follows the view's rule for private content

The board family SHALL be rendered as every view page is: from the `shared` partition only, never reading `private`, leaving out a shared record that carries a `<private>` region. So no board family file SHALL hold a card, placement, claim, board note, capture-health line, or anything derived from them, and adding or changing a board record SHALL leave every file byte-identical. Projected items SHALL appear only as the next requirement admits them.

#### Scenario: A board with cards only

- **WHEN** this device's board holds cards and no shared pledge, obligation or milestone is open
- **THEN** `board.md` has five empty lanes and the view line, no item note or project page exists, and no file mentions how many cards there are

#### Scenario: A captured card

- **WHEN** a card is captured locally in a repository session and the writer renders
- **THEN** no board family file holds its title, identity or a count of it, and every board family file is byte-identical to the render before

#### Scenario: A placement of a shared pledge

- **WHEN** a shared pledge is moved to Doing on the board and claimed, and the writer renders
- **THEN** `board.md` shows the pledge in To do, with no claim, and every board family file is byte-identical to the render before

#### Scenario: A pledge the view leaves out

- **WHEN** a pledge whose lane entry lies in the private partition is open and the writer renders
- **THEN** no board family file holds its title, identity or a count of it

#### Scenario: A collision with a card

- **WHEN** a card is added with the same debtor and due date as a shared pledge, and the writer renders
- **THEN** every board family file is byte-identical to the render before

### Requirement: The vault board shows the shared projected items in their own columns

A pledge or an obligation occurrence SHALL be on the vault board only when the view's lane rule admits it: a `shared` lane record, or on an unswitched vault a page, with no private region and no private fields. A milestone SHALL be on it only when its topic and the item are shared. Each SHALL be in the column its own record gives (To do, Waiting for a `waiting` or `blocked` topic, Done within the done window), whatever placement or claim this device's board holds for it.

#### Scenario: A milestone of a waiting topic

- **WHEN** a shared topic whose status is `waiting` has an open milestone and the writer renders
- **THEN** `board.md` lists the milestone in Waiting with the topic's status as its condition

#### Scenario: A placed pledge stays in To do

- **WHEN** a shared pledge is moved to Doing on the board and the writer renders
- **THEN** `board.md` lists the pledge in To do

### Requirement: The vault board reads only the view pass's store handle

The vault board SHALL read its items from the store handle the view pass uses, never from another store and never from a `private` partition.

#### Scenario: The store handle of the view pass

- **WHEN** the view pass renders on a store handle that no machine config names, while the configured store holds other shared pledges
- **THEN** the vault board holds the pledges of that handle's `shared` partition only, and nothing of the configured store or of any `private` partition is read

### Requirement: The vault board can be switched off

The setting `board.vault_board` SHALL be `off` by default in the first version: while it is `off` no board family file SHALL be written and the files an earlier `on` wrote SHALL be left in place; `on` SHALL render the family, and the first pass after it is switched on SHALL restore any file edited meanwhile. The setting `board.vault_notes` SHALL be `on` by default; `off` SHALL stop the notes and `board.base`, retire the notes, and keep the pages without note links.

#### Scenario: Off by default

- **WHEN** a store holds shared pledges and open cards, `board.vault_board` was never set, and the writer renders
- **THEN** no board family file and no folder of the family is written, and the render report names none

#### Scenario: Notes switched off

- **WHEN** `board.vault_notes` is set to `off` and the writer renders
- **THEN** the notes are retired, `board.base` is no longer written, and `board.md` is still rendered without links to notes

#### Scenario: Switched off and on again

- **WHEN** the user edits `board.md` while `board.vault_board` is `off`, and later switches it on
- **THEN** the first pass after that keeps the edited bytes recoverable and writes the page from the board's state
