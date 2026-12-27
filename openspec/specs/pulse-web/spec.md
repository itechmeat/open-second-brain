# pulse-web Specification

## Purpose

State what the live web page of the pulse board serves and to whom, how it follows the board, how it looks, and which two writes the owner can make on it.

## Requirements

### Requirement: The watch service serves the live web page

The watch service of `pulse-watch` SHALL also serve the board as a live web page on every machine where the machine setting `pulse_web` is `on` (the default); the service SHALL run for this reason alone, beside the writer role, and every machine SHALL serve its own complete board from its own snapshot. A failed listener SHALL leave the loop, the polling and the Markdown page working.

#### Scenario: The board with every session closed (A16)
- **WHEN** every agent session is closed, the service runs, and the owner opens the address `o2b brain pulse watch status` prints
- **THEN** the page shows the board with the same groups, order, tokens and counts as the Markdown page

#### Scenario: The listener fails
- **WHEN** the listener cannot be created
- **THEN** the loop keeps running, the Markdown page keeps following the board, `status` prints `web` `listener-failed`, and the listener is not tried again before the settings change or the next start

#### Scenario: A machine that only serves the page
- **WHEN** a machine that holds no writer role runs the service with the web page enabled
- **THEN** the page shows every project of the board, and no `pulse.md` is written there

### Requirement: The status tells the state of the web listener

`o2b brain pulse watch status` SHALL tell `web` `off`, `not-running` (no service of this store runs on this machine), `starting`, `listener-failed` (with the reason in `web_message`) and `running` (with the bound address in `web_address`) apart, and `snapshot` `complete` or `incomplete` with them; while a service runs, `status` SHALL read these from the service's state file `pulse/watch-state.json` in the board's device-local state.

#### Scenario: A listener that failed

- **WHEN** the listener could not bind and the owner runs `o2b brain pulse watch status`
- **THEN** it prints `web` `listener-failed` with the reason in `web_message`

### Requirement: The web service does not start without its state file

A service that serves the web page and cannot write its state file SHALL NOT start: the command SHALL exit 78 with the reason.

#### Scenario: The state file cannot be written
- **WHEN** the service is started and its state file cannot be written
- **THEN** the command exits 78 with a message naming the reason, and no loop and no listener run

### Requirement: The settings of the web page are read at every check

The four web page settings (`pulse_web`, `pulse_web_bind`, `pulse_web_hosts`, `pulse_web_token`) SHALL be read at every check while the service runs: a changed access token or host list SHALL go into the running listener and end every open event stream, and a change of `pulse_web`, of the bind address or of a refusal SHALL close the listener and open it again by the port rule at that check.

#### Scenario: The token changes while the page is open
- **WHEN** `pulse_web_token` is changed while the service runs and a tab holds an event stream open
- **THEN** at the next check the open stream is ended, the tab reconnects, and a request with the former token is `401` from that check on

#### Scenario: The bind address changes while the service runs
- **WHEN** `pulse_web_bind` or `pulse_web` is changed while the service runs
- **THEN** at the next check the listener is closed and opened again by the port rule at the new setting

### Requirement: The web page opens by command only

The service that serves the web page SHALL start at login through the installer's unit; where no unit is on the machine, a session start SHALL start it detached without waiting for it, and `o2b brain pulse open` SHALL start it when needed and open the browser at the page; no tab SHALL be opened otherwise.

#### Scenario: The page opens by command
- **WHEN** the owner runs `o2b brain pulse open` and no service runs
- **THEN** the service is started detached, the browser opens the page, and no other command opens a tab

### Requirement: The service answers its reads and two writes

The listener SHALL answer `GET` and `HEAD` on four routes: `/` (the packaged page), `/board.json` (the board JSON), `/events` (the event stream) and `/health`, `GET` and `HEAD` on the files of the installable page, and `POST` on two routes: `/order`, which replaces the order of the projects, and `/seen`, which marks one notice as seen. Nothing else SHALL be answered, configured or stopped through the page: no ask is answered or ended through it.

#### Scenario: Only POST on the write
- **WHEN** a request with the method GET, HEAD, PUT or OPTIONS reaches `/order` or `/seen`
- **THEN** it is refused `405` with `Allow: POST`, and nothing is written

### Requirement: The health document names the product and no board data

`/health` SHALL be one JSON document with `product`, `protocol` 2, `version`, `instance`, `store`, a fingerprint of the store id, and `proof`; no revision, no snapshot state and no board data.

#### Scenario: The health document
- **WHEN** a start of the service asks `GET /health` of a running service of the same store
- **THEN** the answer's `product` is `open-second-brain`, `protocol` is 2, `version` is the software version, `instance` names that listener, `store` is a fingerprint of the store id, `proof` is `null` without a challenge, and the document names neither a revision nor the state of the snapshot

### Requirement: The files of the installable page are fixed routes

The files of the installable page SHALL be `/manifest.webmanifest`, `/icon-192.png`, `/icon-512.png`, `/icon-maskable-512.png` and `/apple-touch-icon.png` ("The page can be installed as an application").

#### Scenario: A file of the installable page

- **WHEN** a browser requests `/manifest.webmanifest` with `GET`
- **THEN** the listener answers with the packaged manifest

### Requirement: Other methods and paths are refused

`POST` on any route but `/order` and `/seen`, and any method other than `GET` and `HEAD` there, SHALL be refused `405` with `Allow: GET, HEAD`; any method but `POST` on `/order` or `/seen` SHALL be refused `405` with `Allow: POST`; any other path SHALL be `404`.

#### Scenario: Only GET and HEAD (A20)
- **WHEN** a request with the method POST, PUT or DELETE reaches `/`, `/board.json`, `/events`, `/health`, `/manifest.webmanifest` or an icon
- **THEN** it is refused `405` with `Allow: GET, HEAD`, and nothing is written

#### Scenario: An unknown path
- **WHEN** a request reaches `/settings`, `/stop` or `/answer`
- **THEN** it is `404` with the same headers as every answer

### Requirement: An access token guards every route but the health document

With an access token set, every route SHALL be served on the `Authorization` header `Bearer <token>` and, the manifest apart, also under the prefix `/<token>`; a request with neither SHALL be `401`, except on `/health`, which needs no token so that a second start can prove the first with a token set.

#### Scenario: The health document needs no token
- **WHEN** `pulse_web_token` is set and a start asks `GET /health` with no prefix and no header
- **THEN** it is served, and a request to any other route the same way is `401`

#### Scenario: A token on loopback
- **WHEN** `pulse_web_token` is set and the bind is loopback
- **THEN** a request without the token is `401` and one with it is served

### Requirement: The page is one packaged document that inserts record text as text only

The page SHALL be one packaged HTML document with fixed inline style and script, no external font, script or request, which fetches `/board.json` and builds the page with DOM methods. Every string that comes from a record SHALL be inserted as text and never as markup, into a script or into an attribute that loads a resource or that runs code. Only a link in the details SHALL make an address of it. Without script the document SHALL say where the Markdown page is.

#### Scenario: Markup in every field (A18)
- **WHEN** `</script>`, markup with an event handler, an image address, Markdown and mixed right-to-left text are put into every record-derived field
- **THEN** the page shows each as literal text, apart from the blocks, marks and links of the details, runs nothing, makes no request outside its origin, and a token button copies only its token

#### Scenario: The same after a live update (A18)
- **WHEN** the board changes while the page is open and the new board holds the same texts
- **THEN** the rebuilt page shows them in the same way

#### Scenario: Without script
- **WHEN** the page is opened with scripts switched off
- **THEN** it says where the Markdown page is and makes no request but its own

### Requirement: The page marks its language and the direction of its text

The document element of the page SHALL have `lang="en"`; record text SHALL sit in an element with `dir="auto"`; tokens and times in one with `dir="ltr"`.

#### Scenario: Direction of a summary

- **WHEN** the page shows an item whose summary is written from right to left
- **THEN** the summary sits in an element with `dir="auto"` and the token in one with `dir="ltr"`

### Requirement: The order, the groups and the counts of the board JSON come from the snapshot

The board JSON SHALL be built from the same snapshot as the Markdown page, in the same order, with each item carrying the section it is shown in (`open`, `answered`, `news` for an open notice, `closed`) and whether it needs the owner, which a notice never does, so that the browser computes none of the order, the groups, the marks or the counts itself.

#### Scenario: The same board as the Markdown page (A16)
- **WHEN** the board JSON and the Markdown page are produced from one snapshot
- **THEN** the groups, their order, the tokens and the counts are the same, and each item's section is the one it is shown in on the page

#### Scenario: Asks and notices in the document
- **WHEN** a project holds two open questions, one answered notice and three open notices, one of them recorded with a deadline by 2.3.1
- **THEN** the counts hold `waiting_for_owner` 2 and `news` 3, the questions have section `open` and need the owner, the answered notice has section `answered`, the open notices have section `news`, need no owner and come from the newest to the oldest after the answered item, and every notice has `deadline` `null` and `stale` `false`, also one whose agent has been silent for four days

### Requirement: The board JSON carries every field the page shows of an item

The board JSON SHALL carry the groups with their session blocks and items (token, former token and the seven-day mark, "number is changing", kind, state, waiting, blocked, stale, never true for a notice, agent, times, deadline, `null` for a notice, summary, details, meanwhile, the answer of a closed item).

#### Scenario: Fixed words in English, content as stored (A16)
- **WHEN** the items' texts are written in the user's language and the page is built from the board JSON
- **THEN** every fixed word of the page is English and every summary is exactly as stored

### Requirement: The board JSON carries the counts and the place of the Markdown page

The board JSON SHALL carry the counts (waiting for the owner without the notices, news, blocking work, closed recently), the time of the last change, the page's place in the vault as `markdown_page` (for example `o2b-memory/pulse.md`, or the page's file name alone when the view folder lies outside the vault, and `null` on a machine that does not write the page; never a path of the machine) and whether the notice line of a 2.2.0 writer stands.

#### Scenario: The Markdown page's place
- **WHEN** the view folder lies inside the vault, and again when it lies outside it
- **THEN** `markdown_page` is the page's place inside the vault in the first case and its file name alone in the second, and no value of the document is a path of the machine

### Requirement: The board JSON holds no device id, no store id and no path of the machine

The board JSON SHALL leave out every device id, every shard path and stat, the store id, the device of the snapshot, the spelling index and every path of the machine. Of the machine that serves the page it SHALL carry the count of the outdated servers that cannot write the board, whether that count is exact, and for each server the check named its process id, the program that runs it, its project, the last part of its working folder, the running and the installed version, when it started and when it was refused, a fact that is not known as `null`; never a path, a command line or a session id.

#### Scenario: No id and no path of the machine
- **WHEN** the board JSON is read
- **THEN** no key or value holds a device id, a shard path, the store id or a path of the machine, and no key is named `source`, `device`, `updated_device` or `lines_device`

### Requirement: The board JSON carries the newest change of an item only

Each item of the board JSON SHALL carry `last_change`, the newest entry only of the item's recent changes, with `id`, `at`, `op` and `text`, or `null` when the item holds none. Every older entry and the key `diff` SHALL be left out. `last_change` SHALL be used for the browser notifications and, by its `id`, as the change a seen mark names; the page SHALL never show it or any change text.

#### Scenario: The newest entry only (A22)
- **WHEN** an item holds ten entries of recent changes and the board JSON is built
- **THEN** the item carries `last_change` with the `id`, `at`, `op` and `text` of the newest entry alone, no key `diff`, and the page built from the document shows no change text

#### Scenario: The change a mark names
- **WHEN** the owner presses the seen control of a notice whose `last_change` has the id of its latest edit
- **THEN** the mark the page sends names that id, and no other field of the document is needed for it

### Requirement: The page follows the board by revision

The service SHALL keep a revision counter from zero at its start and raise it by one whenever the board document the browser would get changes, including from none to the first complete one once a listener serves; a check that builds the same document SHALL raise nothing. A write made on this machine SHALL reach the page without waiting for the interval, by the wake channel of `pulse-watch`; a synced write SHALL follow within one interval.

#### Scenario: A local write (A17)
- **WHEN** a tab is open and a write is made on this machine with the interval at 60 seconds
- **THEN** the page shows the write with no reload within one second of the write's answer

#### Scenario: The first complete board
- **WHEN** the service starts with a snapshot that cannot be read whole and a listener serving, and a later check writes the first complete board
- **THEN** the revision is raised and the open tab fetches the board

### Requirement: The event stream carries revisions and no board content

The event stream SHALL write, at once on every connection, one line naming the current revision, then one line at every raise, and a keep-alive comment every 45 seconds; no board content SHALL travel on the stream.

#### Scenario: The stream carries no board
- **WHEN** the event stream is read for a minute while the board changes
- **THEN** every line names a revision only, and a keep-alive comment arrives at least once

### Requirement: The event streams are bounded

At most 32 event streams SHALL be open at once per service; the 33rd connection SHALL be `503` with the page's headers, and a stream whose reader does not take what is written SHALL be closed by the service.

#### Scenario: Too many streams
- **WHEN** 33 connections are open on `/events` of one service
- **THEN** the first 32 are served and the 33rd is `503` with the page's headers; once one of them closes, the next connection is served

#### Scenario: A reader that takes nothing
- **WHEN** a connection on `/events` reads nothing of what the service writes to it
- **THEN** the service closes that stream, and the other streams keep theirs

### Requirement: The page keeps the last board while it is disconnected

The page SHALL fetch the whole board on every line, keep the last board on screen while it waits and while disconnected, and say that it is disconnected with the time of the board it shows. A new connection SHALL therefore always end on the latest board with no further write.

#### Scenario: Cut, restart, restored (A17)
- **WHEN** the tab's connection is cut, the board is changed, the service is restarted and nothing else is written
- **THEN** the tab reconnects by itself, fetches the board at the revision it is told on connecting, and ends on the latest board

#### Scenario: Disconnected
- **WHEN** the connection is cut and the service does not answer
- **THEN** the page keeps the last board and shows one line that says the updates are disconnected and names the time of that board

### Requirement: A failed fetch of the board is tried again

A fetch of the board that fails SHALL be tried again after 1, 2 and 4 seconds and then every 10 seconds, until it succeeds or the stream drops; while the page holds a board older than the revision the stream last announced, its stream line SHALL say "updating" and not "live".

#### Scenario: The board cannot be fetched
- **WHEN** the stream announces a revision and the fetch of the board fails
- **THEN** the fetch is tried again after 1, 2 and 4 seconds and then every 10 seconds, the previous board stays on screen, and the stream line says "updating" until the announced board is on screen

### Requirement: The port moves when taken, and the product proves itself

The listener SHALL bind the address of `pulse_web_bind`, by default the loopback address. It SHALL try the port it remembers from its last start, else 7857, then the next nine ports up to 7866, then a port the system chooses; it SHALL remember the port it bound, and `status`, `open`, the session block and, on the writer machine, the Markdown page SHALL name the bound address. It SHALL never kill, share or reuse another program's port.

#### Scenario: Another program holds the default port (A19)
- **WHEN** another program holds 7857 and the service starts
- **THEN** the service binds 7858, `status` prints that address, and the other program is left alone

#### Scenario: The remembered port
- **WHEN** the service last bound 7859 and starts again with 7857 free
- **THEN** it binds 7859 again and `status` prints it

### Requirement: An occupant of a port proves that it is this product

A taken port SHALL be taken as this product only when the occupant answers a challenge with a proof computed from a secret of the device-local state of the same store: `GET /health` with a fresh nonce, answered by an HMAC-SHA256 over the store id, the port the question was sent to and the nonce, whose `/health` names the product and the fingerprint of the same store; a reply of the occupant SHALL be read up to 4096 bytes, and a longer one is not this product. A reply that merely names the product SHALL NOT be taken as proof.

#### Scenario: A proof of another port
- **WHEN** a program on 7857 relays to a listener of this product on 7858 the challenge it receives
- **THEN** the proof names the port 7858, so it does not verify for 7857, and the start moves to the next port

#### Scenario: A program that names the product (A19)
- **WHEN** a program on 7857 answers every request with the product's name and no valid proof
- **THEN** the service binds the next port and reports that one

### Requirement: A second start of the service reports the first

A start of the service SHALL first read the store's state file: when it names a running service, no second listener SHALL start and the start SHALL report the first. A start that found none and claimed the store SHALL NOT defer to a port's occupant afterwards: a port proven to be this product for this store is named in the log and passed over by the port rule, and the former service stops at its next check when the claimant runs.

#### Scenario: A second start (A19)
- **WHEN** the service is started again for the same store while the first runs
- **THEN** the second start finds the first by the state file, starts no second listener and reports the first's address

### Requirement: The session block names the address when it fits

The session block SHALL stay within its size budget; when the address does not fit, the block SHALL omit it and `status` SHALL name it.

#### Scenario: An address that does not fit

- **WHEN** the session block with the address would exceed its size budget
- **THEN** the block omits the address and `status` names it

### Requirement: By default only programs of the machine reach the page

By default the listener SHALL bind a loopback address and SHALL serve only requests whose `Host` is the bound loopback authority, a loopback name (also on a wildcard bind, which listens on loopback too) or a host name listed in `pulse_web_hosts`. No cross-origin permission header SHALL be sent. Without an access token the service SHALL NOT tell the users and programs of the machine apart: each of them can read the page and send its two writes. A proxy or a tunnel that supplies the token, or forwards a listed name while no token is set, SHALL be taken as the access control of everyone it lets through.

#### Scenario: A foreign host or origin (A20)
- **WHEN** a request carries a `Host` that is neither the bound authority nor a loopback name nor listed, or an `Origin` of another site
- **THEN** it is refused `403` on every route, before anything is served, and no permission header is sent

#### Scenario: A listed host name (A20)
- **WHEN** `pulse_web_hosts` holds `pulse.example.org` and a request carries that `Host`
- **THEN** it is served like a loopback request

### Requirement: A cross-origin request is refused

A request whose `Sec-Fetch-Site` or `Origin` names a cross-origin request SHALL be refused `403`, except that a `GET` top-level navigation to the page shell SHALL skip only the `Sec-Fetch-Site` check when the routed path, after removing a configured token prefix, is exactly `/`, `Sec-Fetch-Mode` is `navigate` and `Sec-Fetch-Dest` is `document`.

#### Scenario: The installed application starts from a home screen

- **WHEN** a top-level `GET /` navigation carries `Sec-Fetch-Site: cross-site`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document` and `Sec-Fetch-User: ?1`, with no `Origin`
- **THEN** the packaged page shell is served with `200` and `text/html`

#### Scenario: A cross-site navigation to a data route is refused

- **WHEN** a top-level navigation with cross-site fetch marks reaches `/board.json`, `/events`, `/manifest.webmanifest` or an icon
- **THEN** it is refused `403 forbidden origin`

#### Scenario: A framed load of the shell is refused

- **WHEN** a cross-site request to `/` has `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest` `iframe`, `frame`, `embed` or `object`
- **THEN** it is refused `403 forbidden origin`

#### Scenario: Other cross-site requests to the shell are refused

- **WHEN** a cross-site request to `/` has `Sec-Fetch-Mode: cors` or `no-cors`, or uses `HEAD` with navigation marks
- **THEN** it is refused `403 forbidden origin`

### Requirement: The exception for a navigation to the page is narrow

The `Origin` check SHALL still apply to a top-level navigation that skips the `Sec-Fetch-Site` check. `HEAD` SHALL NOT receive the exception. The exception SHALL NOT apply to data routes, installable files, health or writes.

#### Scenario: A navigation with a foreign origin is refused

- **WHEN** a qualifying top-level navigation to `/` carries an `Origin` from another site
- **THEN** it is refused `403 forbidden origin`

### Requirement: A bind beyond loopback needs an access token

A bind to an address that is not loopback SHALL be a machine setting (`pulse_web_bind`, one address) and SHALL require an access token (`pulse_web_token`); without one the service SHALL refuse the listener and keep the loop and the Markdown page working.

#### Scenario: A non-loopback bind without a token (A20)
- **WHEN** `pulse_web_bind` names an address that is not loopback and `pulse_web_token` is unset
- **THEN** the listener is refused, `status` prints `web` `listener-failed` naming `pulse_web_token`, and the Markdown page keeps working

### Requirement: No address line carries the access token

A wildcard bind SHALL be shown as the loopback address of its family in every address the product names (`status`, `open`, the session block, the Markdown page), and none of those address lines SHALL ever carry the access token.

#### Scenario: A wildcard bind (A20)
- **WHEN** `pulse_web_bind` is `0.0.0.0` with a token set, and a request carries the `Host` `localhost` at the bound port
- **THEN** the request is served, `status` and the Markdown page name `127.0.0.1` at that port, and neither line holds the token

### Requirement: The page works behind a proxy

The access token SHALL be accepted as an address prefix or as the `Authorization` header, so a reverse proxy can supply it. The page SHALL use no absolute address, and the event stream SHALL pass a buffering proxy.

#### Scenario: Through a tunnel
- **WHEN** a tunnel forwards a host name of the owner to the bound loopback address
- **THEN** the page loads, fetches the board and the stream from the same origin, and follows the board with no change of the product

### Requirement: No real host is named in the repository

Nothing in the repository SHALL name a real host, domain, address or machine of any installation; the host names a user publishes the page under are the machine setting `pulse_web_hosts`, and code, tests and documentation use the reserved example `pulse.example.org`.

#### Scenario: An example host

- **WHEN** a test or a page of the documentation needs a published host name
- **THEN** it uses `pulse.example.org`

### Requirement: Every answer carries the protective headers

Every answer SHALL carry exactly these headers: the content security policy of the page, `X-Frame-Options: DENY`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Cross-Origin-Resource-Policy: same-origin`; `Cache-Control` and `Content-Type` as stated for the route; `Content-Language: en` on `/`; `X-Accel-Buffering: no` on `/events`; `Allow` on a `405`; `Retry-After` where a route states it; and, on the files of the installable page, `ETag`.

#### Scenario: The headers of the page
- **WHEN** `/` is fetched
- **THEN** the answer carries the content security policy with both hashes computed over the script and style it serves, `img-src data: 'self'` and `manifest-src 'self'`, `X-Frame-Options` `DENY`, `nosniff`, `no-referrer`, `same-origin` resource policy and `Cache-Control` `no-store`

#### Scenario: The stream through a proxy
- **WHEN** a proxy that buffers responses forwards `/events`
- **THEN** each revision line reaches the page at once and a keep-alive comment arrives every 45 seconds

### Requirement: The content security policy allows only the packaged page

Every answer SHALL carry `Content-Security-Policy: default-src 'none'; script-src 'sha256-<hash of the packaged script>'; style-src 'sha256-<hash of the packaged style>'; img-src data: 'self'; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, where the hashes are of the exact text served.

#### Scenario: The policy of the page

- **WHEN** a browser requests `/`
- **THEN** the policy holds the hash of the script and of the style exactly as served

### Requirement: The policy allows the tab icon and the installable page

In the content security policy `img-src data:` SHALL allow the page's tab icon, which the page carries inline, and `img-src 'self'` and `manifest-src 'self'` SHALL allow the manifest of the installable page and the icons it names, which the browser loads under the page's policy.

#### Scenario: The icons of the installable page

- **WHEN** a browser reads the manifest and the icons it names under the policy of the page
- **THEN** the policy refuses none of them

### Requirement: Nothing but the installable files is cached

Every answer SHALL carry `Cache-Control: no-store`, except on the files of the installable page, which change only with the software and carry `Cache-Control: private, no-cache` and an `ETag` of their bytes, and answer `304` with no body to a request whose `If-None-Match` names it.

#### Scenario: The files of the installable page are checked again on every use
- **WHEN** `/icon-192.png` is fetched, and then fetched again with `If-None-Match` naming the `ETag` of the first answer
- **THEN** the first answer is `200` with `Cache-Control` `private, no-cache` and the protective headers, and the second is `304` with no body

#### Scenario: Nothing is cached
- **WHEN** `/board.json` is fetched twice with a change between
- **THEN** the second answer holds the new board and both carry `Cache-Control` `no-store`

### Requirement: Every answer names its content type

Every answer SHALL carry a `Content-Type` per route (`text/html; charset=utf-8`, `application/json; charset=utf-8`, `text/event-stream; charset=utf-8`, `application/manifest+json`, `image/png`, `text/plain; charset=utf-8` on a refusal, apart from the `503` of `/board.json`, which is JSON).

#### Scenario: A refusal

- **WHEN** a request is refused, and in another case `/board.json` has no board to serve
- **THEN** the `Content-Type` of the refusal is `text/plain; charset=utf-8`, and that of the `503` of `/board.json` is `application/json; charset=utf-8`

### Requirement: Fixed words are English and content is as stored

The fixed words of the web page SHALL be English whatever language the texts are in; record text SHALL be shown exactly as stored. Times SHALL be shown in the browser's zone with the exact instant available; deadlines SHALL stay calendar dates as stored.

#### Scenario: Items in the user's language on the web page (A16)
- **WHEN** the items' texts are written in the user's language and the web page is built
- **THEN** its title, counts, state and kind words, the group name "Outside projects" and its marks are English, and every summary is exactly as stored

#### Scenario: Times
- **WHEN** an item was raised at an instant and the browser's zone differs from the machine's
- **THEN** the page shows the time in the browser's zone and offers the exact instant

### Requirement: The page has the approved layout and the poster's character

The look of the page SHALL be as `src/core/pages/pulse/web/shell.html` builds it and `tests/core/pulse/web-look.test.ts` pins it. The page SHALL follow the approved layout: per project, what needs the owner first, then the open notices in a block of their own, then now, recent and next of the session blocks, then the closed tail; the token SHALL be a button that copies `=<token>` to the clipboard, disabled while the item is marked "number is changing".

#### Scenario: The layout per project
- **WHEN** a project holds open asks, open notices, session blocks and closed items
- **THEN** what needs the owner is first, then the block of notices, then now, recent and next, then the closed tail, in the order of the Markdown page

#### Scenario: The copy button
- **WHEN** the owner presses the token button of item `osb4`
- **THEN** the clipboard holds `=osb4`; while the item is marked "number is changing" the button is disabled and copies nothing

### Requirement: The page has a header bar and one card per project

The page SHALL have a dark header bar with the brand (a strong large title of at least 2rem), the four counts to its right (waiting for you, news, blocking work, closed recently), the stream state and the notification button at the right edge, one row from 56rem and restacked in three rows below for a phone; a paper background; one card per project with its letters as a badge.

#### Scenario: The header on a wide screen and on a phone

- **WHEN** the page is shown at 60rem and at 24rem
- **THEN** the header is one row at the first width and three rows at the second

### Requirement: An item row shows the summary first

An item row SHALL show the token as a quiet monospace token, and the kind icon and the summary first, then details and meanwhile when opened, and the answer.

#### Scenario: A row with details

- **WHEN** an open item with details is shown and not opened
- **THEN** its row shows the kind icon, the summary and the token, and the details follow when it is opened

### Requirement: The accent of the palette has few uses

The palette SHALL be custom properties on the root element: paper `#fbfaf6`, ink `#1f1f1f`, terracotta `#cc785c` as the accent and border `#e6e1d6`; the accent SHALL be used on the token, the owner's count, the focus rings, the brand mark and the live dot only, and the literal accent value SHALL appear once in the file.

#### Scenario: The palette, the accent and the width
- **WHEN** the page is rendered in the light and the dark theme, at phone width and from 56rem
- **THEN** the colours are the palette above with the accent on the token, the owner's count, the focus ring, the brand mark and the live dot only, the kind colours on the kind icons and the badges of the chips only, the dark theme keeps the accent, below 56rem the header is restacked in rows and one column holds the page, and from 56rem the header is one row

#### Scenario: The news count takes no accent
- **WHEN** the header shows a news count
- **THEN** its number is drawn in the header's plain ink, and the accent stays on the owner's count alone

### Requirement: Focus rings and kind colours keep their contrast

On an item row tinted by its state (blocked, highlighted) the focus ring SHALL be drawn in a darker tone of the accent, a custom property of the same root element, at 3:1 or more against the row's fill in both themes; elsewhere the ring stays the accent. The kind colours (question, notice, approval, action) SHALL be custom properties of the same root element with a light and a dark value, used by the kind icons and the badges of the chips only, each at least 3:1 against the card in both themes.

#### Scenario: A blocked row with the focus

- **WHEN** the focus stands on a row tinted as blocked
- **THEN** its ring is the darker tone, at 3:1 or more against the fill of the row in both themes

### Requirement: The page follows the theme, the width and the motion setting

The dark theme (`prefers-color-scheme`) SHALL redefine paper, ink and border and keep the accent; the type SHALL be system sans-serif; the work-line columns and the wide item row SHALL appear only from 40rem, so a phone gets one column; motion SHALL run only under `prefers-reduced-motion: no-preference`.

#### Scenario: A phone with reduced motion

- **WHEN** the page is shown below 40rem with `prefers-reduced-motion: reduce`
- **THEN** it has one column and nothing moves

### Requirement: The page is styled by plain CSS in one file

The page SHALL be styled by plain CSS with no utility-class framework, no build step, no stylesheet link, no font face, no import and no external address in the file.

#### Scenario: The styles of the file

- **WHEN** the look test reads the packaged file
- **THEN** it finds no stylesheet link, no font face, no import and no external address

### Requirement: The page asks for the permission to notify

A button on the page SHALL ask for the browser's permission to show notifications on a click; notifications SHALL be off until the permission is granted. With the permission granted the button SHALL switch them off and on again, the page SHALL keep that choice in the browser's local storage, and the button's state SHALL show it. Where the browser allows no notification (the page neither on a loopback origin nor over HTTPS, or no notification API) the button SHALL be replaced by one line that says why. No service worker and no push service SHALL be used; notifications SHALL need the tab open.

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

The page SHALL compare the board it shows with the board it receives and raise one notification per change id: one for each item that comes to need the owner, one for each notice that becomes news, and one for each item whose `last_change` differs, except a close, a withdrawal or an archive. None SHALL be raised for work lines, the first load or a reconnect with nothing new.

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

#### Scenario: An edit of an open notice
- **WHEN** an agent corrects the summary of an open notice with a change text
- **THEN** one notification titled with the project and the word `edited` has that text as its body

#### Scenario: A notice marked seen
- **WHEN** the owner marks a notice seen, in this tab or in another
- **THEN** no notification is raised

#### Scenario: A notice replaced by a successor
- **WHEN** a write raises a notice or ask with `replaces` naming an open notice, or edits an open notice with `replaces`
- **THEN** one notification is raised for the successor ("news", "needs you" or "edited" by its kind and op), and none is raised for the replaced notice

### Requirement: A notification is titled by what happened and holds the stored text

A notice SHALL never be titled "needs you": a notice that becomes news SHALL be titled with the project and "news". The body of every notification SHALL be the `text` of the change entry it is raised for, as stored. A click on a notification SHALL bring the tab to the item; change texts are never shown on the page.

#### Scenario: A raised notice
- **WHEN** the permission is granted and an agent of project `alpha` raises a notice with the change text `The import fix is merged`
- **THEN** one notification titled "Pulse: alpha: news" has that text as its body, and none is titled "needs you"

#### Scenario: Every title starts with Pulse and none names the product
- **WHEN** notifications are raised for an item that comes to need the owner, for a notice that becomes news and for an edit, whatever language their texts are in
- **THEN** their titles are "Pulse: <project> needs you", "Pulse: <project>: news" and "Pulse: <project>: edited", each starting with the word "Pulse" once, and no title holds "Open Second Brain"

### Requirement: The order route takes only a same-origin request

`POST /order` SHALL refuse, in this order and before anything is written: a method other than `POST` (`405`); with a token set, a request with neither the prefix nor the header (`401`); a `Host` that is neither the bound authority nor a listed name (`403`); a request without an `Origin` equal to its own origin, or with a `Sec-Fetch-Site` other than `same-origin` (`403`). No answer SHALL carry a cross-origin permission header.

#### Scenario: A request forged by another page
- **WHEN** a page of another site posts to `/order`, as a form or with a script
- **THEN** a form post is refused `403` for its origin, a script's request with JSON never leaves the browser because the preflight is `405` with no permission header, and the order is unchanged

#### Scenario: A rebinding host name
- **WHEN** a request reaches `/order` through a name that resolves to the loopback address but is neither the bound authority nor listed, with an `Origin` equal to that name
- **THEN** it is refused `403` for its host, and the order is unchanged

#### Scenario: Without the token
- **WHEN** `pulse_web_token` is set and a same-origin request posts to `/order` without the prefix or the header
- **THEN** it is refused `401`, and the order is unchanged

### Requirement: The order route takes only a small list of ids

After the checks of origin, `POST /order` SHALL refuse a `Content-Type` other than `application/json` (`415`), a third body while two are read (`503`, charging nothing), the eleventh write within a minute (`429` with `Retry-After`), a body larger than the largest valid order with every character of its ids escaped (`413`), a body not whole five seconds after its admission (`408`), and a body that is not one object with exactly the key `order`, at most 64 ids of the setting's shape (`400`).

#### Scenario: A form post with a forged origin
- **WHEN** a request with the page's own origin posts the order as `text/plain`
- **THEN** it is refused `415`, and the order is unchanged

#### Scenario: A slow body
- **WHEN** a chunked body is sent with no length, and does not end
- **THEN** it is refused `413` as soon as it is larger than the largest valid order, or `408` five seconds after its read began however often it sends a chunk, and its reader is let go

#### Scenario: The largest valid order
- **WHEN** the page posts 64 ids of the longest valid form, each an `old:` key of 64 code units, every character of each written as a six-byte JSON escape
- **THEN** the body is read whole, within the allowance, and the order is saved

#### Scenario: Requests turned away while two bodies are read
- **WHEN** two bodies are being read and eight more requests arrive
- **THEN** each of the eight is refused `503` and charges nothing, so a write after the two bodies end is saved

#### Scenario: Too many writes
- **WHEN** an eleventh write arrives within a minute
- **THEN** it is refused `429` with `Retry-After`, and the order is unchanged

### Requirement: The order route writes the order and announces it

`POST /order` SHALL refuse `503`, writing nothing, when the board cannot be read whole or the configuration names another store than the service's. Else it SHALL drop ids that name nothing and repeats, write the rest with human authority to the service's store (nothing for an empty list), and answer `204` with no body. No answer SHALL carry board text. The service SHALL then check the board at once.

#### Scenario: A good write
- **WHEN** the page posts `{"order":["<id of gamma>","outside","<unknown id>"]}` from its own origin with the token
- **THEN** the answer is `204` with no body, the order names `gamma` and "Outside projects", the unknown id is dropped, and an open page reorders without a reload

### Requirement: The owner drags the project chips

Every chip SHALL move by pointer events (mouse, pen, finger), a group 2.2.0 wrote included, starting after 6 pixels with a mouse or a pen and after a 350 ms press with a finger, so a tap still jumps. The lifted chip and an insertion mark SHALL show; the row SHALL scroll near its edge on a phone. A drop SHALL reorder the chips and the cards at once and post the order. A board arriving while a chip is pressed or dragged SHALL wait until the press or the drag ends.

#### Scenario: A drag with the mouse
- **WHEN** the owner drags the third chip before the first
- **THEN** the chips and the cards show the third project first at once, and the page posts the new order

#### Scenario: The last chip and the row's ends
- **WHEN** the owner drags the last chip, a group 2.2.0 wrote, to the first place, and the first chip past the row's end
- **THEN** each lands where it was dropped, as the insertion mark showed

#### Scenario: A tap still jumps
- **WHEN** the owner taps a chip without moving
- **THEN** the page scrolls to that project's card and nothing is posted

#### Scenario: A board between the press and the first move
- **WHEN** the owner presses a chip, a board update arrives, and the pointer then moves
- **THEN** the chip lifts and moves as usual, and the update is shown at the drop

### Requirement: A keyboard move ends when the focus leaves the chip

A keyboard-lifted chip SHALL be put back as Escape puts it back, nothing saved, when the focus moves to anything else (a click elsewhere, Tab) or a pointer is pressed outside it; a board that waited SHALL then be shown. The page's own moves of the chip SHALL NOT end the move.

#### Scenario: A click on the page's background
- **WHEN** a chip is lifted with Space and moved, and the owner clicks the page's background
- **THEN** the chip is back in its place, it is no longer lifted, and nothing is posted

### Requirement: A live update keeps the keyboard focus

When the page renders a board or moves the chips, the keyboard focus SHALL stay on the control of the same thing (the chip of a project, the summary or the token of an item, the seen control of a notice, a project's news, closed or work lines line, a card's title) while that control is still on the page; a live update SHALL NOT move the focus to the page's body.

#### Scenario: A keyboard drop and the update that follows
- **WHEN** the owner moves a chip with Space, an arrow and Space, and the update the save causes rebuilds the chips
- **THEN** the rebuilt chip of the same project has the keyboard focus

#### Scenario: A board that arrives while a seen control has the focus
- **WHEN** the focus is on the seen control of a notice and a board arrives that still holds that notice
- **THEN** the rebuilt seen control of the same notice has the keyboard focus

### Requirement: A drag nobody holds is given up

A drag, a keyboard-lifted chip included, SHALL be given up, the chip back in its place and the waiting board shown, when the page is hidden, the window loses the focus, or a pointer drag loses its pointer capture. A gesture begun on another chip SHALL give up the one held the same way, and the gesture SHALL go on with the chip as it is on screen after the waiting board is shown.

#### Scenario: The page is hidden during a drag
- **WHEN** a chip is held, a board update waits, and the page is hidden or the window loses the focus
- **THEN** the chip goes back to its place, nothing is posted, and the waiting board is shown

#### Scenario: A gesture begun meanwhile
- **WHEN** a chip is lifted with the keyboard and the owner presses another chip with the pointer
- **THEN** the lifted chip goes back to its place, a board that waited is shown, nothing is posted for it, and the pressed chip is the one dragged

### Requirement: The owner moves a chip with the keyboard

On a focused chip, Space SHALL lift it, the arrow keys SHALL move it one place, Space SHALL drop it and post the order, and Escape SHALL put it back; each step SHALL be announced in the live region. After a drop the moved chip SHALL have the keyboard focus again, and its place SHALL be announced among the movable chips on the board on screen, a board that waited for the drop included.

#### Scenario: The keyboard
- **WHEN** a chip has the focus and the owner presses Space, the right arrow and Space
- **THEN** the chip moves one place later, each step is announced, and the page posts the new order

#### Scenario: A board arrives during a keyboard move
- **WHEN** a chip is lifted and moved, a board update waits, and the owner presses Space
- **THEN** the waiting board is shown with the move kept, the rebuilt chip of the same project has the focus, the drop is announced at its place among the chips on screen, and the page posts the new order

### Requirement: A failed save of the order is rolled back

The page SHALL send one save at a time, a move made meanwhile being sent when that save is answered. When a post is refused or fails, the page SHALL put back the last order the service confirmed, drop what waited, end a drag begun meanwhile at that order, and show one line saying the order could not be saved. On a board of more than 64 groups the first 64 SHALL move and the page SHALL say that the others follow them.

#### Scenario: A failed save
- **WHEN** the post is answered `429`
- **THEN** the chips and the cards return to the order before the move and one line says the order could not be saved

### Requirement: A save series ends on the service's order

When the last save of a series is answered, successful or not, the page SHALL show the service's order: that of a board rendered after the save was sent, else that of the board fetched once then; never an order the page kept in its own memory. A later failed save SHALL return to it.

#### Scenario: Another tab saves while a save is out
- **WHEN** the page's save is out, a board arrives that shows another tab's order, and the save is then answered `204`
- **THEN** the chips and the cards show the board's order, nothing more is posted, and a later failed save returns to that order

#### Scenario: Another tab saves the order from before the save
- **WHEN** the page's save is out, another tab saves exactly the order the page had before it, and the save is then answered `204`
- **THEN** the page shows that order, the one the service serves, and not its own move

### Requirement: A request that waits too long says so

The save, the fetch of the board and the opening of the stream SHALL each have a deadline of 10 seconds. A save past it SHALL be rolled back with the line that the order could not be saved; a fetch or a stream past it SHALL change the status to "not connected" with one line saying the page could not connect and that several open tabs of the page in one browser can cause it.

#### Scenario: Six tabs over HTTP/1.1
- **WHEN** six tabs of the page are open in one browser and the owner moves a chip in one of them
- **THEN** within 11 seconds the order is back with the line that it could not be saved, and the status says the page could not connect instead of "updating"

#### Scenario: A keyboard move begun while a save is out
- **WHEN** a save is out, the owner lifts another chip with Space and moves it, the save fails, and the owner presses Escape
- **THEN** the chips stay in the order the service confirmed, and no unsaved order comes back

### Requirement: The closed tail opens on demand

The closed tail of a project SHALL be collapsed by default to one line with its count, opened and closed by a click, Enter or Space on that line (a `details` element with its `summary`, the same mark as an item's details), with the three most recently closed items and the line "and N more" inside. Its open state SHALL be kept per project across re-renders and reconnects. A project with nothing closed SHALL show no such line.

#### Scenario: Collapsed by default
- **WHEN** a project holds closed items
- **THEN** its card ends with one line "Closed: N" and shows the closed items only after a click on it

#### Scenario: Kept open
- **WHEN** the owner opens the closed tail of a project and the board changes
- **THEN** the rebuilt page shows that tail open

### Requirement: The work lines open on demand

A project's work lines SHALL be collapsed by default to one line naming the number of live sessions ("Work lines: N sessions"), opened like the closed tail, with the session blocks and "N more sessions" inside, the open state kept per project across re-renders and reconnects, and no line for a project without work lines. In a card the line SHALL stand after what waits for the owner and before the closed line.

#### Scenario: Three sessions
- **WHEN** a project has two session blocks shown and one more
- **THEN** its card shows one line "Work lines: 3 sessions", and the blocks only after a click on it

### Requirement: The count of a chip tells what waits

The count badge of a project chip SHALL count the open items of the project that are not notices. Its disc SHALL be the question colour when one of them is a question and otherwise the neutral disc, whatever the blocked state; the number SHALL read at 4.5:1 on every disc. A chip with blocking work SHALL keep its own blocked look whatever its badges.

#### Scenario: A question and a notice
- **WHEN** a project waits for the owner on a question and holds one open notice
- **THEN** its count badge reads 1 on the question colour, its news badge reads 1 on the notice colour, and the chip reads ", 1 waiting for you, 1 question, 1 news"

#### Scenario: Blocked, with actions only
- **WHEN** a project's waiting items are actions and one of them blocks work, in the light or the dark theme
- **THEN** its badge is the neutral disc, readable at 3:1 against the chip in the dark theme, and the chip has its blocked look

### Requirement: A second badge of a chip counts the open notices

A second badge of a project chip SHALL hold the number of the project's open notices on the notice colour, its number at 4.5:1, and SHALL be shown only when that number is not zero. A project chip SHALL say both counts, and the questions, in words; the badges SHALL be hidden from assistive technology.

#### Scenario: Notices only
- **WHEN** a project holds three open notices and no open ask
- **THEN** its chip shows no count badge and a news badge that reads 3, keeps its calm tone, and reads ", 3 news"

### Requirement: Each item shows its kind as an icon

Each item's summary SHALL start with an icon of its kind, one glyph per kind (question, notice, approval, action) in its kind colour, with the English kind word as its accessible name and tooltip. The line of kind and waiting words under the summary SHALL NOT be shown. "Number is changing" and "was `=<token>`" SHALL stand under the token; the deadline and "no news for days" in the column of the time.

#### Scenario: Four kinds
- **WHEN** a project holds a question, a notice, an approval and an action
- **THEN** each summary starts with its own glyph, each glyph is named by its kind word, and no row shows a kind word as text

### Requirement: Blocking work stays visible without colour

An item that blocks work SHALL carry the text mark "blocking work" in the column of its time. "Work goes on" SHALL NOT be written: the absence of the mark says it.

#### Scenario: A blocking item
- **WHEN** an item blocks work
- **THEN** its row carries the words "blocking work" beside its time, whatever the colours

### Requirement: Details open on a click on the summary

An item with details or a "Meanwhile" line SHALL show them only after a click, Enter or Space on its summary (a `details` element with its `summary`), closed again by a second one, with a visible mark that there is more to read; an item with neither SHALL have no such mark. Open items SHALL stay open, by item id, across re-renders and reconnects; a selection inside the opened texts SHALL NOT close them.

#### Scenario: A closed row
- **WHEN** an item with details is shown
- **THEN** its row shows the token, the kind icon and the summary, the time and the agent, and no details and no "Meanwhile" line

#### Scenario: Opened, then re-rendered
- **WHEN** the owner opens an item and the board changes
- **THEN** the rebuilt page shows that item open and the others closed

### Requirement: The token draws one boundary at most

The item's token SHALL be a quiet monospace token with one visual boundary at most in every state (rest, hover, pressed, focused, copied, a changing number); when it has the keyboard focus the focus ring SHALL be the only line around it, at 3:1 or more against the card.

#### Scenario: Focused
- **WHEN** the token has the keyboard focus
- **THEN** one ring surrounds it and no border is drawn inside the ring

#### Scenario: The focus ring on a tinted row
- **WHEN** the token of a blocked or a highlighted item has the keyboard focus, in the light and the dark theme
- **THEN** the ring is the darker tone of the accent, the page's one ring in width and offset, at 3:1 or more against the row's fill

### Requirement: The page can be installed as an application

The page SHALL be installable as a web application from Android Chrome, desktop Chromium and the iOS home screen, through a web app manifest the service serves at `/manifest.webmanifest` (`application/manifest+json`), over a loopback address or HTTPS, with no service worker, no offline copy and no push.

#### Scenario: A browser finds it installable
- **WHEN** Chromium loads the page from a loopback address with no token set, or with the token in the `Authorization` header
- **THEN** the manifest parses with no error, the browser reports no installability error, the console holds no content security policy violation and no request fails

### Requirement: The manifest names the application and nothing of the machine

The manifest SHALL hold `name` "Open Second Brain Pulse", `short_name` "Pulse", a one-sentence `description`, `lang` `en`, `start_url` and `scope` both `./`, `display` `standalone`, `background_color` the light paper and `theme_color` the light header bar as the page's style defines them, and `icons`; every address in it SHALL be relative, and it SHALL name no host, port, store, token, project or version.

#### Scenario: The manifest
- **WHEN** `/manifest.webmanifest` is fetched from the loopback page
- **THEN** it is `200` `application/manifest+json` with the fields above, `./` as its start and scope, no `id`, `#fbfaf6` and `#1f1f1f` as its colours, and no host, port, store id, token or version in its text

### Requirement: The manifest leaves the identity to the start address

The manifest SHALL NOT hold an `id`: the application's identity then defaults to its start address, resolved against the manifest's address, so two services under two paths of one host are two applications. A given `id` resolves against the origin of the start address alone, so `./` would make them one.

#### Scenario: Two services under two paths of one host
- **WHEN** a reverse proxy serves two services at `https://pulse.example.org/pulse-a/` and `https://pulse.example.org/pulse-b/`, and each manifest is resolved by the manifest's processing rules
- **THEN** each application's start address and identity are its own page's address, so the two are two applications

### Requirement: The icons are the logo of the page

The manifest SHALL name a 192 and a 512 pixel PNG of purpose `any` and a separate 512 pixel PNG of purpose `maskable`, and the head a 180 pixel `apple-touch-icon.png` with no transparency. They SHALL be the drawing of the page's inline tab icon, the maskable one with the tile's colour edge to edge and the mark inside 40 percent of the side, packaged beside the shell, regenerated by `scripts/pulse-web-icons.ts`, together under 60 KB.

#### Scenario: Every icon it names
- **WHEN** each icon address of the manifest is resolved against the manifest's address and fetched, and `/apple-touch-icon.png` is fetched
- **THEN** each answers `200` `image/png` with `nosniff`, a PNG signature and the width and height it declares; the maskable icon and the 180 by 180 home screen icon have no alpha and no transparency chunk

### Requirement: The start reads only small regular packaged files

The start SHALL read the shell and each icon once, only when the file itself is a regular file, not a symbolic link, of at most 1 MiB (the shell) or 256 KiB (an icon), and without waiting on the file; the folders that hold them are not checked. A file that is itself a link, a FIFO, another file that is not regular or a larger file SHALL end the start at once as `listener-failed`, with a message that names the file and the reason and no path.

#### Scenario: A packaged file that is not a small regular file
- **WHEN** the start finds a FIFO with no writer in place of an icon or of the shell, an icon that is a symbolic link, or an icon larger than 256 KiB
- **THEN** it ends at once as `listener-failed`, for example `the packaged page icon icon-192.png is not a regular file`, and serves nothing

### Requirement: The head carries the tags of an installable page

The head SHALL link the manifest with `crossorigin="use-credentials"` (a proxy's own login in front of the page lets it through) and the home screen icon by relative addresses, and carry `mobile-web-app-capable` and `apple-mobile-web-app-capable` `yes`, `apple-mobile-web-app-title` "Pulse", `apple-mobile-web-app-status-bar-style` `black` (white text on a black bar above the page in both themes) and the light and dark `theme-color`.

#### Scenario: The head
- **WHEN** the served page is read
- **THEN** its head holds those tags, a viewport with `viewport-fit=cover`, the two inline tab icons, and no other link

### Requirement: Nothing sits under a notch in a standalone window

With `viewport-fit=cover` the header bar SHALL pad its top and its sides by the safe area, and the page frame its sides and its foot, so that in a standalone window nothing sits under a notch, a rounded corner or a home indicator; no element of the page is sticky, and none is fixed but the hidden copy buffer.

#### Scenario: A standalone window on a phone with a notch
- **WHEN** the page runs in a standalone window 390 pixels wide with a safe area of 47 pixels at the top and 34 at the bottom, in the light and the dark theme
- **THEN** the header bar's colour fills the top inset and its content starts below it, the foot ends above the bottom inset, and the page has no horizontal scroll

### Requirement: The manifest and the icons follow the page's access rule

The manifest and the icons SHALL pass every check the page passes, in the same order and with the same refusals, before any `If-None-Match` is compared, with one exception: under the token's address prefix the manifest SHALL be `404`, so an install from the manifest never takes an address that carries the token as its start address, which Android Chrome sends to its WebAPK service when it installs from a manifest.

#### Scenario: A refused request
- **WHEN** a request without the token, with a host not in `pulse_web_hosts`, from another site or with a foreign `Origin` reaches `/`, `/manifest.webmanifest` and `/apple-touch-icon.png`
- **THEN** all three get the same refusal: `401` `unauthorized`, `403` `forbidden host` or `403` `forbidden origin`

#### Scenario: A current validator passes no check
- **WHEN** a `GET` or a `HEAD` of the manifest or an icon names its current `ETag` in `If-None-Match` but has no token where one is set, a host not in `pulse_web_hosts` or a cross-site `Sec-Fetch-Site`
- **THEN** it gets that refusal, never `304`

#### Scenario: Changed bytes
- **WHEN** a start serves an icon whose bytes differ from those an earlier start served, and a request names the earlier `ETag`
- **THEN** it gets `200` with the new bytes and another `ETag`

#### Scenario: The token in the address
- **WHEN** `pulse_web_token` is set and `/<token>/manifest.webmanifest` is fetched
- **THEN** it is `404` `not found`, while `/<token>/`, `/<token>/icon-192.png` and `/<token>/apple-touch-icon.png` are served, and `/manifest.webmanifest` with the token in the `Authorization` header is served

### Requirement: A saved address keeps its token

Withholding the manifest under the token's prefix SHALL NOT be described as keeping the token out of every saved address: Safari's "Add to Home Screen", Chromium's manual install ("Install Page as App" or a shortcut) and a bookmark keep the address the page was opened at, with no manifest. The documentation SHALL say that an address with the token is kept by whatever the owner saves it in, and SHALL recommend installing from an address without the token.

#### Scenario: Installing with a token set
- **WHEN** the owner reads how to install the page with `pulse_web_token` set
- **THEN** the documentation says that the missing manifest covers only an install from the manifest, that Safari's "Add to Home Screen", Chromium's manual install and a bookmark keep the address with its token, and that the page is installed from an address without the token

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

When an item is moved to another project with `o2b brain pulse move`, the board document SHALL list it under its target project with `last_change.op` set to `moved`, and the browser notification rule SHALL raise one notification titled `Pulse: <target project>: moved` with the item's summary as body, cut to 120 characters at the end of a word with an ellipsis when it is longer, while the former project loses the row with no notification. The page SHALL show the whole summary. The page SHALL offer no control for moving an item.

#### Scenario: Item moved between projects
- **WHEN** item `al1` of project `alpha` is moved to project `beta`
- **THEN** the board document moves it under `beta` with `last_change.op` equal to `moved`, the notification rule emits title `Pulse: beta: moved` and body equal to the item's summary, and `alpha` raises no notification

#### Scenario: A long summary an earlier release stored
- **WHEN** an item whose summary has 400 characters is moved to another project while the page is open
- **THEN** the notification's body holds at most 120 characters and ends with an ellipsis behind a whole word, or inside a word that fills more than half of that room, and the item's row shows the whole summary

### Requirement: The seen route takes only a same-origin request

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

One pure function SHALL read a details text as blocks. A blank line SHALL end a block, except between the two fences of a code block. Consecutive lines that start with one to three digits, `.` or `)` and white space SHALL form an ordered list whose items keep their author's numbers; consecutive lines that start with `-`, `*` or `•` and white space an unordered list. A line under an item SHALL continue that item as the scenarios name. Any other line SHALL belong to a paragraph.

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
- **WHEN** the blocks of a generated text of words, markers, numbers, marks and white space are joined again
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

The page SHALL draw an item's details from their blocks with real elements. Every text of the record SHALL be a text node; an ordered block of one item SHALL be drawn as a paragraph, unless its number goes on from, or into, an ordered list of two or more. The page's script SHALL hold the same functions as the module, and a test SHALL hold the two to one table of cases.

#### Scenario: Options written on one line
- **WHEN** an item's details are one line with an intro, seven options written "1) ... 2) ..." up to "7) ..." and a closing sentence, and the owner opens the item
- **THEN** the page shows the intro as a paragraph and a numbered list of seven items one under the other

#### Scenario: A date that starts with a number
- **WHEN** an item's details are "1. 5 May 2026", "01. 02. 2026" or "1) only one marker"
- **THEN** the page shows one paragraph with the text as written

#### Scenario: Markup in the details
- **WHEN** the details are `<b>x</b> and ![a](x.png)`
- **THEN** the page shows those characters as text in one paragraph, and no element is built from them

#### Scenario: The script and the module
- **WHEN** the functions of the page's script and of the module read every text of the shared table of cases and a set of generated texts
- **THEN** both give the same blocks and the same marks for each

#### Scenario: A narrow screen, seen in a browser
- **WHEN** the page is opened 320 CSS pixels wide and an item's details hold a table of six columns, a code line of two hundred characters and a list item with one unbroken word of over a hundred characters
- **THEN** the table and the code scroll inside their boxes, the word breaks inside the item, and the page has no horizontal scroll

### Requirement: The numbers of an ordered list are the author's text

The ordered list of the details SHALL draw no markers of its own (`list-style: none`, `role="list"` on the `ol`), and each item SHALL carry its author's number, followed by a full stop, as a text node of its own before the item's text, in a column of its own at the left of the item, set to the end, in figures of one width, wide enough for three digits. A list whose numbers do not count by one SHALL show exactly the numbers its author wrote, and a screen reader SHALL read the number as text.

#### Scenario: The numbers of a list that does not count by one
- **WHEN** an item's details are the lines "3. third", "7. seventh" and "120. the last", and the owner opens the item
- **THEN** the page shows one ordered list with `role="list"`, each item led by its number with a full stop after it as text ("3.", "7.", "120."), and no `value` on any list item

### Requirement: The description of details tells agents to write in lines

The description of `details` in the schema of `brain_pulse` SHALL say how many characters they hold, that lists, tables, links, bold, code, quotes and small headings are formatted, that a name with an underscore or an asterisk belongs in backticks, and that one option stands on one line, numbered for a choice. It SHALL stay within the cap of a property description.

#### Scenario: The schema
- **WHEN** the schema of `brain_pulse` is read
- **THEN** the description of `details` holds these rules, at most 168 characters long, and `auditToolDescriptions` reports nothing for the pulse tools

### Requirement: Marks inside a line are read at the edges of words

One pure function SHALL read a line of the details into text, code between backticks, bold between two asterisks, italic between single asterisks or underscores, and links. A mark SHALL open and close at the edge of a word only, except that bold MAY open and close beside a letter without upper and lower case, whose words may stand without spaces. A mark SHALL NOT reach over a line break. A mark with no partner SHALL stay text.

#### Scenario: Names and formulas
- **WHEN** the details hold `snake_case_name`, `__init__.py`, `*.ts and *.js`, `src/**/*.ts`, `2*3*4` or `a * b * c`
- **THEN** each is text as written

#### Scenario: Marks inside marks
- **WHEN** a line holds bold text with inline code and italic inside
- **THEN** the marks nest, and an asterisk inside the code is text

### Requirement: Links open where they say

`[text](address)` and a bare address with the scheme `https` or `http` SHALL be a link; every other address SHALL stay text. The target and the tooltip SHALL be the address as written. A bare address SHALL end before the punctuation of the sentence.

#### Scenario: An address at the end of a sentence
- **WHEN** the details hold "(see https://example.org/a_(b)). Next"
- **THEN** the link's target is `https://example.org/a_(b)`, and the bracket and the full stop are text behind it

#### Scenario: Another scheme
- **WHEN** the details hold `[x](javascript:alert(1))`, `[x](data:text/html,x)`, `[x](//example.org)` or `ftp://example.org`
- **THEN** each is text as written

#### Scenario: An address that hides where it goes
- **WHEN** an address holds a control character, a direction mark, an invisible character, a backslash, a user name before `@`, a percent sign in its host, an encoded line break or an encoded direction mark
- **THEN** it is text as written

#### Scenario: A text that names another host
- **WHEN** what is seen of a link's text holds anything that reads as a host and is not the one its address opens, whatever marks, invisible characters, other full stops or letters of another width stand in it, a number of four parts and `localhost` included, or names another port of it, or the address has letters outside ASCII in its host
- **THEN** the host the browser goes to stands in brackets behind the link, on both pages

#### Scenario: A text that names no other host
- **WHEN** a link's text is "open the reply", or the host its address opens, with its port or without one
- **THEN** nothing stands behind the link

### Requirement: A link is pressed without leaving the item

A link SHALL open in a new tab with `rel="noopener noreferrer"`, SHALL say so to a screen reader, SHALL be reached by the keyboard and SHALL keep the focus across a live update, which SHALL NOT give it to a link with another address. A click on it SHALL NOT open or close the item. A bare address of more than 60 characters SHALL be shortened on the page, never in the target and never inside its host.

#### Scenario: A press on a link
- **WHEN** the owner presses a link in the details of an opened item
- **THEN** the address opens in a new tab and the item stays open

#### Scenario: An edit while a link has the focus
- **WHEN** a link in an open or a closed item has the keyboard focus, and an edit puts another link before it, or takes it out
- **THEN** the item stays open, and the focus stays on the link with the same address, or on no link when there is none

#### Scenario: A long address
- **WHEN** the details hold an address of 200 characters whose host has 80
- **THEN** the page shows the scheme, the whole host and an ellipsis, and the target and the tooltip hold all 200 characters

### Requirement: Details hold more than paragraphs and lists

The function that reads details SHALL also read lists and code blocks inside an item, tables, code blocks, quotes and headings. A blank line between the two fences of a code block SHALL be a line of the code.

#### Scenario: A list inside an item
- **WHEN** a line that starts with a list marker stands two columns or more deeper than the item above it
- **THEN** it opens a list inside that item, and a line at the outer indent goes on with the outer list, while a marker one column deeper than the item above it goes on with that item's list

#### Scenario: Steps parted by a code block
- **WHEN** the details hold the lines "1. first" and "2. second", a code block, and the line "3. third"
- **THEN** the third step is an item of an ordered list under its number, and not a paragraph

#### Scenario: A table
- **WHEN** the details hold a row with vertical lines, a line of dashes of as many cells, and rows
- **THEN** the block is a table with a header, an alignment per column and the rows, a missing cell is empty, and the text of a cell too many stands in the last cell; the table ends at a line without a vertical line and, when its header starts with one, at a line that does not

#### Scenario: A table of too many cells
- **WHEN** the tables of a text that arrived by sync would hold more than 1000 cells together, empty ones included
- **THEN** a table that goes over that count is a paragraph as written, and a table of 30 rows and 8 columns alone is a table

### Requirement: Reading details loses nothing and takes no long time

No text of the details SHALL be lost, and what forms no block SHALL stand in a paragraph as written. The time to read SHALL grow with the length of the text and no faster.

#### Scenario: Lines that are no table, quote, heading or code block
- **WHEN** the details hold a line with one vertical line and no line of dashes under it, "> 5 MB", "#123" or a fence that no line ends
- **THEN** each is a paragraph as written

#### Scenario: A long text
- **WHEN** a record that arrived by sync holds details of four hundred thousand characters of markers, brackets, backticks, vertical lines or addresses that touch
- **THEN** they are read in time that grows with their length

### Requirement: The elements of the details take their direction from the text

The elements the details are drawn with SHALL be `p`, `ol`, `ul`, `li`, `table` with its head and body, `pre`, `blockquote`, `h4`, `strong`, `em`, `code`, `a`, and `br` between two lines. Every paragraph, list item, heading and cell SHALL take its direction from its text, and each line of a paragraph of several SHALL isolate its own direction.

#### Scenario: Two lines of opposite directions
- **WHEN** a paragraph of the details holds one line written from left to right and one from right to left
- **THEN** each line is shown in its own direction

### Requirement: A table and a code block scroll in a box of their own

A table and a code block of the details SHALL scroll inside a box of their own, which the keyboard reaches and which has a role and a name; a table SHALL have a name from the line right before it, or a fixed one.

#### Scenario: A table under its title, for a screen reader
- **WHEN** the details hold the line "**Costs** per month", a blank line and a table
- **THEN** the table's name is "Costs per month", and its box is a stop of the keyboard named "Scrollable table"

### Requirement: Only details are formatted, and for every item alike

The details of an open, an answered, a closed and a replaced item SHALL be drawn alike; a summary, an answer, a meanwhile text and a work line SHALL stay literal.

#### Scenario: The owner's answer
- **WHEN** the owner's answer holds `**yes**` and an address
- **THEN** the page shows it as written
