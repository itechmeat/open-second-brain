# Mapping of the session model to the code

| Action | Code |
| --- | --- |
| `ask` | the hello of a forwarder, and the start of the next process (`verification/shared-process-start/`) |
| `welcome` | `serveHello` in `src/core/serving/shared/server.ts` up to the welcome line |
| `refuse` | the refusal `draining` there, after which the forwarder asks again within its budget |
| `leave` | the end of the input of a session |
| `send` | a request line that reaches the process and waits for the write gate or a read slot (`src/core/serving/stdio.ts`) |
| `carryOut` | the turn: the gate or the slot is taken, and the call runs within its connection |
| `finish` | the answer line |
| `lose` | the closed connection in the forwarder: `answer_pending`, then `reconnect` |
| `giveUp` | the end of a session's patience with a silent process (`quiet_turn` in `native/forward/forward-core.h`, `copy_loop` of both forwarders, and `send_up` in `native/forward/o2b-forward.c` for a process that makes no room for a line): `answer_pending`, then `go_own`. What the process still carries out of the lines it got is `carryOut` of a call that is `left` |
| `letSessionGo` | the closed connection of a session without a running call, in a drain and each time a turn did not come for a minute; there the waiting calls are answered with "not carried out" first |
| `idle` | the timer of `armIdle` |
| `handOver` | `handOver` |
| `letsGo` | `drain`, and `handOverUnasked` the first time a turn does not come |
| `endOfProcess` | the end of `runSharedProcess` after the last session |
| `force` | the end of the process by force at any point |

The model has one call for each session. A session with a call that runs and
another that waits is not in it: the process keeps that session for the first
call and answers the second one after its minute, which
`tests/verification/shared-process-session/interleavings.test.ts` shows. Nor does
the model say that a waiting call is answered at all: its properties are about
what a call was told, and not about when.

A drain answers a call that still runs at its deadline by closing the
connection, which is `force` for that session: the call is answered as one that
may have been carried out.
