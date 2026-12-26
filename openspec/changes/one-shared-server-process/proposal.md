# Proposal

## Why

An agent session starts two servers of Open Second Brain, each a JavaScript runtime of its own. Seven open sessions are fourteen runtimes that mostly wait. The shared process exists for that: one runtime serves every session of a user through a small native forwarder. It is off by default, and these things stand in the way of using it:

1. There is no forwarder for Windows, so a user there cannot share at all.
2. Nobody has checked the protocol between the forwarders and the process over every order of events: two starts at once, a start beside a process that is ending, a hand-over with open sessions, a crash with a call in flight.
3. The single-instance lock answers "held" to every failure. On a file system without file locks a start says that another process runs and leaves, although none does.
4. A process that ends gives up its address before its lock, and a process that drains keeps the lock for as long as its calls run. A session that starts in between gets no shared process: the new process sees the lock, leaves, and the session waits five seconds and then runs a server of its own for its whole life. The start of the watch service can be lost the same way.
5. A session that reaches a process in the moment it stops accepting is refused and runs a server of its own for its whole life, although the next process would take it.
6. Two processes can hold "the" lock at once when the lock file is removed between them, which `o2b update` does.
7. A call that never ends keeps the calls of every other session waiting for good. With one server per session it held one session.
8. An install from the package registry starts the server through a launcher that never uses the forwarder, so the switch has no effect there.

## What Changes

1. **A model of the protocol**, `verification/shared-process-start/` and `verification/shared-process-session/`: connect, start race, call, disconnect, idle exit, hand-over and crash, with a negative control and a witness for every invariant. It is written before the code it guards changes.
2. **A lock that says what happened.** Only a lock that somebody holds counts as held. Every other failure is named with its cause, the process does not serve, and the session runs a server of its own. A lock on a file that no longer lies in the folder does not count. `o2b doctor` and `o2b update` read the same answers.
3. **A start beside an ending process is served.** A process that finds the lock held leaves only when another process answers; otherwise it waits for the lock. A process that drains lets the lock go before its calls end. The forwarder learns how the process it started ended, and starts another one or a server of its own without waiting out its budget.
4. **A session is not sent away by a process that is stopping.** The forwarder asks again and reaches the next process.
5. **A stuck call holds nobody else.** After a minute of waiting for their turn the other sessions move to a new process, and their waiting calls are answered as not carried out. What the process waits for without giving its event loop back is bounded by three seconds at a time, and a process that says nothing for 25 seconds is given up by its sessions.
6. **What a process holds as a whole is compared.** A session with another proxy, certificate setting or time zone, or whose host gave it other rights, limits or namespaces, runs a server of its own, and `o2b doctor` shows how many sessions were refused and why the last one was.
7. **A forwarder for Windows** (x64) over a named pipe, with the launchers, the package, the doctor and the uninstall that belong to it.
8. **The registry launcher uses the forwarder** when the switch is on.
9. **One reading of the switch**, so its default is one line in each reader, held equal by a test, and a setting of the machine configuration that switches sharing off for every host. The default stays off on every system.

## Capabilities

### New Capabilities

- `shared-process-lifecycle`: how many processes serve, who may start one, what a lock answer means, what a session meets when a process ends, and what an idle process does.
- `shared-process-windows`: the address, the lock and the forwarder on Windows, and who may connect.
- `shared-process-switch`: which launchers join a session to the shared process and how the switch is read.

### Modified Capabilities

None. `shared-session-recovery` of the change `shared-server-lifecycle-scoped-tokens` keeps holding, on Windows too.

## Impact

1. Code: `src/core/serving/shared-socket.ts` and `src/core/serving/shared/`, `src/cli/mcp-shared.ts`, `src/cli/shared-doctor.ts`, `src/cli/shared-update.ts`, `src/cli/brain/verbs/pulse-watch.ts`, `src/core/pages/pulse/watch.ts`, `src/core/install/ownership.ts`, `native/forward/`, `scripts/`, `bin/_launch.js`.
2. Package: one more optional binary, `native/forward/bin/win32-x64/o2b-forward.exe`.
3. Files on the machine: on Windows a folder `open-second-brain\run` in the local application data of the user.
4. Whoever switches nothing on sees no change from these parts.

## Left out

1. Hosts that connect over HTTP without the forwarder. A forwarder costs less than one MiB, so the saving is small, and an HTTP host would need a credential in its configuration.
2. A forwarder for Windows on ARM. The session runs a server of its own there, as today.
3. Building the forwarder in a source checkout. A checkout holds no binary, the binary comes from the package or from `native/forward/build.sh`.
4. Ending a call that hangs. The other sessions leave it behind.
5. A regular restart of a process the watch service holds. Its memory after a day is measured.
6. The default. Turning the switch on is a change of its own, for each system, once the numbers of long runs are there and an update beneath an open session is proven on Windows.
