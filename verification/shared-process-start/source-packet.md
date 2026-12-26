# Source packet of the start of the shared process

The sources of rule 2 of [the verification rules](../../docs/verification.md)
for the question which process serves the sessions of one user. The invariants
of `invariants.md` are written from the clauses quoted here, never from the
code or its tests. Each clause is cited by its document and heading, so the
citation stays true after the change that holds it is archived into
`openspec/specs/`.

## S1. One process accepts

Document: capability `shared-process-lifecycle`, requirement "One process
accepts sessions for one user and configuration".

> at most one shared process SHALL accept sessions at any time, however many
> sessions start at once and in whatever order starts, stops, hand-overs and
> crashes happen.

Its scenario "The lock file is removed":

> the first process goes on serving, and the second one leaves

Its scenario "A process handed over":

> the next process accepts new sessions, and the first one serves its two
> sessions until they end and then exits

Document: the same capability, requirement "A stopping process sends no
session away for good".

> A session refused because the process is stopping or handed over SHALL be
> tried again within the start budget and be served by the next process.

A session finds a process by its address alone, so the next process accepts
new sessions only while the address names it, also when the first one exits.

## S2. Who is served

Document: the same capability, requirement "A start beside an ending process
is served".

> A process that finds the lock held while nobody answers on the address SHALL
> wait for the lock for at most five seconds and take it when it becomes free.
> A process that stops SHALL let the lock go without waiting for running
> calls. A session whose process ended before it answered SHALL be served by
> another one within the same budget.

## S3. The watch service

Document: the same capability, requirement "The watch service is never lost to
a start of a session".

> The start of the watch service SHALL leave only when a watch service runs for
> the same user and configuration.
