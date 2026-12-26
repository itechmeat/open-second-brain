# Design

## Context

What the code holds today, read before this design:

1. `native/forward/o2b-forward.c` finds the address from the code root, the version, the machine configuration and `HOME`, connects, starts a process under a start lock when nothing answers, sends the hello and copies lines. After the fourth loss, or when no shared process can be reached, it goes on with a server of the session's own. It starts the process detached and never learns that it ended.
2. `src/cli/mcp-shared.ts` (`runSharedProcess`) takes the single-instance lock, removes a socket file left behind, and runs `startSharedServer`. When the lock is held and it is not the start of the watch service, it exits with 0 at once.
3. `src/core/serving/shared/lock.ts` returns `held` for every failure of `flock`, and `unavailable` only when no C library is found. It never looks whether the file it locked still lies in the folder, although `o2b update` removes lock files and a cleaner of temporary files may.
4. `src/core/serving/shared/server.ts`: `stop` closes the listener and removes the address, then waits for the watch module, and only then the lock goes. `drain` closes the listener and waits up to ten seconds for running calls before that. In both stretches a new process finds the lock held and nobody answering.
5. One write gate and eight read slots serve every connection. A call that never ends keeps every other session waiting without an answer.
6. The switch is compared with `on` in four places: `scripts/_shared-forward.sh`, `sharedWatchOn`, `pulseWatchSpawnEnv` and `shared-doctor.ts`. The launchers `scripts/*.cmd` and `bin/_launch.js` do not know it.

## Goals and Non-Goals

Goals: every order of start, stop, hand-over and crash leaves each session served, by one shared process where one can run; one session's fault does not stay the fault of all; the same on Windows; a default that one line decides.

Non-goals: see "Left out" in the proposal. No command, tool or hook loads more files than before.

## Decisions

### D1. The model comes first

There are two models. `verification/shared-process-start/` looks at who serves: three processes, one address, a lock file that can be removed and made anew, the forwarders, of which the start lock lets one start a process at a time, and the start of the watch service. `verification/shared-process-session/` looks at what a session keeps: two sessions, one call each, and up to three processes one after the other. The environment ends a process by force between any two steps, stops one while a session waits, and removes the lock file.

Whether a call runs with the context of its connection, whether a start names a failure of the lock rightly, and what the forwarder makes of a refusal are facts of one function and not of an order of events. A model would only repeat the assignment, so they are tests with a seeded fault.

Rejected: one model for both. Its bound would exceed the time limit of a check.

### D2. The lock names its failure and its file

`takeSharedLock` answers a lock, that another process holds it, or that locks cannot be had, with the cause.

1. When `flock` fails, the same call is made on a fresh private file in the same folder. It works there: the first file is held. It fails there too: locks cannot be had here. That needs no error number, which the runtime could change between two foreign calls.
2. Opening the file can fail (a read-only folder). That is "cannot be had" with the code, not an exception.
3. After a lock was taken, the open file is compared with the one at the path. When they differ, the file was removed meanwhile: the descriptor is closed and the start begins again.

Callers: `runSharedProcess` exits with 2 and logs the cause; `o2b doctor` says that the lock cannot be asked and names no leftover for it; `o2b update` leaves the files where they are.

### D3. A start takes its place, or sees it taken

`takePlace` in `src/core/serving/shared/lock.ts` replaces the first part of `runSharedProcess`. "Answers" means a status that says neither draining nor handed over. For at most five seconds, every 50 ms:

1. The lock is taken and nobody answers on the address: serve.
2. Somebody answers, the lock held or not: the start of a session leaves with 0. The start of the watch service asks that process to hand over, each process id once, and goes on; it leaves only when the one that answers is the watch service itself.
3. The lock is held and nobody answers: wait.

After five seconds it leaves with a code of its own (3) and a line in the log. So it does, with the lock or without, where a process at the address is there and does not answer in that time: it may still accept sessions, and silence is not a refusal. Locks that cannot be had: 2.

### D4. A process that stops lets the lock go before its calls end

`drain` and the signal of a service manager do what a hand-over does: the address goes, the watch module stops, the lock goes, and only then the process waits for its calls. Its sessions connect to the next process at once instead of waiting behind a long call of another session.

Rejected: letting the lock go before the watch module has stopped. A new process could then start a second watch service for the store while the first one still runs.

### D5. The forwarder watches the process it starts

The process stays nobody's child, since some hosts end the children of a server. The program in between, which today exits at once, waits for the process while the forwarder waits for the address, and tells how it ended:

1. exit 2: this machine cannot share. The session runs a server of its own at once, not after five seconds.
2. exit 0 or 3, or ended by force: the forwarder looks at the address and starts another one while its budget lasts; after a second end by force it runs a server of its own.
3. no end, and nobody answers after half of the budget: it starts one more. The first one may have stopped accepting already and only waits for a call, which is no end; two starts sort themselves out by D3.

As soon as the session is connected, or the forwarder is gone, that program ends and the process stays.

One budget of five seconds covers finding a process that accepts the session, over all tries, the answer to the hello included; today three functions start one each. A replayed handshake has ten seconds of its own. The refusal `draining` says something about the moment and not about the session, so it is a reason to try again within that budget; every other refusal stays final. The count of losses begins again after a connection that lasted ten minutes, so rare restarts over weeks never move a session away for good.

### D6. A stuck call does not hold the other sessions

When a call has waited 60 seconds for its turn because calls of other sessions hold the gate or all read slots, the process lets its sessions go: it hands over as in D4, answers every waiting call with an error that says it was not carried out, and closes each connection that has no running call. Those sessions go on with the next process. The process ends after the call that held the turn. A call that was told so never gets its turn afterwards. The timer exists only while a call waits. A session kept for a running call can send another one that waits, so the same happens at every later minute of waiting; only the hand-over is done once.

The process of the watch service itself keeps its watch module at such a hand-over. The next process is one a session starts and declines the module where the unit is installed, and the unit does not start the service again before the old process ended, which the stuck call may hold up for good. No second watch service comes of it: the module holds the store's claim, and every start asks for that first. A hand-over that is asked for still stops the module before the lock goes (D4).

Sixty seconds is longer than any call the measurement of D11 sees and shorter than the time limits hosts put on a tool.

Rejected: ending the stuck call. The process cannot tell a slow write from a dead one, and a write that is cut off leaves a half.

A stopped or stuck process answers nobody, and no timer of its own runs then. So the forwarder asks: while an answer is owed it sends one byte (0x05) after five seconds without a word from the process, which the process answers from its event loop, whatever its calls do. After 25 seconds of silence the session gives the process up: one error for each call in flight, and a server of its own without another try to share, since the silent process may still hold the address. It asks nothing while no answer is owed, so an idle session costs no wakeup. Nor after the end of the session's input, which it has passed on by then: a host that closes the input and waits for the last answer waits until the process ends.

That answer comes from the one thread that runs every call, so a wait that blocks the thread must stay far below the 25 seconds. The bound is three seconds in all between two turns of the loop (`SYNCHRONOUS_STRETCH_MS`), drawn on by every lock wait and by each command that still runs synchronously; a command that starts when little of it is left gets a second all the same, out of three more, since a healthy program must not be reported as one that hangs because a lock was waited for before it; the write gate gives the loop back after each write; commands that can take longer run beside the loop. Computing comes on top; ten seconds for a stretch, work included, is the limit the measurements are held against. Two places can pass it, and both need a large amount of work at once: a dream pass, whose steps run under one lock (10 to 17 seconds for 600 changed records, so about a thousand would reach the 25 seconds), and the archive of a vault of more than a gigabyte, whose programs are stopped after 15 seconds in all, the operation then refused before it changes anything. What packs without a program has no such limit: the archive on Windows, and the compression where `zstd` is missing. Each has to leave the thread before the default is turned on. Three seconds is about five times the longest wait seen on a healthy lock. A call that meets a lock held for longer is refused, which a server of its own would do after five.

Rejected: rewriting the synchronous write path as an asynchronous one. It is part of the published interface and would change every caller for the sake of a rare wait.

### D7. What a runtime reads once is the same for all

A variable the runtime itself reads, not the product, cannot differ per connection: the proxy variables, the certificate variables and `TZ` join `PROCESS_WIDE_ENV`, so a session with another value runs a server of its own. The status names the last refusals with their reasons, and `o2b doctor` shows their number and the last reason, so a machine whose sessions are all refused is recognised. A session whose own facts cannot share (below) never says hello, so the process counts none; its forwarder names the reason on its standard error.

What the process inherited from its first host is the same for all as well: a host that confines its sessions, or gives them other limits, would otherwise pass that on to the sessions of other hosts, or a session would gain what its own host denies it. The hello carries these facts (protocol 2): umask, root folder, groups, limits and confinement on Linux and macOS, namespaces and capabilities on Linux, logon, integrity, elevation and token restrictions on Windows. Another value, or one that cannot be read, is a refusal. A session under a system call filter or a ban on new privileges never shares. Left out, since they change how fast and not what: control groups, priority, processors. Not compared, since the system does not tell: the privacy permissions of macOS, which follow the program that started a process.

### D8. The address on Windows

A Windows pipe has no file, so a name derived from the key could be taken first by another program, could not be moved aside at a hand-over, and could not be removed. The address therefore stays a file: `s-<key>.sock` in `%LOCALAPPDATA%\open-second-brain\run`, whose two lines are the name of a pipe with 128 random bits and a word of 128 random bits. The process creates the pipe first, then writes the file under another name and moves it into place. A process that cannot publish its address exits. Every rule about the address holds unchanged, and one function, `serverAddress` of `shared-socket.ts`, turns the file into a pipe name; on Linux and macOS it returns the path itself. Readers open the file with every kind of sharing, so a reader never blocks its removal, and a removal that is refused is tried again for a moment.

Who may connect:

1. The folder is created with an access list for the user, the system and the administrators, and with the user as its owner. The forwarder and the process refuse a folder that is a link or that somebody else owns. Owners that count are the user, the administrators and the system: what a program with raised rights creates belongs to the administrators.
2. The forwarder opens the pipe with identification rights only, so the other side cannot act as the user, and checks the owner of the pipe by the same rule before it sends anything.
3. The first line of a connection, hello or control request, carries the word from the file (`o2b_door`). Windows lets the same account reach a pipe over the network, and the runtime offers no way to refuse that; such a caller cannot read the file, so the word is what keeps the reach local.

A busy pipe means a process that serves: the forwarder waits for it within its budget and never starts a second one for it. A pipe that denies access (a process with raised rights) is no reason to wait: the session runs a server of its own.

The key and the environment follow Windows: the home folder is `USERPROFILE`, the configuration is found by the rules of `configPathFromEnv` for Windows, a path is absolute by the rules of Windows, and the environment of a connection is read without regard to letter case.

### D9. The lock and the forwarder on Windows

The lock is `LockFileEx` on the whole file, exclusive and without waiting. A failure is told apart as in D2.1, by a private file of the same folder; only a file that cannot be opened is reported with a number. The file is opened without the right to delete, so nobody can remove it while a process has it open and D2.3 holds by itself; `o2b update` removes it after its own lock is gone. The handle is not inherited, and the system lets the lock go with the process.

`native/forward/o2b-forward-win.c` is the forwarder. What does not depend on the platform (the line scanner, the JSON writer, the key, the requests in flight, the cached handshake, the texts) moves out of `o2b-forward.c` into `native/forward/forward-core.h`, which both include; the existing forwarder tests hold that move. The differences:

1. One thread reads the standard input into a buffer; the main thread waits for that buffer and for the pipe.
2. A pipe has no half-close. After the end of its input the forwarder sends one line that holds only the byte 0x04, which no JSON text contains. The process ends the input of the session there, answers what is in flight and closes.
3. A Windows program cannot be replaced by another one. "A server of its own" is a child with the same standard handles, whose exit code the forwarder returns; a job object ends it with the forwarder.
4. The shared process starts detached, without a window, in a process group of its own, outside the job of the host, and inherits its log only. Where the job of the host does not let a process out, it would end with the first host, so the session runs a server of its own instead. The process handle tells how it ended (D5).
5. The code root is compared in the form the system itself returns for it, so a short name, a link or another letter case does not split the process in two.
6. Arguments, folder and environment are read as UTF-16 and sent as UTF-8. What cannot be converted leads to a server of the session's own.

The launchers `o2b.cmd` and `o2b-mcp.cmd` start the program when the switch is on, the verb is `mcp`, the program is there and Bun is a program file; an installation whose `bun` is a command file keeps the ordinary line. The program itself decides whether the words are those of a session and otherwise runs the ordinary command.

It is built by `native/forward/build.sh` with the MinGW compiler that the Windows runner of the build has, twice, and the two builds must be equal.

### D10. The launchers and the switch

`bin/_launch.js` of a registry install runs under Bun and starts a second Bun. With the switch on and the words of a session it starts the forwarder instead: on Linux and macOS it replaces itself (`process.execve`), so no runtime stays; on Windows, or where the runtime has no such call, the forwarder is its child and the launcher's own runtime stays.

`mcpSharedServerWanted` in `src/core/text/shared-names.ts` is the reading of the switch, from the variable and the machine setting, with the constant for an absent value beside it (`MCP_SHARED_SERVER`); `sharedServerWanted` of `src/core/serving/shared-socket.ts` passes it on. The watch service asks for a forwarder in the install too, unless the variable says on (`sharedWatchWanted`). `on`, `1`, `true` and `yes` switch on; `off`, `0`, `false` and `no` switch off; any other value counts as absent. `core/pages` may not import `core/serving` (the direction of the catalogue is the other way), so `pulseWatchSpawnEnv` takes the answer from its caller. The shell file, the two `.cmd` files, the two forwarders and `bin/_launch.js` each hold the same rule; one test drives all of them with one table of values and words. The forwarder reads it again when a session lost its process, so switching it off reaches open sessions there, where the variable of the session says nothing. While the default is off a launcher starts the forwarder only where the variable says on, which goes before the setting: an open session then keeps sharing until its host starts it again. Where the system does not start the forwarder, each launcher goes on with a server of the session's own.

A host started from a desktop sees no variable of a shell. `mcp_shared_server: off` in the machine configuration switches sharing off for every host of the machine: the forwarder reads it before it connects, and the watch service and the doctor read the same. A variable that says `on` or `off` goes before the setting.

### D11. The default is decided by numbers

The process is measured beside today's form with 1, 7 and 20 sessions over hours, with these limits: one runtime and two forwarders per session; at most 120 MiB with 7 sessions and 130 MiB with 20; at most 20 MiB between 1 and 20 sessions; a forwarder at most 0.5 MiB of its own; no byte written while idle; at most 300 wakeups a minute; private memory after a day at most 1.2 times that after an hour; no process ten minutes after the last session. Beside them the time of `initialize` and of a read, with the process idle and with another session busy, next to the same call on a server of its own.

The default stays off in this change, on every system. Turning it on is a commit of its own that touches the constant, its twins, their tests and the documents only. It waits for a run of hours with many sessions, crashes and a hung call, for a native run on macOS with two hosts of different privacy permissions, and on Windows for a package update beneath an open session.

## Modules, load points and generated files

1. Owner of the code: `core/serving` (declared; host layer), its door `src/core/serving/index.ts` with explicit names. `module.json` gains no import. The new Windows calls lie in `src/core/serving/shared/win32.ts`, loaded on demand on Windows only.
2. Commands and hooks: `shared-socket.ts` is loaded already; no command or hook gains a file on Linux and macOS. The load pins stay.
3. Censuses: `tests/core/architecture/write-site-census.test.ts` and the migration gate census gain the address file and the private lock file; `tests/mcp/shared/context-census.test.ts` gains the variables of D7.
4. Regenerated: the package file list, the catalogue index, the module catalogue page, the boundary records after a move, the test timings of a new file above five seconds.
5. Differences: Linux uses `flock`, a Unix socket and `$XDG_RUNTIME_DIR`; macOS the same with `$TMPDIR`; Windows D8 and D9. Tests build paths with `node:path` and skip by capability, not by silence: the Windows suite runs the pipe, the lock and the program itself.

## Verification

Level C: two actors and more, a crash between any two steps, and a session that cannot repeat a lost write. The models are checked by `bun run verify:models`; the code by `tests/verification/shared-process-start/interleavings.test.ts` and its twin for the session, which drive the real lock, `takePlace` and `startSharedServer` through orders the models allow, and by the tests of the forwarder, which run the program itself.

| Sentence | Pair | Fault that must be caught | Check |
|---|---|---|---|
| At most one process accepts sessions. | Lock file removed under a serving process, then a start: the first serves on. Lock file removed after the process went: the start serves. | A start that locks a removed file; a start that asks nobody | `one-accepting`, controls `anyFile`, `noQuestion`; interleavings |
| A process that serves is the one the address names. | A process handed over, the next one serves, the last session of the first one ends: a new session finds the next one. The same where the end removes what lies at the address: nobody finds it. | The end of a process removes a later address | `serves-at-address`, control `endClears`; interleavings; `shared-server.test.ts` with two real servers |
| A session runs a server of its own only where locks cannot be had. | A start beside a process that drains behind a long call: served by the new process. The same with the lock kept until the call ends: a server of its own. | The lock is kept; one start and no second; a draining refusal is final | `no-own-server`, controls `drainHoldsLock`, `oneStart`; `forwarder-start.test.ts` with real processes and the refusal |
| A start of the watch service leaves only when a watch service runs. | It asked process 1, process 2 took the lock first: it asks process 2. A watch service answers: it leaves. | It asks one process only; it leaves at a held lock | `watch-kept`, controls `asksOnce`, `startLeaves`; interleavings |
| A call is carried out at most once and answered once. | Crash after the write: one error, one write. Crash before it: one error, no write. | The line is sent to the next process | `lost-once`, control `sentAgain`; `forwarder.test.ts` |
| A call that was told "not carried out" never runs. | A write waits behind a stuck one for 60 s: the error, and no write after the stuck one ends. It waits 59 s: its result. A session kept for a running read sends another write: the error after its own minute. | The turn still comes; only the first wait ends | `not-run-is-not-run`, control `lateTurn`; interleavings with a held clock |
| Idleness ends no session. | Last session ends, time passes: exit. A hello is being answered at that moment: served. | The timer does not look at it | `idle-keeps`, control `blindIdle`; interleavings with a held clock |
| A process that handed over ends after its last session. | With one open session: it is answered afterwards. With none: the process exits. | The process ends at once | `kept-until-its-end`, control `handOverEnds`; interleavings |
| A start says "held" only when a process holds the lock. | A second descriptor holds it: held. No file of the folder can be locked: the cause, exit 2. | Every failure is held | `tests/mcp/shared/lock.test.ts` with the fault |
| A call acts as its own connection. | Two connections in two folders call at once: each its own folder, session and scope. One connection calls twice: the same twice. | A call reads the context of the connection that called just before | `tests/mcp/shared/shared-server.test.ts`, `connection-context.test.ts` |
| A silent process holds a session for 25 seconds at most. | A stopped process with a call in flight: one error, then a server of its own, and the call is not sent again. A process that answers late: the session stays. | Nobody asks; the answer waits behind the call | `lost-once` with the step `giveUp`; `tests/mcp/shared/forwarder-silence.test.ts` |
| A wait of one call holds the others for one short stretch. | Four writes meet a held lock: a ping is answered between them. | No turn between two writes; each wait has its own five seconds | `tests/mcp/shared/lock-stretch.test.ts`, `stretch.test.ts` |
| A session shares only with a process that inherited the same. | Same facts: shared. Another umask, namespace or limit: a server of its own. | A fact is not compared, or an unreadable one counts as equal | `tests/mcp/shared/surroundings.test.ts` |
| An idle process writes nothing and ends ten minutes after its last session. | With an open session: stays. Without: gone. | A timer that writes | measurement of D11; `shared-server.test.ts` with a held clock |

Windows repeats the lock, address, race, crash and half-close cases with the program itself in `tests/mcp/shared/forwarder-windows.test.ts`, which runs in the Windows shards.
