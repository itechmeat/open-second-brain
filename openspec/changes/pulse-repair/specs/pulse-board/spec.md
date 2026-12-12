# pulse-board Specification Delta

## ADDED Requirements

### Requirement: An item is named by a token

Every item raised after this change SHALL be named by a token: the project's letters followed by a decimal number (`osb4`); outside projects the letters are `q` (`q3`). The owner SHALL type `=osb4`; there SHALL be no form without letters. Letters SHALL be two to four lowercase ASCII letters, proposed from the project name at the project's first write, unique over the board, with `q` reserved; they SHALL be data of the project record, never of a machine. The number SHALL be a counter per project: a raise SHALL take the largest number the machine has ever folded for the project (open, closed, withdrawn and archived items alike, raise and renumber claims alike) plus one, under the local board lock. Numbers SHALL never be reused or reset, and a rename of letters SHALL NOT touch them. No token SHALL hold a device id or a machine name.

#### Scenario: The first items of a project
- **WHEN** the first two items are raised in project `osb`, one in project `gf` and one outside projects
- **THEN** they are named `osb1`, `osb2`, `gf1` and `q1`, and no machine letter, slot or device id appears in any of them

#### Scenario: A number is not reused after archive
- **WHEN** the highest item of a project is archived and the project's next item is raised
- **THEN** the new item's number is the archived number plus one

#### Scenario: Two processes raise at once
- **WHEN** two processes on one machine raise items of one project at the same moment
- **THEN** the two items get different numbers, and a lock held past the store lock wait refuses the call `busy` with nothing written

#### Scenario: Two machines propose letters at once
- **WHEN** two machines, before they sync, each write the first record of the same project name with the same proposed letters, and they sync
- **THEN** the project record first in record order holds the letters, the other project takes letters proposed from its name with the first among the taken ones, and both machines show the same letters for both projects

### Requirement: Items raised at the same time in one project converge by record order

When two machines raise in one project with the same largest number folded, both SHALL show the same token until they sync. After sync every machine SHALL compute the same result from the same records: the claim first in the store's record order keeps the number; each later item SHALL be displaced. The first machine that folds the collision SHALL append one renumber record per displaced item, claiming the next number by the counter rule, whichever machine raised the item: a board write for the displaced items of its project, or the watch service of `pulse-watch` for every displaced item of the board, whichever comes first on that machine; the renumber record SHALL be the only board record the watch service appends. When two machines append a renumber for the same displacement, the first in record order SHALL hold and the other SHALL be ignored. A renumber claim SHALL obey the same rule as a raise claim. The result SHALL be a pure function of the complete record set; no machine SHALL freeze a repair it computed locally, and a late shard SHALL be folded by the same rule. Between the sync and the renumber record a displaced item SHALL show its claimed token with the mark "number is changing" and SHALL NOT be answerable by it. No machine name or device id SHALL ever be printed as part of a token. This SHALL be the only case in which a number changes by itself.

#### Scenario: Two machines raise the same number (A4)
- **WHEN** two machines with the syncer stopped each raise one item in project `osb`, both show `osb4`, and the syncer is started in either arrival order
- **THEN** the next board write on either machine, or the next check of its watch service, makes both pages show `osb4` on the earlier item and `osb5` on the other, the second marked "was `osb4`", and no token holds a device id

#### Scenario: Three machines raise the same number
- **WHEN** three machines each raise one item in one project with the syncer stopped, the records arrive in any order, and each machine makes a board write or runs a watch service
- **THEN** every machine shows three different tokens, the earlier renumber of two claiming one number holding it and the later one ignored

#### Scenario: A displaced item before its renumber
- **WHEN** a machine holds the records of a collision, no renumber record yet, and no watch service
- **THEN** the later item shows `osb4` with the mark "number is changing", and `=osb4` names the holder of the number alone

#### Scenario: A renumber of a switched-off machine's item
- **WHEN** the machine that raised the displaced item is switched off and another machine makes a board write in that project or runs its watch service
- **THEN** that write or that check appends the renumber record, and the displaced item shows its new token on every machine

#### Scenario: The watch service renumbers within one interval
- **WHEN** a machine with a running watch service receives a collision by sync and no session writes on it
- **THEN** within one interval the service appends one `pulse-renumber` for the displaced item, under the board's write lock and the counter rule, and no other record

### Requirement: A renumbered item is marked for seven days

After a renumber the page SHALL mark the item "was `<old>`" for seven days after the renumber record's clock. During those seven days a reply by the old token alone SHALL NOT be recorded: the hook, the tool and the command SHALL list both items, each with its current token, project, summary and raise time. The renumbered item SHALL be answered by its new token; the holder of the old token SHALL be answerable through the listed choice by its immutable item id together with the owner's words. After the seven days the old token SHALL name its holder plainly again.

#### Scenario: A reply by the old token within seven days
- **WHEN** the owner types `=osb4 yes` within seven days of the renumber
- **THEN** nothing is recorded and both items are listed with their tokens; `=osb5 yes` is recorded on the renumbered item, and `o2b brain pulse answer --item <id> osb4 "yes"` records on the holder

#### Scenario: Eight days later
- **WHEN** eight days have passed since the renumber and the owner types `=osb4 yes`
- **THEN** the answer is recorded on the holder of `osb4` alone

### Requirement: Only the owner's word renames letters

Letters SHALL be renamed only by the owner's word: the command `o2b brain pulse rename <old> <new>`, or a `rename` change relayed by an agent with a `quote` that the server finds in the owner's turns of the calling session, by the check the task board applies to a relayed request. A relayed rename whose quote is not found, or that carries none, SHALL be refused `invalid` naming `quote`; on a host whose session log cannot be read only the command SHALL rename. After a rename every item of the project, closed ones too, SHALL show the new letters; `=<old><n>` SHALL keep reaching the same item; the old letters SHALL stay reserved to that project. A request for letters another project holds or held SHALL be refused `invalid` naming `letters` and naming that project. Old letters given to another project explicitly later SHALL make a token that names two items list both and record nothing, for as long as both exist. A rename SHALL be a record with the project's immutable id; a raise racing the rename SHALL keep its number and show the new letters once both are folded. Of two renames of one project made on two machines, the first in record order SHALL hold and the other SHALL be reported to the owner as not applied.

#### Scenario: A rename by command (A5)
- **WHEN** the owner runs `o2b brain pulse rename gf fx`
- **THEN** every item of the project, closed ones too, shows `fx<n>`, and `=gf4 ?` shows the item now called `fx4`

#### Scenario: A relayed rename with a quote
- **WHEN** an agent sends a `rename` change to `fx` whose `quote` is a sentence of the owner's turns of the calling session
- **THEN** the rename is recorded

#### Scenario: A relayed rename without a matching quote (A5)
- **WHEN** an agent sends a `rename` change whose `quote` is not in the owner's turns of the calling session, or carries none
- **THEN** the call is refused `invalid` naming `quote` and no record is written

#### Scenario: Letters another project holds (A5)
- **WHEN** the owner asks to rename project `gf` to `osb`, which project `osb` holds
- **THEN** the request is refused `invalid` naming `letters` and naming project `osb`

#### Scenario: Two renames on two machines
- **WHEN** two machines rename one project to different letters before they sync
- **THEN** after sync the rename first in record order holds, and the other is reported as not applied

### Requirement: A project is an association or a repository, and everything else is outside projects

A project SHALL be, in this order: a folder with an explicit association to the vault (a linked folder, which may be a non-Git folder); otherwise a Git repository, with every linked worktree counted as its main repository, found by reading files only. A folder name alone SHALL NEVER be a project. Any other known working folder SHALL belong to the one group "Outside projects" (fixed identity, letters `q`, shown last, shown also when empty as one line). A project record SHALL hold an immutable id, a name and letters; a project's canonical id SHALL be the id of the project record first in record order for its key, and every id of a project record of that key SHALL resolve to it. An agent SHALL write only its own project's lines and items, the project being resolved from the caller's working folder on every call.

#### Scenario: Three sessions in three kinds of folder (A1)
- **WHEN** one session writes in repository A, one in a worktree of repository B and one in a plain folder
- **THEN** the page shows group A, group B (no group named after the worktree) and "Outside projects" last, and no group carries the plain folder's name

#### Scenario: A linked folder that is not a repository
- **WHEN** a session writes inside a folder associated with the vault that holds no `.git`
- **THEN** its items belong to that project, and not to "Outside projects"

#### Scenario: Outside projects shown empty
- **WHEN** the board holds projects and nothing outside projects
- **THEN** the page shows one line for "Outside projects" after the projects

#### Scenario: Two machines mint one project
- **WHEN** two machines write the first records of one repository before they sync, each with its own project id on its items, and they sync
- **THEN** every item of both ids belongs to the one canonical project, with the letters of the project record first in record order

#### Scenario: A caller that knows no working folder
- **WHEN** a server that knows no working directory receives a write
- **THEN** the call is refused `no-group` and no record is written, and a read from the same server answers every project

### Requirement: A 2.2.0 group is adopted by the first write from its folder

A 2.2.0 group carries only a key made from a folder name and SHALL be adopted, never classified: the first write after the update from a working folder whose 2.2.0 key equals the old group's key SHALL append an adoption record binding the old group to what that folder resolves to now (a project, or "Outside projects"), and the old group's items SHALL belong to that target with their 2.2.0 numbers. Of two adoptions of one old key into different targets, the first in record order SHALL hold and the other SHALL be rejected. An old group nobody has written from since SHALL stay under its old label, shown after the projects and before "Outside projects", until it is adopted or its items leave by retention. The owner SHALL NOT be asked to place anything.

#### Scenario: Two 2.2.0 groups adopted (A15)
- **WHEN** a store holds a 2.2.0 group named after a plain folder and one named after a repository, and after the update a write is made from each folder
- **THEN** the first group's items are under "Outside projects" and the second group's under its project, each with its 2.2.0 numbers

#### Scenario: A group nobody wrote from
- **WHEN** a 2.2.0 group's folder has seen no write since the update
- **THEN** the group is shown under its old label after the projects and before "Outside projects", and the owner is asked nothing

### Requirement: Items raised under 2.2.0 keep their numbers and every former spelling resolves

Items raised under 2.2.0 SHALL keep their number (`1`, `2.4`) as their shown token and keep answering to it; the spelling `<n>@<device>` SHALL never be shown. An item of 2.2.0 that lost its number in a collision SHALL be settled by the first updated machine that sees it, at a board write or a check of the watch service, with one `pulse-renumber` record that gives it the next token of its project when its group is adopted into one, else a `q` token; a number an item lost SHALL name both items only for the seven days after the record that settled it. One resolver SHALL serve the hook, the tool and the command, cover archived items and every former spelling, and resolve over the whole board before it looks at the caller's project. A spelling that names more than one item SHALL list the candidates and record nothing. The hook SHALL answer from the device-local state on disk, with the index of `pulse-page`, read only when the prompt holds a reply line.

#### Scenario: An old number after the update (A7)
- **WHEN** a store holds a 2.2.0 item `2.4` and the owner types `=2.4 text` in that item's project
- **THEN** the answer is recorded on the same item as before the update, and the page shows that item as `2.4`; a new item of that project gets a token of the new form

#### Scenario: An archived item by number
- **WHEN** the owner runs `o2b brain pulse show 2.4` for an archived item, or types `=2.4 ?`
- **THEN** the item is shown as archived, and no record is written

#### Scenario: A spelling that names several items
- **WHEN** a 2.2.0 spelling names two items, one displaced in 2.2.0, and the owner types it or sends it in a write
- **THEN** the hook, the tool and the command list both with their current tokens, and nothing is recorded

#### Scenario: A prompt with no reply line
- **WHEN** a prompt without a reply line is submitted on a machine whose snapshot of the previous build has no index file
- **THEN** the hook reads no index, answers as before the index existed, and the prompt is never refused

### Requirement: Every item carries its ten newest changes

Each item of the board's JSON SHALL carry `diff`, a list of at most ten entries, newest last, each with `id` (the identifier of the record that made the change, the same on every machine and for ever), `at` (that record's time), `op` and `text`. The eleventh change SHALL drop the oldest. Nothing else SHALL be kept: no feed, no cursor, no retention of the list's own; the list SHALL leave with the item. Work lines SHALL carry no such list. The Markdown page and the web page SHALL never show it.

#### Scenario: One edit (A22)
- **WHEN** an agent edits an item with the text `Deadline moved to Friday so the review fits`
- **THEN** the item in the JSON holds one entry with that text, the edit record's id and its time, and `op` `edited`; the Markdown page and the web page do not show the text

#### Scenario: Twelve edits (A22)
- **WHEN** the agent then makes twelve more edits of that item, each with a text
- **THEN** the item holds the ten newest entries in record order, newest last, and the first three edits are gone

#### Scenario: The same list on the other machine (A22)
- **WHEN** the records of the edits arrive on another machine by sync
- **THEN** that machine's JSON holds the same ten entries with the same ids and times

#### Scenario: An answer typed as a command (A22)
- **WHEN** the owner runs `o2b brain pulse answer osb5 "use B"`
- **THEN** the item's list gains one entry with `op` `answered` and the fixed sentence of the board language, written by the product

#### Scenario: An item raised under 2.2.0
- **WHEN** an item raised by a 2.2.0 record is folded
- **THEN** its list holds one entry with `op` `raised`, the 2.2.0 record's id and time, and the fixed sentence of the board language

#### Scenario: A change no agent makes
- **WHEN** a renumber, a rename of letters, an adoption of a 2.2.0 group or an archive is appended
- **THEN** each item they change gains one entry with the fixed sentence of its op

### Requirement: An agent writes a text for every change of an item

Every change an agent makes to an item SHALL carry `change_text` in the same tool call: one short sentence in the board language, at most 200 code points, one line, that the owner reads as a notification, what changed and for what, the thing named in words. The field description SHALL say so and forbid identifiers, tokens, paths, code, links, own abbreviations and references to earlier messages. A change of an item without `change_text` SHALL fail as invalid parameters naming `change_text`.

#### Scenario: A raise without a text (A22)
- **WHEN** an agent raises an item with no `change_text`
- **THEN** the call fails as invalid parameters naming `change_text`, and no record is written

#### Scenario: A text accepted (A22)
- **WHEN** an agent edits an item with the text `Deadline moved to Friday so the review fits`
- **THEN** the edit is recorded and the entry holds that text as written

### Requirement: A change text is refused by an exact rule

A `change_text` SHALL be refused `invalid` naming `change_text` when, after both ends are trimmed, it is empty, longer than 200 code points, holds a line break, a square bracket, a backtick, an address (`://`) or, case-insensitively and as a substring, a phrase that refers to an earlier reading from the board language's row of the table in the design's D15 (a row for English and one for the user's language; a language with no row uses `en`). The same rule SHALL hold on every machine.

#### Scenario: A text in square brackets (A22)
- **WHEN** an agent edits an item with the text `[note] moved`
- **THEN** the call is refused `invalid` naming `change_text`, and no record is written

#### Scenario: A path in backticks (A22)
- **WHEN** an agent edits an item with a text that holds a path in backticks
- **THEN** the call is refused `invalid` naming `change_text`, and no record is written

#### Scenario: A text about an earlier reading (A22)
- **WHEN** an agent edits an item with the text `moved since last time`, or, with the user's language as the board language, the text "moved as before" written in the user's language
- **THEN** the call is refused `invalid` naming `change_text`

#### Scenario: A text of two lines or too long
- **WHEN** an agent edits an item with a text of two lines, or one of 201 code points
- **THEN** the call is refused `invalid` naming `change_text`

#### Scenario: Every phrase of the table
- **WHEN** an agent sends a change text holding any one of `since last time`, `since the last time`, `like last time`, `as last time`, `as before`, `same as before`, `as earlier`, `as above`, `see above`, `as mentioned`, `as discussed`, `as previously` with board language `en`, or any one of the same twelve phrases in the user's language with the user's language as the board language
- **THEN** each is refused `invalid` naming `change_text`, and a sentence holding none of them is accepted

### Requirement: A change no agent makes gets a fixed sentence

Only a change no agent makes (the owner's command typed in a shell, a renumber, a rename of letters, an adoption, an archive) SHALL get one fixed sentence from the language table instead of an agent's text, as the design's D15 table states: `answered`, `closed`, `withdrawn` and `reopened` for the command; `renumbered`, `renamed`, `adopted` and `archived`; and, for a record of 2.2.0, `raised`, `edited`, `closed`, `withdrawn`, `reopened` and `answered`, each a sentence ending "by an earlier version." A fixed sentence SHALL be rendered in the board language when the snapshot document is built; the renumber record SHALL store none.

#### Scenario: The command answers
- **WHEN** the owner runs `o2b brain pulse answer osb5 "use B"` with board language `en`
- **THEN** the item's list gains one entry with `op` `answered` and the text `Answered by the owner from a terminal.`

#### Scenario: The same in the user's language
- **WHEN** the owner runs the same command with the user's language as the board language
- **THEN** the entry's text is the same sentence in the user's language

#### Scenario: A record of 2.2.0
- **WHEN** a store written by 2.2.0 holds an item that was raised and then closed by 2.2.0 records, and it is folded with board language `en`
- **THEN** the item's list holds one `raised` entry with the text `Raised by an earlier version.` and one `closed` entry with the text `Closed by an earlier version.`, each with its 2.2.0 record's id and time

#### Scenario: The language changes
- **WHEN** a renumber record is folded with board language `en`, and the board language is then changed to the user's language
- **THEN** the next rebuild shows the `renumbered` entry's sentence in the user's language, with the same id and time

### Requirement: Work lines are kept per project and session

Work lines SHALL be keyed by project and main conversation (the session stamp the records carry, with the agent name) and never by machine. A write that carries `lines` SHALL replace the writing session's block only. One live session in a project SHALL look as one block of lines; two or more SHALL be shown as blocks, each labelled with the agent's name and, when two names match, a short session tag. A block SHALL disappear when the session ends (one end record appended by the session-end hook) or four hours after that session's last board write, and SHALL return with the session's next write; compaction SHALL keep the block; a resumed session given a new identity SHALL get a new block. Work lines written by 2.2.0, which name no session, SHALL be one unlabelled block of their project until a session of that project writes lines or four hours pass. At most three blocks per project SHALL be shown, most recently active first, then a count of the rest. On a host that gives no reliable session identity items SHALL be accepted and replaceable work lines SHALL NOT be shown. Work lines carry no number, no state and no retention.

#### Scenario: Two sessions of one project (A12)
- **WHEN** two sessions of one project each write a `now` line
- **THEN** both lines are on the page, each under its block's label

#### Scenario: One session ends (A12)
- **WHEN** one of the two sessions ends
- **THEN** its block is gone and the other stays

#### Scenario: Five live sessions (A12)
- **WHEN** five live sessions of one project each write lines
- **THEN** three blocks are shown and "2 more sessions"

#### Scenario: The same outside projects (A12)
- **WHEN** two sessions in two plain folders each write a `now` line
- **THEN** both blocks are shown under "Outside projects"

#### Scenario: Four hours of silence
- **WHEN** a session wrote lines and four hours pass with no board write of that session
- **THEN** its block leaves the page with no record appended, and its next write brings it back

#### Scenario: A host with no session identity
- **WHEN** a session on a host that gives no session identity sends `lines`
- **THEN** the call is refused `invalid` naming `session`, and its items are accepted

#### Scenario: 2.2.0 lines
- **WHEN** a project holds only `pulse-lines` records of 2.2.0
- **THEN** they are shown as one unlabelled block until a session of the project writes lines or four hours pass since the newest of them

#### Scenario: Unchanged lines write nothing
- **WHEN** a session sends work lines equal to its own block's current ones
- **THEN** no record is written and the answer's `lines` outcome is `already_recorded`

### Requirement: The board language is seeded from the owner's language

The board language SHALL be the setting `pulse.language` when set. When it is not set, a write MAY carry `owner_language`, described as the language the owner writes to the agent in, to be left out when no owner is in the conversation; the first write that carries it SHALL set `pulse.language` through the settings store, marked as seeded. The server sees no conversation, so the agent SHALL be the only source; a write without the field SHALL never seed; the command line SHALL never seed. `en` SHALL be the language only while nothing has seeded the setting, and the setting SHALL stay unset then. An explicit setting SHALL always win and SHALL be changeable at any time; the change SHALL show on the next render with no board record changed. The instruction to write owner-facing text in the board language SHALL be in the tool description, in the descriptions of the text fields, in the agent instruction paragraph and in every read and write answer, together with the resolved language, also for an empty board. Stored enum values SHALL NOT change.

#### Scenario: A fresh store and an owner who writes in the user's language (A9)
- **WHEN** a fresh store has no `pulse.language` and the first write carries `owner_language` with the tag of the user's language
- **THEN** the setting `pulse.language` is that tag, marked seeded, and the next render is in the user's language with no setting made by hand

#### Scenario: A write from a session with no owner conversation (A9)
- **WHEN** the first write of a fresh store carries no `owner_language`
- **THEN** the board is in `en` and the setting stays unset, so a later write with `owner_language` seeds it

#### Scenario: The setting is changed by hand (A9)
- **WHEN** `pulse.language` is changed with no board write
- **THEN** the next render is in the new language, the seed mark is cleared, and no board record was written

#### Scenario: A write that names the language
- **WHEN** a write carries `owner_language` `not a tag`
- **THEN** the call is refused `invalid` naming `owner_language`

### Requirement: Every fixed word follows the board language

Every fixed word of the page, of the session block and of the reply messages SHALL follow the board language, from a table for English and one for the user's language; a language with no table SHALL fall back to `en` and the answer SHALL name that.

#### Scenario: A closed item in the user's language (A9)
- **WHEN** the board language is the user's language and the page, the session block and a reply message are produced
- **THEN** none holds an English fixed word, and a closed item does not say it is waiting

### Requirement: Updated machines write no 2.2.0 record kind

An updated machine SHALL write only record kinds 2.2.0 skips silently (`pulse-project`, `pulse-adopt`, `pulse-rename`, `pulse-raise`, `pulse-transition`, `pulse-renumber`, `pulse-checkpoint-declared`, `pulse-archive-2`, `pulse-lines-session`, `pulse-session-end`) and never a 2.2.0 kind (`pulse-slot`, `pulse-item`, `pulse-number`, `pulse-edit`, `pulse-state`, `pulse-answer`, `pulse-reopen`, `pulse-lines`, `pulse-checkpoint`, `pulse-archive`), also when it acts on a 2.2.0 item. What a 2.2.0 machine writes after another machine updated SHALL be read by updated machines as 2.2.0 items and lines. The page of an updated machine SHALL carry one notice line while records of a 2.2.0 writer newer than the update keep arriving.

#### Scenario: Beside a 2.2.0 machine (A14)
- **WHEN** a store is written by 2.2.0 on two machines, one machine updates and raises, answers a 2.2.0 item and writes lines
- **THEN** the machine still on 2.2.0 rejects nothing, renumbers nothing and overwrites nothing of it; what it writes afterwards shows on the updated machine as 2.2.0 items; the updated machine's page carries the notice line

#### Scenario: The notice line goes
- **WHEN** no device's newest board record is of a 2.2.0 kind, or the newest such record is older than seven days
- **THEN** the page carries no notice line

## MODIFIED Requirements

### Requirement: A session's group is its project, with no setup

The project of a caller SHALL be resolved from its working directory (the MCP server's launch directory, the hook payload's `cwd`, the verb's working directory), the first that applies:

1. inside a folder with an explicit association to the serving vault, which may be a non-Git folder: that project;
2. else inside a git repository, found by reading files only, with no process started: its main repository, for a linked worktree that of its `.git` file;
3. else the one group "Outside projects".

A folder name alone is never a project.

#### Scenario: A linked project
- **WHEN** a server started in a subfolder of a folder associated with the vault as project `alpha` raises an item
- **THEN** the item's project is `alpha`

#### Scenario: A repository that is not linked
- **WHEN** a server started in the `src` folder of a git repository whose root folder is `Beta Tools`, linked to no vault, raises an item
- **THEN** the item's project is the repository, and its name is `Beta Tools`

#### Scenario: A linked worktree
- **WHEN** a server started in a linked worktree folder `feature-x`, whose `.git` file points into the main repository `beta-tools`, raises an item
- **THEN** the item's project is `beta-tools`, no group is named after the worktree, and no process was started to find it

#### Scenario: A folder outside any repository
- **WHEN** a server started in a folder `notes` that is neither associated nor inside a repository raises an item
- **THEN** the item belongs to "Outside projects", and no group carries the folder's name

### Requirement: A caller with no group may read and may not write

A caller that knows no working directory SHALL get every agent write refused with reason `no-group`, writing nothing. Its reads SHALL answer every project.

#### Scenario: No name to key
- **WHEN** a server that knows no working directory receives a write
- **THEN** the call is refused with reason `no-group` and no record is written, and a read from the same server answers every project

### Requirement: The board has work lines and items per group

A project SHALL hold work lines (`now`: one line; `recent` and `next`: up to three lines each) per session, as "Work lines are kept per project and session" states, and items. Work lines carry no number, no state and no retention. A write that carries `lines` SHALL replace the writing session's block whole: an absent `now` means none, an absent `recent` or `next` means empty.

#### Scenario: Work lines replaced whole
- **WHEN** a session's block has `next` lines `a`, `b`, `c` and that session sends `lines` with `now` `x` and `next` `["d"]`
- **THEN** its block reads `now` `x`, `recent` empty and `next` `["d"]`, and another session's block of the same project is unchanged

#### Scenario: Unchanged work lines write nothing
- **WHEN** a session sends work lines equal to its own block's current ones
- **THEN** no record is written for them and the answer's `lines` outcome is `already_recorded`

#### Scenario: Work line limits
- **WHEN** a write sends a line of 201 characters or a line with a line break
- **THEN** the whole call is refused with reason `invalid` naming the field, and no record is written

### Requirement: An item has a closed kind and bounded text

An item SHALL have one kind of `question`, `approval`, `action` or `notice`, a summary and optional details within the limits of the next requirement. Details and every answer text SHALL be plain text: line breaks allowed, no Markdown contract, no shape check beyond the length and the private-region rule; the page shows them as literal text line by line.

#### Scenario: Summary at the limit
- **WHEN** an agent raises an item whose summary has 400 characters in one paragraph
- **THEN** the item is recorded

#### Scenario: Summary too long or with a line break
- **WHEN** an agent raises an item whose summary has 401 characters, or a summary of 50 characters that holds a line break
- **THEN** the call is refused with reason `invalid` naming `summary`, and no record is written

#### Scenario: Details with a heading, an image or HTML
- **WHEN** an agent raises an item whose details hold a line `## Plan`, or `![x](y.png)`, or `<br>`
- **THEN** the item is recorded with the details as given, and the page shows each as literal text

#### Scenario: Details with a comparison
- **WHEN** an agent raises an item whose details hold `x<y`, `a<b and b<c`, `a<! b`, the two lines `Check if x<y before merging` and `Otherwise a > b fails`, or the two lines `<img` and `src=x>`
- **THEN** the item is recorded with the details as given

#### Scenario: Details with a small table
- **WHEN** an agent raises an item whose details hold a paragraph, a three-item list and a table of 3 rows and 3 columns, 900 characters in all
- **THEN** the item is recorded with the details as given, and the page shows them as literal text

#### Scenario: Unknown kind
- **WHEN** an agent raises an item of kind `todo`
- **THEN** the call is refused with reason `invalid` naming `kind`

#### Scenario: Details too long
- **WHEN** details have 1501 characters
- **THEN** the call is refused with reason `invalid` naming `details`

### Requirement: Item texts are bounded

Characters SHALL be counted as Unicode code points, and a line break is `\n`, `\r`, U+2028, U+2029, U+0085, a vertical tab or a form feed, one rule for every one-line field: such a field SHALL be refused when it holds one at a write, and a record that holds one SHALL be shown with the break collapsed. An item text outside its limit SHALL be refused with reason `invalid` naming the field: `summary` 1 to 400, no line break; `details` 1 to 1500, plain text (`null` in an edit clears it); `meanwhile` 1 to 200, no line break; `deadline` a calendar date `YYYY-MM-DD`; `change_text` 1 to 200; `key``key` 1 to 64 lower-case letters, digits and hyphens, starting with a letter or digit; `owner_language` a language tag.

#### Scenario: A date that does not exist
- **WHEN** an agent raises an item with `deadline` `2026-02-30`
- **THEN** the call is refused with reason `invalid` naming `deadline`

#### Scenario: A line break of the board's rule
- **WHEN** an agent raises an item whose summary, meanwhile text or work line holds U+2028, U+2029, U+0085, a vertical tab or a form feed
- **THEN** the call is refused with reason `invalid` naming the field; a record from another machine that holds one in such a field is shown with the break collapsed on every surface

#### Scenario: A summary that mentions code
- **WHEN** an agent raises an item whose summary is `Fix Promise<void> return`, with a meanwhile text `keeping <div> wrappers`
- **THEN** the item is recorded with both texts as given, and the page shows them as literal text

#### Scenario: Details too long
- **WHEN** details have 1501 characters
- **THEN** the call is refused with reason `invalid` naming `details`

### Requirement: Answers, reasons, labels and work lines are bounded

These texts SHALL be refused with reason `invalid` naming the field, or the flag for the verb, outside their limits: an answer text (`answer` on a tool close or withdraw, the verb's `answer` text and `--note`) 1 to 1500 characters, plain text; `reason` and `--reason` 1 to 400, no line break; `checkpoint`, `label` and `--checkpoint` 1 to 60, no line break; `letters` two to four lower-case ASCII letters, not `q`; `quote` 1 to 400; a work line 1 to 200, no line break; `keep_until` and `--keep-until` a calendar date.

#### Scenario: An answer text too long
- **WHEN** an agent closes an item with an `answer` of 1501 characters
- **THEN** the call is refused with reason `invalid` naming `answer`, and no record is written

#### Scenario: A note too long
- **WHEN** the owner runs `o2b brain pulse done osb5 --note` with a text of 1501 characters
- **THEN** the command exits 1 with reason `invalid` naming `--note`

#### Scenario: Letters of the wrong shape
- **WHEN** a `rename` change carries `letters` `osb5` or `q`
- **THEN** the call is refused `invalid` naming `letters`

### Requirement: The board orders items without a priority scale

Within a project the board SHALL list open items in number order (2.2.0 numbers first, by slot then number; tokens by number), then answered items that wait for the agent, then work lines, then the three most recently closed items and a count of the rest. Nothing SHALL be ordered by name, by deadline, by age or by activity, anywhere. Every surface that lists items (tool, verb, session block, snapshot, page) SHALL use this order, and the tool's read answer SHALL list the same order as the page.

#### Scenario: Blocked before a deadline
- **WHEN** a project holds item A `continuing` with a deadline tomorrow raised as `osb3`, item B `blocked` with no deadline raised as `osb1`, and item C raised as `osb2`
- **THEN** the order is B, C, A

#### Scenario: Inside a group on the page (A10)
- **WHEN** a project holds open, answered and closed items and work lines
- **THEN** the page lists its open items by number, then the answered ones, then the work lines, then at most three closed items and a count, and the tool's read answer lists the same order

#### Scenario: Groups in the order of first appearance (A10)
- **WHEN** four projects are first written in the order C, A, D, B
- **THEN** the page and the read answer show C, A, D, B, then "Outside projects"

### Requirement: Numbers on one device are allocated under a lock

On one device, each number SHALL be decided and written while the device-local board lock is held, from the fold of the `shared` stream, so two processes on one device never issue the same number in one project. When the lock stays held past the store lock wait (`OPEN_SECOND_BRAIN_LOCK_WAIT_MS`, its default when unset) the call SHALL refuse with reason `busy`, write nothing, and say to retry.

#### Scenario: Two processes raise at once
- **WHEN** two processes on one device raise items of one project at the same moment
- **THEN** the two items get different numbers

#### Scenario: Lock held too long
- **WHEN** another process holds the board lock past the store lock wait
- **THEN** the call answers `status` `refused` with reason `busy` and no record is written

### Requirement: The server stamps where an item comes from

The project (immutable id and origin kind), agent and session of every record SHALL be stamped by the server: the project from the caller's working folder by the resolution of this spec, the agent from the configured agent name (for a remote caller, the agent of the token its transport resolved, else the server's), the session when the host exposes one to a local caller. No record SHALL carry a machine as part of any key; the envelope's device id stays what the store stamps on every record.

#### Scenario: The group comes from the working directory
- **WHEN** a server started in a directory associated as project `alpha` raises an item whose text names project `beta`
- **THEN** the item's project is `alpha`

### Requirement: No caller names a project, an agent, a device or a session

No `brain_pulse` argument, at any level of the arguments, SHALL name a project, an agent, a device or a session, with these exceptions: a write MAY carry `owner_language`; a `rename` change names letters and a quote, never a project; an `answer` of a listed choice names the immutable item id. No verb argument SHALL set the agent, device or session of a record or move an item to another project; `checkpoint --project` and `rename` only say which project's letters or checkpoint the owner means.

#### Scenario: A caller-supplied project is refused
- **WHEN** an agent calls `brain_pulse` with a property `project`
- **THEN** the call fails as invalid parameters

#### Scenario: A project nested in a change is refused
- **WHEN** an agent writes `changes` `[{ "action": "raise", "project": "beta", "kind": "notice", "summary": "x" }]`
- **THEN** the call fails as invalid parameters and nothing is read or written

### Requirement: Only a board write appends records

Records SHALL be appended by a board write (`brain_pulse` with `op` `write`, the verb's `answer`, `done`, `withdraw`, `reopen`, `checkpoint` and `rename`), which also appends any due renumber, archive, project, adoption and end record of its project; by the session-end hook, which appends only `pulse-session-end`; and by the watch service of `pulse-watch`, which appends only `pulse-renumber` for a displaced item with no renumber record, under the board's write lock. A read (the tool's `read`, the verb's listing, `show`, `watch status`, the board JSON of the web page), the session start, prompt and pre-tool hooks and the change command's dispatcher SHALL append none. Any entry point MAY rewrite the device-local snapshot.

#### Scenario: A read appends nothing
- **WHEN** a device that holds a displaced item and an item past its retention answers a tool read, a verb listing, a session start, a prompt and a request for the board JSON
- **THEN** no record is appended to the store

#### Scenario: The next write appends what is due
- **WHEN** the same device then makes a board write
- **THEN** that write appends the renumber record and the archive record together with its own records

#### Scenario: A watch check appends a renumber only
- **WHEN** the same device runs its watch service and its check finds the displaced item and the item past its retention
- **THEN** the check appends the renumber record and nothing else: the archive record waits for a board write

#### Scenario: A session ends
- **WHEN** the session-end hook runs for a main session on the store that wrote lines
- **THEN** one `pulse-session-end` record is appended, and the same event for a subagent or a child session appends nothing

### Requirement: Items move through four states

An item SHALL be in one state: `open`; `answered` (the owner answered and no close has won the round since); `done`; or `withdrawn`. Any agent whose project is the item's project MAY edit, close, withdraw and reopen it. The owner MAY answer, close, withdraw and reopen any item; the owner's answer SHALL need the item's current round open or answered, else reason `closed`. A change SHALL name its item by token; a spelling that names several items SHALL be refused `invalid` naming `number`.

#### Scenario: An agent of another project
- **WHEN** an agent in project `beta` tries to close item `osb1` of project `alpha`
- **THEN** the call is refused with reason `other-project`, naming the item's project, and no record is written

#### Scenario: The owner answers from a terminal
- **WHEN** the owner runs `o2b brain pulse answer osb2 "use the second option"`
- **THEN** item `osb2` is `answered` and no other item changed, and the next `brain_pulse` response of project `alpha` lists the reply under `replies`

#### Scenario: Unknown number
- **WHEN** a write names item `osb999` that no record names
- **THEN** the call is refused with reason `unknown-number`

#### Scenario: Another agent of the same project
- **WHEN** item `osb5` of project `alpha` was raised by one agent and another agent working in `alpha` closes it
- **THEN** item `osb5` is `done`

#### Scenario: The owner answers a closed item
- **WHEN** item `osb8` is `done` and the owner runs `o2b brain pulse answer osb8 "use B"`
- **THEN** the command exits 1 with reason `closed`, its message says to reopen the item with a reason first, and no record is written

### Requirement: The shape of the arguments is checked first

Before it reads anything, the handler SHALL fail as invalid parameters: an unknown property at any level; a value of the wrong JSON type; an `op`, `scope` or `action` outside its list; more than 20 changes or tokens; more than three `recent` or `next` lines; a property a change's action does not take (`rename` takes `letters` and `quote` only; an `answer` of a listed choice takes `item`, `text` and `change_text`; a `checkpoint` takes `label` only, no `change_text`; `change_text` is required on `raise`, `edit`, `close`, `withdraw`, `reopen` and `answer`); a read property on a write or the reverse; a write with neither `lines` nor a change.

#### Scenario: Too many changes
- **WHEN** a write carries 21 changes
- **THEN** the call fails as invalid parameters

#### Scenario: A property the action does not take
- **WHEN** a write carries a `close` with a `summary`
- **THEN** the call fails as invalid parameters

#### Scenario: A rename without letters
- **WHEN** a write carries a `rename` change with a `quote` and no `letters`
- **THEN** the call fails as invalid parameters

#### Scenario: A checkpoint with a change text
- **WHEN** a write carries a `checkpoint` change with `label` and `change_text`
- **THEN** the call fails as invalid parameters, since a checkpoint changes no item

#### Scenario: A close without a text
- **WHEN** a write carries a `close` of `osb5` with an `answer` and no `change_text`
- **THEN** the call fails as invalid parameters naming `change_text`

### Requirement: Refusals come in a fixed order

A call of the right shape SHALL be refused as a whole, in this order, for `child-session`, `not-on-store`, `no-group`, `busy` and `incomplete-read`. Its changes SHALL then be checked in index order, each against the board as the earlier accepted changes of the call leave it, and within a change in this order: its values (`invalid`), its token (`unknown-number`, or `invalid` naming `number` when the spelling names several items), its project (`other-project`), its state (`closed`, `not-closed`). Every refusal is collected.

#### Scenario: A child session on a machine without a store
- **WHEN** a child session writes on a machine without a store
- **THEN** the call is refused with reason `child-session`

#### Scenario: A shard of the board that cannot be read
- **WHEN** a shard of the `pulse` stream of `shared` cannot be read whole and an agent writes, then reads
- **THEN** the write is refused with reason `incomplete-read` naming the shard and writes no record, and the read answers what could be read with `incomplete` naming the shard

#### Scenario: A later change sees an earlier one
- **WHEN** item `osb9` is `done` and one write carries a reopen of `osb9` with a reason and then an edit of its deadline
- **THEN** both changes are `recorded`, and item `osb9` is `open` in round 2 with the new deadline

#### Scenario: One key twice in a batch
- **WHEN** one write carries two raises with key `k` and different summaries
- **THEN** one item is raised, the first result is `recorded` and the second is `updated` with the same token

### Requirement: A write answers with the group's compact board

A successful write SHALL answer `status` `ok`, the board language, the project, `lines` (`recorded`, `already_recorded`, or `null` without `lines`), one result per change (`index`, `action`, `token` as shown or `null` for `checkpoint`, `outcome`), the project's work lines by session block, its open and answered items in compact form in the page's order (summaries cut to 120 characters; at most 15, with a count of the rest), the replies not yet picked up (owner answers cut to 400 characters) and the open items per agent. The answer SHALL name the board language and tell the agent to write owner-facing text in it.

#### Scenario: Replies reach the agent in the next response
- **WHEN** the owner answered item `osb5` through the verb and the agent of its project then writes anything
- **THEN** the response lists item `osb5` under `replies` with the owner's text

#### Scenario: Many items
- **WHEN** the project holds 22 open items
- **THEN** the response lists 15 of them in the page's order and says 7 more are open

#### Scenario: A checkpoint result
- **WHEN** a write declares checkpoint `release 3` reached
- **THEN** its result has `action` `checkpoint` and `token` `null`

#### Scenario: A rename result
- **WHEN** a write carries a `rename` change that is recorded
- **THEN** its result has `action` `rename` and the new letters

### Requirement: The read operation shows the board

`brain_pulse` with `op` `read` SHALL answer the caller's project by default (every project when it has none), every project with `scope` `all`, and with `tokens` (1 to 20 spellings of any form, not with `scope`) the full items they name, archived and displaced ones included, with answers by round and former spellings. A spelling that names nothing is listed under `unknown`; a spelling that names several items is listed under `several` with each item; a spelling of the wrong form refuses the read `invalid` naming `tokens`. Every read answer SHALL name the board language.

#### Scenario: Read by number
- **WHEN** an agent reads `tokens` `["osb12", "2.4", "40"]` and only `osb12` and `2.4` exist
- **THEN** the answer holds both items with their details, state, round, answers and retention, and `unknown` `["40"]`

#### Scenario: Read every group
- **WHEN** an agent reads with `scope` `all`
- **THEN** the answer lists every project, each with its work lines and items in the page's order

### Requirement: Every server scope teaches the reply rule

The instructions of every server scope that registers `brain_pulse` (the full body, which the recall and minimal profiles render too, the writer body and the catalog body) SHALL name it with the reply rule (`=<token>` and a 2.2.0 number, the `?` and `!` forms, the rule that a token of another project records nothing unless the owner insists), the rule that owner-facing text is written in the board language, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of `o2b brain pulse` from a shell. A runtime window that withholds the tool SHALL drop that text and name the tool in the withheld block.

#### Scenario: Every scope teaches the reply rule
- **WHEN** a client reads the instructions of the full, writer or catalog scope, or of the recall or minimal profile
- **THEN** they say that a line starting with `=` and a token in the owner's message is a reply to that item, to be read with `brain_pulse`; that `=<token> !` from another project's session records the answer on the item; that owner-facing text is written in the board language; that a child session or a subagent never writes the board; and that no agent runs `o2b brain pulse answer`, `done`, `withdraw`, `reopen`, `checkpoint` or `rename` from a shell

### Requirement: The owner works the board from a terminal

`o2b brain pulse` SHALL list every project; `show <token>` SHALL print one item in full; `answer <token> <text>` (or `--text-file <path>`), `answer --item <id> <token> <text>` for a listed choice, `done <token>`, `withdraw <token>` and `reopen <token> --reason <text>` SHALL write with human authority, `done` and `withdraw` taking `--note`, `--keep-until` and `--checkpoint`; `rename <old> <new>` SHALL rename letters. Every `<token>` SHALL take a token, a 2.2.0 number or a former spelling, and every subcommand `--json`. A refusal SHALL exit 1 with its reason; a usage error exits 2. Every answer SHALL be in the board language.

#### Scenario: The owner closes an item of any project
- **WHEN** the owner runs `o2b brain pulse done osb12` in a directory outside project `alpha`, where item `osb12` belongs
- **THEN** item `osb12` is `done` with human authority

#### Scenario: JSON listing
- **WHEN** the owner runs `o2b brain pulse --json`
- **THEN** standard output is one JSON document with the same project and item fields as the tool's read with `scope` `all`

#### Scenario: Reopen without a reason
- **WHEN** the owner runs `o2b brain pulse reopen osb12` with no `--reason`
- **THEN** the command exits 2 and names the missing flag

#### Scenario: A spelling that names several items on the command line
- **WHEN** the owner runs `o2b brain pulse answer osb4 "yes"` within seven days of a renumber
- **THEN** the command exits 1, lists both items with their tokens, project, summary and raise time, names `--item`, and writes nothing

### Requirement: The owner declares a checkpoint for a group

`o2b brain pulse checkpoint <label> --project <letters|key>` SHALL declare the label reached for the project of those letters or that key with human authority, and SHALL refuse with reason `invalid` naming `--project` when the board has no project of that name.

#### Scenario: A checkpoint for a group the board does not hold
- **WHEN** the owner runs `o2b brain pulse checkpoint "release 3" --project nosuch`
- **THEN** the command exits 1 with reason `invalid` naming `--project`, and no record is written

### Requirement: A caller below local reach works like a local caller

A caller below local reach (a remote MCP transport) SHALL read every project and every token, as every board record is in `shared`, and SHALL write to the project of the server's working directory under the same rules as a local caller. Its records SHALL carry the agent of the token its transport resolved, else the server's agent, and no session; it therefore writes items and never replaceable work lines.

#### Scenario: A remote read
- **WHEN** a remote client reads with `scope` `all`
- **THEN** the answer lists every project, as for a local caller

#### Scenario: A remote write
- **WHEN** a remote client whose token names agent `remote-agent` raises an item through a server started in project `alpha`
- **THEN** the item's project is `alpha`, its agent is `remote-agent`, and its records carry no session

### Requirement: The board has a language

The board language SHALL be the setting `pulse.language` when set, else `en` while nothing has seeded it, as "The board language is seeded from the owner's language" states. Every tool response, the session start block and the page SHALL name the board language. Only the shape of the text is checked, never its language or wording.

#### Scenario: Fallback to the view language
- **WHEN** `pulse.language` is not set, nothing has seeded it, and `view.language` is the tag of the user's language
- **THEN** every response names `en` as the board language, since the view language is no longer the fallback

#### Scenario: Invalid language
- **WHEN** the owner sets `pulse.language` to `not a tag`
- **THEN** the setting is refused as an invalid value

## REMOVED Requirements

### Requirement: One key rule names every group

**Reason**: a group keyed by a folder name merges a linked folder, a repository and a plain folder of one name and makes a folder name a project. A project now has an immutable identity (an association or a repository), a plain folder belongs to "Outside projects", and the key rule remains only as the project record's `key`, used to adopt 2.2.0 groups.

**Migration**: a 2.2.0 group is adopted by the first write from a working folder whose 2.2.0 key equals the old group's key ("A 2.2.0 group is adopted by the first write from its folder"); no record is rewritten.

### Requirement: Item numbers are global and never reused

**Reason**: numbers were issued per device through a slot claim, which is a division by computers. Numbers are now a plain counter per project and the token carries the project's letters.

**Migration**: items raised under 2.2.0 keep their numbers as their shown tokens and keep answering to them ("Items raised under 2.2.0 keep their numbers and every former spelling resolves"); the `pulse-slot` kind is never written again and still folds for those items.

### Requirement: Devices that numbered offline converge on distinct numbers

**Reason**: the slot claim and the displaced form `<number>@<device>` print a device id in a token. Collisions are now resolved by record order inside one project with a renumber record, and the displaced form is never shown.

**Migration**: a 2.2.0 item displaced in 2.2.0 keeps `n@device` only as an input spelling that resolves to that one item; it is shown by its token; a 2.2.0 spelling that names several items lists them.

### Requirement: A displaced item stays addressable

**Reason**: it defines the `<number>@<device>` form as the address of a displaced item. A displaced item is now shown with its claimed token and the mark "number is changing", and is addressed after its renumber by the new token, with the old one listed for seven days.

**Migration**: the former form resolves as an input spelling; no surface prints it.
