# project-pinned-notes Specification

## Purpose

Keeps the note of the current task with the project it belongs to and for as long as it is current, so that no session of another project carries it.

## Requirements

### Requirement: A pinned note belongs to a project

A machine on the brain store SHALL keep one pinned note per project, partition and origin of the project. The project SHALL be the one of the caller's working directory, never a value the caller passes. No hook, handshake or automatic recall SHALL put a note's text into a session of another project, a subagent or a child session.

#### Scenario: Two projects
- **WHEN** a session of `alpha` pins a note and a session of `beta` starts, gets a prompt and searches nothing
- **THEN** no text it receives holds anything of the note

#### Scenario: Two worktrees of one repository
- **WHEN** a note is pinned in one worktree and a session starts in another
- **THEN** the second session gets the note

### Requirement: Repositories of the same name do not share a note

A note SHALL carry the origin of its project: a hash of the remote's host in lower case, its port unless it is the protocol's default, and its path as written; or of the device and folder without a usable remote; or none when a link or a given name declares the project. A session SHALL read only the note with its own origin. An ambiguous remote SHALL neither deliver nor accept a note. The record SHALL hold no address.

#### Scenario: Two remotes with one last name
- **WHEN** a note is pinned in a repository whose remote ends in `api` and a session starts in another repository whose remote also ends in `api` at another host or owner
- **THEN** the second session does not get the note

#### Scenario: Two clones over different protocols
- **WHEN** one clone names its remote with `ssh` and one with `https`, with the same host and path, each with the default port or none
- **THEN** both read the same note

#### Scenario: Two ports, or two cases of the path
- **WHEN** two remotes differ only in a port that is no default, or only in the case of the path
- **THEN** neither repository gets the note of the other

#### Scenario: An ambiguous remote
- **WHEN** the port of the remote is no number
- **THEN** a session there gets no note, and a write is refused with its reason and writes nothing

### Requirement: A write without a project is refused with its reason

A write from a folder that belongs to no project SHALL be refused, write nothing and say why and what to do. It SHALL never be stored for all projects.

#### Scenario: A session in the home folder
- **WHEN** an agent pins a note from a folder outside every project
- **THEN** the call is refused, the message names the missing project, and no record is written

### Requirement: A pinned note has an end date

Every write SHALL store an absolute end date: 14 days after the write, or the number of days the caller gives, from 1 to 90. Every write of a session SHALL set it anew. A reader SHALL judge the date by its own clock when it reads; the fold SHALL not depend on the time.

#### Scenario: The end date passed
- **WHEN** a session starts after the end date
- **THEN** the note is not delivered, one line says that it ended and when, and a read by the tool still returns it

#### Scenario: Two machines with different clocks
- **WHEN** two machines read the same records on both sides of the end date
- **THEN** their folds are equal

#### Scenario: A number out of range
- **WHEN** a caller gives 0 or 91 days
- **THEN** the call is refused and names the range

### Requirement: An ended or cleared note hides no later one

The note in force SHALL be the best record by authority, then clock; once it has ended, the best of the records later than it, by the same rule. An older note, or one a later note replaced, SHALL not come back. A clear of any authority SHALL count as an ended note and keep out no later one. A note that ended or was cleared in one partition SHALL not hide a later one in force in the other. Every reader and the search SHALL judge this alike.

#### Scenario: The owner's note ends
- **WHEN** the owner pinned a note for 5 days, an agent pinned one for 14 days a day later, and a session starts after 6 days
- **THEN** it gets the agent's note, and a search finds that one and not the owner's

#### Scenario: An older note
- **WHEN** an agent pinned a note for 90 days, the owner replaced it for 5 days, and those have passed
- **THEN** no note is delivered, and one line says that the owner's ended

#### Scenario: A note after the owner's clear
- **WHEN** an agent pinned a note, the owner cleared it, and an agent pins another
- **THEN** sessions get the second one, the answer to its write reports nothing that keeps it out, and the first is neither delivered nor found

#### Scenario: A later note in the other partition
- **WHEN** the note in the private partition ended or was cleared, and the shared partition holds one note older and one later than it
- **THEN** a local session gets the later one and never the older

### Requirement: The owner's note holds in whichever partition it stands

Where a machine reads both partitions, authority SHALL go before the partition, and among records of one authority the private partition SHALL go before the clock. No line of an agent in one partition SHALL hide the owner's note in the other while that note has not ended.

#### Scenario: The owner's note stands in the shared partition alone
- **WHEN** an agent writes, appends or clears on a machine that holds the private partition, before or after the owner's note was pinned in the shared one, and that note has not ended
- **THEN** every session of the project gets the owner's note, on that machine too, and `o2b brain pinned-note show` prints it

### Requirement: A write that does not take effect says so

The answer to a write that a note of higher authority keeps from taking effect SHALL say so, until when, how that note is read, and how it is changed.

#### Scenario: A write under the owner's note
- **WHEN** an agent writes, appends or clears while the owner's note is in force, in the same partition or in the other
- **THEN** the answer says that it is kept and not in force, names the end date of the owner's note and the owner's command, and sessions still get the owner's note

### Requirement: A change builds on the text its writer can change

An append to a note that ended SHALL start from an empty text, and its answer SHALL say that the ended text was not carried along; a replace SHALL find nothing there. While a note of higher authority is in force, a change SHALL build on the caller's own waiting note, or on nothing when there is none, and never on that one. The text a change comes to SHALL be checked as a whole, as a written one is.

#### Scenario: An append after the end
- **WHEN** a note ended and an agent appends a line, alone or in a batch
- **THEN** the note holds that line alone, and the answer says that the ended text was not carried along

#### Scenario: Two appends under the owner's note
- **WHEN** the owner's note is in force and an agent appends twice
- **THEN** the agent's waiting note holds both lines and nothing of the owner's, and it is what follows once the owner's note has ended

#### Scenario: A secret put together by a change
- **WHEN** a replace or an append puts the value of a key after its name, which the note already holds
- **THEN** the stored text holds the value masked

### Requirement: A change keeps the private parts of the text it changes

A part marked private in the text a change builds on SHALL stay as it is; a replace SHALL reach into none, and SHALL take one out only when it names all of it. Such a part that several operations make together SHALL be checked like any other text. The rules that keep such a part from being lost or told SHALL look at the text that is changed, also when another note is in force.

#### Scenario: A private part in the note
- **WHEN** a note holds a part marked private and an agent on the machine that holds it appends a line or replaces words beside the part
- **THEN** the part is stored as it was, also where it holds the same words

#### Scenario: A private part in a waiting note
- **WHEN** the owner's note is in force and a caller below local reach writes, clears or replaces its waiting note, which holds a part marked private
- **THEN** the call is refused with one answer, whatever text it looked for, and nothing is written

### Requirement: A change that builds on the text needs the whole of it

While a record that may belong to the note cannot be read, an append and a replace SHALL be refused and nothing SHALL be written; the text and that judgement SHALL come from one read. The refusal SHALL ask to wait and try again, and name a write of the whole text only for a note meant to replace the old one. Such a write and a clear SHALL stay possible.

A read and that refusal SHALL say that a note of the owner in the part not read stays in force over an agent's.

#### Scenario: A newer text has not arrived
- **WHEN** an agent appends to a note while a file of the events of the store cannot be read
- **THEN** the call is refused, no record is written, and the note keeps its text once the file can be read

#### Scenario: The file can be read again a moment later
- **WHEN** the read under an append misses the newer text and its file can be read right after
- **THEN** the call is refused all the same, and the newer text is the note

#### Scenario: A write of the whole text
- **WHEN** an agent writes or clears the note in that state
- **THEN** the change is recorded, and a note of the owner in the part not read is in force once it can be read

### Requirement: A session is told that a newer note may exist

While a record that may belong to the note cannot be read, a read, a start text and `brain_context` SHALL say that a newer note may exist, also when none was found. In a start text the line SHALL take its place within the room of the note.

#### Scenario: A session starts in that state
- **WHEN** a session of the project starts, or calls `brain_context`, with an older note found or with none
- **THEN** its text says that a newer note may exist, before the older one, and a session outside every project gets no such line

### Requirement: A declared child session writes as an agent

A write of a declared child session SHALL have the authority of an agent on every way to the tool, the shell bridge included.

#### Scenario: A child pins from its shell
- **WHEN** a declared child runs `o2b tool-call brain_pinned_context` with a write
- **THEN** the record has the authority of an agent, and a note of the owner stays in force

### Requirement: The note is stored in its own record kinds

A write SHALL append `pinned-project-set` and a clear `pinned-project-clear`, both in the `events` stream with format version 1, with the note's text in the field `content`. No tool, hook or command that keeps a note SHALL write the kinds of the shared note; moving a machine to the store SHALL record the text of its file as before. The fingerprint of the shared note's fold SHALL stay as it is, and the new fold SHALL be a hash a digest may lack.

#### Scenario: A digest of an older machine
- **WHEN** a machine on 2.7.1 and one on this version compare state digests with the same cut
- **THEN** no divergence is reported for the pinned folds

#### Scenario: An older version reads the store
- **WHEN** 2.7.1 opens a store that holds the new kinds, with `recall-inject` switched on
- **THEN** it keeps the records, reports no error, and injects no text of a note

### Requirement: The note of an earlier version goes to no session

A shared note written before this version, or by an older machine, SHALL be delivered to no session. It SHALL stay readable. No start text, reminder or automatic recall SHALL name or count it. Nothing in this version SHALL clear it or give it to a project.

#### Scenario: After the update
- **WHEN** a main session starts on a store that holds a shared note
- **THEN** its text is the one it gets without that note

#### Scenario: Written again by an older machine
- **WHEN** a machine on 2.7.1 writes a shared note
- **THEN** it is readable, and delivered to no session here

### Requirement: The old note is shown whole and changed by nothing

`o2b brain pinned-note show` SHALL give the project's note, and with `--shared` the old note of each partition the machine holds, with partition, authority and date. It SHALL write nothing. The answer to a read with `brain_pinned_context` SHALL name that command while a shared note exists. The documentation SHALL say how 2.7.1 clears it.

#### Scenario: Both partitions hold a note
- **WHEN** `show --shared` is run on a machine whose shared and private partition each hold one
- **THEN** both are printed, each with its partition, and the store is unchanged

### Requirement: The command does not call an unread note missing

While the store or a file that may hold a note cannot be read, both forms of `o2b brain pinned-note show` SHALL say so and SHALL not say that there is no note. On a machine not on the store the first form SHALL give no note, whatever a store there holds.

#### Scenario: The store cannot be read
- **WHEN** `show`, with or without `--shared`, is run while a file of the store that may hold a note cannot be read
- **THEN** it says that a note may be missing, names `o2b brain doctor`, and with `--json` gives `incomplete: true` and no reason that says there is none

### Requirement: An explicit search names the project of a note

An explicit search over the brain SHALL find the notes of all projects, and each hit SHALL name its project. A replaced, cleared or ended note SHALL not be found. Automatic recall SHALL leave the kinds of the project notes and of the shared note out.

#### Scenario: A replaced note
- **WHEN** a note was replaced and a search asks for a word only the first one held
- **THEN** the first is not found

#### Scenario: An ended note without another write
- **WHEN** the end date passes and nothing is written or indexed again
- **THEN** the note is not found

#### Scenario: A kept answer
- **WHEN** a search asks for a word of a note that waits behind another, answers are kept (`search_cache_enabled`), and the other note ends
- **THEN** the same search finds the waiting note

#### Scenario: Automatic recall
- **WHEN** `recall-inject` is switched on and a prompt in `beta` holds the words of a note of `alpha`
- **THEN** nothing of the note is injected

### Requirement: The audit after a compaction uses the project's note

`o2b brain post-compact-audit` SHALL read and extend the note of the working folder's project and keep its end date and its authority. Outside a project, and on a machine not on the store, it SHALL have no anchor to check and write no note.

#### Scenario: A lost anchor in a project
- **WHEN** the audit finds that a line of the project's note was lost
- **THEN** the reminder is added to that note, its end date is unchanged, and the shared note is not written

### Requirement: A machine not on the store takes no new note

On a machine that is not on the brain store a write SHALL be refused, with the reason and the command that moves the machine. The text of `Brain/pinned.md` SHALL be delivered to no session and SHALL stay readable with `show --shared`. No command SHALL change the file.

#### Scenario: A write on such a machine
- **WHEN** an agent pins a note there
- **THEN** the call is refused, the file is unchanged, and the message names the command

#### Scenario: A session starts there
- **WHEN** a session starts while the file holds text
- **THEN** its text is the one it gets without that file
