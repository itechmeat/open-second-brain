# Mapping of the start model to the code

| Action | Code |
| --- | --- |
| `connect` | `try_connect` and `handshake` of the forwarder (`native/forward/o2b-forward.c`, on Windows `o2b-forward-win.c`) |
| `nextSession` | a new forwarder, or `reconnect` of one whose process went |
| `spawn` | `reach_shared` of the forwarder under the start lock: the first process, and the next one when that one ended or half of the budget is over |
| `ownServer` | the end of the budget: `run_own_server` or `go_own` |
| `startWatch` | the start of the watch service (`src/cli/brain/verbs/pulse-watch.ts`) by its unit, a session start or by hand, when no watch service runs that it does not replace |
| `takeLock` | `takeSharedLock` in `src/core/serving/shared/lock.ts`: the lock, then the comparison of the open file with the one at the path |
| `look` | `takePlace` there: the status request to the address, the hand-over request of the watch service |
| `listen` | `startSharedServer` in `src/core/serving/shared/server.ts` until it listens |
| `stop` | the idle timer, `drain` and `handOver` there, up to the point where the address is gone |
| `letGo` | the same functions after the watch module stopped, or was kept: `releaseLock` |
| `clearAddress` | a fault only: the end of a process that gave up its address. In the code the runtime removes the path a listener was bound under, which is a name of that process alone (`src/core/serving/shared/address.ts`) |
| `force` | the end of the process by force at any point |
| `removeLockFile` | `o2b update` (`src/cli/shared-update.ts`) for a key nobody uses, or a cleaner of the folder |

The address is the socket file; on Windows it is the file that names the pipe.
What a process does with its sessions after `letGo` is the other model,
`verification/shared-process-session/`.

The watch service is a process here, and it ends with its address and lock. In
the code one that lets its sessions go because a call hangs keeps the watch
module until it ends or is asked for it. A start of the watch service beside it
is no `startWatch`: it finds the module's claim of the store before it takes any
lock, and leaves because a watch service runs. `watch-kept` says nothing about
that step; `tests/verification/shared-process-session/interleavings.test.ts` and
`tests/cli/brain-pulse-watch-shared.test.ts` do.
