# The pulse board's web page

The pulse board is where the agents of each project ask the owner for
something ([mcp.md](mcp.md#the-pulse-board) describes the agents' side,
[cli-reference.md](cli-reference.md#the-pulse-board) the owner's verb).
Besides the Markdown page `pulse.md`, which one machine writes into the
view folder, every machine on the brain store can serve the board as a
live web page in a browser. This page says what it shows, how it stays
current, how it is reached, what keeps it to its owner, and how to publish
it under a host name of your own.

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
   machine's unit alone. The installer says the service runs only once it
   answered within a few seconds, else that it is not running yet, with the
   reason when the service manager gives one. The next run removes the unit
   once the machine neither writes the Markdown page nor serves the web
   page (with its enable link, also when the service manager cannot be
   asked), and `o2b uninstall --apply-local` removes the unit first and then
   stops the store's service (asked to end, killed after ten seconds; a
   service that still runs, or a process that may be it and whose start
   identity cannot be confirmed, which gets no signal, keeps the
   configuration folder and the command exits 1); `o2b uninstall --target <t>` leaves both, which are
   machine-wide. A machine whose user service manager does not answer
   (no systemd user session, no launchd domain for the user) gets no unit
   and no error.
2. **A session start.** Where no unit is on the machine (Windows, or a
   machine whose installer has not run since this release), the session
   start hook of a main session starts the service in the background when
   no service answers for the store, and does not wait for it; a child
   session, a subagent and an automated run (`CI` set) start nothing. It
   never opens a browser tab.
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
process now; where the process start identity cannot be read, also a file
not written for three intervals and at least five minutes; the next start
takes such a file over, and a live service keeps its place however old its
file), `web` `listener-failed` (the service runs, the page could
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

1. A strong title, then the counts: what waits for the owner, what blocks
   work, what closed recently.
2. Per project, in the page's order: what needs the owner first (open
   items, each with its kind, its waiting, its agent, its times, its
   deadline, its summary, details and meanwhile line), then the work lines
   of the sessions (now, recent, next, one block per live session), then
   the closed tail (the three most recently closed items and a count of
   the rest). The group of what lies outside every project is last.
3. Each item's token as a button that copies `=<token>` to the clipboard,
   the reply you type in a session; it is disabled while the item is
   marked "number is changing".
4. Without script, one line that says the same board is the Markdown page
   `pulse.md` in the view folder of the vault.

The page's fixed words are English whatever the board language; every text
an agent wrote is shown exactly as stored, inserted as text and never as
markup, so a summary that holds HTML, Markdown or an address is shown as
those characters and runs or loads nothing. Times are shown in the
browser's zone, with the exact instant on hover; deadlines stay the
calendar dates the agent gave. Light and dark themes follow the browser's
setting, and the page fits a phone's width.

What the page never shows: device ids, shard paths, the store id, any path
of the machine (the Markdown page's place is named inside the vault, or by
its file name alone), and the change text of an item, which reaches the
browser for notifications only. Nothing can be answered, configured or
stopped through the page: it has no form and no route with an effect. The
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

A write on the same machine (an agent's `brain_pulse` call, `o2b brain
pulse answer`, the session-end hook) pokes the service through its wake
channel, so the page follows within about a second, without waiting for
the interval. A change that arrives from another machine by the syncer is
seen at the service's next check, within one interval
(`pulse_watch_interval_s`, 60 seconds by default). The syncer's own delay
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
| `pulse_web_token`        | the access token, 16 or more letters, digits, `-`, `.`, `_` or `~`; when set, every request needs it, on loopback too | unset       |

## What keeps the page to its owner

Loopback only by default: on a machine with the default settings, only
programs on that machine reach the page. Before anything is served, in this
order:

1. A method other than GET or HEAD is refused `405` (with
   `Allow: GET, HEAD`).
2. With `pulse_web_token` set, a request that carries the token neither as
   the address prefix `/<token>/` nor as `Authorization: Bearer <token>` is
   refused `401`. `/health` alone needs no token.
3. A request whose `Host` is neither the bound address with its port (the
   names `localhost`, `127.0.0.1` and `::1` too, on a loopback or wildcard
   bind) nor a name of `pulse_web_hosts` is refused `403`. A web page
   elsewhere that points a name of its own at your machine is refused here.
4. A request that `Sec-Fetch-Site` names as cross-site, or whose `Origin` is
   another site, is refused `403`. No cross-origin permission header is ever
   sent, so no other site reads the board through your browser.

A request whose `Host` cannot be read as an address at all is refused `403`
before the token is looked at.

Any other path is `404`. Every answer carries a content security policy
that allows only the page's own script and style (by their hashes) and
connections to its own origin, and forbids framing, form posts and any
other source; `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`
and `Cache-Control: no-store`, so neither the browser nor a proxy keeps a
copy.

A bind to any address other than loopback is a machine setting of its own
and needs the token: with `pulse_web_bind` set and `pulse_web_token` unset,
the listener is refused (`web` `listener-failed`, its message naming
`pulse_web_token`), and the service, its polling and the Markdown page keep
working.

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
   `: keep-alive` comment every 15 seconds, so a proxy that honours the
   header passes each line at once and one that does not still keeps the
   connection. A tunnel that forwards the name to the loopback address
   works the same way, with the token in the address.

Put access control of the proxy or the tunnel in front as well when the
name is reachable from the internet: the token is one secret in an address,
and anyone who learns it reads the board.

## Browser notifications

A "Notify me" button asks the browser for the permission to show
notifications; nothing is shown until it is granted, and the browser
remembers the choice for the page's address. A denied permission is shown
as one line, and the page works as before. A browser allows notifications
only on the machine itself (a loopback address) or over HTTPS: anywhere
else the button is replaced by one line that says so. There is no service
worker and no push service: notifications need the tab open.

The rule compares the board the page shows with the board it fetches next:

1. An item that comes to need the owner (newly open for the owner), or
   that starts blocking work, raises "Open Second Brain: <project> needs
   you".
2. An item whose newest change differs raises "Open Second Brain:
   <project>: <change>", except a close, a withdrawal and an archive, which
   raise nothing.
3. The body of every notification is that change's text as the agent wrote
   it (or the product's fixed sentence), one notification per change at
   most; a later notification for the same change replaces the earlier one
   on screen.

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
