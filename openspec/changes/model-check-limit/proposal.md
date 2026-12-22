# Proposal: room for the slowest model check on a slow machine

## Why

The invariant `mergeOnce` of `verification/rule-lifecycle` ends
`INCONCLUSIVE` on a slow machine of the continuous integration run,
because it reaches the limit of one check, 180 seconds
(`CHECK_TIMEOUT_MS` in `scripts/verification/runner.ts`). On one such
run the check took 180395 ms and was stopped by the limit, the next
slowest checks took 61814 ms (`ownerWins`) and 33831 ms (`retireKeeps`),
and the whole leg took 648 seconds of its 30 minutes. The two runs before
showed the same failure once and passed on a rerun without a change of
the checked code. A check that runs into its limit says nothing about
the model, so the gate fails for a reason that is not a defect.

## What Changes

- The limit of one check rises from 180 seconds to 360 seconds, the same
  for every check of every protocol.
- Nothing else changes: no bound, model, invariant, trace, seeded fault
  or verdict rule. A check that reaches the limit still ends
  `INCONCLUSIVE`, still fails the gate and is never run again.
- This is a contract change under rule 7 of `docs/verification.md`
  (raising a timeout), stated here with the measured reason.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. The requirement "Every check ends in exactly one result word" of
`verification-toolchain` names no limit, and a timeout stays
`INCONCLUSIVE`; the requirement "The rules of protocol verification are
a tracked page" states the budget, which holds (see design.md). So
`.openspec.yaml` sets `skip_specs: true`.

## Impact

`scripts/verification/runner.ts`, its test, `verification/README.md`
and `verification/rule-lifecycle/decisions.md`. No change to the
workflow, to `faults.ts` or to `trace-tool.ts`: their timeouts belong
to other processes and are untouched.
