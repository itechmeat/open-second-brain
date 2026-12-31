# The pulse board's web page

The pulse board is where the agents of each project report what they
finished and ask the owner for something ([mcp.md](mcp.md#the-pulse-board)
describes the agents' side,
[cli-reference.md](cli-reference.md#the-pulse-board) the owner's verb).
Besides the Markdown page `pulse.md`, which one machine writes into the view
folder, every machine on the brain store can serve the board as a live web
page in a browser. This page says what it shows, how it stays current, how
it is reached, who reaches it, and how to publish it under a host name of
your own.

## What runs it

The watch service, `o2b brain pulse watch`, serves the page. It is the same
process that keeps the board's device-local snapshot current, rewrites the
Markdown page on the machine that writes it and feeds the change command;
it needs no agent session, no model and no tokens. It runs on a machine
for either of two reasons: the machine writes the Markdown page (the view
writer role), or its web page is on (`pulse_web`, on by default). Every
machine serves its own complete board; the writer role limits only the
Markdown file.

How the service gets started:

1. **The installer's unit.** On Linux and macOS, `o2b install --target <t>
   --apply` and the upkeep run `o2b update` keep one operating-system unit
   per machine while the machine needs the service: a systemd user unit
   (`${XDG_CONFIG_HOME:-~/.config}/systemd/user/open-second-brain-pulse-watch.service`)
   or a launchd agent
   (`~/Library/LaunchAgents/open-second-brain.pulse-watch.plist`; a
   relative `XDG_CONFIG_HOME` is ignored, as systemd ignores it). It starts
   the service at login, restarts it when it fails, and runs the installed
   `o2b` command (the one on PATH, else `~/.local/bin/o2b` that
   `o2b install-cli` links), never a path inside a checkout, with the
   variables of the installer's environment that name the machine config,
   the store root, the device, the vault, the view folder and the per-user
   folders, each as it is set, a leading `~` or `~/` expanded against the
   installer's home (a value with a control character is left out, and a
   config path with one gets no unit). A start that fails
   on its configuration (the machine is not on the brain store, the state
   file cannot be written) exits with code 78, which the systemd unit does
   not restart; the launchd agent restarts at most once a minute. A running
   service whose machine config cannot be read keeps its last interval and
   web page settings and says so once in its log; one whose store root has
   been absent at every check for ten minutes stops with code 78. The plan
   `o2b install --target <t>` shows before it acts names the unit and its
   listener; a run that names its config with `--config` leaves the
   machine's unit alone. On Linux the unit carries `KillMode=process`: work a
   session started in the background (an index run, a store migration, the
   nightly pass) goes on when the service ends or is restarted. The
   installer says the service runs only once it answered within a few
   seconds, else that it is not running yet, with the reason when the
   service manager gives one. The next run removes the unit
   once the machine neither writes the Markdown page nor serves the web
   page (with its enable link, also when the service manager cannot be
   asked), and `o2b uninstall --apply-local` removes the unit first and then
   stops the store's service (asked to end, killed after ten seconds; a
   service that still runs, or a process that may be it and whose start
   identity cannot be confirmed, which gets no signal, keeps the
   configuration folder and the command exits 1; on macOS so does an agent
   whose end launchd does not confirm, with the command to run first); `o2b uninstall --target <t>` leaves both, which are
   machine-wide. A machine whose user service manager does not answer
   (no systemd user session, no launchd domain for the user) gets no unit
   and no error.
2. **A session start.** Where no unit is on the machine (Windows, or a
   machine whose installer has not run since this release), the session
   start hook of a main session starts the service in the background when
   no service answers for the store, and does not wait for it; a child
   session, a subagent and an automated run (`CI` set) start nothing. It
   never opens a browser tab. The same holds where an automated run is the
   first session of a [shared server](mcp.md#shared-server-behind-open_second_brain_shared_server-off-by-default):
   that process never starts the service, and the start hook of a later
   session of yours does. A host without that hook gets no service from this
   process; `o2b brain pulse open` starts one.
   Two sessions that start at once may each start one; the second finds the
   first and ends by itself, so one service per store and machine remains.
3. **`o2b brain pulse open`.** It starts the service when none runs, waits
   until it serves, prints the address and opens it in the browser. It is
   the only command that opens a tab.
4. **By hand, or a scheduled task.** `o2b brain pulse watch` runs it in the
   foreground until Ctrl+C. On Windows no unit is installed:
   [cli-reference.md](cli-reference.md#keeping-the-service-running-on-windows)
   gives the scheduled-task recipe.

The machine switch `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO=false` (or `0`,
`off`, `no`) keeps the service from starting by itself: no session starts
it, and the installer sets up no unit and removes the one it set up. The
last two ways above still start it on request.

`o2b brain pulse watch status` tells the cases apart: `running` false (no
service answers: no state file, or one whose process is gone or is another
process now; where the process start identity cannot be read, also a
service that holds no wake channel and whose file was not written for
three intervals and at least five minutes; the next start takes such a
file over, and a live service keeps its place however old its file: an
idle service does not write it, except one with no wake channel or whose
own start identity cannot be read, which writes it at every check),
`last_check_at` (the last check that read the board whole and had
a cause: the start, a local write's wake, the machine's wake, or a change
the interval's check found; an idle check writes nothing), `web`
`listener-failed` (the service runs, the page could
not listen, and the Markdown page keeps following the board), and
`snapshot` `incomplete` (the last check could not read every shard of the
board whole: a sync in progress). Its `installed` field says whether the
unit's file is on the machine. The values of `web` are `running` (with
`web_address`), `starting` (the service runs and its listener is about to
bind), `listener-failed` (with `web_message`), `off` (`pulse_web: off`) and
`not-running`.

## What the page shows

The same board as the Markdown page, built from the same snapshot in the
same order, so the groups, their order, the tokens and the counts are the
same. The browser computes none of them itself:

1. A strong title, then four counts: what waits for you, the news (the
   notices you have not read yet), what blocks work, what closed recently.
   From a phone's width to 40 rem they stand two by two under the title,
   from 40 to 56 rem four in one line, from 56 to 75 rem two by two inside
   the header bar, and from 75 rem four in one line inside it: no width
   leaves one counter alone on a line, and no counter is dropped. The
   first counter of each line stands at the line's edge, with no rule
   before it, and from 75 rem every label is one line beside its number.
2. While this machine has outdated Open Second Brain servers that cannot
   write the board, one line first under the header, for example `2
   outdated Open Second Brain servers on this machine cannot write the
   board: restart their sessions.`, with "At least" in front when the
   check of their marks was not exact (it met more entries than it reads,
   or its deadline), and, when such a check counted none, `The check of
   the outdated Open Second Brain servers on this machine could not be
   completed: their count is unknown.` instead of hiding the line (board
   JSON `outdated_servers`
   and `outdated_servers_at_least`; see [the
   outdated-server refusal](mcp.md#the-outdated-server-refusal-server_outdated)).
   The count trusts whoever can write this machine's own state folder: a
   process of the same user can write a mark that names any live process,
   and the line counts it while that process lives.
   When the check named the servers, the line opens: it is a disclosure
   (`details`), closed by default, and opened it lists one row per server
   (at most 50, then `and N more not listed`, or `and at least N more
   not listed` when the count was not exact) so you can tell which
   session to restart: the project of its working folder as the board
   names it (the display name you gave that project, else the repository's
   or the associated folder's name), the folder's last part when it
   differs (the home folder reads `home folder`; a project at the home
   folder is not named, and a folder or host whose name is your account
   name or your home folder's name is unknown; a repository elsewhere that
   you named after yourself keeps its name), the host that runs it, its
   process id, the version it
   runs and the installed one, and since when its process runs (or, when
   that is unknown, since when it was refused) (board JSON
   `outdated_server_list`). Sessions that share one server process are one
   server here, and the row names the session that was refused last: after you
   restart it, another session of that process takes its place at its next
   refused call. The host is the name the server's client gave
   in its handshake ("Claude Code", "Codex"); for a server of 2.6.2 or
   earlier, whose mark holds none of these facts, they are read from the
   process table on Linux (the parent program's name, the working folder
   and the start time), only of a process proven to be that server: its
   start is the one its mark recorded, before and after the reads, and it
   belongs to the same user. To name them, the check reads the server's
   working folder path and the first argument of its parent's command
   line (read up to its end, never the arguments after it), and keeps
   only the folder's last part, its project and the parent program's
   name; such a server inside an associated folder names no project,
   since which vault it serves is unknown. A mark that recorded no start
   cannot prove it and still counts, with only what it holds named.
   Elsewhere the facts are unknown. No path, command line, environment or
   session id reaches the page, and no environment or session id is read.
   The open state stays through the page's live refreshes.
   This line and the page's other notices (a lost connection, an order
   that could not be saved, the limit of movable projects, a machine still
   on 2.2.0) share one look: square, a flat wash with an ink edge for what
   asks you to act and a sunken fill with a faint edge for what only
   informs; only a notice with details opens.
3. Per project, in the page's order: what needs the owner first (open
   items, each with its token, an icon of its kind (question, notice,
   approval, action; the kind word is its label and tooltip), its summary,
   its agent and times, its deadline, and "blocking work" beside its time
   when it blocks work; its details and meanwhile line open on a click on
   the summary and stay open across live updates). An open item that
   blocks work shows a red exclamation mark in a triangle in the place of
   its kind's icon, so that a blocked approval is not read as done; the
   icon's label and tooltip keep the kind ("Approval, blocking work"). An
   answered item keeps the icon of its kind. The details are drawn as
   the agent wrote them in lines: a paragraph per run of lines, with its
   line breaks; a numbered list for lines that start with a number and a
   full stop or a round bracket ("1." or "1)"), each item under its
   author's number, shown as text with a full stop after it ("7.",
   "120.") in a column of its own and in a quieter tone than the item, so
   a list whose
   numbers do not count by one reads as written (the Markdown page keeps
   the author's numbers in its source lines, but a Markdown viewer may
   renumber a list that does not count by one); a bulleted list for lines
   that start with `-`, `*` or `•`; a blank line between blocks; an
   ordered block of one item is a paragraph, since a list needs two items
   ("1. 5 May 2026" reads as written), unless its number goes on from, or
   into, a numbered list of two or more, with a code block or a text
   between them. A text of one line that counts its
   options inline with at least three markers of one spelling ("... 1)
   first 2) second 3) third") is shown as a numbered list too, when the
   text before the first marker introduces it and the
   options do not just pass the markers. The details also hold lists
   inside items, tables, code blocks, quotes, small headings, bold,
   italic, inline code and links, by the rules in
   [mcp.md](mcp.md#the-details-of-an-item); a wide table and a long line
   of code scroll in a box of their own, which the keyboard reaches, never
   the page. A link opens in a new tab, says so to a screen reader and
   leaves the item open, shows its whole address as a tooltip,
   keeps the keyboard focus across a live update, and names its host in
   brackets when its words hold anything that reads as another. Everything else in the details,
   HTML and images among it, stays text. Then the block of news: one heading "News: N" with
   the count of the project's open notices, the five most recently raised
   notices under it, each with its kind's icon, its summary, its agent
   and since when, and the rest behind one line "N more" that opens on a
   click and stays open per project; a project with no open notice shows
   no such block, and a notice that was answered stands with the answered
   items instead, with its seen control. A notice's row shows the time of
   its newest change, the same word and format as any row, so the order of
   the block and the times of its rows agree; an ask's row keeps the time
   the item was raised. Then the work lines
   of the sessions: one line, "Work lines: N sessions", which opens on a
   click to each live session's now, recent and next and stays open
   across live updates, then
   the closed tail: one line with the count of closed items, which opens
   on a click like an item's details (the three most recently closed
   items and a count of the rest) and stays open across live updates.
   A closed row names how the item ended ("done", "seen", "withdrawn" or
   "replaced by" and a token); below 40 rem the row has no room for that
   word, and the opened closed item says it as its first line.
   Between 40 and 56 rem the text of a row keeps at least half of the
   card: the time cell takes what is left, and its time, the agent's name
   and a mark wider than the cell wrap inside it.
   Open notices stand ordered by the time of their newest effective
   change (newest first); an item that replaced older notices shows one
   line "Replaces =fx26, =fx29" under its summary, with the chevron of
   the page's other disclosures, which opens the
   predecessors' texts verbatim, each under its token, the summary
   stronger than the details, and stays open
   across live updates like the details; a replaced notice in the closed
   tail reads "replaced by <its successor's token>" on one line, the token
   in its own case, where an owner-ended
   notice reads "seen". In the board JSON, an item that replaced older
   notices carries `replaces` (each direct predecessor's frozen `summary`,
   `details` and `replaced_at` from replacement, with its current `token`
   while on the board or `token_at` after retention) and a replaced
   notice carries `replaced_by` (its successor's token). The
   group of what lies outside every project is last, unless the owner's
   order of the projects puts it elsewhere (below).
4. Each item's token as a button that copies `=<token>` to the clipboard,
   the reply you type in a session; it is disabled while the item is
   marked "number is changing", a mark that stands under it with "was
   `=<token>`" after a renumber.
5. Without script, one line that says the same board is the Markdown page
   `pulse.md` in the view folder of the vault.

A project is named by its display name where the owner set one with
`o2b brain pulse name`, else by the name of its folder: on its chip, its
card's title and a notification's title. The letters badge and the chip's
anchor (`#g1`, by position) stay as they are. The board JSON keeps each
group's `name`, the folder's name a project was first written from, and
adds `display_name`: the name in force, already passed through the
board's one rule for showing a stored name (line breaks collapsed, control
and bidirectional characters removed), or `null` for a project without
one, a group an earlier version wrote and "Outside projects". The page
puts it in a text node marked `dir="auto"`, never as markup.

The page's fixed words are English and the page is `lang="en"`; every text
an agent wrote is inserted as text and never as markup, so a summary that
holds HTML, Markdown or an address is shown as those characters and runs
or loads nothing. The details alone are formatted: the page builds the
elements itself and takes one thing from the record besides text, the
address of a link. Such a text is marked
`dir="auto"` and `lang=""`: the board has no language, an agent writes in
the language it speaks with the user, so the page does not claim English
for it (change pulse-writing-language). Times are shown in the
browser's zone, with the exact instant on hover; deadlines stay the
calendar dates the agent gave. Light and dark themes follow the browser's
setting, and the page fits a phone's width. The page carries its tab
icon, the Open Second Brain logo, inside itself, so the tab icon adds no
route (a browser's own `/favicon.ico` request gets the same plain refusal
as any other unknown address); the icons of a phone's home screen and of
an installed application are served beside the page with its manifest
([Install the page as an application](#install-the-page-as-an-application)).
Its head asks search engines neither to index nor to follow it and carries
no sharing preview.

What the page never shows: device ids, shard paths, the store id, any path
of the machine (the Markdown page's place is named inside the vault, or by
its file name alone), and the change text of an item, which reaches the
browser for notifications only. Nothing can be answered, configured or
stopped through the page, and it has no form: its writes are the order of
the projects and the seen mark of a notice (below). The
owner answers in a session (`=<token> ...`) or with `o2b brain pulse
answer`.

## How it stays current

The service keeps a revision number from zero at its start and raises it
whenever the board it serves changes. The page holds one connection to
`/events`: the first line of every connection names the current revision,
and each later line names a new one; no board content travels on it. On
each line the page fetches the whole board again and keeps the previous one
on screen until the new one arrives. So a reconnect, a restart of the
service, a wake of the machine and a restored tab all end on the latest
board with no further write. While the connection is down the page keeps
the last board and says "Live updates disconnected; showing the board of
<time>".

A browser keeps at most six connections to one host over plain HTTP, and
every open tab of the page holds one for its live updates. With six tabs of
the page open in one browser, every other request waits for a free
connection: a fetch of the board or live updates that do not come within
ten seconds turn the status to "not connected" with a line that says the
page could not connect and that several open tabs can cause it, a save
that waits as long is put back, and a seventh tab does not load at all.
Close the tabs you do not need; the page connects again by itself.

A write on the same machine (an agent's `brain_pulse` call, `o2b brain
pulse answer`, the session-end hook) pokes the service through its wake
channel, so the page follows within about a second, without waiting for
the interval. A change that arrives from another machine by the syncer is
seen at the service's next check, within one interval
(`pulse_watch_interval_s`, 60 seconds by default). After the machine
sleeps, the service checks within a minute of the wake, whatever the
interval. The syncer's own delay
(the time Syncthing, a cloud folder or Obsidian Sync takes to bring the
shards) is outside the product: the promise starts when the records are
complete on this machine. The service's log records, per change it wrote,
the record's time, the arrival time, the page rewrite time and the
snapshot time, so the four can be told apart.

## The address

The service binds the address of `pulse_web_bind` (the IPv4 loopback
address by default) and tries, in order: the port it bound last (remembered
in the device-local state), then 7857 and the nine ports after it, then a
port the system chooses. A port another program holds is left alone. A
start holds the store's claim before it binds, so a port held by this
product's service for the same store and the same user (proved by a
challenge the occupant answers with a secret only the owner of the
device-local state can read; a program that merely names the product is
not believed) is a former service of the store: the start names it in its
log and takes the next port, and the former service stops at its next
check, seeing the claim is not its own. A service gives its place up only
to a claimant that runs by the same rule: the claim of a start that died
before its listener is taken back, and the service goes on.

The address is printed by `o2b brain pulse watch status`, by `o2b brain
pulse open`, in the session block of the agent's session start (when the
session's project has items on the board and the line fits the block's
budget), and in the header of the Markdown page of the
machine that writes it, while a service of that machine serves it ("Web
page: http://127.0.0.1:7857/"). The line leaves the Markdown page when the
service stops or its listener failed. The Markdown page is synced to the
other machines, but the address on it is the writer machine's own: on
another machine run `o2b brain pulse open` there. A bind to every address
of the machine (`0.0.0.0` or `::`) is printed as the loopback address,
which a browser on the machine opens.

## The order of the projects

The chips above the cards name the projects, the groups an earlier
version wrote and nobody adopted, and "Outside projects"; a click on one
jumps to its card. A chip's count badge is what waits for you there, in
the question's orange when one of them is a question, on the neutral disc
otherwise; a second badge holds the number of the project's open notices
on the notice's blue, and is shown only while there are some. A chip
whose project has blocking work has a dark edge; the chip says both
counts, and the questions, in words to a screen reader. Every chip moves. Dragging a chip (with a mouse or a pen after a small movement, with
a finger after a short still press, so a tap still jumps) moves it and
its card at once, and a focused chip moves with the keyboard: Space lifts
it, the arrow keys move it one place, Space drops it, Escape puts it
back. A live update that arrives while a chip is pressed or held waits until it is
let go; a chip held while the page is hidden, the window loses the focus
or the browser takes the pointer away goes back to its place, and the
waiting update is shown. A chip lifted with the keyboard goes back to its
place the same way, nothing saved, when the focus leaves it (a click
elsewhere, Tab). A live update keeps the keyboard focus on the control it
was on: the chip of the same project, the summary or the number of the same
item. The page then saves the order of the chips, one save at a time;
a save that fails, or that the service has not answered within ten
seconds, puts back the last order the service confirmed, ends a
drag begun meanwhile at that order, and says so in one line. When the last
save is answered, the page shows the order the service serves, so two
tabs that save at once both end on the order that was written last. The order names at most 64 groups: on a board with
more, the first 64 chips move and the others follow them in their usual
order, and the page says so. A group an earlier version wrote is named in
the order by its old key behind the prefix `old:`; when a project adopts
it later, its place passes to that project when the project has none. The order is one for
the whole board, the shared setting `pulse.project_order`: every
machine's page, the Markdown page, `o2b brain pulse` and the tool show
the projects it names first, then the others in their order of first
appearance (a new project goes to the end), then "Outside projects"
unless it is named. `o2b brain pulse order` sets the same order from a
terminal ([the owner's commands](cli-reference.md#the-owners-commands)
says how it runs without one). Only records with the owner's authority set the order: a
record any other authority wrote is ignored. A machine still on an older
release keeps its own order until it is updated.

The save is one of the page's two writes, `POST order` (also under the token
prefix), and it is held to more than the reads. In this order, before
anything is written:

1. Any other method on it is `405` with `Allow: POST`; `POST` on any other
   route is `405` with `Allow: GET, HEAD`.
2. With a token set, a request without it is `401`.
3. A `Host` that is not the bound address or a listed name is `403`, so a
   name another site points at your machine (a rebinding attack) is
   refused.
4. The `Origin` must be there and be the request's own, and
   `Sec-Fetch-Site`, when the browser sends it, `same-origin`; otherwise
   `403`. A page of another site cannot send it: its form posts are refused
   here, and its scripts' requests stop at the browser's preflight, which
   is `405` and carries no permission header.
5. A body that is not `application/json` is `415`.
6. While two bodies are being read, another save is `503`, and it counts
   toward no limit.
7. More than ten saves a minute is `429` with `Retry-After`.
8. A body larger than the largest valid order (64 ids of the longest form,
   every character written as a six-byte JSON escape, about 27 KB) is `413`
   as soon as it is that long; a body that has not
   arrived whole within five seconds of its admission, however it
   trickles, is `408`.
9. Anything but `{"order": [<id>, ...]}` (at most 64 ids: a project id of
   letters, digits, `-` and `_`, `outside`, or `old:<key>` with the key of
   the group as the board keys a folder, in any script) is `400`.

Then the board is read: when a part of it cannot be read whole (a sync in
progress), or the configuration now names another brain store or vault than the
one the service serves, nothing is written and the answer is `503` with a
line saying which. Otherwise ids that name nothing on the board are
dropped, and the rest replaces the order with the owner's authority; the
answer is `204` with no body, and the service checks the board at once,
so every open tab reorders.

## Marking a notice as seen

A notice needs no answer: once you have read it, press its check mark, the
button at the end of its row, and it leaves the board. The button is a
quiet icon: at rest the check mark alone, in the tone of the time beside
it, on the first line of the row; under the pointer, at the keyboard focus
and while pressed a round shape stands behind it, and the area that takes
a press is a circle 44 pixels across, whatever is drawn. On a touch screen
the icon is always there. The chevron that opens a notice's details stands
at the end of its summary; the press area reaches into nothing
interactive, and on a phone the chevron's glyph lies above it. There is no
confirmation and no undo; a notice ended by mistake stands in the closed
tail for seven days and can be reopened from a terminal
(`o2b brain pulse reopen`). An answered notice can still be ended this
way at once.

The press sends one mark to the page's second write, `POST seen` (also
under the token prefix): `{"item": "<the notice's id>", "seen": "<the id
of the change you were shown>"}`. The change id comes from the board
document itself; the page sends it so that a notice an agent corrected
after you read it is not ended unseen. The route takes the same checks as
the order route, with numbers of its own: `405` for any other method, `401`
without the token, `403` for a foreign host, origin or fetch site, `415`
for a body that is not JSON, `503` while two bodies of the route are being
read, `413` past 1024 bytes, `408` for a body that does not arrive within
five seconds, and `400` for a body of another shape. It takes at most 60
marks a minute, apart from the ten of the order route; the 61st is `429`
with `Retry-After`. Then the outcomes: `204` with no body when the mark
was written (or the notice was already ended), `409` when the notice's
newest change is not the one you were shown, `422` when the item is not a
notice, `404` when no item has the id, and `503` when the board cannot be
read or written.

While the mark is out the row shows it: the control's icon dims on its
shape (the shape pulses only where the system allows motion) and ignores
a second press, and a press on another notice waits its turn. On `204` the
row leaves at once, the news counts fall by one, the closed tail counts
one more, and the page says so; the focus moves to the next notice's
control, so a backlog can be cleared with the keyboard alone. The row
that follows takes the place of the one that left, so for 400
milliseconds after a mark lands no seen control takes a press (the page
says "One moment." to a press it drops there), and a click marks only the
control its pointer went down on: a double click ends one notice, not
two. A key held down repeats no mark. On a failure
the row stays where the board still lists the notice, the control is
enabled again and keeps the focus, and one
line under the row's text, in the look of the page's connection line,
names the failure and what to do; after `409`, `404`
and `422` the page fetches the board at once and shows what it holds, and
when that board has dropped the notice, the focus moves to the next
notice's control of the same card, or to the card's title, and never to
the page's body. The
page says each of these lines to a screen reader, a line repeated
unchanged too.

An agent's shell call that posts to this route is denied by the pre-tool
hook of a host that sees shell calls, as for the order route: the mark
would record the owner's own authority
([mcp.md](mcp.md#the-pulse-board) carries the rule).

## Settings

All in the machine configuration file, beside `pulse_command`; none has an
environment variable twin and none is a shared setting. The service reads
the interval and the four web page keys again at every check, so a change
applies within one interval without a restart: a new access token or host
list ends every open connection to `/events` and refuses a request with the
former one from that check on, and a change of `pulse_web` or of the bind
closes the listener and opens it again by the port rule. A value of the
wrong shape gives the default and one line in the service's log naming it.

| Key                      | Value                                                                                                                 | Default     |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- | ----------- |
| `pulse_watch_interval_s` | how often the service checks the board, a whole number of seconds from 5 to 3600                                      | 60          |
| `pulse_web`              | `on` or `off`: whether this machine serves the page                                                                   | `on`        |
| `pulse_web_bind`         | one IPv4 or IPv6 address the listener binds; a non-loopback address needs `pulse_web_token`                           | `127.0.0.1` |
| `pulse_web_hosts`        | host names, comma-separated, a request may carry beside the bound address (the names you publish the page under)      | none        |
| `pulse_web_token`        | the access token, 16 or more letters, digits, `-`, `.`, `_` or `~`; when set, every request but `/health` needs it, on loopback too | unset       |

## Who reaches the page

Loopback only by default: on a machine with the default settings, only
programs on that machine reach the page. Without an access token the page
does not tell the machine's users and programs apart: each of them can read
the page and send its two writes. Before anything is served, in this order:

1. A method other than GET or HEAD is refused `405` (with
   `Allow: GET, HEAD`), except `POST` on the two writes, `order` and
   `seen`, which take `POST` only (above).
2. With `pulse_web_token` set, a request that carries the token neither as
   the address prefix `/<token>/` nor as `Authorization: Bearer <token>` is
   refused `401`. `/health` alone needs no token.
3. A request whose `Host` is neither the bound address with its port (the
   names `localhost`, `127.0.0.1` and `::1` too, on a loopback or wildcard
   bind) nor a name of `pulse_web_hosts` is refused `403`. A web page
   elsewhere that points a name of its own at your machine is refused here.
4. A request that `Sec-Fetch-Site` names as cross-site, or whose `Origin` is
   another site, is refused `403`, except a top-level `GET` navigation to the
   static page shell. That navigation carries no board data, and framing stays
   refused; data routes and writes keep the full rule. No cross-origin
   permission header is ever sent.

A request whose `Host` cannot be read as an address at all is refused `403`
before the token is looked at.

The manifest and the icons of the installable page pass the same checks
as the page, before a cached copy's `ETag` is compared, so a request
refused by a check gets its refusal and never `304`. There is one
exception: under the token's address prefix the manifest is `404`
([Install the page as an
application](#install-the-page-as-an-application)).

Any other path is `404`. The two writes, the order of the projects and the
seen mark of a notice, take more checks (above). Every answer carries a
content security policy
that allows only the page's own script and style (by their hashes), images
from `data:` addresses (the page's inline tab icon) and from its own origin
(the application icons), its own manifest and connections to its own
origin, and forbids framing, form posts and any other source;
`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`
and `Cache-Control: no-store`, so neither the browser nor a proxy keeps a
copy of the board. The manifest and the icons, which hold nothing of the
board and change only with the software, carry `Cache-Control: private,
no-cache` and an `ETag` instead: the browser keeps them, asks again on
every use and gets `304` while they are unchanged, and a shared proxy
keeps nothing (`private`). At start the service reads the shell and each
icon once, only when the file itself is a regular file, not a symbolic
link, of at most 1 MiB (the shell) or 256 KiB (an icon), and without
waiting on it: a file that is itself a link, a FIFO or larger ends the
start as `web` `listener-failed`, its message naming the file and the
reason. The folders that hold them are not checked.

A bind to any address other than loopback is a machine setting of its own
and needs the token: with `pulse_web_bind` set and `pulse_web_token` unset,
the listener is refused (`web` `listener-failed`, its message naming
`pulse_web_token`), and the service, its polling and the Markdown page keep
working.

The service belongs to the brain it was started for: its store and the
vault configured then. When the machine configuration names another store or
vault, the service takes over none of its web settings, its view folder or
its change command. Within one check it closes the page (`web`
`listener-failed`, its message naming the other brain), so the earlier token
opens nothing either, and it serves again when the configuration names its
own brain. Restart the service to serve the other one.

### The access token

With `pulse_web_token` set the page answers only with it. `o2b brain pulse
open` opens the address with the token already in it
(`http://127.0.0.1:7857/<token>/`). Everything else prints the address
without the token: `watch status`, the session block and the Markdown page,
which is a synced file the token must never reach. To open the page by
hand, add `<token>/` to the printed address, or let a reverse proxy send
`Authorization: Bearer <token>`.

## Publishing it under a host name of your own

The page uses relative addresses only (`board.json`, `events`), so a tunnel
or a reverse proxy that forwards a host name to the bound address needs no
change of the product. Use the reserved example `pulse.example.org` below
in place of your own name.

1. Set the token, and list the name:

   ```yaml
   pulse_web_token: <16 or more characters>
   pulse_web_hosts: pulse.example.org
   ```

2. Wait one interval: the service takes them at its next check, with no
   restart, and `o2b brain pulse watch status` shows the result.
3. Forward the name to the bound address. With a reverse proxy that ends
   TLS, pass the original `Host` (the proxy's default in most), keep the
   stream unbuffered for `/events`, and either keep the token in the
   address you open (`https://pulse.example.org/<token>/`) or let the proxy
   add the header:

   ```nginx
   location / {
       proxy_pass http://127.0.0.1:7857;
       proxy_set_header Host $host;
       proxy_set_header Authorization "Bearer <token>";
       proxy_buffering off;
   }
   ```

   The service sends `X-Accel-Buffering: no` on `/events` and a
   `: keep-alive` comment every 45 seconds while a page is connected (and
   nothing while none is), so a proxy that honours the
   header passes each line at once and one that does not still keeps the
   connection. A proxy whose idle timeout on a response is under 50
   seconds needs a longer one (nginx: `proxy_read_timeout`, 60 seconds by
   default, is enough). A tunnel that forwards the name to the loopback address
   works the same way, with the token in the address.

Put access control of the proxy or the tunnel in front as well when the
name is reachable from the internet: the token is one secret in an address,
and anyone who learns it reads the board.

## Install the page as an application

The page can be installed as an application with its own icon, its own
window and no address bar. The service serves a web app manifest
(`manifest.webmanifest`) and the icons it names beside the page. There is
no service worker: nothing is kept for offline use, and the application
shows the live board exactly as the tab does.

A browser offers the install only on a secure origin: the machine itself
(`127.0.0.1`, `localhost`) or HTTPS. On a phone the page therefore needs a
host name of its own with HTTPS ([above](#publishing-it-under-a-host-name-of-your-own)),
and that name must be listed in `pulse_web_hosts`, or the manifest and the
icons are refused like the page.

1. **Android, Chrome.** Open the page, open the menu, choose "Add to Home
   screen" and then "Install" (some versions name the item "Install
   app"). The application opens in its own window and is listed with the
   other applications of the phone. Its home-screen start is accepted on
   Android even when Chrome marks the top-level navigation `cross-site`.
2. **iOS and iPadOS, Safari.** Open the page, choose Share, then "Add to
   Home Screen". The icon opens the page in its own window under a black
   status bar.
3. **Desktop, Chromium browsers.** Use the install button at the right end
   of the address bar, or the install item of the browser's menu.

Install from an address that does not carry the token: the loopback
page of the machine itself with `pulse_web_token` unset, or a reverse
proxy that sends `Authorization: Bearer <token>`
([above](#publishing-it-under-a-host-name-of-your-own)) and limits who can
reach it, at `https://pulse.example.org/`. A proxy that sends the header
serves the page to anyone who reaches the name, so keep its own access
control in front of it (a private network, or a login of the proxy); the
page asks for its manifest with the browser's credentials, so a login of
the proxy does not stop the install.

Under the token's address prefix (`https://pulse.example.org/<token>/`)
the page works as before, but the service does not serve the manifest
there. That covers only an install from the manifest: such an install
never starts at an address that carries the token, so Chrome on Android
never sends one to Google's WebAPK service for it. It does not keep the
token out of anything that saves the address the page was opened at:
Safari's "Add to Home Screen", which needs no manifest; Chromium's manual
install ("Install Page as App" in the menu, or a shortcut), which falls
back to the page's own address and metadata when no manifest is served;
and a bookmark in any browser. An address with the token is kept, token
included, by whatever you save it in.

The installed window follows the phone's light or dark setting like the
page. With a notch or a home indicator, the header bar runs under the top
edge and the page keeps its content inside the safe area.

The icons are the Open Second Brain logo, the drawing of the page's tab
icon, as PNG files in `src/core/pages/pulse/web/icons/`. After a change of the
logo in `src/core/pages/pulse/web/shell.html`, regenerate them from a checkout
with `bun run scripts/pulse-web-icons.ts` (it needs `resvg` and
ImageMagick 7). An installed application takes a new name, colour or icon
when its browser next checks the manifest.

## A picture of the page with made-up data

A picture for a post or the README, or a look at a change of the page,
needs no real board. From a checkout, write a scene and run:

```
bun run scripts/pulse-shot.ts <scene.json> <out.png>
```

`scripts/pulse-shot.example.json` is a scene with every field: projects,
their items and their work lines. A field the tool does not know, a text or a
list of work lines longer than the board takes, and an open ask with neither
`blocked` nor `meanwhile` are refused with their place in the file.
The page is the packaged one, served on a free loopback port for the
moment of the picture. The tool opens no brain, no vault and no
configuration, so nothing of a real board can reach the picture. Every
item is shown open, without the notification button and the footer.

`--width` sets the width in pixels (1000), `--scale` the pixel density (2),
and `--light` takes the light theme in place of the dark one. The tool
needs Bun 1.4 or newer and an installed Chrome, Chromium, Edge or Brave;
`BUN_CHROME_PATH` names one it does not find. The package does not ship it.

## Browser notifications

A "Notify me" button asks the browser for the permission to show
notifications; nothing is shown until it is granted, and the browser
remembers the permission for the page's address. After that the same button
switches notifications off and on again, and the page keeps that choice in
the browser's local storage. A denied permission is shown as one line, and
the page works as before. A browser allows notifications only on the machine
itself (a loopback address) or over HTTPS: anywhere else the button is
replaced by one line that says so. There is no service worker and no push
service: notifications need the tab open.

The rule compares the board the page shows with the board it fetches next:

1. An item that comes to need the owner (newly open for the owner), or
   that starts blocking work, raises "Pulse: <project> needs you", the
   project by its display name when it has one. A notice never needs the
   owner, so it is never in this set.
2. An item that becomes news (an open notice an agent raised, an item
   that became a notice, or a successor notice raised with `replaces`)
   raises "Pulse: <project>: news".
3. An item whose newest change differs raises "Pulse: <project>:
   <change>", except a close, a withdrawal (including a notice replaced
   by a successor) and an archive, which raise nothing. An edit of an
   open notice is in this set, titled "edited".
4. The body of every notification is that change's text as the agent wrote
   it (or the product's fixed sentence), one notification per change at
   most; a later notification for the same change replaces the earlier one
   on screen. Marking a notice seen raises nothing.

Every title starts with the one word "Pulse", whatever language the texts are in, so
a notification is recognised as the pulse board's; no title names the
product.

A work line change, the first load of the page and a reconnect that brings
nothing new raise nothing. A click on a notification brings the tab to the
item. The change text is never shown on the page itself.

## Where it differs from the design

The design of this change (`openspec/changes/pulse-repair/design.md`)
describes a few parts differently from what the product does:

1. The wake channel is a named pipe (a FIFO, `pulse/wake`) on Linux and
   macOS, not a socket file: a board write is synchronous and writes one
   byte without waiting for a connection. On Windows it is a named pipe of
   the system's pipe namespace, as designed.
2. `/health` answers `{ product, protocol, version, instance, store,
   proof }`: `store` is an opaque fingerprint of the store id, not the id
   itself, and the answer carries no revision and no snapshot state;
   `o2b brain pulse watch status` reports the snapshot's state.
3. `watch status` reports `web` as `running`, `starting`, `listener-failed`,
   `off` or `not-running`; `starting` is the moment between the service's
   start and its listener's bind.
4. The content security policy also holds `img-src data:`, for the icon
   the page carries inline, and a fifth route, `POST order`, sets the
   order of the projects (change `pulse-project-order`). The same change
   adds the manifest and the icons of the installable page, with
   `img-src 'self'` and `manifest-src 'self'` in the policy. Change
   `pulse-notices` adds the page's sixth route, `POST seen`, which marks
   one notice as seen (above).
