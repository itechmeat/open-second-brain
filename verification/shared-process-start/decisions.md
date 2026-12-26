# Decisions of the start model

## Boundary

Inside the model are one address, the lock file beside it and the one that
may follow it, up to three processes of one key, the forwarders, and the start
of the watch service. A process passes through the steps between which it can
be interrupted: the lock file opened, the lock taken, the address asked, the
address taken, the address given up, the lock let go. What a process does with
its sessions after that, and what a session keeps, is the model
`verification/shared-process-session/`.

Out of the model: how the key is made, who may enter the folder, a machine
without file locks (every session then runs a server of its own, at once) and
the refusal of a hello. These are example tests.

## The environment

- A process ends by force between any two steps (`force`), and the system lets
  its lock go with it.
- A process is asked to stop, or stops for idleness, at any time (`stop`),
  behind a call that takes long or not.
- The lock file is removed under a process that serves (`removeLockFile`), by
  a cleaner of old files; or while nobody uses the key, by an update.

One such event can hit a waiting session. The number is a constant of the
machine, `DISTURBANCES`, and not a hidden guard: `invariants.md` states what
it means for `no-own-server`.

There is no progress or fairness assumption: every property is a safety
property, reported as no violation up to the bound.

## What is taken together

- The forwarders are one actor. The start lock lets one of them start
  processes at a time, and the others wait at that lock or connect.
- Time has no clock. "Within the budget" is written as: something can still
  come, a process that has the lock or will get it, or a further start. The
  session takes a server of its own only when nothing can. The code measures
  five seconds instead; `invariants.md` says where the two differ.
- A held lock and an unanswered address are one look (`look`), because the
  process only leaves or waits after it. The lock and the question before
  `listen` are two steps, since another process can act between them.
- A process at the address answers. One that is there and stays silent has no
  step: the start then leaves at the end of its budget with the lock let go,
  which changes nothing for the others. What follows from taking silence for
  nobody is the control `noQuestion`; that the code does not is the test "it
  serves when nobody is there, and leaves a silent process its place" in
  `tests/verification/shared-process-start/interleavings.test.ts`.

## The end of a process

`gone` is a process that holds nothing any more, though its sessions may still
be served. Its real end comes later and touches nothing of the model, so the
model has no step for it. The step `clearAddress` is that end with the fault
that it removes what lies at the address; it is enabled by the rule of the
control `endClears` alone.

## Bound

Three processes, one of them perhaps the watch service, one disturbance, and
seven steps for `one-accepting` and `serves-at-address`, eight for the other
two. The start states
(nothing runs, a process serves, the watch service has opened the lock file)
save the steps to get there. The longest situation a control or a witness asks
for is a second question of the watch service, eight steps.

A session starts a second process here only when its first one is ending or
gone. The forwarder also does so when half of its time is over and the first
one still starts. That second start is left out: the starts that meet in the
model are one of a session and one of the watch service.

## Why two models

One model of the start and of the calls together did not finish a check of
nine steps within the limit of a check. The halves share only the moment at
which a process stops accepting, and each states it.

## One file with a rule parameter

The controls import the ordinary machine with one rule weakened by name, so a
control differs from the model in that rule and in nothing else.

## Versions and time

Quint 0.35.0 with Apalache 0.62.4. The sixteen checks ran one after the other
in 456 seconds on a development machine under a heavy load; the longest,
`serves-at-address`, took 91 seconds. Both are inside the limits of
the runner ([360 seconds for one check](../README.md)) and of
[the rules](../../docs/verification.md): half of the leg's 30 minutes, 900
seconds, for a protocol. The time of the leg on the run of the pull request decides.
