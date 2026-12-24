# pulse-web Specification Delta

## RENAMED Requirements

- FROM: `### Requirement: The service answers four routes and nothing else`
- TO: `### Requirement: The service answers its reads and one write`

## MODIFIED Requirements

### Requirement: The service answers its reads and one write

The listener SHALL answer `GET` and `HEAD` on four routes: `/` (the packaged page), `/board.json` (the board JSON), `/events` (the event stream) and `/health` (one JSON document with `product`, `protocol` 2, `version`, `instance`, `store`, a fingerprint of the store id, and `proof`; no revision, no snapshot state and no board data), `GET` and `HEAD` on the files of the installable page (`/manifest.webmanifest`, `/icon-192.png`, `/icon-512.png`, `/icon-maskable-512.png` and `/apple-touch-icon.png`; "The page can be installed as an application"), and `POST` on one route, `/order`, which replaces the order of the projects and nothing else. `POST` on any other route, and any method other than `GET` and `HEAD` there, SHALL be refused `405` with `Allow: GET, HEAD`; any method but `POST` on `/order` SHALL be refused `405` with `Allow: POST`; any other path SHALL be `404`. Nothing else SHALL be answered, configured or stopped through the page. With an access token set, every route SHALL also be served under the prefix `/<token>` and on the `Authorization` header `Bearer <token>`; a request with neither SHALL be `401`, except on `/health`, which needs no token so that a second start can prove the first with a token set.

#### Scenario: Only GET and HEAD (A20)
- **WHEN** a request with the method POST, PUT or DELETE reaches `/`, `/board.json`, `/events`, `/health`, `/manifest.webmanifest` or an icon
- **THEN** it is refused `405` with `Allow: GET, HEAD`, and nothing is written

#### Scenario: Only POST on the write
- **WHEN** a request with the method GET, HEAD, PUT or OPTIONS reaches `/order`
- **THEN** it is refused `405` with `Allow: POST`, and nothing is written

#### Scenario: An unknown path
- **WHEN** a request reaches `/settings` or `/stop`
- **THEN** it is `404` with the same headers as every answer

#### Scenario: The health document
- **WHEN** a start of the service asks `GET /health` of a running service of the same store
- **THEN** the answer's `product` is `open-second-brain`, `protocol` is 2, `version` is the software version, `instance` names that listener, `store` is a fingerprint of the store id, `proof` is `null` without a challenge, and the document names neither a revision nor the state of the snapshot

#### Scenario: The health document needs no token
- **WHEN** `pulse_web_token` is set and a start asks `GET /health` with no prefix and no header
- **THEN** it is served, and a request to any other route the same way is `401`

### Requirement: Every answer carries the protective headers

Every answer SHALL carry exactly these headers: `Content-Security-Policy: default-src 'none'; script-src 'sha256-<hash of the packaged script>'; style-src 'sha256-<hash of the packaged style>'; img-src data: 'self'; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, where the hashes are of the exact text served, `img-src data:` allows the page's tab icon, which the page carries inline, and `img-src 'self'` and `manifest-src 'self'` allow the manifest of the installable page and the icons it names, which the browser loads under the page's policy; `X-Frame-Options: DENY`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Cross-Origin-Resource-Policy: same-origin`; `Cache-Control: no-store`, except on the files of the installable page, which change only with the software and carry `Cache-Control: private, no-cache` and an `ETag` of their bytes, and answer `304` with no body to a request whose `If-None-Match` names it; a `Content-Type` per route (`text/html; charset=utf-8`, `application/json; charset=utf-8`, `text/event-stream; charset=utf-8`, `application/manifest+json`, `image/png`, `text/plain; charset=utf-8` on a refusal); `Content-Language: en` on `/`; and `X-Accel-Buffering: no` on `/events`.

#### Scenario: The headers of the page
- **WHEN** `/` is fetched
- **THEN** the answer carries the content security policy with both hashes computed over the script and style it serves, `img-src data: 'self'` and `manifest-src 'self'`, `X-Frame-Options` `DENY`, `nosniff`, `no-referrer`, `same-origin` resource policy and `Cache-Control` `no-store`

#### Scenario: The files of the installable page are checked again on every use
- **WHEN** `/icon-192.png` is fetched, and then fetched again with `If-None-Match` naming the `ETag` of the first answer
- **THEN** the first answer is `200` with `Cache-Control` `private, no-cache` and the protective headers, and the second is `304` with no body

#### Scenario: The stream through a proxy
- **WHEN** a proxy that buffers responses forwards `/events`
- **THEN** each revision line reaches the page at once and a keep-alive comment arrives every 15 seconds

#### Scenario: Nothing is cached
- **WHEN** `/board.json` is fetched twice with a change between
- **THEN** the second answer holds the new board and both carry `Cache-Control` `no-store`

### Requirement: The page has the approved layout and the poster's character

The page SHALL follow the approved layout: per project, what needs the owner first, then now, recent and next of the session blocks, then the closed tail; the token SHALL be a button that copies `=<token>` to the clipboard, disabled while the item is marked "number is changing". Its look SHALL be as `src/core/pulse/web/shell.html` builds it and `tests/core/pulse/web-look.test.ts` pins it: a dark header bar with the brand (a strong large title of at least 2rem), the three counts to its right, the stream state and the notification button at the right edge, one row from 56rem and restacked in three rows below for a phone; a paper background; one card per project with its letters as a badge; the token as a quiet monospace token; in the item row the kind icon and the summary first, then details and meanwhile when opened, and the answer. The palette SHALL be custom properties on the root element: paper `#fbfaf6`, ink `#1f1f1f`, terracotta `#cc785c` as the accent and border `#e6e1d6`; the accent SHALL be used on the token, the owner's count, the focus rings, the brand mark and the live dot only, and the literal accent value SHALL appear once in the file. On an item row tinted by its state (blocked, highlighted) the focus ring SHALL be drawn in a darker tone of the accent, a custom property of the same root element, at 3:1 or more against the row's fill in both themes; elsewhere the ring stays the accent. The kind colours (question, notice, approval, action) SHALL be custom properties of the same root element with a light and a dark value, used by the kind icons only, each at least 3:1 against the card in both themes. The dark theme (`prefers-color-scheme`) SHALL redefine paper, ink and border and keep the accent; the type SHALL be system sans-serif; the work-line columns and the wide item row SHALL appear only from 40rem, so a phone gets one column; motion SHALL run only under `prefers-reduced-motion: no-preference`. It SHALL be plain CSS with no utility-class framework, no build step, no stylesheet link, no font face, no import and no external address in the file.

#### Scenario: The layout per project
- **WHEN** a project holds open items, session blocks and closed items
- **THEN** what needs the owner is first, then now, recent and next, then the closed tail, in the order of the Markdown page

#### Scenario: The copy button
- **WHEN** the owner presses the token button of item `osb4`
- **THEN** the clipboard holds `=osb4`; while the item is marked "number is changing" the button is disabled and copies nothing

#### Scenario: The palette, the accent and the width
- **WHEN** the page is rendered in the light and the dark theme, at phone width and from 56rem
- **THEN** the colours are the palette above with the accent on the token, the owner's count, the focus ring, the brand mark and the live dot only, the kind colours on the kind icons only, the dark theme keeps the accent, below 56rem the header is restacked in rows and one column holds the page, and from 56rem the header is one row

## ADDED Requirements

### Requirement: The order route takes only the owner's same-origin request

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

When the page renders a board or moves the chips, the keyboard focus SHALL stay on the control of the same thing (the chip of a project, the summary or the token of an item, a project's closed or work lines line) while that control is still on the page; a live update SHALL NOT move the focus to the page's body.

#### Scenario: A keyboard drop and the update that follows
- **WHEN** the owner moves a chip with Space, an arrow and Space, and the update the save causes rebuilds the chips
- **THEN** the rebuilt chip of the same project has the keyboard focus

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

The count badge of a project chip SHALL count the open items that wait for the owner. Its disc SHALL be the question colour when one of them is a question, the notice colour when all are notices, and otherwise the neutral disc, whatever the blocked state; the number SHALL read at 4.5:1 on every disc. A chip with blocking work SHALL keep its own blocked look whatever its disc. The chip SHALL say the count and that kind in words; the badge SHALL be hidden from assistive technology.

#### Scenario: A question and a notice
- **WHEN** a project waits for the owner on a question and a notice
- **THEN** its badge takes the question colour and the chip reads ", 2 waiting for you, 1 question"

#### Scenario: Notices only
- **WHEN** everything a project waits on is a notice
- **THEN** its badge takes the notice colour and the chip reads ", all notices" after the count

#### Scenario: Blocked, with actions only
- **WHEN** a project's waiting items are actions and one of them blocks work, in the light or the dark theme
- **THEN** its badge is the neutral disc, readable at 3:1 against the chip in the dark theme, and the chip has its blocked look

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
