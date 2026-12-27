# session-resume Specification Delta

## Purpose

What a session is told at its start about where the project stands, from which records, and within which time.

## ADDED Requirements

### Requirement: A session start says where the project stands

A session that starts or is cleared in a folder that belongs to a project SHALL receive one block of untrusted text that names the project and holds, each only when known, the newest record of earlier work of that project, one of the present branch before one of another, and the newest commit subjects of the checkout. The block SHALL be at most 1200 characters with its fence. It SHALL be delivered by a hook of its own, and SHALL take no character from any text another hook delivers.

#### Scenario: A project with commits and a handoff
- **WHEN** a session starts in a checkout with 30 commits whose project has one handoff
- **THEN** the block holds the subjects of the five newest commits and the request and next steps of that handoff

#### Scenario: A folder that belongs to no project
- **WHEN** a session starts in the same brain from a folder outside every repository and project link
- **THEN** no block is delivered and no error is reported

#### Scenario: A project without git history
- **WHEN** a session starts in a linked folder that is no repository and whose project has no handoff, digest or session events
- **THEN** no block is delivered and no error is reported

#### Scenario: Another project's history
- **WHEN** two projects of one brain each have commits and a handoff, and a session starts in the first
- **THEN** no commit subject, request or next step of the second appears

#### Scenario: Two projects linked to folders of one repository
- **WHEN** two folders of one repository are linked as projects, each has commits, and a session starts in the first
- **THEN** only commits that touch the folder of the first appear

#### Scenario: Text that is too long
- **WHEN** the subjects, the request and the next steps are longer than the block may be
- **THEN** the block is cut at whole lines and is at most 1200 characters

#### Scenario: Compaction and resumption
- **WHEN** the start event is a compaction or the resumption of a session
- **THEN** no block is delivered

### Requirement: The last session that left no handoff or digest

When the newest session of the project on this device left neither a handoff nor a digest, the block SHALL hold a read-only snapshot of its newest log events instead: at most five, each one line of at most 160 characters with its time. The snapshot SHALL be rendered from the events as they were recorded, with no call of a model.

#### Scenario: A session killed in its work
- **WHEN** a session writes ten notes, ends without a recorded end, handoff or digest, and another session of the project starts an hour later
- **THEN** the block holds the five newest of those notes, says when the session was last seen and that no end is recorded

#### Scenario: A handoff covers the session
- **WHEN** the same session wrote a handoff before it was killed
- **THEN** the block holds the handoff and no snapshot

### Requirement: A snapshot holds the events of its session alone

The snapshot SHALL hold only events that name that session, and none from the private partition. A handoff or digest marked private SHALL replace the snapshot of its session as any other does, and the block SHALL say nothing of it.

#### Scenario: A private handoff covers the session
- **WHEN** the session left a handoff marked private and notes that are not
- **THEN** the block holds neither the handoff nor those notes

#### Scenario: Notes of two sessions
- **WHEN** two earlier sessions of the project wrote notes in turn
- **THEN** the snapshot holds only the notes of the newest one

### Requirement: A snapshot claims no more than is known

A session whose end was not recorded SHALL be shown only after 30 minutes without an event, and SHALL be described by its agent, by when it was last seen, and by the fact that no end was recorded and that it may still be running. Where the hook could not read enough to know whether the session left a handoff or a digest, the block SHALL hold no snapshot.

#### Scenario: A session that may still be working
- **WHEN** another session of the project wrote its last event five minutes ago and has no recorded end
- **THEN** the block holds no snapshot of it

#### Scenario: Records that were not read
- **WHEN** the part of the digests that was read begins after the session's first event
- **THEN** the block holds no snapshot

#### Scenario: A record from the future
- **WHEN** another device with a wrong clock wrote a handoff dated next year
- **THEN** the block does not show it

### Requirement: The block is bounded in time and fails silently

For the block the hook SHALL read only the newest part of the log and of the digests, and SHALL stop adding sections once its time is used up. A failure SHALL leave the start without the block and SHALL cost no report of a settled write, and the hook SHALL end with exit code 0 on any failure. The block SHALL be on by default and SHALL be turned off by `project_resume_enabled: "false"` or its environment variable. The hook SHALL deliver nothing to a child session or an automated run.

#### Scenario: Turned off
- **WHEN** `project_resume_enabled` is false and settled writes are not reported
- **THEN** the hook delivers nothing and loads no more than its switch needs

### Requirement: The block shows nothing marked private

Handoffs and digests marked private SHALL NOT be shown, and neither SHALL any other handoff or digest of a session that has a handoff marked private, a handoff that was removed, or one whose removal the hook could not have read.

#### Scenario: A private handoff
- **WHEN** the newest handoff of the project is marked private
- **THEN** none of its text is in the block

#### Scenario: A session goes on after its handoff was marked private
- **WHEN** the owner marks the handoff of a session private and the session leaves another one on the next day
- **THEN** the block holds neither of them, and no digest of that session, on a device without the private partition too

### Requirement: The block shows nothing that names a private page

The hook SHALL show no handoff, digest or event whose text names by link or path a page of the vault that is marked private when the session starts, and no decision whose page is private or missing then. On a vault without a store it SHALL also show no handoff, digest or event that a store would keep in its private partition. It SHALL NOT name a file of the vault as gone.

#### Scenario: A note that names a private page
- **WHEN** a note, a digest or a handoff names a page that is private when the session starts, marked before or after it was written, over a store or over a vault without one
- **THEN** none of its text is in the block

### Requirement: The block shows no secret

The hook SHALL show no sign-in code, no login link and no password, key or token the text names as such, whether it stands in a record, an event or a commit subject, and also when an invisible character parts it.

#### Scenario: A sign-in code in a note
- **WHEN** the newest session noted a sentence with a sign-in code and a login link, and a commit subject holds a password
- **THEN** the block holds the note and the subject without the code, the link's path and the password
