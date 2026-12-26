# Source packet of a session of the shared process

The sources of rule 2 of [the verification rules](../../docs/verification.md)
for what a session keeps while the process that serves it stops, hands over or
ends by force. The invariants of `invariants.md` are written from the clauses
quoted here, never from the code or its tests. Each clause is cited by its
document and heading, so the citation stays true after the change that holds it
is archived into `openspec/specs/`.

## S1. A lost call

Document: capability `shared-process-lifecycle`, requirement "A call lost with
its process is answered once and never repeated".

> When a process ends while a call runs, the call SHALL be answered with one
> error that says it may have been carried out, and SHALL NOT be sent to
> another process.

Document: the same capability, requirement "A silent process is given up".

> After 25 seconds without any answer the session SHALL read one error for each
> call in flight, which says that it may have been carried out, and SHALL go on
> with a server of its own. The calls SHALL NOT be sent again.

## S2. A call that was not carried out

Document: the same capability, requirement "A stuck call holds nobody else".

> the process SHALL let every session without a running call go to a new
> process, and SHALL answer the waiting calls with an error that says they were
> not carried out. Such a call SHALL NOT be carried out afterwards.

## S3. Idleness

Document: the same capability, requirement "An idle process ends and never
drops a session".

> SHALL NOT exit for idleness while a session is open or being opened.

## S4. Hand-over

Document: the same capability, requirement "One process accepts sessions for
one user and configuration", scenario "A process handed over".

> the next process accepts new sessions, and the first one serves its two
> sessions until they end and then exits
