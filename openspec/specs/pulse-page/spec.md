# pulse-page Specification

## Purpose

The compact documents of the pulse board: a device-local JSON snapshot of the folded board on every machine, and one read-only Markdown page in the human view that the view writer machine keeps current and that is never read back as data.

## Requirements

### Requirement: Every machine keeps a snapshot of the board

Every machine on the brain store SHALL keep one JSON snapshot of the folded board in its device-local state directory, outside the vault and the store, never synced. It SHALL carry a schema version, the store id, the device, the time it was built, the board language, the time of the newest change it reflects, and every group with its work lines and its items on the board.

#### Scenario: Snapshot after a raise
- **WHEN** an agent raises an item on a machine on the store
- **THEN** the snapshot file exists in the device-local state directory, has `schema` 1, and lists the item with its number, kind, state, waiting and summary under its group

#### Scenario: Nothing in the vault or the store
- **WHEN** the snapshot is written
- **THEN** no file is created in the vault and none under the store root

### Requirement: The snapshot is replaced atomically after every local change

After every board write on a machine the snapshot SHALL be rebuilt from the fold and replaced atomically, so a reader never sees a partly written file. A failure to write the snapshot SHALL NOT fail the board write; it SHALL be noted in the device-local hook audit and retried at the next board entry point. No change command and no page write SHALL follow a rebuild whose snapshot was not written; the changes are taken against the snapshot on disk, so the next written rebuild reports them once.

#### Scenario: A reader during a write
- **WHEN** a process reads the snapshot while another process replaces it
- **THEN** the reader parses a whole snapshot, the old one or the new one

#### Scenario: Snapshot write fails
- **WHEN** the snapshot file cannot be replaced during a board write that raises item `14` on a machine with a change command, and a later entry point can write it
- **THEN** the write's records are kept and the call answers `ok`; the command does not run for the failed rebuild; the later entry point writes the snapshot, and the command then runs once with item `14` as a change

### Requirement: A change that arrives by sync is noticed without a daemon

Every board entry point (each `brain_pulse` call, each `o2b brain pulse` run, the session start and prompt hooks, `brain_context`, the view writer's render pass) SHALL first check cheaply whether any `pulse` shard of `shared` changed since the snapshot was built or its next time-driven change has come, and only then fold and rebuild it. A rebuild SHALL append no record and report to its caller whether it rebuilt.

#### Scenario: A shard arrives by sync
- **WHEN** a shard of another device's `pulse` stream arrives and then a prompt is submitted in any session on this machine
- **THEN** the snapshot is rebuilt and lists the other device's items, and no record is appended

#### Scenario: Nothing changed
- **WHEN** a board entry point runs, no `pulse` shard changed since the snapshot was built, each was settled at the build, and no retention or stale time has passed
- **THEN** the refresh reports that it rebuilt nothing, and the snapshot file keeps its bytes and its modification time

#### Scenario: Time passes a retention date
- **WHEN** a closed item's retention ends and nothing else changes, and the verb is then run
- **THEN** the snapshot is rebuilt without that item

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

On the machine that holds the view writer role, with a view folder configured, the board SHALL be rendered as `pulse.md` at the root of the view folder after every written snapshot rebuild that changed the board, and in every render pass of the human view, which rewrites the page when its bytes differ from the render. The role SHALL be read from the `settings` stream of `shared` only. No other machine SHALL write the page. With no view folder, no page SHALL be written.

#### Scenario: A change on the view writer
- **WHEN** an agent on the view writer machine raises an item
- **THEN** `pulse.md` in the view folder lists it before the call returns

#### Scenario: A change on another machine
- **WHEN** an item raised on another machine arrives by sync and the view writer machine next runs any board entry point
- **THEN** `pulse.md` lists it

#### Scenario: A machine that is not the view writer
- **WHEN** an agent raises an item on a machine that is not the view writer
- **THEN** that machine writes no `pulse.md`

### Requirement: The page follows the snapshot on disk

Each page write SHALL render the snapshot on disk at that moment, under the device-local page lock, so no writer puts an older board back over a newer page. A board write outside a render pass SHALL write the page only into a view folder that already exists and never create one.

#### Scenario: A board write before the first render into the default folder
- **WHEN** no view folder is configured, so the view goes to the vault's default folder, only its folder of an earlier release exists, and an agent raises an item
- **THEN** no folder is created, and the next render pass moves the earlier folder and writes the page into the new one

#### Scenario: A render pass holding an older snapshot
- **WHEN** a render pass took the snapshot, a board write in another process then wrote a newer snapshot and its page, and the render pass reaches the page
- **THEN** the page shows the newer board

### Requirement: The page shows every group

The page SHALL list every group of the board, a linked project or not, each with its work lines and its items in board order, with number, kind, state, waiting, deadline, stale mark, summary and details, and SHALL name the board language and the time of the board's last change.

#### Scenario: A group of an unlinked repository
- **WHEN** the board holds a group of a linked project and a group of a repository linked to no vault
- **THEN** the page shows both groups

#### Scenario: A rebuild with no visible change
- **WHEN** another device's shard that changes nothing on the board arrives, the snapshot is rebuilt, and the next render pass runs
- **THEN** the page keeps its bytes

### Requirement: Agent text on the page is literal

Every text an agent wrote (a summary, a work line, the details) and the group's name SHALL be written on the page as literal text, as the task board's pages write card text, so no image, link, HTML tag, comment or heading forms from a record.

#### Scenario: A record that never passed the write check
- **WHEN** a record that arrived by sync holds a summary `Pick ![](https://example.com/p.png)` and details `<img src="https://example.com/q.png">`
- **THEN** the page shows both texts with every image opener and tag behind a backslash, so opening the page loads nothing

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
