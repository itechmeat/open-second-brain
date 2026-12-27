# pulse-watch Specification

## Purpose

State how the watch service keeps the snapshot and the page of the pulse board current with no agent session, and how it is installed, started, woken and stopped.

## Requirements

### Requirement: A watch command keeps the page current with no session

`o2b brain pulse watch` SHALL run a loop in the foreground that keeps the device-local snapshot and, on the machine that holds the view writer role, the page current without any agent session, tool server or model; the same service SHALL serve the live web page of `pulse-web` on a machine where it is enabled. On a machine not on the brain store the watch command and its `status` SHALL refuse with the reason `not-on-store`.

#### Scenario: The loop in the foreground (A11)
- **WHEN** every agent session and tool server on the writer machine is stopped and `o2b brain pulse watch` runs
- **THEN** a write made on another machine appears in the page file, read directly, within one interval after the records arrive

#### Scenario: No store
- **WHEN** the owner runs `o2b brain pulse watch` on a machine without a store
- **THEN** the command exits 78, the code of a start that fails on its configuration, which the installer's unit does not restart, and its message says the board needs the brain store

### Requirement: The watch status tells the unit, the role and the web listener

`o2b brain pulse watch status` SHALL print, as text or as one JSON document with `--json`, whether the installer's unit is on this machine (`installed`, read from the presence of the unit's file), its interval, whether this machine holds the writer role and the time of the last check that read the board whole and had a cause: the start, a wake, or a change the interval's check found (a service that writes its state file at every check names its last whole check).

#### Scenario: Status
- **WHEN** the owner runs `o2b brain pulse watch status --json`
- **THEN** standard output is one JSON document with `installed`, `interval_s`, `writer`, `last_check_at`, `web` and, when the web listener runs, `web_address`

### Requirement: The watch status tells the state of the web page

`o2b brain pulse watch status` SHALL print the state of the web listener: `web` `off`, `not-running`, `starting`, `listener-failed` or `running`, with the bound address when it runs, and `snapshot` `complete` or `incomplete` when the service runs; while a service runs, the values of `status` SHALL be read from the service's state file `pulse/watch-state.json` in the board's device-local state.

#### Scenario: The states of the web page
- **WHEN** `status` runs with the page off, with no service running, with a service whose listener is about to bind, whose listener failed and whose listener runs
- **THEN** `web` is `off`, `not-running`, `starting`, `listener-failed` (with `web_message`) and `running` (with `web_address`) in turn, read from the state file while a service runs

#### Scenario: A state file left by a service that no longer runs
- **WHEN** the process the state file names is gone, or runs with another start identity, or its start identity cannot be read and the file was last written more than three intervals ago (and at least five minutes ago)
- **THEN** `watch status`, the address line, `o2b brain pulse open` and the session start treat it as no running service, and the next start takes the file over

#### Scenario: A live service with an old state file
- **WHEN** the process the state file names is alive with the recorded start identity and the file was last written an hour ago (the machine slept, or a check ran long)
- **THEN** it is the running service: no start takes its place, and `o2b uninstall --apply-local` finds it

### Requirement: An idle service writes nothing

The service SHALL write its state file at its start and when its content changes, and a check that finds nothing SHALL write no file. Only a service that holds no wake channel, or whose own start identity cannot be read, SHALL write its state file at every check, since that is the one proof of life a reader has.

#### Scenario: An idle hour
- **WHEN** a service with a wake channel and a readable start identity runs for an hour in which nothing changes
- **THEN** its state file is not written in that hour, and `watch status` still says that it runs

### Requirement: A service without its state file does not start

A service that cannot write its state file SHALL NOT start, and `o2b brain pulse watch` SHALL exit 78 with the reason (a start that fails on its configuration; the systemd unit carries `RestartPreventExitStatus=78` and the launchd agent restarts at most once a minute).

#### Scenario: A claim is never written over
- **WHEN** a start has claimed the store and another process of an earlier start writes its state
- **THEN** the earlier process does not overwrite the claim and, when the claimant runs, stops at its next check; the claim of a start that does not run (one that died before its listener) is taken back by the running service, which goes on

#### Scenario: The state file cannot be written
- **WHEN** `o2b brain pulse watch` is started and the state file cannot be written
- **THEN** the command exits 78 with a message naming the reason, and no loop and no listener run

### Requirement: The installer keeps a service while the machine needs one

The installer SHALL set up and keep a systemd user unit on Linux and a launchd agent on macOS that runs the watch loop, while the machine holds the view writer role or the web page is enabled (the machine setting `pulse_web`, on by default), and SHALL remove the unit when neither holds; `o2b install --target <t> --apply` and the upkeep run `o2b update` SHALL keep the unit, and `o2b uninstall --apply-local` SHALL remove it.

#### Scenario: A machine that only serves the web page
- **WHEN** the installer runs on a machine that holds no writer role and the web page is enabled
- **THEN** the unit is installed and enabled, and the service serves the web page there

#### Scenario: The role leaves, the web page stays
- **WHEN** the writer role moves to another machine and the web page is enabled here
- **THEN** the unit stays, the machine writes no page and keeps serving the web page

#### Scenario: Uninstall
- **WHEN** `o2b uninstall --apply-local` runs on a machine with the unit
- **THEN** the unit is removed

#### Scenario: Uninstall with a running service
- **WHEN** the owner runs `o2b uninstall --apply-local` while a service of this store runs
- **THEN** the unit is unloaded first, then the service is stopped by the process the state file names, once its identity is confirmed (a signal to end, after ten seconds a kill); a service that still runs keeps the config folder, and the command says so and exits 1; a process that may be the service but whose start identity cannot be confirmed gets no signal, is named for the owner to stop by hand, and keeps the config folder with exit 1 as well

### Requirement: The unit follows the view writer role

The view writer role SHALL be read from the `settings` stream of `shared` only.

#### Scenario: The writer machine (A11, manual)
- **WHEN** the installer runs on a machine that holds the writer role
- **THEN** the unit is installed and enabled, starts at login, and after a restart of the machine the loop runs and rewrites the page at its start

#### Scenario: The role leaves
- **WHEN** the writer role moves to another machine, the web page is disabled here and the installer's upkeep runs on the former one
- **THEN** the unit is removed and the machine writes no page

#### Scenario: The role arrives
- **WHEN** the writer role moves to this machine and the installer's upkeep runs
- **THEN** the unit is installed at the next upkeep run, and the page is written within one interval after a hand-over

#### Scenario: A machine that is not the writer
- **WHEN** the watch loop runs on a machine that is not the view writer
- **THEN** it keeps the snapshot current, feeds the change trigger, serves the web page when enabled and writes no page

### Requirement: The unit runs the watch loop at login

The unit the installer sets up SHALL start at login, run the installed `o2b` with `brain pulse watch` and restart the loop when it exits. The service SHALL need no session, no model and no token. On Windows no service SHALL be installed; the command runs in the foreground and the documentation gives the scheduled-task recipe.

#### Scenario: The unit's environment
- **WHEN** the installer run that writes the unit has the store root, the device id, the vault, the view folder or a per-user folder set by an environment variable
- **THEN** the unit carries those variables as they are set, a leading `~` expanded against the home of the installer run (a value with a control character is left out), the machine config path and `PATH`, and no other variable

### Requirement: A machine switch keeps the service from starting by itself

The machine switch `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO=false` (or `0`, `off`, `no`) SHALL keep the service from starting by itself on a machine: the installer SHALL set up no unit and remove the one it set up, and no session start SHALL start the service there; `o2b brain pulse watch` and `o2b brain pulse open` SHALL still start it on request.

#### Scenario: The machine switch
- **WHEN** `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO` is `false` on the machine and the installer's upkeep runs, or a session starts
- **THEN** no unit is set up (the one that was set up is removed), no session starts the service, and `o2b brain pulse watch` and `o2b brain pulse open` still start it on request

### Requirement: A session start starts the service where no unit is

Where no unit is on the machine, a session start SHALL start the same service detached without waiting for it when the machine needs it (either reason holds), except in a child session, in a subagent and in an automated run (the environment variable `CI` set to a true value), which SHALL start nothing.

#### Scenario: No unit, a session starts
- **WHEN** no unit is installed and a session starts on the machine, which writes the Markdown page or serves the web page
- **THEN** the session start starts the service detached, does not wait for it, and opens no tab

#### Scenario: The unit is on the machine
- **WHEN** the installer's unit is on the machine and a session starts
- **THEN** the session start starts no service of its own and opens no tab

### Requirement: The open command starts the service and opens the page

`o2b brain pulse open` SHALL start the service when needed and open the browser at the page; no tab SHALL be opened otherwise.

#### Scenario: The page is opened by command

- **WHEN** no service runs and the owner runs `o2b brain pulse open`
- **THEN** the service starts and the browser opens at the page, and no other command opened a tab

### Requirement: The loop checks at an interval and at every boundary

The loop SHALL check, at the interval of the machine configuration key `pulse_watch_interval_s` (a whole number from 5 to 3600, default 60; a value outside replaced by the default and named in the loop's log), whether any `pulse` shard of `shared`, any `settings` shard of `shared` or the page file changed since the snapshot was built, by metadata (membership, size, times, the settle rule of `pulse-page`), and whether the next time-driven change has come.

#### Scenario: The interval
- **WHEN** the loop runs with the default interval and a change's records become complete on the machine
- **THEN** the page shows the change within 60 seconds

#### Scenario: The configuration cannot be read while the service runs
- **WHEN** the machine configuration becomes unreadable while the service runs
- **THEN** the service keeps its last good interval and web settings, names the problem once in its log and again when it clears, and does not stop

### Requirement: The loop checks at its start, after wake and at every boundary

The loop SHALL also check at its start, after wake, at the next stale or retention boundary or session-block expiry, on a writer hand-over and when the page file is missing.

#### Scenario: After wake
- **WHEN** the machine sleeps past several changes and wakes
- **THEN** the loop checks at wake and the page shows them within one check

#### Scenario: A stale boundary
- **WHEN** an item turns stale between two ticks with no record written
- **THEN** the loop checks at the boundary, the page shows the stale mark and the trigger fires with `origin` `time`

#### Scenario: The page is deleted (A11)
- **WHEN** the page file is deleted with no other change
- **THEN** the next check writes it again

#### Scenario: A restart of the service (A11, manual)
- **WHEN** the service is stopped and started again
- **THEN** its first check rebuilds what changed meanwhile and the page is current within one check

### Requirement: A check that finds a change rebuilds and appends only what is due

When a check of the loop finds a change it SHALL re-fold, rebuild the snapshot, rewrite the page on the writer machine and feed the change trigger. A check SHALL append no record but the renumber records due by the rule of `pulse-board` for displaced items, which it SHALL append under the board's write lock and the counter rule, and nothing else.

#### Scenario: A collision arrives by sync
- **WHEN** a check folds a displaced item with no renumber record
- **THEN** the check appends one `pulse-renumber` for it under the board's write lock, the page shows the item with its new token and the mark "was", and no other record is appended

#### Scenario: The store goes away
- **WHEN** the store's root is absent at every check for ten minutes
- **THEN** the service stops by itself with exit 78 and does not make its state folder again; a store that comes back sooner is followed again with no restart

### Requirement: A local board write wakes the service

A board write or the session-end hook on this machine SHALL write one byte to the wake channel of the service after its records are appended, without waiting for a reply and failing nothing when no service listens; a path that holds anything but a pipe SHALL never be written. On a byte the service SHALL run one check at once, so a write made on this machine reaches the page and the web page without waiting for the interval. A change that arrives by sync keeps the interval.

#### Scenario: A local write (A17)
- **WHEN** a board write is made on the machine while the service runs, with an interval of 60 seconds
- **THEN** the page and the board JSON show the write within one second of the write's answer, with no reload of the page

#### Scenario: No service
- **WHEN** a board write is made on the machine and no service listens on the channel
- **THEN** the write answers as before and nothing is written or waited for

#### Scenario: A synced write
- **WHEN** a change arrives by sync and no local write is made
- **THEN** the service notices it at its next interval check, as before

### Requirement: The wake channel is a named pipe

The service SHALL listen on a wake channel beside its interval timer: a named pipe, `pulse/wake` in the board's device-local state, on Linux and macOS, made by the service at its start and removed when it stops, and a named pipe of the system's pipe namespace on Windows.

#### Scenario: The pipe of a service

- **WHEN** the service starts and later stops on Linux
- **THEN** `pulse/wake` in the board's device-local state is a named pipe while it runs and is gone afterwards

### Requirement: Only the one service of a store opens its wake channel

The service SHALL open the wake channel only after its claim of the store's state file has made this process the one service of the store, so a start that found another service leaves that one's channel alone, and a service that lost its place leaves the new service's channel alone when it stops.

#### Scenario: A second start
- **WHEN** the service is started again for the same store while the first runs
- **THEN** the second start opens no wake channel and leaves the first's alone

### Requirement: A partial sync keeps the last complete page

When a shard of the `pulse` stream cannot be read whole at a check, the loop SHALL write no snapshot, run no change command and write no page, SHALL keep the last complete page, and SHALL retry at its next check. The loop SHALL hold the refresh lock for one check only, so a session hook that finds it held answers from the snapshot on disk. No conflict copy of the page SHALL appear from the loop.

#### Scenario: An unreadable shard (A11)
- **WHEN** a shard of another device's `pulse` stream is partly written at a check
- **THEN** the page keeps its bytes, no record and no command run follows, and the next complete check rewrites the page once

#### Scenario: A hook during a check
- **WHEN** a prompt is submitted while the loop holds the refresh lock
- **THEN** the hook answers from the snapshot on disk within its time bound

### Requirement: The four times of a change are recorded

The loop's device-local log SHALL record, for each change it writes, the time of the change's record, the time the records were complete on the machine, the time of the page rewrite and the time the snapshot on disk changed, so that the promptness of the board can be read without a session. The syncer's own delay is outside the product and the documentation names it as such.

#### Scenario: The log of a change (A11)
- **WHEN** a write made on another machine is written to the page by the loop
- **THEN** the loop's log holds one line with the record time, the arrival time, the page rewrite time and the snapshot time, in that order
