# pulse-web Specification Delta

## RENAMED Requirements

- FROM: `### Requirement: The service answers its reads and one write`
- TO: `### Requirement: The service answers its reads and two writes`

## MODIFIED Requirements

### Requirement: The service answers its reads and two writes

The listener SHALL answer `GET` and `HEAD` on four routes: `/` (the packaged page), `/board.json` (the board JSON), `/events` (the event stream) and `/health` (one JSON document with `product`, `protocol` 2, `version`, `instance`, `store`, a fingerprint of the store id, and `proof`; no revision, no snapshot state and no board data), `GET` and `HEAD` on the files of the installable page (`/manifest.webmanifest`, `/icon-192.png`, `/icon-512.png`, `/icon-maskable-512.png` and `/apple-touch-icon.png`; "The page can be installed as an application"), and `POST` on two routes: `/order`, which replaces the order of the projects, and `/seen`, which marks one notice as seen. `POST` on any other route, and any method other than `GET` and `HEAD` there, SHALL be refused `405` with `Allow: GET, HEAD`; any method but `POST` on `/order` or `/seen` SHALL be refused `405` with `Allow: POST`; any other path SHALL be `404`. Nothing else SHALL be answered, configured or stopped through the page: no ask is answered or ended through it. With an access token set, every route SHALL also be served under the prefix `/<token>` and on the `Authorization` header `Bearer <token>`; a request with neither SHALL be `401`, except on `/health`, which needs no token so that a second start can prove the first with a token set.

#### Scenario: Only GET and HEAD on the reads (A20)
- **WHEN** a request with the method POST, PUT or DELETE reaches `/`, `/board.json`, `/events`, `/health`, `/manifest.webmanifest` or an icon
- **THEN** it is refused `405` with `Allow: GET, HEAD`, and nothing is written

#### Scenario: Only POST on the writes
- **WHEN** a request with the method GET, HEAD, PUT or OPTIONS reaches `/order` or `/seen`
- **THEN** it is refused `405` with `Allow: POST`, and nothing is written

#### Scenario: An unknown path
- **WHEN** a request reaches `/settings`, `/stop` or `/answer`
- **THEN** it is `404` with the same headers as every answer

#### Scenario: The health document
- **WHEN** a start of the service asks `GET /health` of a running service of the same store
- **THEN** the answer's `product` is `open-second-brain`, `protocol` is 2, `version` is the software version, `instance` names that listener, `store` is a fingerprint of the store id, `proof` is `null` without a challenge, and the document names neither a revision nor the state of the snapshot

#### Scenario: The health document needs no token
- **WHEN** `pulse_web_token` is set and a start asks `GET /health` with no prefix and no header
- **THEN** it is served, and a request to any other route the same way is `401`

### Requirement: The page has the approved layout and the poster's character

The page SHALL follow the approved layout: per project, what needs the owner first, then the open notices in a block of their own, then now, recent and next of the session blocks, then the closed tail; the token SHALL be a button that copies `=<token>` to the clipboard, disabled while the item is marked "number is changing". Its look SHALL be as `src/core/pulse/web/shell.html` builds it and `tests/core/pulse/web-look.test.ts` pins it: a dark header bar with the brand (a strong large title of at least 2rem), the four counts to its right (waiting for you, news, blocking work, closed recently), the stream state and the notification button at the right edge, one row from 56rem and restacked in three rows below for a phone; a paper background; one card per project with its letters as a badge; the token as a quiet monospace token; in the item row the kind icon and the summary first, then details and meanwhile when opened, and the answer. The palette SHALL be custom properties on the root element: paper `#fbfaf6`, ink `#1f1f1f`, terracotta `#cc785c` as the accent and border `#e6e1d6`; the accent SHALL be used on the token, the owner's count, the focus rings, the brand mark and the live dot only, and the literal accent value SHALL appear once in the file. On an item row tinted by its state (blocked, highlighted) the focus ring SHALL be drawn in a darker tone of the accent, a custom property of the same root element, at 3:1 or more against the row's fill in both themes; elsewhere the ring stays the accent. The kind colours (question, notice, approval, action) SHALL be custom properties of the same root element with a light and a dark value, used by the kind icons and the badges of the chips only, each at least 3:1 against the card in both themes. The dark theme (`prefers-color-scheme`) SHALL redefine paper, ink and border and keep the accent; the type SHALL be system sans-serif; the work-line columns and the wide item row SHALL appear only from 40rem, so a phone gets one column; motion SHALL run only under `prefers-reduced-motion: no-preference`. It SHALL be plain CSS with no utility-class framework, no build step, no stylesheet link, no font face, no import and no external address in the file.

#### Scenario: The layout per project
- **WHEN** a project holds open asks, open notices, session blocks and closed items
- **THEN** what needs the owner is first, then the block of notices, then now, recent and next, then the closed tail, in the order of the Markdown page

#### Scenario: The copy button
- **WHEN** the owner presses the token button of item `osb4`
- **THEN** the clipboard holds `=osb4`; while the item is marked "number is changing" the button is disabled and copies nothing

#### Scenario: The palette, the accent and the width
- **WHEN** the page is rendered in the light and the dark theme, at phone width and from 56rem
- **THEN** the colours are the palette above with the accent on the token, the owner's count, the focus ring, the brand mark and the live dot only, the kind colours on the kind icons and the badges of the chips only, the dark theme keeps the accent, below 56rem the header is restacked in rows and one column holds the page, and from 56rem the header is one row

#### Scenario: The news count takes no accent
- **WHEN** the header shows a news count
- **THEN** its number is drawn in the header's plain ink, and the accent stays on the owner's count alone

### Requirement: The count of a chip tells what waits

The count badge of a project chip SHALL count the open items of the project that are not notices. Its disc SHALL be the question colour when one of them is a question and otherwise the neutral disc, whatever the blocked state; the number SHALL read at 4.5:1 on every disc. A second badge SHALL hold the number of the project's open notices on the notice colour, its number at 4.5:1, and SHALL be shown only when that number is not zero. A chip with blocking work SHALL keep its own blocked look whatever its badges. The chip SHALL say both counts, and the questions, in words; the badges SHALL be hidden from assistive technology.

#### Scenario: A question and a notice
- **WHEN** a project waits for the owner on a question and holds one open notice
- **THEN** its count badge reads 1 on the question colour, its news badge reads 1 on the notice colour, and the chip reads ", 1 waiting for you, 1 question, 1 news"

#### Scenario: Notices only
- **WHEN** a project holds three open notices and no open ask
- **THEN** its chip shows no count badge and a news badge that reads 3, keeps its calm tone, and reads ", 3 news"

#### Scenario: Blocked, with actions only
- **WHEN** a project's waiting items are actions and one of them blocks work, in the light or the dark theme
- **THEN** its badge is the neutral disc, readable at 3:1 against the chip in the dark theme, and the chip has its blocked look

### Requirement: A live update keeps the keyboard focus

When the page renders a board or moves the chips, the keyboard focus SHALL stay on the control of the same thing (the chip of a project, the summary or the token of an item, the seen control of a notice, a project's news, closed or work lines line, a card's title) while that control is still on the page; a live update SHALL NOT move the focus to the page's body.

#### Scenario: A keyboard drop and the update that follows
- **WHEN** the owner moves a chip with Space, an arrow and Space, and the update the save causes rebuilds the chips
- **THEN** the rebuilt chip of the same project has the keyboard focus

#### Scenario: A board that arrives while a seen control has the focus
- **WHEN** the focus is on the seen control of a notice and a board arrives that still holds that notice
- **THEN** the rebuilt seen control of the same notice has the keyboard focus

### Requirement: The board JSON comes from the snapshot and leaves out the machine

The board JSON SHALL be built from the same snapshot as the Markdown page, in the same order, with each item carrying the section it is shown in (`open`, `answered`, `news` for an open notice, `closed`) and whether it needs the owner, which a notice never does, so that the browser computes none of the order, the groups, the marks or the counts itself. It SHALL carry the groups with their session blocks and items (token, former token and the seven-day mark, "number is changing", kind, state, waiting, blocked, stale, never true for a notice, agent, times, deadline, `null` for a notice, summary, details, meanwhile, the answer of a closed item), the counts (waiting for the owner without the notices, news, blocking work, closed recently), the time of the last change, the page's place in the vault as `markdown_page` (for example `o2b-memory/pulse.md`, or the page's file name alone when the view folder lies outside the vault; never a path of the machine) and whether the notice line of a 2.2.0 writer stands. It SHALL leave out every device id, every shard path and stat, the store id, the device of the snapshot, the spelling index and every path of the machine.

#### Scenario: The same board as the Markdown page (A16)
- **WHEN** the board JSON and the Markdown page are produced from one snapshot
- **THEN** the groups, their order, the tokens and the counts are the same, and each item's section is the one it is shown in on the page

#### Scenario: Nothing of the machine
- **WHEN** the board JSON is read
- **THEN** no key or value holds a device id, a shard path, the store id or a path of the machine, and no key is named `source`, `device`, `updated_device` or `lines_device`

#### Scenario: The Markdown page's place
- **WHEN** the view folder lies inside the vault, and again when it lies outside it
- **THEN** `markdown_page` is the page's place inside the vault in the first case and its file name alone in the second, and no value of the document is a path of the machine

#### Scenario: Fixed words in English, content as stored (A16)
- **WHEN** the board language is the user's language and the page is built from the board JSON
- **THEN** every fixed word of the page is English and every summary is exactly as stored

#### Scenario: Asks and notices in the document
- **WHEN** a project holds two open questions, one answered notice and three open notices, one of them recorded with a deadline by 2.3.1
- **THEN** the counts hold `waiting_for_owner` 2 and `news` 3, the questions have section `open` and need the owner, the answered notice has section `answered`, the open notices have section `news`, need no owner and come from the newest to the oldest after the answered item, and every notice has `deadline` `null` and `stale` `false`, also one whose agent has been silent for four days

### Requirement: The board JSON carries the newest change of an item only

Each item of the board JSON SHALL carry `last_change`, the newest entry only of the item's recent changes, with `id`, `at` and `text`, or `null` when the item holds none. Every older entry and the key `diff` SHALL be left out. `last_change` SHALL be used for the browser notifications and, by its `id`, as the change a seen mark names; the page SHALL never show it or any change text.

#### Scenario: The newest entry only (A22)
- **WHEN** an item holds ten entries of recent changes and the board JSON is built
- **THEN** the item carries `last_change` with the `id`, `at` and `text` of the newest entry alone, no key `diff`, and the page built from the document shows no change text

#### Scenario: The change a mark names
- **WHEN** the owner presses the seen control of a notice whose `last_change` has the id of its latest edit
- **THEN** the mark the page sends names that id, and no other field of the document is needed for it

### Requirement: Notifications compare two revisions of the board

The page SHALL compare the board it shows with the board it receives and raise one notification per change id: one for each item that comes to need the owner, one for each notice that becomes news, and one for each item whose `last_change` differs, except a close, a withdrawal or an archive. A notice SHALL never be titled "needs you": a notice that becomes news SHALL be titled with the project and "news". The body of every notification SHALL be the `text` of that entry as stored. None SHALL be raised for work lines, the first load or a reconnect with nothing new. A click SHALL bring the tab to the item; change texts are never shown on the page.

#### Scenario: A new item for the owner (A21)
- **WHEN** the permission is granted and a write raises an item of the owner with the change text `Need your choice between the two schemas`
- **THEN** one notification titled with the project and "needs you" has that text as its body, and a click on it brings the tab to that item

#### Scenario: An edit (A21)
- **WHEN** the permission is granted and an agent edits an open item with the change text `Deadline moved to Friday so the review fits`
- **THEN** one notification titled with the project and the word `edited` has that text as its body, and the page shows no change text

#### Scenario: Two edits between two fetches
- **WHEN** an item is edited twice before the page fetches the board again
- **THEN** one notification is raised, for the newest change alone, with its text, and an item that comes to need the owner and changes in one revision raises one notification for its change id

#### Scenario: A work line change (A21)
- **WHEN** the permission is granted and a session changes its work lines only
- **THEN** no notification is raised

#### Scenario: The first load (A21)
- **WHEN** the page is first loaded with the permission granted and the board holds items that need the owner
- **THEN** no notification is raised

#### Scenario: A close
- **WHEN** an agent closes an item with a change text
- **THEN** no notification is raised

#### Scenario: An item starts blocking
- **WHEN** an item that was continuing becomes blocked by an edit
- **THEN** one notification is raised for that edit alone, titled with the project and "needs you", its body the edit's text

#### Scenario: A reconnect with nothing new
- **WHEN** the page reconnects and the board it receives differs only in work lines
- **THEN** no notification is raised

#### Scenario: A raised notice
- **WHEN** the permission is granted and an agent of project `alpha` raises a notice with the change text `The import fix is merged`
- **THEN** one notification titled "Pulse: alpha: news" has that text as its body, and none is titled "needs you"

#### Scenario: Every title starts with Pulse and none names the product
- **WHEN** notifications are raised for an item that comes to need the owner, for a notice that becomes news and for an edit, in a board of any language
- **THEN** their titles are "Pulse: <project> needs you", "Pulse: <project>: news" and "Pulse: <project>: edited", each starting with the word "Pulse" once, and no title holds "Open Second Brain"

#### Scenario: An edit of an open notice
- **WHEN** an agent corrects the summary of an open notice with a change text
- **THEN** one notification titled with the project and the word `edited` has that text as its body

#### Scenario: A notice marked seen
- **WHEN** the owner marks a notice seen, in this tab or in another
- **THEN** no notification is raised

#### Scenario: A notice replaced by a successor
- **WHEN** a write raises a notice or ask with `replaces` naming an open notice, or edits an open notice with `replaces`
- **THEN** one notification is raised for the successor ("news", "needs you" or "edited" by its kind and op), and none is raised for the replaced notice

## ADDED Requirements

### Requirement: The board JSON carries replacement links

Each item of the board JSON SHALL carry `replaces`, a frozen list of `{ token, summary, details, replaced_at }` of its direct predecessors with their texts as they stood when replaced (resolving each token from the board when still present and falling back to `token_at` after retention; empty when absent), and `replaced_by`, the successor's token while a replacement is its winning close (`null` otherwise).

#### Scenario: Successor and replaced notice in the board document
- **WHEN** an edited open notice `al1` is replaced by a new notice `al2` and later edited or archived
- **THEN** `al2.replaces` keeps one entry for `al1` with its summary, details and `replaced_at` from replacement (falling back to `al1` once archived), `al2.replaced_by` is `null`, and `al1.replaced_by` is `al2` while closed

### Requirement: A successor shows the notices it replaced

Under the summary of an open or answered item with a non-empty `replaces`, the page SHALL show one line naming the predecessors' tokens, each written with its leading `=` ("Replaces =fx26, =fx29"), with the chevron of the page's other disclosures, a native disclosure that opens the predecessors' texts verbatim, each under its token. Its open state SHALL be kept per item across board updates, like the item's details.

#### Scenario: The disclosure of a successor
- **WHEN** the board document gives an open notice `replaces` with one entry, and the owner opens the line
- **THEN** the page shows the line "Replaces =<token>" with that chevron, and under it the predecessor's token, its summary and its details as the details are drawn, every record text a text node, nothing built from the record as markup

#### Scenario: The open state is kept
- **WHEN** the owner opens the disclosure and the board updates
- **THEN** the disclosure of that item stands open on the new board

### Requirement: The closed tail names the successor of a replaced notice

A closed item with a non-empty `replaced_by` SHALL read "replaced by <token>" where an owner-ended notice reads "seen", and never both; the token SHALL be written in a span of its own that keeps its case.

#### Scenario: The closed tail of a replaced notice
- **WHEN** the board document gives a closed notice `replaced_by` set to its successor's token
- **THEN** the item's line reads "replaced by <token>", and no line of the tail reads both that and "seen"

### Requirement: A moved item notifies its target project alone

When an item is moved to another project with `o2b brain pulse move`, the board document SHALL list it under its target project with `last_change.op` set to `moved`, and the browser notification rule SHALL raise one notification titled `Pulse: <target project>: moved` with the item's summary as body while the former project loses the row with no notification. The page SHALL offer no control for moving an item.

#### Scenario: Item moved between projects
- **WHEN** item `al1` of project `alpha` is moved to project `beta`
- **THEN** the board document moves it under `beta` with `last_change.op` equal to `moved`, the notification rule emits title `Pulse: beta: moved` and body equal to the item's summary, and `alpha` raises no notification

### Requirement: The seen route takes only the owner's same-origin request

`POST /seen` SHALL refuse, in this order and before anything is written: a method other than `POST` (`405`); with a token set, a request with neither the prefix nor the header (`401`); a `Host` that is neither the bound authority nor a listed name (`403`); a request without an `Origin` equal to its own origin, or with a `Sec-Fetch-Site` other than `same-origin` (`403`). No answer SHALL carry a cross-origin permission header.

#### Scenario: A request forged by another page
- **WHEN** a page of another site posts to `/seen`, as a form or with a script
- **THEN** a form post is refused `403` for its origin, the preflight (`OPTIONS`) of a script's request with JSON is answered `405` with no permission header, and the notice is still open

#### Scenario: A rebinding host name
- **WHEN** a request reaches `/seen` through a name that resolves to the loopback address but is neither the bound authority nor listed, with an `Origin` equal to that name
- **THEN** it is refused `403` for its host, and the notice is still open

#### Scenario: Without the token
- **WHEN** `pulse_web_token` is set and a same-origin request posts to `/seen` without the prefix or the header
- **THEN** it is refused `401`, and the notice is still open

#### Scenario: Without an origin
- **WHEN** a request posts a well-formed mark to `/seen` with no `Origin` header
- **THEN** it is refused `403`, and the notice is still open

#### Scenario: The marks of a top-level navigation
- **WHEN** a request posts to `/seen` with `Sec-Fetch-Site: cross-site`, `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document`
- **THEN** it is refused `403`: the exception a top-level `GET` navigation to the page has never reaches a write

### Requirement: The seen route takes only one item id and one change id

After the checks of origin, `POST /seen` SHALL refuse a `Content-Type` other than `application/json` (`415`), a third body of the route while two are read (`503`, charging nothing), a body larger than 1024 bytes (`413`), a body not whole five seconds after its admission (`408`), and a body that is not one object with exactly the keys `item`, a record identifier, and `seen`, a record identifier or `null` (`400`).

#### Scenario: A form post with a forged origin
- **WHEN** a request with the page's own origin posts the mark as `text/plain`
- **THEN** it is refused `415`, and the notice is still open

#### Scenario: A slow body
- **WHEN** a chunked body is sent with no length, and does not end
- **THEN** it is refused `413` as soon as it is larger than 1024 bytes, or `408` five seconds after its read began, and its reader is let go

#### Scenario: A body of another shape
- **WHEN** the body is `{"item":"<id>"}`, `{"item":"<id>","seen":"<id>","all":true}`, `{"item":"osb7","seen":null}` or a list
- **THEN** each is refused `400`, and nothing is written

#### Scenario: Both identifiers written as escapes
- **WHEN** the body names both identifiers with every character written as a six-byte JSON escape
- **THEN** the body is read whole, within the allowance, and the mark is judged like any other

### Requirement: The seen route has a rate of its own

`POST /seen` SHALL take at most 60 marks a minute per listener, counted after the checks of method, token, host, origin, content type and body slots, and apart from the writes of `/order`. The 61st within a minute SHALL be refused `429` with `Retry-After`. A mark SHALL charge nothing to the rate of `/order`, and an order nothing to this one.

#### Scenario: A morning backlog
- **WHEN** twelve notices are marked seen within ten seconds
- **THEN** none of the twelve is refused, and twelve notices are ended

#### Scenario: Too many marks
- **WHEN** a 61st mark arrives within a minute
- **THEN** it is refused `429` with `Retry-After`, and its notice is still open

#### Scenario: The two rates are apart
- **WHEN** ten orders were saved within the minute and a mark arrives
- **THEN** the mark is taken, and an eleventh order within that minute is still refused `429`

### Requirement: The seen route ends one open notice

For a notice that is open or answered and whose newest change is the one the body names, `POST /seen` SHALL make the owner's mark of `pulse-board` on the service's store and answer `204` with no body. For a notice that is already ended it SHALL answer `204` and write nothing. The service SHALL then check the board at once, so every open tab gets the new board. No answer SHALL carry board text.

#### Scenario: A good mark
- **WHEN** the page posts `{"item":"<id of an open notice>","seen":"<id of its newest change>"}` from its own origin with the token
- **THEN** the answer is `204` with no body, the store holds one close of that notice with human authority and the text `Marked as seen by the owner on the page.`, and another open tab shows the notice ended without a reload

#### Scenario: A repeat
- **WHEN** the same body is posted again, or a second tab posts it a moment later
- **THEN** the answer is `204`, and the store still holds one close of that notice

#### Scenario: A notice the owner answered
- **WHEN** the mark names a notice whose state is `answered`
- **THEN** the answer is `204` and the notice is `done`

### Requirement: The seen route ends nothing but a notice the owner was shown

`POST /seen` SHALL answer `422` and write nothing when the item is not a notice, whatever its state; `404` when no item has the id; and `409` when the item's newest change is not the one the body names, so that a notice an agent corrected after the page showed it stays open.

#### Scenario: A mark that names an ask
- **WHEN** a mark names an open question, an approval or an action with its newest change
- **THEN** the answer is `422`, the item is still open, and no record is written

#### Scenario: A mark that raced a correction
- **WHEN** an agent edits a notice after the page fetched the board, and the owner presses its seen control before the new board arrives
- **THEN** the answer is `409`, the notice is still open with the corrected text, and no record is written

#### Scenario: An unknown item
- **WHEN** a mark names an identifier no item of the board has
- **THEN** the answer is `404`, and no record is written

### Requirement: The seen route refuses when the store cannot take the mark

`POST /seen` SHALL answer `503`, writing nothing, when the board cannot be read whole, when the configuration names another store than the service's, when the board's lock is busy (with `Retry-After`), and when the write fails otherwise. Without a writer the route SHALL be `404`. Every answer of the route SHALL carry the protective headers.

#### Scenario: A board that cannot be read whole
- **WHEN** a shard of the board's stream cannot be read whole and a mark arrives
- **THEN** the answer is `503` with one fixed line, and no record is written

#### Scenario: A configuration that names another store
- **WHEN** the machine's configuration names another store than the one the service serves and a mark arrives
- **THEN** the answer is `503`, and neither store gains a record

#### Scenario: The headers of a refusal
- **WHEN** any answer of `/seen` is read, a refusal or a success
- **THEN** it carries the content security policy and the other protective headers of every answer, and no board text

### Requirement: Open notices stand in a block of their own

Per project the page SHALL show the open notices in a block under the asks and the answered items and above the work lines, headed "News: N" with their count, ordered by newest change first. It SHALL show the five newest and put the rest behind one line "N more" that opens on a click, Enter or Space and stays open per project across re-renders. A project with no open notice SHALL show no block. No notice SHALL be capped or expired.

#### Scenario: Two asks and fifteen notices
- **WHEN** a project holds two open asks and fifteen open notices
- **THEN** its card shows the two asks first, then "News: 15" with the five most recently raised notices and one line "10 more"

#### Scenario: The rest opened and kept open
- **WHEN** the owner opens "10 more" and the board changes
- **THEN** all fifteen notices are shown, and the rebuilt page shows them all

#### Scenario: Five or fewer
- **WHEN** a project holds five open notices
- **THEN** all five are shown and there is no such line

#### Scenario: No notice
- **WHEN** a project holds no open notice
- **THEN** its card shows no news block and no heading for one

#### Scenario: No ask, only news
- **WHEN** a project holds three open notices and no open ask
- **THEN** its card says "Nothing waits for your answer." and then shows "News: 3"

#### Scenario: A notice row carries no mark
- **WHEN** a project holds an open notice that 2.3.1 recorded with a deadline and whose agent has been silent for four days
- **THEN** its row shows neither a due mark nor "no news for days", and its time cell holds only since when and the agent

### Requirement: Each notice has a seen control and no other item has one

Every notice that is open or answered SHALL carry one native button in a cell of its own at the inline end of its row, on the row's first line beside the time at every width: the right cell of that line on a phone, the row's last cell from 40rem. The button SHALL show a bare check mark with no edge and no fill at rest, be named "Mark as seen: " followed by the notice's summary as text, and be pressed with a click, Enter or Space. A question, an approval and an action SHALL carry no such control.

#### Scenario: The control of a notice
- **WHEN** a project holds an open notice with the summary "Merged: the import fix"
- **THEN** its row ends with a button whose accessible name is "Mark as seen: Merged: the import fix" and whose tooltip is "Mark as seen"

#### Scenario: A click on anything but a notice ends nothing
- **WHEN** the owner clicks the row, the token, the kind icon and the summary of an open question, an approval and an action, and presses Enter and Space on each control they have
- **THEN** no request reaches `/seen`, and each item is still open

#### Scenario: A phone and a wide screen
- **WHEN** the page is 390 CSS pixels wide, and again 1440
- **THEN** the control is the last cell of the row's first line in the first case and the last cell of the row, still on the row's first line beside the time, in the second

#### Scenario: The chevron of a notice with details
- **WHEN** a card holds a blocked ask with a deadline and an open notice with details, at 1440 CSS pixels
- **THEN** the control stands in a cell of its own after the time cell, and the chevron of the notice stands at the end of the summary's first line, not in the time cell and not under the control

#### Scenario: Markup in a summary
- **WHEN** a notice's summary holds markup with an event handler
- **THEN** the button's name shows it as literal text and nothing runs

#### Scenario: An answered notice
- **WHEN** a notice is `answered`, whether the owner answered it from a terminal or an agent recorded an answer on it, and nothing has closed it
- **THEN** its row stands under "Answered, waiting for the agent" with the words of the answer and carries the same control, and the news block and the news counts no longer hold it

### Requirement: A press marks the notice with no confirmation

A press of the control SHALL send the mark at once, with no confirmation and no undo, and put the control in a pending state that is exposed to assistive technology, keeps the focus and ignores a second press. The page SHALL send one mark at a time: a press on another notice meanwhile SHALL wait its turn, and a mark not answered in 10 seconds SHALL count as failed. For 400 milliseconds after a mark lands no seen control SHALL take a press, so a double click and a held key end no second notice.

#### Scenario: One press
- **WHEN** the owner presses the seen control of a notice
- **THEN** one `POST` to `/seen` carries the notice's id and the id of the `last_change` the page holds for it, and no dialog is shown

#### Scenario: A second press while pending
- **WHEN** the owner presses the same control again before the answer, or presses another control while one is out
- **THEN** the second mark waits its turn in the pending state, and the control still has the focus and says it is busy

#### Scenario: A double click
- **WHEN** the owner double clicks a seen control, and again right after the first mark of a backlog has landed and its row has left
- **THEN** each double click ends one notice, and no second request is sent for the second click

#### Scenario: A key held down
- **WHEN** the owner holds Enter on a seen control past the key repeat
- **THEN** no further request is sent while the key repeats

#### Scenario: Two notices pressed in turn
- **WHEN** the owner clicks the controls of two notices before the first answer
- **THEN** both rows are pending, the second mark is sent after the first is answered, and both notices end

### Requirement: A marked notice leaves at once

On a successful mark the row SHALL leave its block at once, the project's closed line SHALL count one more with the notice first in the tail, the news counts of the header, the card and the chip SHALL fall by one, and a polite live region SHALL say that the notice was marked and how many are left, all before the next board arrives. A line repeated unchanged SHALL be said again: the live region SHALL be emptied and set again on the next frame. No browser notification SHALL be raised for it.

#### Scenario: Success
- **WHEN** the answer to a mark is `204` and no new board has arrived yet
- **THEN** the row is gone, "News: 3" reads "News: 2", the header's news count and the chip's news badge are one lower, the closed line counts one more, and the live region says "Marked as seen. 2 left in" and the project's name

#### Scenario: The last notice of a project
- **WHEN** the owner marks the only open notice of a project
- **THEN** the news block and its heading are gone, the chip shows no news badge, and the live region says no news is left in that project

#### Scenario: The same line twice
- **WHEN** two marks in a row leave the live region to say the same line
- **THEN** the region is emptied and set again on the next frame, and a screen reader says the line again

### Requirement: A board that arrives around a mark does not bring the notice back

A board that still lists a marked notice as live with the newest change the mark named SHALL be shown with that notice ended. A board that lists it with another newest change SHALL be shown as it is. A board that arrives while a mark is out SHALL keep the pending state of its row.

#### Scenario: A board fetched before the service's check
- **WHEN** a mark was answered `204` and a board fetched a moment earlier arrives with the notice still open
- **THEN** the row does not come back, and the counts stay as after the mark

#### Scenario: A board with a newer change
- **WHEN** a later board lists that notice open with another newest change, because an agent reopened it
- **THEN** the notice is shown again with its seen control

#### Scenario: A board during a mark
- **WHEN** a board arrives between the press and the answer
- **THEN** the rebuilt row is still pending and takes the answer when it comes

### Requirement: The focus moves to the next notice

After a successful mark the keyboard focus SHALL move to the seen control that is shown next in the same project card, in document order, once the page has rendered; when none is shown after it, to the last one shown before it; when the card shows none, to the card's title. A control inside a closed "N more" line SHALL never be the target, and the line SHALL NOT be opened for it. The focus SHALL never fall to the page's body.

#### Scenario: A backlog cleared from the keyboard
- **WHEN** a project holds two asks and fifteen notices, the owner opens the rest, puts the focus on the first seen control and presses Enter twelve times, each after the answer to the one before
- **THEN** twelve notices are ended with no refusal, the focus is on the seen control of the next notice after each, the two asks are still first in the card, and "News: 3" stands

#### Scenario: The last one in the list
- **WHEN** the owner marks the notice whose control is the last in the card and another notice stands above it
- **THEN** the focus is on the control of that notice

#### Scenario: The rest behind a closed line
- **WHEN** a project holds fifteen notices, "10 more" is closed, and the owner marks the fifth notice shown
- **THEN** the notice that takes the fifth place has the focus on its control, "9 more" stays closed, and the focus is not on the page's body

#### Scenario: No control left
- **WHEN** the owner marks the only notice of a card
- **THEN** the focus is on the card's title

### Requirement: A failed mark keeps the notice and says why

On a failed mark the row SHALL stay, the control SHALL be enabled again and keep the focus, and one line under the row's text, also given to the live region, SHALL name the failure. After `409`, `404` and `422` the page SHALL fetch the board at once and show what it holds. The line SHALL go at the next press of the control.

#### Scenario: The notice changed
- **WHEN** the answer to a mark is `409`
- **THEN** the row stays with the line "This notice changed while the page showed it. Read it again, then mark it.", the board is fetched at once, the row shows the corrected text, and the next press names the new change

#### Scenario: Too many marks
- **WHEN** the answer is `429` with `Retry-After: 20`
- **THEN** the row stays with the line "Too many marks in a minute. Try again in 20 seconds." and the control is enabled

#### Scenario: No answer
- **WHEN** no answer comes within 10 seconds, or the connection fails
- **THEN** the row stays with the line "The mark could not be saved. Try again.", the control is enabled and has the focus, and the marks that waited are tried in their turn

#### Scenario: Not allowed
- **WHEN** the answer is `401` or `403`
- **THEN** the row stays with the line "The page may not write here. Reload it."

### Requirement: The header, the cards and the closed tail speak of news

The header SHALL show four counts: waiting for you, news, blocking work and closed recently. A card's summary line SHALL name its news count when it is not zero. The closed tail SHALL name how each item ended (a notice ended as done "seen", "withdrawn", "replaced by <token>" with the token in its own case), and below 40rem an opened closed item SHALL state it as its first line. The page's footer SHALL say that a notice needs no answer and is ended with its check mark.

#### Scenario: The header
- **WHEN** the board holds two open asks and three open notices
- **THEN** the header reads 2 "waiting for you" and 3 "news"

#### Scenario: A card
- **WHEN** a project holds one open ask and four open notices
- **THEN** its card's summary line reads "1 waiting for you" and "4 news"

#### Scenario: A seen notice in the closed tail
- **WHEN** the owner opens the closed tail of a project after marking a notice seen
- **THEN** that notice is first in the tail and reads "seen", a withdrawn notice reads "withdrawn", and a replaced notice reads "replaced by" and its successor's token

#### Scenario: How a closed item ended on a phone
- **WHEN** the page is below 40rem wide and the owner opens a closed item in the tail
- **THEN** the opened item states how it ended as its first line ("seen", "done", "withdrawn", or "replaced by" and the successor's token)

### Requirement: The counters of the header never leave one alone on a line

The four counters of the header SHALL stand as a grid of two columns or of four at every width, never as a wrapping row: two by two below 40rem and from 56rem to 75rem, four in one line from 40rem to 56rem and from 75rem. A label that does not fit its column SHALL wrap inside its own cell. No counter SHALL be dropped and no label shortened at any width, and the header SHALL never scroll sideways.

#### Scenario: At 900 pixels
- **WHEN** the page is 900 CSS pixels wide and the board holds asks, news, blocking work and closed items
- **THEN** the header is one bar, and its counters stand two by two inside it: "waiting for you" and "news" on the first line, "blocking work" and "closed recently" on the second, and no line holds one counter or three

#### Scenario: At 390 pixels
- **WHEN** the page is 390 CSS pixels wide
- **THEN** the counters stand two by two in a line of their own under the brand, each number above its label, and the page has no horizontal scroll

#### Scenario: Between the two forms
- **WHEN** the page is 700 CSS pixels wide, and again 1280
- **THEN** the four counters stand in one line in both cases, under the brand in the first and inside the bar in the second

#### Scenario: The rules of the style sheet
- **WHEN** the rules of the counters are read from the page's style sheet
- **THEN** the counters are a grid under every media condition and never a wrapping flex row, with two columns in the base rule, four from 40rem, two from 56rem and four from 75rem, each column `minmax(0, 1fr)`

#### Scenario: Seen in a browser
- **WHEN** the page is opened at 1440, 1280, 900, 700, 390 and 320 CSS pixels
- **THEN** each line of counters holds two or four, every label is whole inside its own cell, and the header has no horizontal scroll

### Requirement: The seen control is accessible and fits a narrow screen

The seen control SHALL have a target of at least 2.75rem by 2.75rem, a visible focus ring in every state, and a glyph at 4.5:1 or more against its row in both themes, 3:1 while pending. Nothing of it SHALL move under `prefers-reduced-motion: reduce`, and the row SHALL leave with no animation. The page SHALL have no horizontal scroll at a width of 320 CSS pixels. Its styles SHALL be plain CSS over the page's custom properties, and no style SHALL be set from script.

#### Scenario: The size of the control
- **WHEN** the rules of the seen control are read from the page's style sheet
- **THEN** the button's inline size and its block size are 2rem, its press target drawn past it is 2.75rem on every side, and the row's grid gives it a column as wide as its icon (1.25rem) in the base rule and from 40rem

#### Scenario: A narrow screen, seen in a browser
- **WHEN** the page is opened 320 CSS pixels wide with fifteen notices with long summaries, the header's four counts and a chip with two badges
- **THEN** the page has no horizontal scroll

#### Scenario: Reduced motion
- **WHEN** the rules of the page's style sheet are read
- **THEN** every animation and transition of the seen control and of a notice's row stands under `prefers-reduced-motion: no-preference`, and no rule animates a row that leaves

#### Scenario: Contrast, computed from the custom properties
- **WHEN** the colours of the control are computed from the page's custom properties, in the light and the dark theme
- **THEN** its glyph is at 4.5:1 or more against the card and against the fills of the tinted rows, at 3:1 or more in the pending state, and its focus ring on a tinted row is the darker tone of the accent, at 3:1 or more against the row's fill

#### Scenario: The colours of the control
- **WHEN** the styles of the control are read
- **THEN** they use the page's custom properties only, no kind colour and no accent but the focus ring, and the script sets no style

### Requirement: An item that blocks work shows the blocker's icon

An open item that blocks work SHALL show, in the place of the icon of its kind, one blocker icon: an exclamation mark in a rounded triangle, from a template of its own beside the four kind templates. The icon's accessible name and its tooltip SHALL be the kind word and the state ("Approval, blocking work"). An item that does not block, a notice and an answered item SHALL keep the icon of their kind.

#### Scenario: A blocked approval
- **WHEN** a project holds an open approval that blocks work and an open approval that does not
- **THEN** the first row starts with the blocker icon named "Approval, blocking work", with the same words as its tooltip, the second with the approval icon named "Approval", and each row holds one icon

#### Scenario: Each kind that can block
- **WHEN** a question, an approval and an action block work
- **THEN** their icons are named "Question, blocking work", "Approval, blocking work" and "Action, blocking work"

#### Scenario: An item stops blocking
- **WHEN** a blocked approval is edited so that work goes on, and the page shows the next board
- **THEN** its row starts with the approval icon named "Approval"

#### Scenario: A notice and an answered item
- **WHEN** the board document marks a notice as blocking, and an answered approval still blocks work
- **THEN** the notice shows the notice icon and the answered approval the approval icon

### Requirement: The blocker's colour is its own and is measured

The blocker icon SHALL take a red custom property of its own, with a light and a dark value, that no other rule of the style sheet uses. The triangle SHALL be at 3:1 or more against the card, the fill of a blocked row and the fill of a highlighted row, and the mark inside it at 3:1 or more against the triangle, in both themes.

#### Scenario: The colour, computed from the custom properties
- **WHEN** the blocker's colour is read from the page's custom properties in the light and the dark theme
- **THEN** it is at 3:1 or more against the card, the fill of a blocked row and the fill of a highlighted row, the card's colour is at 3:1 or more against it, and the one rule that uses it is the rule of the blocker icon

### Requirement: The details of an item are read as blocks

One pure function SHALL read a details text as blocks. A blank line SHALL end a block. Consecutive lines that start with one to three digits, `.` or `)` and white space SHALL form an ordered list whose items keep their author's numbers; consecutive lines that start with `-`, `*` or `•` and white space an unordered list. A line under an item SHALL continue that item as the scenarios name. Any other line SHALL belong to a paragraph. Nothing else SHALL be read, and no character SHALL be lost.

#### Scenario: Lists written in lines
- **WHEN** the details hold the lines "3. third", "7. seventh" and "120. the last", a blank line, and the lines "- a dash" and "* a star"
- **THEN** the blocks are an ordered list whose items carry the numbers 3, 7 and 120, and an unordered list of two items, each item's text without its marker

#### Scenario: Paragraphs
- **WHEN** the details hold two lines, a blank line and a third line
- **THEN** the blocks are two paragraphs, the first of two lines

#### Scenario: A line under an item
- **WHEN** the details hold the line "1. Keep the key" and under it an indented line "it is in use"
- **THEN** the item holds both lines

#### Scenario: A list indented as a whole
- **WHEN** the details hold the lines "1. Keep the key" and "it is in use", both indented as far as the marker, and the line "2. Replace it" at that indent
- **THEN** the blocks are one ordered list of two items, and the second line is inside the first item

#### Scenario: Nothing is lost
- **WHEN** the blocks of a generated text of words, markers, numbers and white space are joined again
- **THEN** the result is the text, apart from white space

### Requirement: An inline enumeration on one line is read as a list

A block of one line that holds an inline enumeration SHALL be read as the text before the first marker, a paragraph when it is not empty, and one ordered item per marker, the text after the last marker in the last item. The markers SHALL be `1)` or `1.` in one spelling, counting up by one from 1, at least two, each with text. Prose that only passes the markers SHALL stay a paragraph as written, by the guards the scenarios name.

#### Scenario: Options written on one line
- **WHEN** an item's details are one line with an intro, seven options written "1) ... 2) ..." up to "7) ..." and a closing sentence
- **THEN** the blocks are the intro as a paragraph and an ordered list of seven items, the closing sentence inside the seventh

#### Scenario: Texts that are no enumeration
- **WHEN** the details are "see 3) above", "version 2. 3", "options 2) second 3) third" or "options 1) first 3) third"
- **THEN** each is one paragraph as written

#### Scenario: Prose that only passes the markers
- **WHEN** the details are "See 1) above and 2) below", "Items 1. and 2. are missing", "1. 5 and 2. 10", "I have 1. 5 GB free, need 2. 3 GB" or "Between 1) and 2) there is no difference" written in letters outside the Latin script
- **THEN** each is one paragraph as written, the text before the first marker being no introduction and a full-stop item starting with a digit

#### Scenario: One marker at the start of the line
- **WHEN** the details are "1) only one marker"
- **THEN** the block is one paragraph as written, since a list needs two items

### Requirement: The details of an item are drawn as paragraphs and lists

The page SHALL draw an item's details from their blocks with real elements: `p`, `ol`, `ul`, `li`, and `br` between two lines. Every text of the record SHALL be a text node; an ordered block of one item SHALL be drawn as a paragraph. Every paragraph and list item SHALL take its direction from its text, and each line of a paragraph of several SHALL isolate its own direction. The page's script SHALL hold the same function as the module, and a test SHALL hold the two to one table of cases.

#### Scenario: Options written on one line
- **WHEN** an item's details are one line with an intro, seven options written "1) ... 2) ..." up to "7) ..." and a closing sentence, and the owner opens the item
- **THEN** the page shows the intro as a paragraph and a numbered list of seven items one under the other

#### Scenario: A date that starts with a number
- **WHEN** an item's details are "1. 5 May 2026", "01. 02. 2026" or "1) only one marker"
- **THEN** the page shows one paragraph with the text as written

#### Scenario: Markup in the details
- **WHEN** the details are `<b>x</b> and [a](http://x)`
- **THEN** the page shows those characters as text in one paragraph, and no element is built from them

#### Scenario: The script and the module
- **WHEN** the function of the page's script and the function of the module read every text of the shared table of cases and a set of generated texts
- **THEN** both give the same blocks for each

#### Scenario: A narrow screen, seen in a browser
- **WHEN** the page is opened 320 CSS pixels wide and an item's details hold a list item with one unbroken word of over a hundred characters
- **THEN** the word breaks inside the item and the page has no horizontal scroll

### Requirement: The numbers of an ordered list are the author's text

The ordered list of the details SHALL draw no markers of its own (`list-style: none`, `role="list"` on the `ol`), and each item SHALL carry its author's number, followed by a full stop, as a text node of its own before the item's text, in a column of its own at the left of the item, set to the end, in figures of one width, wide enough for three digits. A list whose numbers do not count by one SHALL show exactly the numbers its author wrote, and a screen reader SHALL read the number as text.

#### Scenario: The numbers of a list that does not count by one
- **WHEN** an item's details are the lines "3. third", "7. seventh" and "120. the last", and the owner opens the item
- **THEN** the page shows one ordered list with `role="list"`, each item led by its number with a full stop after it as text ("3.", "7.", "120."), and no `value` on any list item

### Requirement: The description of details tells agents to write in lines

The description of `details` in the schema of `brain_pulse` SHALL be "raise, edit: plain text, at most 1500, in the board language; one option or step per line, numbered for a choice; lines and lists render, no other markup (null clears)." and SHALL stay within the cap of a property description.

#### Scenario: The schema
- **WHEN** the schema of `brain_pulse` is read
- **THEN** the description of `details` is that sentence, at most 168 characters long, and `auditToolDescriptions` reports nothing for the pulse tools
