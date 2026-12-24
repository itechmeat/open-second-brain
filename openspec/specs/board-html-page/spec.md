# board-html-page Specification

## Purpose

The static HTML board: a self-contained, read-only file with the columns side by side, rendered from the same projection as the text board, kept in device-local state that is never synced so that it holds this device's whole board, written at local reach only on a machine that holds the private partition, removed with the private partition, safe against card text and loading nothing.

## Requirements

### Requirement: The HTML page is rendered from the same projection as the text board

The HTML page SHALL be one self-contained file showing the five columns side by side, rendered from the same projection answer the text board and the JSON of the same request come from, read once per request. It SHALL carry every item of that answer, so its identities in each column equal those of the JSON. It SHALL be read-only and SHALL need no server and no program running.

#### Scenario: HTML and JSON agree

- **WHEN** the board is shown with the HTML surface on a store with sixty items in one column, and `o2b brain board --json` is run on the unchanged store
- **THEN** the identities in each column of the HTML file equal those of the JSON, and the text of the same answer lists twenty of them with the count of the rest

#### Scenario: No server

- **WHEN** the HTML page is open and every Open Second Brain process has exited
- **THEN** the page still shows the whole board it was rendered with

### Requirement: The HTML page is device-local

The HTML file and its open stamp SHALL be written atomically under the store's device-local state directory of the machine that renders it, which is never synced, with mode 0600 where the system supports it, only at local reach on a machine that holds the private partition, holding this device's whole board; the view's rule for private content SHALL not apply to it. Its path SHALL be listed among the paths Open Second Brain owns outside the vault and never lie in the vault or view folder.

#### Scenario: Where the file is

- **WHEN** the HTML page is rendered on a machine whose vault is synced
- **THEN** the file is in that machine's state directory for the store, readable by the user only, and no file of it appears in the vault or in any partition of the store

#### Scenario: A machine without the private partition

- **WHEN** the board is opened as an HTML page on a machine that holds only the shared partition
- **THEN** the answer is the fixed line of a machine without a board, and no page or stamp is written

#### Scenario: A state directory inside the vault

- **WHEN** the state directory is configured, or linked, to a folder inside the vault
- **THEN** no HTML file is written, and the answer holds the text and says why

### Requirement: The HTML page leaves with the private partition

Leaving the private partition on a machine SHALL remove the HTML page and its open stamp before the partition is let go; when they cannot be removed, the leave SHALL be refused with the partition still held. When the page's lock stays busy past the leave's wait, the leave SHALL leave the page, finish clearing the partition, and warn `board-page-not-removed`; the next board command, view pass or dream gate SHALL then remove the page.

#### Scenario: Leaving after a private board

- **WHEN** the HTML page was rendered with cards and the user leaves the private partition
- **THEN** the old file is gone before the leave reports success, and opening its path shows nothing

### Requirement: Every publisher computes the page inside the lock

Every writer of the HTML page (an open, a rewrite after a show or a write, the rewrite after a dream pass) SHALL go through one publisher, the only code that writes the page; it and the leave of the private partition SHALL take one lock. The publisher SHALL take it once, before it computes anything, read again under it which partitions the machine holds, and publish nothing computed before the lock, nor anything when the private partition is not held.

#### Scenario: A rewrite in flight during the leave

- **WHEN** a rewrite of the page is waiting for the lock while the user leaves the private partition
- **THEN** the rewrite computes nothing until the leave has finished, and after both have finished the page's path holds no file

#### Scenario: An open after the leave

- **GIVEN** a page rendered with cards of a project
- **WHEN** the leave removes the page and clears the held marker, and an open of the page then runs
- **THEN** the open answers with the fixed line of a machine without a board, computes no projection, and the page's path holds no file

#### Scenario: A leave that cannot remove the page

- **WHEN** the page cannot be removed during the leave
- **THEN** the leave is refused, the partition is still held, and no rewrite publishes until the lock is released

#### Scenario: A leave whose page lock stays busy

- **WHEN** the page's lock stays busy for the whole wait of the leave
- **THEN** the leave lets the partition go, keeps the page, and warns `board-page-not-removed`, and the next board command on this machine removes the page before it reads anything

### Requirement: The publisher publishes only what the machine still holds

The publisher SHALL keep the lock fresh, read the held partitions before it computes and right before it puts the page in place, and publish only when both reads agree; any other failed read SHALL publish nothing. It SHALL stage the page in a directory of its own, made before its first read and never again, which the leave SHALL remove before the page. When the lock stays busy past its wait, a request SHALL get its text computed without the lock, and nothing SHALL be published or opened.

#### Scenario: A publisher that stalls while the leave runs

- **WHEN** a publisher stalls after computing the page for longer than the lock's stale time, the leave of the private partition takes the lock over and finishes, and the publisher then resumes
- **THEN** its second read of the held partitions differs from its first, it writes neither the page nor its stamp, and the page's path holds no file

#### Scenario: A reader at the rename barrier

- **GIVEN** a publisher that computed and staged a page with cards, paused right before its rename, whose lock the leave of the private partition took over after the stale time
- **WHEN** the leave finishes, a reader opens the page's path, the publisher resumes, and the reader opens the path again
- **THEN** the reader finds no file both times, the publisher's rename fails because its staged file is gone, and neither the page nor its stamp is written

#### Scenario: A read of the held partitions that fails

- **WHEN** the publisher's read of the held partitions fails with an error that names no lost partition
- **THEN** nothing is published and the answer is the busy answer with the board as text

#### Scenario: A busy lock

- **WHEN** the board is opened as an HTML page while another process holds the lock past the wait
- **THEN** the answer holds the board as text and says the page was busy, and no page is written and nothing is opened

### Requirement: One projection per publication

The publisher SHALL compute one projection of this device's board per publication, at local reach, inside the lock; the open-or-refresh decision, the page and an open's text SHALL come from it.

#### Scenario: One projection for an open

- **WHEN** the board is opened as an HTML page
- **THEN** one projection is computed for the request, inside the lock, and the text of the answer, the open-or-refresh decision and the page all come from it

### Requirement: A lost private partition removes the page without the store

When the private partition's store marker is gone before the leave has run, the page and its stamp SHALL be removed and nothing published: by the publisher, and, since no store can be opened then, first by every board command, by the automatic view pass at session start and after a dream pass, by the dream owner gate before it inspects the store, and by the leave, none of which opens the store for it.

#### Scenario: The private partition lost before the leave

- **WHEN** the private partition's store marker was removed by hand, the leave has not run, and a show on this machine would rewrite the page
- **THEN** the publisher removes the page and its stamp and writes nothing

#### Scenario: The private partition lost and no store can be opened

- **WHEN** the HTML page holds cards, the private partition's store marker was removed by hand, the leave has not run, and the user then runs a board command, or a session starts, or a dream pass runs, on this machine
- **THEN** the page and its stamp are removed before the store is opened, although the store can no longer be opened and the command reports why

#### Scenario: A live dream pass on a store-only machine

- **WHEN** the HTML page holds cards on a store-only or vault-less machine, the private partition's store marker was removed by hand, the leave has not run, and a live dream pass starts
- **THEN** the dream owner gate removes the page and its stamp before it inspects the store, and the pass then stops with the store's refusal

### Requirement: The purge of the page takes the index of transcript paths along

The purge that removes the page of a lost private partition SHALL also remove the board's device-local index of transcript paths a hook was handed (`board/session-paths.json`), whether or not a page was ever written, under the index's lock, tried once: while a writer holds that lock the purge SHALL leave the index in place, answer for the page as before, and remove the index on a later pass.

#### Scenario: The index goes with the page

- **GIVEN** a store that never had a page and whose device state holds `board/session-paths.json`, and no writer holds the index's lock
- **WHEN** the private partition's store marker is removed by hand and the purge runs
- **THEN** the index is removed and the purge returns `false`, as no page was there

#### Scenario: A writer holds the index's lock at the purge

- **GIVEN** the HTML page holds cards and a writer holds the lock of `board/session-paths.json`
- **WHEN** the private partition's store marker is removed by hand and the purge runs
- **THEN** the page and its stamp are removed and the purge returns `true`, the index stays, and a later pass, once the lock is free, removes it

### Requirement: The HTML page shows the whole local board

Because it stays on the machine, the HTML page SHALL show everything the local CLI shows of this device's board, with a project selector (all, each project, no project) that works with scripts disabled and keeps its choice when the page reloads itself; "all" is the common board.

#### Scenario: A user whose cards have no project

- **WHEN** every card has no project, and the HTML page is rendered
- **THEN** the page shows every card in its column, and selecting "no project" shows them alone

#### Scenario: Several projects with scripts disabled

- **WHEN** the page holds two projects and cards without a project and is viewed with scripts disabled
- **THEN** selecting each project, "no project" and all shows exactly that choice's items

#### Scenario: The choice survives a reload

- **WHEN** the user selects one project and the page reloads itself
- **THEN** the page still shows that project's items only

### Requirement: The project selector names a project by its identity

Each choice of the project selector SHALL be named by a token derived from the project's identity, with one token reserved for no project, never by its position or its text, so a choice survives a rewrite that changed the list of projects.

#### Scenario: A new project appears before the selected one

- **WHEN** the user selects project B, and a rewrite adds a project that sorts before B, and the page reloads itself
- **THEN** the page still shows project B's items only

### Requirement: Card text cannot execute or break the page

Every text written into the HTML page (titles, conditions, project labels, topic names, health messages) SHALL be escaped for HTML text content, and no attribute, URL, style or element SHALL be built from it. The page's only script SHALL be the renderer's fixed reload script, and its content security policy SHALL allow that script by its hash alone and refuse every other script, connections, frames, forms, a base address and every resource from outside the file.

#### Scenario: The page's one script

- **WHEN** a card is titled `</script><script>alert(1)` and the page is rendered
- **THEN** the page holds exactly one script, whose text is the renderer's fixed reload script with no value of the board, a setting or the request written into it, the policy names that script's hash as its only script source, and the title appears only as text

#### Scenario: A hostile title

- **WHEN** a card is titled `</li><script>alert(1)</script><img src=x onerror=alert(1)>` and the page is rendered
- **THEN** the page shows that text literally inside its card, and no script runs and no image is requested

#### Scenario: A title that looks like a link

- **WHEN** a card is titled `[open](javascript:alert(1))`
- **THEN** the page shows the text and holds no link built from it

#### Scenario: A hostile condition and project name

- **WHEN** a Waiting card's condition and its project name each hold `<b onclick=x>`
- **THEN** both appear as text and no attribute of the page holds them

### Requirement: The HTML page loads nothing

The HTML page SHALL reference no resource at all, of any origin or relative path: no script, style, font, image or link to fetch; its only links SHALL be links to places inside the file itself. It SHALL render completely with no network and no other file.

#### Scenario: Offline

- **WHEN** the machine has no network and the HTML page is opened
- **THEN** the page renders completely

#### Scenario: No address in the file

- **WHEN** the rendered file is searched for `src` attributes, `href` attributes, `url(` in its style, and `http:`, `https:` and `//` addresses
- **THEN** no `src` is found, every `href` names a place inside the file, and no address is found outside escaped card text

### Requirement: An open HTML page keeps itself current

The HTML page SHALL reload itself from its file at a fixed interval by its one script, keeping the selected project, and with scripts switched off by the browser's own refresh at a longer interval, and SHALL show the time it was rendered and what rewrites it. While the file exists, every board shown or changed through this machine's CLI or local tool and the end of a dream pass on this machine SHALL rewrite it, with the board it last showed; a session start SHALL NOT rewrite it.

#### Scenario: Scripts switched off

- **WHEN** the HTML page is open in a browser with scripts switched off
- **THEN** the browser's own refresh reloads it after a longer interval than the script's, and the project selector still works

#### Scenario: A move while the page is open

- **WHEN** the HTML page is open and the user moves a card from chat on the same machine
- **THEN** the file is rewritten and the open page shows the move after its next reload, with no new tab

#### Scenario: A change by the dream pass

- **WHEN** the dream pass on the machine that holds the HTML page expires an Inbox card
- **THEN** at the end of that pass the HTML file is rewritten and no longer shows the card in Inbox

#### Scenario: A sync between rewrites

- **WHEN** new pledge, obligation or topic records arrive by sync and no dream pass, show or open happens on this machine
- **THEN** the HTML file is unchanged and shows its render time and what rewrites it

#### Scenario: A session start

- **WHEN** a session starts on the machine that holds the HTML page after a card was added
- **THEN** the HTML file is unchanged, and the session start computes no board for it

### Requirement: Remote callers never get the HTML page

A caller below local reach SHALL be refused before anything is read (board-views: Every board entry point refuses below local reach), and so SHALL never cause the HTML page to be rendered, rewritten or opened by its request, and SHALL never receive its path. The dream pass that a server's first call of the day starts is the machine's own pass, not the caller's request; its view pass MAY rewrite the page at local reach.

#### Scenario: A remote show and a remote move

- **WHEN** an HTML file exists and a caller below local reach shows the board and moves a card, on a day whose dream pass has already run
- **THEN** both answers are the fixed refusal, the file's bytes and modification time are unchanged, and the answers name no local path
