# pulse-web Specification Delta

## ADDED Requirements

### Requirement: The watch service serves the live web page

The watch service of `pulse-watch` SHALL also serve the board as a live web page on every machine where the machine setting `pulse_web` is `on` (the default); the service SHALL run for this reason alone, beside the writer role, and every machine SHALL serve its own complete board from its own snapshot. A failed listener SHALL leave the loop, the polling and the Markdown page working. `o2b brain pulse watch status` SHALL tell `web` `off`, `not-running` (no service of this store runs on this machine), `starting`, `listener-failed` (with the reason in `web_message`) and `running` (with the bound address in `web_address`) apart, and `snapshot` `complete` or `incomplete` with them; while a service runs, `status` SHALL read these from the service's state file `pulse/watch-state.json` in the board's device-local state, which the service writes at its start and at every check. A service that cannot write its state file SHALL NOT start: the command SHALL exit 78 with the reason. The four web page settings (`pulse_web`, `pulse_web_bind`, `pulse_web_hosts`, `pulse_web_token`) SHALL be read at every check while the service runs: a changed access token or host list SHALL go into the running listener and end every open event stream, and a change of `pulse_web`, of the bind address or of a refusal SHALL close the listener and open it again by the port rule at that check. The service SHALL start at login through the installer's unit; where no unit is on the machine, a session start SHALL start it detached without waiting for it, and `o2b brain pulse open` SHALL start it when needed and open the browser at the page; no tab SHALL be opened otherwise.

#### Scenario: The board with every session closed (A16)
- **WHEN** every agent session is closed, the service runs, and the owner opens the address `o2b brain pulse watch status` prints
- **THEN** the page shows the board with the same groups, order, tokens and counts as the Markdown page

#### Scenario: The page opens by command
- **WHEN** the owner runs `o2b brain pulse open` and no service runs
- **THEN** the service is started detached, the browser opens the page, and no other command opens a tab

#### Scenario: The listener fails
- **WHEN** the listener cannot be created
- **THEN** the loop keeps running, the Markdown page keeps following the board, `status` prints `web` `listener-failed`, and the listener is not tried again before the settings change or the next start

#### Scenario: A machine that only serves the page
- **WHEN** a machine that holds no writer role runs the service with the web page enabled
- **THEN** the page shows every project of the board, and no `pulse.md` is written there

#### Scenario: The token changes while the page is open
- **WHEN** `pulse_web_token` is changed while the service runs and a tab holds an event stream open
- **THEN** at the next check the open stream is ended, the tab reconnects, and a request with the former token is `401` from that check on

#### Scenario: The bind address changes while the service runs
- **WHEN** `pulse_web_bind` or `pulse_web` is changed while the service runs
- **THEN** at the next check the listener is closed and opened again by the port rule at the new setting

#### Scenario: The state file cannot be written
- **WHEN** the service is started and its state file cannot be written
- **THEN** the command exits 1 with a message naming the reason, and no loop and no listener run

### Requirement: The service answers four routes and nothing else

The listener SHALL answer only `GET` and `HEAD` on four routes: `/` (the packaged page), `/board.json` (the board JSON), `/events` (the event stream) and `/health` (one JSON document with `product`, `protocol` 2, `version`, `instance`, `store`, a fingerprint of the store id, and `proof`; no revision, no snapshot state and no board data). Any other method SHALL be refused `405` with `Allow: GET, HEAD`; any other path SHALL be `404`. Nothing SHALL be answered, configured or stopped through the page. With an access token set, every route SHALL also be served under the prefix `/<token>` and on the `Authorization` header `Bearer <token>`; a request with neither SHALL be `401`, except on `/health`, which needs no token so that a second start can prove the first with a token set.

#### Scenario: Only GET and HEAD (A20)
- **WHEN** a request with the method POST, PUT or DELETE reaches any route
- **THEN** it is refused `405`, nothing is written, and no route exists that changes anything

#### Scenario: An unknown path
- **WHEN** a request reaches `/settings` or `/stop`
- **THEN** it is `404` with the same headers as every answer

#### Scenario: The health document
- **WHEN** a start of the service asks `GET /health` of a running service of the same store
- **THEN** the answer's `product` is `open-second-brain`, `protocol` is 2, `version` is the software version, `instance` names that listener, `store` is a fingerprint of the store id, `proof` is `null` without a challenge, and the document names neither a revision nor the state of the snapshot

#### Scenario: The health document needs no token
- **WHEN** `pulse_web_token` is set and a start asks `GET /health` with no prefix and no header
- **THEN** it is served, and a request to any other route the same way is `401`

### Requirement: The page is one packaged document that inserts record text as text only

The page SHALL be one packaged HTML document with fixed inline style and script, no external font, script or request, which fetches `/board.json` and builds the page with DOM methods. Every string that comes from a record SHALL be inserted as text and never as markup, into a script, into an attribute that loads a resource or that runs code, or as an address. Without script the document SHALL say where the Markdown page is. The document element SHALL have `lang="en"`; record text SHALL sit in an element with `dir="auto"`; tokens and times in one with `dir="ltr"`.

#### Scenario: Markup in every field (A18)
- **WHEN** `</script>`, markup with an event handler, an image address, Markdown and mixed right-to-left text are put into every record-derived field
- **THEN** the page shows each as literal text, runs nothing, makes no request outside its origin, and a token button copies only its token

#### Scenario: The same after a live update (A18)
- **WHEN** the board changes while the page is open and the new board holds the same texts
- **THEN** the rebuilt page shows them as literal text in the same way

#### Scenario: Without script
- **WHEN** the page is opened with scripts switched off
- **THEN** it says where the Markdown page is and makes no request but its own

### Requirement: The board JSON comes from the snapshot and leaves out the machine

The board JSON SHALL be built from the same snapshot as the Markdown page, in the same order, with each item carrying the section it is shown in and whether it needs the owner, so that the browser computes none of the order, the groups, the marks or the counts itself. It SHALL carry the groups with their session blocks and items (token, former token and the seven-day mark, "number is changing", kind, state, waiting, blocked, stale, agent, times, deadline, summary, details, meanwhile, the answer of a closed item), the counts, the time of the last change, the page's place in the vault as `markdown_page` (for example `o2b-memory/pulse.md`, or the page's file name alone when the view folder lies outside the vault; never a path of the machine) and whether the notice line of a 2.2.0 writer stands. It SHALL leave out every device id, every shard path and stat, the store id, the device of the snapshot, the spelling index and every path of the machine.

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

### Requirement: The board JSON carries the newest change of an item only

Each item of the board JSON SHALL carry `last_change`, the newest entry only of the item's recent changes, with `id`, `at` and `text`, or `null` when the item holds none. Every older entry and the key `diff` SHALL be left out. `last_change` SHALL be used for the browser notifications only; the page SHALL never show it or any change text.

#### Scenario: The newest entry only (A22)
- **WHEN** an item holds ten entries of recent changes and the board JSON is built
- **THEN** the item carries `last_change` with the `id`, `at` and `text` of the newest entry alone, no key `diff`, and the page built from the document shows no change text

### Requirement: The page follows the board by revision

The service SHALL keep a revision counter from zero at its start and raise it by one whenever the board document the browser would get changes, including from none to the first complete one once a listener serves; a check that builds the same document SHALL raise nothing. The event stream SHALL write, at once on every connection, one line naming the current revision, then one line at every raise, and a keep-alive comment every 15 seconds; no board content SHALL travel on the stream. At most 32 event streams SHALL be open at once per service; the 33rd connection SHALL be `503` with the page's headers, and a stream whose reader does not take what is written SHALL be closed by the service. The page SHALL fetch the whole board on every line, keep the last board on screen while it waits and while disconnected, and say that it is disconnected with the time of the board it shows. A fetch of the board that fails SHALL be tried again after 1, 2 and 4 seconds and then every 10 seconds, until it succeeds or the stream drops; while the page holds a board older than the revision the stream last announced, its stream line SHALL say "updating" and not "live". A new connection SHALL therefore always end on the latest board with no further write. A write made on this machine SHALL reach the page without waiting for the interval, by the wake channel of `pulse-watch`; a synced write SHALL follow within one interval.

#### Scenario: A local write (A17)
- **WHEN** a tab is open and a write is made on this machine with the interval at 60 seconds
- **THEN** the page shows the write with no reload within one second of the write's answer

#### Scenario: Cut, restart, restored (A17)
- **WHEN** the tab's connection is cut, the board is changed, the service is restarted and nothing else is written
- **THEN** the tab reconnects by itself, fetches the board at the revision it is told on connecting, and ends on the latest board

#### Scenario: Disconnected
- **WHEN** the connection is cut and the service does not answer
- **THEN** the page keeps the last board and shows one line that says the updates are disconnected and names the time of that board

#### Scenario: The board cannot be fetched
- **WHEN** the stream announces a revision and the fetch of the board fails
- **THEN** the fetch is tried again after 1, 2 and 4 seconds and then every 10 seconds, the previous board stays on screen, and the stream line says "updating" until the announced board is on screen

#### Scenario: The stream carries no board
- **WHEN** the event stream is read for a minute while the board changes
- **THEN** every line names a revision only, and a keep-alive comment arrives at least three times

#### Scenario: Too many streams
- **WHEN** 33 connections are open on `/events` of one service
- **THEN** the first 32 are served and the 33rd is `503` with the page's headers; once one of them closes, the next connection is served

#### Scenario: A reader that takes nothing
- **WHEN** a connection on `/events` reads nothing of what the service writes to it
- **THEN** the service closes that stream, and the other streams keep theirs

#### Scenario: The first complete board
- **WHEN** the service starts with a snapshot that cannot be read whole and a listener serving, and a later check writes the first complete board
- **THEN** the revision is raised and the open tab fetches the board

### Requirement: The port moves when taken, and the product proves itself

The listener SHALL bind the address of `pulse_web_bind`, by default the loopback address. It SHALL try the port it remembers from its last start, else 7857, then the next nine ports up to 7866, then a port the system chooses; it SHALL remember the port it bound, and `status`, `open`, the session block and, on the writer machine, the Markdown page SHALL name the bound address. It SHALL never kill, share or reuse another program's port. A taken port SHALL be taken as this product only when the occupant answers a challenge with a proof computed from a secret of the device-local state of the same store: `GET /health` with a fresh nonce, answered by an HMAC-SHA256 over the store id, the port the question was sent to and the nonce, whose `/health` tells `protocol` 2; a reply of the occupant SHALL be read up to 4096 bytes, and a longer one is not this product. A start SHALL first read the store's state file: when it names a running service, no second listener SHALL start and the start SHALL report the first. A start that found none and claimed the store SHALL NOT defer to a port's occupant afterwards: a port proven to be this product for this store is named in the log and passed over by the port rule, and the former service stops at its next check when the claimant runs. A reply that merely names the product SHALL NOT be taken as proof. The session block SHALL stay within its size budget; when the address does not fit, the block SHALL omit it and `status` SHALL name it.

#### Scenario: Another program holds the default port (A19)
- **WHEN** another program holds 7857 and the service starts
- **THEN** the service binds 7858, `status` prints that address, and the other program is left alone

#### Scenario: A second start (A19)
- **WHEN** the service is started again for the same store while the first runs
- **THEN** the second start finds the first by the state file, starts no second listener and reports the first's address

#### Scenario: A proof of another port
- **WHEN** a program on 7857 relays to a listener of this product on 7858 the challenge it receives
- **THEN** the proof names the port 7858, so it does not verify for 7857, and the start moves to the next port

#### Scenario: A program that names the product (A19)
- **WHEN** a program on 7857 answers every request with the product's name and no valid proof
- **THEN** the service binds the next port and reports that one

#### Scenario: The remembered port
- **WHEN** the service last bound 7859 and starts again with 7857 free
- **THEN** it binds 7859 again and `status` prints it

### Requirement: The page is exposed to the owner only

By default the listener SHALL bind a loopback address and SHALL serve only requests whose `Host` is the bound loopback authority, a loopback name (also on a wildcard bind, which listens on loopback too) or a host name listed in `pulse_web_hosts`, and requests that `Sec-Fetch-Site` or `Origin` name as cross-origin SHALL be refused `403`; no cross-origin permission header SHALL be sent. A bind to any other address SHALL be a machine setting (`pulse_web_bind`, one address) and SHALL require an access token (`pulse_web_token`); without one the service SHALL refuse the listener and keep the loop and the Markdown page working. A wildcard bind SHALL be shown as the loopback address of its family in every address the product names (`status`, `open`, the session block, the Markdown page), and none of those address lines SHALL ever carry the access token. The token SHALL be accepted as an address prefix or as the `Authorization` header, so a reverse proxy can supply it. The page SHALL use no absolute address, and the event stream SHALL pass a buffering proxy. Nothing in the repository SHALL name a real host, domain, address or machine of any installation; the host names a user publishes the page under are the machine setting `pulse_web_hosts`, and code, tests and documentation use the reserved example `pulse.example.org`.

#### Scenario: A foreign host or origin (A20)
- **WHEN** a request carries a `Host` that is neither the bound authority nor a loopback name nor listed, or an `Origin` of another site
- **THEN** it is refused `403` on every route, before anything is served, and no permission header is sent

#### Scenario: A listed host name (A20)
- **WHEN** `pulse_web_hosts` holds `pulse.example.org` and a request carries that `Host`
- **THEN** it is served like a loopback request

#### Scenario: A wildcard bind (A20)
- **WHEN** `pulse_web_bind` is `0.0.0.0` with a token set, and a request carries the `Host` `localhost` at the bound port
- **THEN** the request is served, `status` and the Markdown page name `127.0.0.1` at that port, and neither line holds the token

#### Scenario: A listed host name (A20)
- **WHEN** `pulse_web_hosts` holds `pulse.example.org` and a request carries that `Host`
- **THEN** it is served like a loopback request

#### Scenario: A non-loopback bind without a token (A20)
- **WHEN** `pulse_web_bind` names an address that is not loopback and `pulse_web_token` is unset
- **THEN** the listener is refused, `status` prints `web` `listener-failed` naming `pulse_web_token`, and the Markdown page keeps working

#### Scenario: Through a tunnel
- **WHEN** a tunnel forwards a host name of the owner to the bound loopback address
- **THEN** the page loads, fetches the board and the stream from the same origin, and follows the board with no change of the product

#### Scenario: A token on loopback
- **WHEN** `pulse_web_token` is set and the bind is loopback
- **THEN** a request without the token is `401` and one with it is served

### Requirement: Every answer carries the protective headers

Every answer SHALL carry exactly these headers: `Content-Security-Policy: default-src 'none'; script-src 'sha256-<hash of the packaged script>'; style-src 'sha256-<hash of the packaged style>'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, where the hashes are of the exact text served; `X-Frame-Options: DENY`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Cross-Origin-Resource-Policy: same-origin`; `Cache-Control: no-store`; a `Content-Type` per route (`text/html; charset=utf-8`, `application/json; charset=utf-8`, `text/event-stream; charset=utf-8`); `Content-Language: en` on `/`; and `X-Accel-Buffering: no` on `/events`.

#### Scenario: The headers of the page
- **WHEN** `/` is fetched
- **THEN** the answer carries the content security policy with both hashes computed over the script and style it serves, `X-Frame-Options` `DENY`, `nosniff`, `no-referrer`, `same-origin` resource policy and `Cache-Control` `no-store`

#### Scenario: The stream through a proxy
- **WHEN** a proxy that buffers responses forwards `/events`
- **THEN** each revision line reaches the page at once and a keep-alive comment arrives every 15 seconds

#### Scenario: Nothing is cached
- **WHEN** `/board.json` is fetched twice with a change between
- **THEN** the second answer holds the new board and both carry `Cache-Control` `no-store`

### Requirement: Fixed words are English and content is as stored

The fixed words of the web page SHALL be English whatever the board language; record text SHALL be shown exactly as stored. Times SHALL be shown in the browser's zone with the exact instant available; deadlines SHALL stay calendar dates as stored. The board language rule of `pulse-board` SHALL keep governing the Markdown page, the session block and the reply messages only.

#### Scenario: A board in the user's language on the web page (A16)
- **WHEN** the board language is the user's language and the web page is built
- **THEN** its title, counts, state and kind words, the group name "Outside projects" and its marks are English, and every summary is exactly as stored

#### Scenario: Times
- **WHEN** an item was raised at an instant and the browser's zone differs from the machine's
- **THEN** the page shows the time in the browser's zone and offers the exact instant

### Requirement: The page has the approved layout and the poster's character

The page SHALL follow the approved layout: per project, what needs the owner first, then now, recent and next of the session blocks, then the closed tail; the token SHALL be a button that copies `=<token>` to the clipboard, disabled while the item is marked "number is changing". Its look SHALL be as `src/core/pulse/web/shell.html` builds it and `tests/core/pulse/web-look.test.ts` pins it: a dark header bar with the brand (a strong large title of at least 2rem), the three counts to its right, the stream state and the notification button at the right edge, one row from 56rem and restacked in three rows below for a phone; a paper background; one card per project with its letters as a badge; the token as a flat monospace chip with an accent underline; in the item row the summary first, then the flags, then details, meanwhile and the answer. The palette SHALL be custom properties on the root element: paper `#fbfaf6`, ink `#1f1f1f`, terracotta `#cc785c` as the accent and border `#e6e1d6`; the accent SHALL be used on the token, the owner's count, the focus rings, the brand mark and the live dot only, and the literal accent value SHALL appear once in the file. The dark theme (`prefers-color-scheme`) SHALL redefine paper, ink and border and keep the accent; the type SHALL be system sans-serif; the work-line columns and the wide item row SHALL appear only from 40rem, so a phone gets one column; motion SHALL run only under `prefers-reduced-motion: no-preference`. It SHALL be plain CSS with no utility-class framework, no build step, no stylesheet link, no font face, no import and no external address in the file.

#### Scenario: The layout per project
- **WHEN** a project holds open items, session blocks and closed items
- **THEN** what needs the owner is first, then now, recent and next, then the closed tail, in the order of the Markdown page

#### Scenario: The copy button
- **WHEN** the owner presses the token button of item `osb4`
- **THEN** the clipboard holds `=osb4`; while the item is marked "number is changing" the button is disabled and copies nothing

#### Scenario: The palette, the accent and the width
- **WHEN** the page is rendered in the light and the dark theme, at phone width and from 56rem
- **THEN** the colours are the palette above with the accent on the token, the owner's count, the focus ring, the brand mark and the live dot only, the dark theme keeps the accent, below 56rem the header is restacked in rows and one column holds the page, and from 56rem the header is one row

### Requirement: The page asks for the permission to notify

A button on the page SHALL ask for the browser's permission to show notifications on a click; notifications SHALL be off until the permission is granted, and the browser's remembered choice SHALL be shown by the button's state. Where the browser allows no notification (the page neither on a loopback origin nor over HTTPS, or no notification API) the button SHALL be replaced by one line that says why. No service worker and no push service SHALL be used; notifications SHALL need the tab open.

#### Scenario: The button (A21)
- **WHEN** the owner presses the button and grants the permission
- **THEN** notifications are on, and at the next load the button shows the remembered grant

#### Scenario: Permission denied (A21)
- **WHEN** the permission is denied
- **THEN** the page works as before, raises nothing and shows the state of the button

#### Scenario: Not allowed by the browser
- **WHEN** the page is opened over plain HTTP from a host name that is not loopback
- **THEN** the button is replaced by one line that says notifications need the machine itself or HTTPS

### Requirement: Notifications compare two revisions of the board

The page SHALL compare the board it shows with the board it receives and raise one notification per change id: one for each item that comes to need the owner and one for each item whose `last_change` differs, except a close, a withdrawal or an archive. The body of every notification SHALL be the `text` of that entry as stored. None SHALL be raised for work lines, the first load or a reconnect with nothing new. A click SHALL bring the tab to the item; change texts are never shown on the page.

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
