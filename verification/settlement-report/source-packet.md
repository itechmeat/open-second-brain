# Source packet of the settlement report

The sources of rule 2 of [the verification rules](../../docs/verification.md)
for the report an agent gets when its staged write settles. The
invariants of `invariants.md` are written from the clauses quoted here,
never from the code or its tests. Each clause is cited by its document
and heading, so the citation stays true after the change that holds it is
archived into `openspec/specs/`.

## S1. When a report is due

Document: capability `settlement-report`, requirement "An agent is told
what became of its staged write".

> an agent whose note or source page was staged for review on this device
> SHALL be told at its next session start on this device after the write
> settles whether it was applied or rejected, with the reason of a
> rejection, and SHALL be told nothing before.

## S2. How often it is given

Document: capability `settlement-report`, requirement "One settlement is
reported once".

> Two sessions of the agent that start at the same moment SHALL report a
> settlement once between them.

> A start that is stopped before it wrote the report SHALL NOT lose it: a
> later start reports it. A start stopped after it wrote the report and
> before it recorded that MAY lead to a second report.

## S3. Consent

Document: capability `settlement-report`, requirement "Without consent
nothing is recorded or reported".

> With `write_approval.report_settled` off, which is the default, staging
> SHALL write no interest and a start SHALL report nothing.
