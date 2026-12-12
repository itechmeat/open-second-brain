# pulse-board Specification

## Purpose

The pulse board is the one compact place where agents tell the owner, per project, what is being worked on and what needs them: numbered items they can answer by number, kept in the brain store so that every machine converges on the same board.

## Requirements

### Requirement: The board exists only on a machine on the brain store

The board SHALL be kept only as records of the `pulse` stream of the brain store. On a machine where the store does not open (no store, no device id, a held partition lost), every operation of `brain_pulse` and every subcommand of `o2b brain pulse` SHALL refuse with the reason `not-on-store`, name the cause, and write nothing anywhere. A write from a child session on such a machine answers `child-session` first, as "Refusals come in a fixed order" says.

#### Scenario: A machine without a store
- **WHEN** an agent calls `brain_pulse` with `op` `read` on a machine whose configuration names no store
- **THEN** the answer has `status` `refused` and `reason` `not-on-store`, and no file is created in the vault or in device-local state

#### Scenario: The verb on a machine without a store
- **WHEN** the owner runs `o2b brain pulse` on a machine without a store
- **THEN** the command exits 1 and its message says the board needs the brain store and names `o2b store init`

### Requirement: A session's group is its project, with no setup

The group of a caller SHALL be resolved from its working directory (the MCP server's launch directory, the hook payload's `cwd`, the verb's working directory), the first that applies:

1. inside a folder linked to the serving vault: that linked project;
2. else inside a git repository: the name of its root folder, for a linked worktree that of its main repository, found by reading files only, with no process started;
3. else the name of the working directory.

#### Scenario: A linked project
- **WHEN** a server started in a subfolder of a folder linked to the vault as project `alpha` raises an item
- **THEN** the item's group is `alpha`

#### Scenario: A repository that is not linked
- **WHEN** a server started in the `src` folder of a git repository whose root folder is `Beta Tools`, linked to no vault, raises an item
- **THEN** the item's group is `beta-tools`

#### Scenario: A linked worktree
- **WHEN** a server started in a linked worktree folder `feature-x`, whose `.git` file points into the main repository `beta-tools`, raises an item
- **THEN** the item's group is `beta-tools`, and no process was started to find it

#### Scenario: A folder outside any repository
- **WHEN** a server started in a folder `notes` that is neither linked nor inside a repository raises an item
- **THEN** the item's group is `notes`

### Requirement: One key rule names every group

The group key SHALL be the name under the scoped-rule key rule (Unicode normalized, lower case, every run of characters other than letters, marks and digits joined into one `-`, at most 64 characters), the same rule for all three sources. A linked project and an unlinked repository or folder whose names give one key SHALL be one group, and so SHALL two unlinked folders of one name on different machines.

#### Scenario: One name, linked on one machine only
- **WHEN** a folder `alpha` is linked to the vault on machine A, a repository folder `alpha` is linked to nothing on machine B, an agent raises an item on each, and the machines sync
- **THEN** both items are in the one group `alpha` on both boards

#### Scenario: Two unlinked folders of one name
- **WHEN** agents on two machines each raise an item in an unlinked folder named `notes`, and the machines sync
- **THEN** both items are in the one group `notes`

### Requirement: A caller with no group may read and may not write

A working directory that gives no key (none known, or a name with no letter or digit) SHALL get every agent write refused with reason `no-group`, writing nothing. Its reads SHALL answer every group.

#### Scenario: No name to key
- **WHEN** a server that knows no working directory receives a write
- **THEN** the call is refused with reason `no-group` and no record is written, and a read from the same server answers every group

### Requirement: The board has work lines and items per group

A group SHALL hold work lines (`now`: one line; `recent` and `next`: up to three lines each) and items. Work lines carry no number, no state and no retention. A write that carries `lines` SHALL replace the group's work lines whole: an absent `now` means none, an absent `recent` or `next` means empty.

#### Scenario: Work lines replaced whole
- **WHEN** a group has `next` lines `a`, `b`, `c` and a write sends `lines` with `now` `x` and `next` `["d"]`
- **THEN** the group's work lines read `now` `x`, `recent` empty and `next` `["d"]`

#### Scenario: Work line limits
- **WHEN** a write sends a line of 201 characters or a line with a line break
- **THEN** the whole call is refused with reason `invalid` naming the field, and no record is written

#### Scenario: Unchanged work lines write nothing
- **WHEN** a write sends work lines equal to the group's current ones
- **THEN** no record is written for them and the answer's `lines` outcome is `already_recorded`

### Requirement: An item has a closed kind and bounded text

An item SHALL have one kind of `question`, `approval`, `action` or `notice`, a summary and optional details within the limits of the next requirement. Details MAY hold paragraphs, lists, bold, inline code, one fenced code block of at most 20 lines and one table of at most 10 rows and 6 columns, and SHALL NOT hold a heading, an image or an HTML tag on one line.

#### Scenario: Summary at the limit
- **WHEN** an agent raises an item whose summary has 400 characters in one paragraph
- **THEN** the item is recorded

#### Scenario: Summary too long or with a line break
- **WHEN** an agent raises an item whose summary has 401 characters, or a summary of 50 characters that holds a line break
- **THEN** the call is refused with reason `invalid` naming `summary`, and no record is written

#### Scenario: Details with a heading, an image or HTML
- **WHEN** an agent raises an item whose details hold a line `## Plan`, or `![x](y.png)`, or `<br>`
- **THEN** the call is refused with reason `invalid` naming `details`

#### Scenario: Details with a comparison
- **WHEN** an agent raises an item whose details hold `x<y`, `a<b and b<c`, `a<! b`, the two lines `Check if x<y before merging` and `Otherwise a > b fails`, or the two lines `<img` and `src=x>`
- **THEN** the item is recorded with the details as given

#### Scenario: Details with a small table
- **WHEN** an agent raises an item whose details hold a paragraph, a three-item list and a table of 3 rows and 3 columns, 900 characters in all
- **THEN** the item is recorded with the details as given

#### Scenario: Details too long
- **WHEN** details have 1501 characters
- **THEN** the call is refused with reason `invalid` naming `details`

#### Scenario: Unknown kind
- **WHEN** an agent raises an item of kind `todo`
- **THEN** the call is refused with reason `invalid` naming `kind`

### Requirement: Item texts are bounded

Characters SHALL be counted as Unicode code points, and a line break is `\n` or `\r`. An item text outside its limit SHALL be refused with reason `invalid` naming the field: `summary` 1 to 400, no line break; `details` 1 to 1500 in the Markdown shape of the previous requirement (`null` in an edit clears it); `meanwhile` 1 to 200, no line break; `deadline` a calendar date `YYYY-MM-DD`; `key` 1 to 64 lower-case letters, digits and hyphens, starting with a letter or digit.

#### Scenario: A date that does not exist
- **WHEN** an agent raises an item with `deadline` `2026-02-30`
- **THEN** the call is refused with reason `invalid` naming `deadline`

#### Scenario: A summary that mentions code
- **WHEN** an agent raises an item whose summary is `Fix Promise<void> return`, with a meanwhile text `keeping <div> wrappers`
- **THEN** the item is recorded with both texts as given, and the page shows them as literal text

### Requirement: Answers, reasons, labels and work lines are bounded

These texts SHALL be refused with reason `invalid` naming the field, or the flag for the verb, outside their limits: an answer text (`answer` on a tool `close` or `withdraw`, the verb's `answer` text and `--note`) 1 to 1500 characters in the Markdown shape of `details`; `reason` and `--reason` 1 to 400, no line break; `checkpoint`, `label` and `--checkpoint` 1 to 60, no line break; a work line 1 to 200, no line break; `keep_until` and `--keep-until` a calendar date.

#### Scenario: An answer text too long
- **WHEN** an agent closes an item with an `answer` of 1501 characters
- **THEN** the call is refused with reason `invalid` naming `answer`, and no record is written

#### Scenario: A note too long
- **WHEN** the owner runs `o2b brain pulse done 5 --note` with a text of 1501 characters
- **THEN** the command exits 1 with reason `invalid` naming `--note`

### Requirement: An item says whether its agent waits

Every item of kind `question`, `approval` or `action` SHALL carry `waiting`: `blocked` (the agent stopped this line of work) or `continuing` with a `meanwhile` line that says what it does meanwhile and on which assumption. A `notice` SHALL carry no `waiting` and no `meanwhile`. An item MAY carry a deadline. There is no priority field. A raise, an edit and a reopen SHALL be checked on the item as the change leaves it. Offline edits on two devices SHALL merge into a shape this rule accepts.

#### Scenario: A question without waiting
- **WHEN** an agent raises a `question` with no `waiting`
- **THEN** the call is refused with reason `invalid` naming `waiting`

#### Scenario: Continuing without meanwhile
- **WHEN** an agent raises an `approval` with `waiting` `continuing` and no `meanwhile`
- **THEN** the call is refused with reason `invalid` naming `meanwhile`

#### Scenario: A notice with waiting
- **WHEN** an agent raises a `notice` with `waiting` `blocked`
- **THEN** the call is refused with reason `invalid` naming `waiting`

#### Scenario: An edit that leaves a notice waiting
- **WHEN** an agent edits a blocked `question` to kind `notice` without setting `waiting` to `null`
- **THEN** the call is refused with reason `invalid` naming `waiting`

#### Scenario: Edits from two devices merge into a valid shape
- **WHEN** device A edits a continuing `question` into a `notice` and clears `waiting` and `meanwhile`, and device B, before receiving that, edits only its `meanwhile` with a later clock, and the records arrive in either order
- **THEN** the item shows as a `notice` with `waiting` and `meanwhile` null; a kind that needs `waiting` and has none after the merge shows `blocked`, and so does `continuing` whose `meanwhile` the merge cleared; an item valid after the merge is shown as it merged

### Requirement: The board orders items without a priority scale

Within a group the board SHALL list items blocked first, then by deadline (earliest first, items without a deadline after those with one), then by age (oldest first), then by number. Every surface that lists items (tool, verb, session block, snapshot, page) SHALL use this order.

#### Scenario: Blocked before a deadline
- **WHEN** a group holds item A `continuing` with a deadline tomorrow, item B `blocked` with no deadline, and item C `continuing` with no deadline raised before A
- **THEN** the order is B, A, C

### Requirement: The server stamps where an item comes from

The group, agent, device and session of every record SHALL be stamped by the server: the group from the caller's working directory, the agent from the configured agent name (for a remote caller, the agent of the token its transport resolved, else the server's), the device from the device id, the session when the host exposes one to a local caller.

#### Scenario: The group comes from the working directory
- **WHEN** a server started in a directory linked as project `alpha` raises an item whose text names project `beta`
- **THEN** the item's group is `alpha`

### Requirement: No caller names a project, an agent, a device or a session

No `brain_pulse` argument, at any level of the arguments, SHALL name a project, an agent, a device or a session. No verb argument SHALL set the agent, device or session of a record or move an item to another group; `checkpoint --project` only says whose checkpoint the owner declares reached.

#### Scenario: A caller-supplied project is refused
- **WHEN** an agent calls `brain_pulse` with a property `project`
- **THEN** the call fails as invalid parameters

#### Scenario: A project nested in a change is refused
- **WHEN** an agent writes `changes` `[{ "action": "raise", "project": "beta", "kind": "notice", "summary": "x" }]`
- **THEN** the call fails as invalid parameters and nothing is read or written

### Requirement: Every group is in the shared partition

Every board record SHALL be written to the `shared` partition. This release SHALL write no board record to `private` and SHALL read only the `pulse` stream of `shared`. Every group is shown on every surface that lists groups, the page included.

#### Scenario: An unlinked folder's item is shared
- **WHEN** an agent working in a repository that is linked to no vault raises an item
- **THEN** its records are in the `shared` partition

#### Scenario: A machine that holds only shared
- **WHEN** an agent raises an item on a machine whose store holds only the `shared` partition
- **THEN** the item is recorded and every group is readable there

### Requirement: A text that carries a private region is refused

Every caller text of a board write (the item texts, an answer text, a reason, a checkpoint label, a work line, and the verb's text and flags) that holds a `<private>` region or the placeholder `***PRIVATE***` SHALL be refused with reason `invalid` naming the field or flag, before any record is built, so that no board write is ever routed to the `private` partition or refused for a missing partition.

#### Scenario: A placeholder in a summary
- **WHEN** an agent raises an item whose summary is `redactor left ***PRIVATE*** in the build log`
- **THEN** the call is refused with reason `invalid` naming `summary`, and no record is written to either partition

#### Scenario: A private region on a machine that holds only shared
- **WHEN** the owner runs `o2b brain pulse done 5 --note "<private>the key</private>"` on a machine whose store holds only `shared`
- **THEN** the command exits 1 with reason `invalid` naming `--note`, not a store error, and no record is written

### Requirement: A change carries a spoken text beside its change text

Every `change_text` and every `lines.change_text` a write through this
release gives SHALL carry `spoken_text` or `lines.spoken_text` beside it:
one short sentence for the voice that reads the notification aloud,
saying that there is an update and what it concerns. It SHALL be accepted
only where the change text is accepted (refused like any unknown key
elsewhere, and the refusal for a missing change text stands when only a
spoken text is given), and refused with reason `invalid` naming the
property when it is absent where a change text is given, or when, after
both ends are trimmed, it is empty, longer than 160 code points, not one
line, carries a private region, breaks any refusal of the change text
rule (the phrases of an earlier reading, an address, a square bracket, a
backtick, the token of an item on the board, the rule of the ear), holds
an ASCII digit, a mark of code (`<`, `>`, `{`, `}`, `|`, `=`, `_`, `#`,
`*`, `@`), a run of two or more exclamation or question marks, the same
mark three times in a row, or a Latin letter while the board language is
written in another script. A record an earlier release wrote without one
SHALL read as before, its change text spoken in its place, and one it
wrote with up to 200 code points SHALL still read. The script SHALL come from the language tag, never from the table
of the interface: an explicit script subtag decides (`-Latn` allows Latin
letters, any other script subtag refuses them); without one, a
primary-language set of non-Latin-script languages refuses them and every
other language allows them. A Latin letter SHALL be refused in any of its
Unicode forms (the sentence normalized NFKC first); the rule of digits
SHALL stay ASCII alone. Every such
refusal SHALL say to write numbers and names in words as they are
pronounced in the board language, and a missing or empty one SHALL be
refused saying what to write ("one short sentence for the ear saying what
changed and what it concerns").
It SHALL be stored on the record beside
the change text, folded and carried as the change text is; the
notification body and the board the web page shows SHALL stay the change
text. Whether the sentence is the product's template SHALL be decided
where the record's text is chosen, never from the authority, and the
record SHALL mark it (`fixed: true`) when the plan took the fixed
sentence of the op; the close the owner's mark of a notice seen makes
SHALL carry `via: "seen"`, the semantic marker of the mark, on its
record. The change document SHALL carry `spoken_text` (what the agent
gave, `null` when none) and `spoken` (the sentence a voice says:
`spoken_text` when it was given, else `text`; a sentence the record marks
as the product's template is spoken with the first sentence of the
item's summary after it when that sentence holds at most 140 code points,
and alone when it is longer, never with a cut sentence, while every field
of the item stays whole; a consumer
speaks the change when `spoken` is not `null` and stays silent when it
is).
`spoken` SHALL be `null` for the close the owner's mark of a notice seen
on the page makes, known by the `via` marker and never by the sentence,
and for an archive no record made whose origin is `time` (a retention
that passed or a reached checkpoint); `spoken_text` and `text` SHALL
stand unchanged on both, and the stale mark SHALL keep its sentence
spoken with the summary after it. A queued entry a release before the
fields carried SHALL be delivered with `spoken_text` and `spoken` by the
same rule, restored from the record's entry in the snapshot by its id
where that entry is reachable, from the entry alone where it is not.

#### Scenario: A digit in a spoken text of a board written outside the Latin script
- **WHEN** an agent gives, on a board whose language is written outside the Latin script, a `change_text` in that language that says a decision is due by the 3rd, with the digit, and a `spoken_text` that says the same with the number written as a word
- **THEN** the write is recorded, and the change document carries that `spoken_text` and `spoken` the same sentence

#### Scenario: A Latin name in a spoken text of a board written outside the Latin script
- **WHEN** an agent gives, on a board whose language is written outside the Latin script, a `spoken_text` in that language that says the tool `ZCode` was updated to its new version, the name written in Latin letters
- **THEN** the change is refused `invalid` naming `spoken_text`, saying to write numbers and names in words as they are pronounced in the board language

#### Scenario: A digit refused on a Latin board
- **WHEN** an agent gives `spoken_text` "Shipped in 3 days" on a board whose language is `en`
- **THEN** the change is refused `invalid` naming `spoken_text`, saying to write numbers and names in words as they are pronounced in the board language

### Requirement: A board write reads only the board and the settings

A board write and a refresh SHALL read only the `pulse` stream of `shared` and, for the board language and to decide whether this machine writes the page, the `settings` stream of `shared`. A shard of any other stream or partition, readable or not, SHALL NOT change what they do.

#### Scenario: A damaged shard elsewhere in the store
- **WHEN** a shard of the `events` stream cannot be read and an agent on the view writer machine raises an item
- **THEN** the item is recorded and `pulse.md` lists it before the call returns

### Requirement: Only a board write appends records

Records SHALL be appended only by a board write (`brain_pulse` with `op` `write`, the verb's `answer`, `done`, `withdraw`, `reopen` and `checkpoint`), which also appends any due slot claim, renumbering and archive record. A read (the tool's `read`, the verb's listing and `show`), the session start, prompt and pre-tool hooks and the change command's dispatcher SHALL append none. Any entry point MAY rewrite the device-local snapshot.

#### Scenario: A read appends nothing
- **WHEN** a device that holds a displaced item of its own and an item past its retention answers a tool read, a verb listing, a session start and a prompt
- **THEN** no record is appended to the store

#### Scenario: The next write appends what is due
- **WHEN** the same device then answers a board write
- **THEN** that write appends the renumbering and the archive record together with its own records

### Requirement: Item numbers are global and never reused

Every item SHALL get a number unique in the brain, never given to another item. The first device that numbers items issues plain numbers `1`, `2`, `3`; every other device claims a slot once, the next free one, and issues `<slot>.<n>` (`2.1`, `2.2`). A number has no leading zeros and each of its parts at most nine digits. A number in an old chat SHALL never be shown for a newer item without saying that it was displaced.

#### Scenario: The first device issues plain numbers
- **WHEN** the first device to number items raises three items
- **THEN** they are numbered `1`, `2` and `3`

#### Scenario: A second device claims a slot
- **WHEN** a second device that has seen the first device's slot raises two items
- **THEN** it claims slot 2 once and numbers them `2.1` and `2.2`

#### Scenario: Numbers survive archive
- **WHEN** item `3` is archived and the first device raises another item
- **THEN** the new item is numbered `4`, and `3` still reads as the archived item

### Requirement: Devices that numbered offline converge on distinct numbers

Two devices that claimed the same slot, or one device that issued one number twice after a restore, SHALL converge without a conflict file: the claim or numbering first in fold order (clock, device, record id) keeps the number; every other item is displaced, shown as `<number>@<device>` (the number it lost and the device that issued it), until its own device gives it a fresh number at that device's next board write.

#### Scenario: Two devices raise with no sync between them
- **WHEN** devices A and B, neither having seen the other, each raise two items, and both then receive each other's records in either order
- **THEN** both boards are identical, every shown number is distinct, no file other than device shards was written, and the items of the claim later in fold order are shown displaced

#### Scenario: The displaced device renumbers at its next write
- **WHEN** device B, whose claim lost, next writes to the board
- **THEN** it claims a free slot, gives each displaced item of its own a number under that slot, and every board then shows short numbers again, the old number kept as the item's former number

### Requirement: A displaced item stays addressable

`<number>@<device>` SHALL name the displaced item in the tool (`numbers`, `changes[].number`) and in the verb (`show`, `answer`, `done`, `withdraw`, `reopen`), before and after its renumbering; when it names more than one item, a read lists them all and a write naming it is refused `invalid` naming `number`. A plain number SHALL name its holder; a lookup of it SHALL return the holder and every item that held or lost it.

#### Scenario: A displaced item is addressable before its device writes
- **WHEN** device B's item shows as `1@dev-b` on device A, B has not written since, and the owner runs `o2b brain pulse done 1@dev-b` on A
- **THEN** B's item is `done` with human authority and A's item `1` is unchanged

#### Scenario: A lookup of a displaced number
- **WHEN** a read names number `1`, held by A's item, while B's item lost it
- **THEN** the answer lists both items with their groups and current numbers

### Requirement: Numbers on one device are allocated under a lock

On one device, the slot claim and each number SHALL be decided and written while the device-local board lock is held, from the fold of the `shared` stream, so two processes on one device never issue the same number. When the lock stays held past the store lock wait (`OPEN_SECOND_BRAIN_LOCK_WAIT_MS`, its default when unset) the call SHALL refuse with reason `busy`, write nothing, and say to retry.

#### Scenario: Two processes raise at once
- **WHEN** two processes on one device raise items at the same moment
- **THEN** the two items get different numbers

#### Scenario: Lock held too long
- **WHEN** another process holds the board lock past the store lock wait
- **THEN** the call answers `status` `refused` with reason `busy` and no record is written

### Requirement: Items move through four states

An item SHALL be in one state: `open`; `answered` (the owner answered through the verb and no close has won the round since); `done`; or `withdrawn`. Any agent whose group is the item's group MAY edit, close, withdraw and reopen it. The owner MAY answer, close, withdraw and reopen any item; the owner's answer SHALL need the item's current round open or answered, else reason `closed`.

#### Scenario: An agent of another project
- **WHEN** an agent in project `beta` tries to close item `5` of project `alpha`
- **THEN** the call is refused with reason `other-project`, naming the item's project, and no record is written

#### Scenario: Another agent of the same project
- **WHEN** item `5` of project `alpha` was raised by one agent and another agent working in `alpha` closes it
- **THEN** item `5` is `done`

#### Scenario: The owner answers from a terminal
- **WHEN** the owner runs `o2b brain pulse answer 5 "use the second option"`
- **THEN** item `5` is `answered`, and the next `brain_pulse` response of project `alpha` lists the reply under `replies`

#### Scenario: Unknown number
- **WHEN** a write names item `999` that no record numbers
- **THEN** the call is refused with reason `unknown-number`

#### Scenario: The owner answers a closed item
- **WHEN** item `8` is `done` and the owner runs `o2b brain pulse answer 8 "use B"`
- **THEN** the command exits 1 with reason `closed`, its message says to reopen the item with a reason first, and no record is written

### Requirement: An item keeps every answer

The answers of an item SHALL be every owner answer (the verb's `answer`) and the answer text of the winning close of each round (`answer` on a tool `close` or `withdraw`, `--note` on the verb's `done` or `withdraw`), each with its round, its authority and its time. A close without an answer text SHALL remove no answer. `replies` SHALL list, for each `answered` item, the newest owner answer of its current round.

#### Scenario: The agent closes after picking up the reply
- **WHEN** the owner answered item `5` with `use B` and the agent of project `alpha` then closes it with no `answer`
- **THEN** item `5` is `done` and its answers still hold `use B` for round 1

#### Scenario: Both answer
- **WHEN** the owner answered item `6` with `use B` and the agent closes it with `answer` `switched to B and deployed`
- **THEN** item `6` lists both answers for round 1, the owner's with authority `human` and the agent's with authority `agent`

### Requirement: The owner's close cannot be undone by an agent's stale write

Within one round of an item, the closing state SHALL be resolved by authority, then clock: a human record beats an agent record. No agent record written before the owner's later answer SHALL replace the owner's close of a round, its retention or its note; only a reopen with a reason starts a new round. An agent record written before it saw the owner's close SHALL NOT make the item open again. The exception is an informed agent close after a later owner answer, the next requirement.

#### Scenario: A stale agent close and edit after the owner's close
- **WHEN** the owner withdraws item `7`, and a record an agent wrote earlier on another device (an edit of the summary and a close as `done`) arrives later by sync
- **THEN** item `7` stays `withdrawn`, and the summary shows the agent's edit, because item fields are set only by agents

#### Scenario: A stale agent close with its own retention
- **WHEN** the owner runs `o2b brain pulse done 7 --keep-until 2026-12-31 --note "shipped"`, and an agent's close of the same round written earlier on another device, with `keep_until` `2026-12-05` and an answer, arrives later by sync
- **THEN** item `7` is `done` with human authority, keeps `2026-12-31`, and its answers hold `shipped` and not the agent's text

### Requirement: An informed agent close after a later owner answer supersedes the owner's close

An agent's close that orders after a later owner answer of the round and names it in `sees` SHALL supersede the owner's earlier close, whatever the authorities: the round's state, retention and note are then the agent's close's, as "An agent's close names the owner's answer it saw" states.

#### Scenario: The owner answered after closing
- **WHEN** the owner closed item `3` (`done`, a note), then answered it, and an agent that received the answer closes it with `sees` naming that answer, kept until a later day
- **THEN** item `3` is kept until that later day with the agent's note as its answer, and the owner's earlier close is not the winning close

### Requirement: A reopening starts a new round, once per close

A reopen SHALL carry a reason and name the winning close of the item's current round (the handler names it), and is accepted once per close; it starts a new round in state `open`, which a close or answer that belongs to an earlier round SHALL NOT settle. A reopen of an item that is not closed SHALL be refused with reason `not-closed`, except the retry of the reopen that started the current round.

#### Scenario: An agent reopens an item the owner closed
- **WHEN** the owner closed item `9` and the agent reopens it with reason `the tests found a second case`
- **THEN** item `9` is `open` in round 2, and the owner's earlier answer is shown as an answer of round 1 only

#### Scenario: A second reopen without a new close
- **WHEN** the agent then reopens item `9` with reason `a third case` before anyone closes it
- **THEN** the call is refused with reason `not-closed`

#### Scenario: Two devices reopen the same close
- **WHEN** two devices each reopen the same close of item `9` before they sync
- **THEN** after sync the reopen first in fold order starts round 2 and the other is listed as rejected and changes nothing

#### Scenario: A reopen without a reason
- **WHEN** a reopen carries no reason
- **THEN** the call is refused with reason `invalid` naming `reason`

### Requirement: A close or answer belongs to the round current at its place

Every close and answer SHALL belong to the round that is current at its place in fold order, whatever round the device that wrote it had seen. An agent's close written before its device saw the reopen that ended its round SHALL be rejected and change nothing. The owner's answer and close SHALL never be dropped because their device had not received a reopen or a close; an answer that orders after the round's last close makes it `answered`.

#### Scenario: The owner answers before a reopen reached their device
- **WHEN** item `9` is open on device B, last synced at 09:59; on device A an agent closes it at 09:59:30 and reopens it at 10:00 with a reason; at 10:05 by both clocks the owner runs `o2b brain pulse answer 9 "use B"` on B; and the devices sync
- **THEN** item `9` is `answered` in round 2 on both boards, and the next `brain_pulse` response of its project lists `use B` under `replies`

#### Scenario: The owner closes before a reopen reached their device
- **WHEN** the same happens, but the owner runs `o2b brain pulse done 9` on B at 10:05
- **THEN** after sync item `9` is `done` in round 2 with human authority on both boards

#### Scenario: The owner answers before an agent's close reached their device
- **WHEN** item `9` is open on device B, last synced at 09:59; on device A an agent closes it at 10:00; at 10:05 by both clocks the owner runs `o2b brain pulse answer 9 "use B"` on B; and the devices sync
- **THEN** item `9` is `answered` in round 1 on both boards, and the next `brain_pulse` response of its project lists `use B` under `replies`

#### Scenario: A stale agent close after a reopen
- **WHEN** item `9` was closed and reopened into round 2 at 10:00, and an agent on device C, which had received neither, closes item `9` at 10:05
- **THEN** after sync item `9` is `open` in round 2, and C's close is listed as rejected

### Requirement: An agent's close names the owner's answer it saw

An agent's close SHALL carry `sees`, the id of the latest owner answer its device held, or `null`. When the round holds an owner answer at the close's place, in any status, an agent close whose `sees` does not name it SHALL be rejected; one that names it counts as written now. A close after the round's latest owner answer SHALL supersede any earlier winner, whatever the authorities. A losing close SHALL NOT restart retention or revive an archived item. A human close is never judged by `sees`.

#### Scenario: A stale agent close after the owner's close and answer
- **WHEN** the owner closes item `1` at 10:01 (`done`, kept until 2026-11-01), answers it at 10:02 on another device (`actually use option B`), and an agent on a third device, which received neither, withdraws it at 10:03; the board is folded on 2026-11-05
- **THEN** item `1` is `answered` and on the board, its answer is listed, and the agent's close is listed as rejected

#### Scenario: A stale agent close after the owner's answer
- **WHEN** item `1` is open, the owner answers it at 10:02 (`actually use option B`), and an agent that has not received the answer closes it at 10:03
- **THEN** item `1` is `answered`, and the owner's answer is listed to an agent as a waiting reply

#### Scenario: An informed agent close after the owner's close and a later answer
- **WHEN** the owner closes item `1` at 10:01 (`done`, kept until 2026-11-01), answers it at 10:02 on another device (`actually use option B`), and an agent that received the answer withdraws it at 10:03 with `sees` naming that answer (kept until 2026-12-01, answer `switched to B and withdrew`); the board is folded on 2026-11-05
- **THEN** item `1` is `withdrawn`, kept until 2026-12-01, on the board with both answers, and the owner's earlier close is not the winning close

#### Scenario: A stale agent close after an informed one
- **WHEN** the owner answers item `1` at 10:02, an agent that received the answer closes it at 10:03 with `sees` naming it (`done`, answer `implemented option B`, kept until 2026-12-01), and an agent that received neither withdraws it at 10:04 with `sees` `null`; the board is folded on 2026-11-05
- **THEN** item `1` is `done` with the answer `implemented option B`, kept until 2026-12-01, and the second close is listed as rejected

### Requirement: The agent decides how long a closed item stays

A close or withdraw MAY carry `keep_until` (a date), `checkpoint` (a label), or both. With neither, the item SHALL stay seven days after its close; with both, it SHALL leave at whichever comes first. A checkpoint SHALL count as reached only through a declaration of that label for the item's group recorded after the close. No ceiling SHALL limit `keep_until`.

#### Scenario: Default retention
- **WHEN** an item closed without `keep_until` or `checkpoint` is folded seven days and one minute after its close
- **THEN** it is archived and off the board

#### Scenario: A checkpoint keeps an item
- **WHEN** an item was closed with `checkpoint` `release 3` thirty days ago and no declaration of `release 3` exists for its group
- **THEN** it is still on the board, showing the label

#### Scenario: Declaring a checkpoint reached
- **WHEN** an agent of the group declares `release 3` reached
- **THEN** every closed item of the group kept for `release 3` and closed before the declaration leaves the board at the next fold

#### Scenario: A far date
- **WHEN** an agent closes an item with `keep_until` three years ahead
- **THEN** the item is recorded with that date and stays on the board until then

### Requirement: Retention applies without any session running

An item past its retention SHALL leave the board at the next fold on any machine, from the records and the time of the fold, with no agent or session acting. Leaving the board SHALL be recorded by an archive record at the next board write of any device, naming the close whose retention passed, never by deleting a record. An archive naming a close that is not the winning close of its round at its place SHALL archive nothing. An archived item SHALL stay readable by its number.

#### Scenario: A date in the past with no session
- **WHEN** a closed item has `keep_until` yesterday and the board is read by the verb with no agent session running anywhere
- **THEN** the item is not on the board, `o2b brain pulse show <number>` shows it as archived, and no record was appended

#### Scenario: The archive record
- **WHEN** a device next writes to the board
- **THEN** that write appends one archive record for the item, and a second device doing the same later changes nothing visible

#### Scenario: An owner's answer and an archive from another device
- **WHEN** device A archives closed item `3` from its own fold, and the owner's answer to item `3` from device B, written offline, orders after the close
- **THEN** after sync item `3` is `answered` and on the board with the owner's answer, and an archive record that ordered before the answer archives nothing

#### Scenario: An archive record written for a close that no longer wins
- **WHEN** device A archives item `3` naming in `closes` the agent close whose retention passed on its device, and a later close of the same round, written without that archive, wins the round with its retention still ahead
- **THEN** after sync item `3` is on the board in the state of the later close, the archive record is rejected and listed, and the next write owes an archive naming the later close once its retention passes

### Requirement: An open item never closes by itself

An open or answered item SHALL never change state without a record. When the agent that raised it has written no board record in the item's group for three days, the item SHALL be marked stale on every surface that lists it.

#### Scenario: A silent author
- **WHEN** an item is open and its author wrote its last board record four days ago
- **THEN** the item is still `open` and is listed with the stale mark

### Requirement: Every change answers one outcome

Each change SHALL answer `recorded` (its records were written), `updated` (a keyed raise changed an existing item) or `already_recorded` (it would not alter the board, and nothing was written for it). Work lines equal to the group's current ones SHALL answer `already_recorded`.

#### Scenario: A retried call
- **WHEN** a write that raised an item and closed another is sent again unchanged
- **THEN** the second call writes no record and answers `already_recorded` for both changes with the same numbers

### Requirement: A repeated raise names the same item

A raise without a `key` whose summary equals that of an open or answered item of the group SHALL answer `already_recorded` with that item's number, its other fields not applied. A raise with a `key` naming an open or answered item of the group restates it (absent `details`, `deadline`, `meanwhile` meaning none): no change gives `already_recorded`, otherwise one edit of the changed fields gives `updated`. A key naming no such item SHALL raise a new item.

#### Scenario: A retried keyed raise
- **WHEN** an agent sends the raise `{ "key": "deploy-approval", "kind": "approval", "summary": "s", "waiting": "blocked" }` twice
- **THEN** one item exists, the first result is `recorded`, the second is `already_recorded`, and the second call wrote no record

#### Scenario: A key updates the same item
- **WHEN** an agent raises with key `deploy-approval` twice with different summaries while the first item is open
- **THEN** one item exists, it shows the second summary, and the second result is `updated`

#### Scenario: A key after the item was closed
- **WHEN** the item with key `deploy-approval` is `done` and the agent raises with that key again
- **THEN** a new item with a new number is raised

### Requirement: A repeated edit or reopen writes nothing

An edit whose every given field already holds the given value in the item's stored registers (a value the fold's shown repair hid is not held) SHALL answer `already_recorded` in any state of the item; any other edit needs the item's current round open or answered, else reason `closed`. A reopen of an open or answered item whose current round was started by a reopen with the same reason SHALL answer `already_recorded`.

#### Scenario: A retried edit and close
- **WHEN** the call `[{ "action": "edit", "number": "5", "summary": "s2" }, { "action": "close", "number": "5" }]` succeeded and is sent again
- **THEN** both changes answer `already_recorded` and no record is written

#### Scenario: A retried reopen
- **WHEN** an agent reopened item `9` with reason `a second case` and sends the same reopen again
- **THEN** the second answers `already_recorded` and writes no record

### Requirement: A repeated close writes nothing

A close or withdraw of a round already closed in the same state (`done` for close, `withdrawn` for withdraw) SHALL answer `already_recorded`, keeping the first close's retention and answer. A round closed in the other state SHALL refuse an agent with reason `closed`, while the owner's close is `recorded` and wins the round by authority, or by clock over an earlier owner close.

#### Scenario: A close of a withdrawn item
- **WHEN** an agent closes item `8`, whose current round an agent withdrew
- **THEN** the call is refused with reason `closed`

#### Scenario: The owner closes an item an agent withdrew
- **WHEN** the owner runs `o2b brain pulse done 8` on that item
- **THEN** item `8` is `done` with human authority

### Requirement: A checkpoint declared again writes nothing

A checkpoint SHALL answer `already_recorded` when no closed, unarchived item of the group kept for that label was closed after the newest declaration of the label in the group, and `recorded` otherwise.

#### Scenario: A checkpoint with nothing to archive
- **WHEN** an agent declares `release 3` reached, and declares it again with no item closed for `release 3` since
- **THEN** the first answers `recorded` and the second `already_recorded`, writing no record

### Requirement: One write operation takes a batch

`brain_pulse` with `op` `write` SHALL take, in one call, the caller's group's work lines (`lines`), up to 20 item changes (`changes`: `raise`, `edit`, `close`, `withdraw`, `reopen`, `checkpoint`), or both. Any refusal SHALL refuse the whole call, list every refusal with its index and reason, and write nothing. No read is needed before a write.

#### Scenario: Raise, edit and close in single calls
- **WHEN** an agent raises an item in one call, changes only its deadline in a second call naming its number, and closes it in a third, without any read
- **THEN** each call succeeds, and the item holds its original summary, the new deadline and state `done`

#### Scenario: One bad change refuses the batch
- **WHEN** a write carries a valid raise and a close of an unknown number
- **THEN** the call is refused with one refusal (index 1, reason `unknown-number`) and the raise is not recorded

### Requirement: The shape of the arguments is checked first

Before it reads anything, the handler SHALL fail as invalid parameters: an unknown property at any level; a value of the wrong JSON type; an `op`, `scope` or `action` outside its list; more than 20 changes or numbers; more than three `recent` or `next` lines; a property a change's action does not take; a read property on a write or the reverse; a write with neither `lines` nor a change.

#### Scenario: Too many changes
- **WHEN** a write carries 21 changes
- **THEN** the call fails as invalid parameters

#### Scenario: A property the action does not take
- **WHEN** a write carries a `close` with a `summary`
- **THEN** the call fails as invalid parameters

### Requirement: Refusals come in a fixed order

A call of the right shape SHALL be refused as a whole, in this order, for `child-session`, `not-on-store`, `no-group`, `busy` and `incomplete-read`. Its changes SHALL then be checked in index order, each against the board as the earlier accepted changes of the call leave it, and within a change in this order: its values (`invalid`), its number (`unknown-number`), its group (`other-project`), its state (`closed`, `not-closed`). Every refusal is collected.

#### Scenario: A child session on a machine without a store
- **WHEN** a child session writes on a machine without a store
- **THEN** the call is refused with reason `child-session`

#### Scenario: A shard of the board that cannot be read
- **WHEN** a shard of the `pulse` stream of `shared` cannot be read whole and an agent writes, then reads
- **THEN** the write is refused with reason `incomplete-read` naming the shard and writes no record, and the read answers what could be read with `incomplete` naming the shard

#### Scenario: A later change sees an earlier one
- **WHEN** item `9` is `done` and one write carries a reopen of `9` with a reason and then an edit of its deadline
- **THEN** both changes are `recorded`, and item `9` is `open` in round 2 with the new deadline

#### Scenario: One key twice in a batch
- **WHEN** one write carries two raises with key `k` and different summaries
- **THEN** one item is raised, the first result is `recorded` and the second is `updated` with the same number

### Requirement: A write answers with the group's compact board

A successful write SHALL answer `status` `ok`, the board language, the group, `lines` (`recorded`, `already_recorded`, or `null` without `lines`), one result per change (`index`, `action`, `number` as shown or `null` for `checkpoint`, `outcome`, and for a change of an item the board holds the item's `kind` and `state` after the change), the group's work lines, its open and answered items in compact form (summaries cut to 120 characters; at most 15, with a count of the rest), the replies not yet picked up (owner answers cut to 400 characters) and the open items per agent.

#### Scenario: Replies reach the agent in the next response
- **WHEN** the owner answered item `5` through the verb and the agent of its project then writes anything
- **THEN** the response lists item `5` under `replies` with the owner's text

#### Scenario: Many items
- **WHEN** the group holds 22 open items
- **THEN** the response lists 15 of them in board order and says 7 more are open

#### Scenario: A checkpoint result
- **WHEN** a write declares checkpoint `release 3` reached
- **THEN** its result has `action` `checkpoint` and `number` `null`

### Requirement: The read operation shows the board

`brain_pulse` with `op` `read` SHALL answer the caller's group by default (every group when it has none), every group with `scope` `all`, and with `numbers` (1 to 20 plain or displaced numbers, not with `scope`) the full items they name, archived and displaced ones included, with answers by round and former numbers. A number naming nothing is listed under `unknown`; a number of the wrong form refuses the read `invalid` naming `numbers`.

#### Scenario: Read by number
- **WHEN** an agent reads `numbers` `["12", "40"]` and only `12` exists
- **THEN** the answer holds item `12` with its details, state, round, answers and retention, and `unknown` `["40"]`

#### Scenario: Read every group
- **WHEN** an agent reads with `scope` `all`
- **THEN** the answer lists every group, each with its work lines and items in board order

### Requirement: No cap refuses an item

No count of open items SHALL refuse a raise. Every listing of a group SHALL show how many open or answered items each agent holds.

#### Scenario: Thirty open items
- **WHEN** a group already holds 30 open items of one agent and that agent raises another
- **THEN** the item is recorded, and the listing shows the agent's count as 31

### Requirement: The tool is on the always-loaded writer server

`brain_pulse` SHALL be registered as a write tool on the full server and on the writer server, and listed by the writer, catalog, recall and minimal tool profiles.

#### Scenario: The writer server lists it
- **WHEN** a client lists the tools of `o2b mcp --scope writer`
- **THEN** the list holds six tools, `brain_pulse` among them

### Requirement: Every server scope teaches the reply rule

The instructions of every server scope that registers `brain_pulse` (the full body, which the recall and minimal profiles render too, the writer body and the catalog body) SHALL name it with the reply rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of `o2b brain pulse` from a shell. A runtime window that withholds the tool SHALL drop that text and name the tool in the withheld block.

#### Scenario: Every scope teaches the reply rule
- **WHEN** a client reads the instructions of the full, writer or catalog scope, or of the recall or minimal profile
- **THEN** they say that a line starting with `=` and a number in the owner's message is a reply to that item, to be read with `brain_pulse`, that a child session or a subagent never writes the board, and that no agent runs `o2b brain pulse answer`, `done`, `withdraw`, `reopen` or `checkpoint` from a shell

### Requirement: The owner works the board from a terminal

`o2b brain pulse` SHALL list every group; `show <number>` SHALL print one item in full; `answer <number> <text>` (or `--text-file <path>`), `done <number>`, `withdraw <number>` and `reopen <number> --reason <text>` SHALL write with human authority, `done` and `withdraw` taking `--note`, `--keep-until` and `--checkpoint`. Every `<number>` SHALL take a plain or a displaced number, and every subcommand `--json`. A refusal SHALL exit 1 with its reason; a usage error exits 2.

#### Scenario: The owner closes an item of any project
- **WHEN** the owner runs `o2b brain pulse done 12` in a directory outside project `alpha`, where item `12` belongs
- **THEN** item `12` is `done` with human authority

#### Scenario: JSON listing
- **WHEN** the owner runs `o2b brain pulse --json`
- **THEN** standard output is one JSON document with the same group and item fields as the tool's read with `scope` `all`

#### Scenario: Reopen without a reason
- **WHEN** the owner runs `o2b brain pulse reopen 12` with no `--reason`
- **THEN** the command exits 2 and names the missing flag

### Requirement: The verb's writes are the owner's

Every writing subcommand of `o2b brain pulse` SHALL write with human authority, except in a child session, where it is refused `child-session`; the process cannot tell the owner's terminal from an agent's shell, so no run is given agent authority. An agent's shell run of one SHALL be denied by the pre-tool hook where that hook sees the shell call (`pulse-session`), and SHALL be a rule in the instructions everywhere.

#### Scenario: The owner's terminal
- **WHEN** the owner runs `o2b brain pulse withdraw 12` in a terminal where `OPEN_SECOND_BRAIN_SESSION_ROLE` is not `child`
- **THEN** item `12` is `withdrawn` with human authority

### Requirement: The owner declares a checkpoint for a group

`o2b brain pulse checkpoint <label> --project <key>` SHALL declare the label reached for the group of that key with human authority, and SHALL refuse with reason `invalid` naming `--project` when the board has no group of that key.

#### Scenario: A checkpoint for a group the board does not hold
- **WHEN** the owner runs `o2b brain pulse checkpoint "release 3" --project nosuch`
- **THEN** the command exits 1 with reason `invalid` naming `--project`, and no record is written

### Requirement: A child session may read and may not write

A process whose environment sets `OPEN_SECOND_BRAIN_SESSION_ROLE` to `child` SHALL get every write of `brain_pulse` and of the writing subcommands of `o2b brain pulse` refused with reason `child-session`, writing no record, with a message that says to put the question into its report. Reads SHALL work.

#### Scenario: A child session writes
- **WHEN** a server started with `OPEN_SECOND_BRAIN_SESSION_ROLE=child` receives a write
- **THEN** the answer has reason `child-session`, the message says to put the question for the owner into the report to the session that started it, and no record is written

#### Scenario: A child session reads
- **WHEN** the same server receives a read
- **THEN** it answers the board

#### Scenario: Any other value
- **WHEN** the variable is empty or holds another value
- **THEN** writes are accepted as for any main session

### Requirement: A caller below local reach works like a local caller

A caller below local reach (a remote MCP transport) SHALL read every group and every number, as every board record is in `shared`, and SHALL write to the group of the server's working directory under the same rules as a local caller. Its records SHALL carry the agent of the token its transport resolved, else the server's agent, and no session.

#### Scenario: A remote read
- **WHEN** a remote client reads with `scope` `all`
- **THEN** the answer lists every group, as for a local caller

#### Scenario: A remote write
- **WHEN** a remote client whose token names agent `remote-agent` raises an item through a server started in project `alpha`
- **THEN** the item's group is `alpha`, its agent is `remote-agent`, and its records carry no session

### Requirement: The board has a language

The shared setting `pulse.language` SHALL hold a language tag for the board's text; when it is not set, the board language SHALL be that of `view.language`, else `en`. Every tool response, the session start block and the page SHALL name the board language. Only the shape of the text is checked, never its language or wording.

#### Scenario: Fallback to the view language
- **WHEN** `pulse.language` is not set and `view.language` holds a tag other than `en`
- **THEN** every response names that tag as the board language

#### Scenario: Invalid language
- **WHEN** the owner sets `pulse.language` to `not a tag`
- **THEN** the setting is refused as an invalid value
