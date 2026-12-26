# Decisions of the session model

## Boundary

Inside the model are two sessions with one call each, up to three processes
that serve them one after the other or, after a hand-over, side by side, and
the reasons for which a process stops accepting: idleness, a newer process, a
drain, or a turn that does not come. Which process a new session reaches is environment
here: the one that accepts, or the next one. The other model,
`verification/shared-process-start/`, looks at how that one comes to be.

A session may also give up a process that runs and says nothing (`giveUp`).
Unlike one that ended, such a process may carry out later what it was sent, so
`lost-once` speaks of it too. What the session does from then on, with a server
of its own, is no part of the model.

Out of the model are two reasons to take no part at all: the refusal of a
session that inherited something else than the process did, and a switch that
says off when a session that lost its process asks again. Each compares two
values at one moment, while no call is in flight (those of a lost process were
answered before), and ends in a server of the
session's own. An invariant about it would repeat the guard of the step and
could break only with it, so `tests/mcp/shared/surroundings.test.ts` and
`tests/mcp/shared/forwarder-silence.test.ts` run the real forwarder instead.

Out of the model too: the answer to the handshake a session gave before, the
order of answers, the limits of one session, and what a call reads and writes.
These are example tests.

## The environment

- A process ends by force between any two steps (`force`): a call that ran in
  it may have been carried out, and its answer never comes.
- A process stops accepting at any time, while a hello is being answered and
  while calls wait or run.
- A process may be silent at any time while it owes an answer, and go on
  afterwards. The five spans the forwarder waits are not counted.
- A call takes as long as it likes. A minute of waiting is not counted: the
  process may let its sessions go at any time (`letsGo`), which is more than
  the code does.

There is no progress or fairness assumption: every property is a safety
property, reported as no violation up to the bound.

## Bound

Two sessions, one call each, three processes, one end by force, nine steps
for `lost-once` and eight for the others. The longest situation a control asks
for, a call lost after it ran and sent again to the next process, takes eight
steps where a session is open from the start, and ten where it has to be opened
first; nine leaves one step to spare for the first.

One call runs at a time in one process, and a session has one call. The code
lets several reads run beside each other, of one session too; a second one that
runs adds no order to a sentence that speaks of one call. What a session is owed
whose second call waits while its first one runs is a matter of time, which no
safety property states; the test of the code covers it (`mapping.md`).

## One file with a rule parameter

The controls import the ordinary machine with one rule weakened by name, so a
control differs from the model in that rule and in nothing else.

## Versions and time

Quint 0.35.0 with Apalache 0.62.4. The twelve checks ran one after the other in
518 seconds on a development machine under a heavy load; the longest,
`kept-until-its-end`, took 153 seconds. Both are inside the limits of
the runner ([360 seconds for one check](../README.md)) and of
[the rules](../../docs/verification.md): half of the leg's 30 minutes, 900
seconds, for a protocol. The time of the leg on the run of the pull request decides.
