# Evidence: room for the slowest model check on a slow machine

## The run that failed

One run of the leg `verification-rule-lifecycle` on a slow machine of
the continuous integration run, with the limit of 180 seconds in force:

| Check | Word | Duration |
| --- | --- | --- |
| `mergeOnce` | `INCONCLUSIVE` | 180395 ms, stopped by the limit |
| `ownerWins` | `PASS` | 61814 ms |
| `retireKeeps` | `PASS` | 33831 ms |
| the whole leg, 30 minutes allowed | failed | 648 s |

The two runs before showed the same failure once and passed on a rerun
without a change of the checked code. The checked model and its bound
did not change.

## The run after the change

`bun run verify:models --only rule-lifecycle --json` with the limit of
360 seconds, on the development machine under load (load average 25 to
32 on 16 cores, so a slow measurement), exit 0 with 26 checks: seven
invariants `PASS`, each control, witness and limit witness `FAIL` as
expected. Tool versions: Quint 0.35.0, Apalache 0.62.4, Bun 1.5.0,
Linux x64.

The durations in milliseconds: retireKeeps 31955, retireKeeps-control
17371, retireKeeps-witness 16349, retiredStays 19003,
retiredStays-control 15851, retiredStays-witness 15786, ownerWins 50214,
ownerWins-control 16246, ownerWins-witness 9733, mergeOnce 103673,
mergeOnce-control 10337, mergeOnce-witness 10021, chainTip 5840,
chainTip-control 5499, chainTip-witness 5410, stateOnly 8253,
stateOnly-control 6106, stateOnly-witness 6114, strikeGate 8965,
strikeGate-control 14200, strikeGate-witness 14311, retiredStays-create
16402, mergeOnce-limitA 15289, mergeOnce-limitB 12800,
retiredStays-limitC 11183, mergeOnce-limitD 8560. The sum of the
checks is 455471 ms.

## The budget of rule 13

Half of the leg's 30 minutes is 900 s.

- On the measured development machine: the checks took 455 s, and the
  trace rederivation of the protocol was recorded at 22 s in
  `verification/rule-lifecycle/decisions.md`; both stay within 900 s.
- On the failed run of the continuous integration run: the leg took
  648 s with `mergeOnce` stopped at 180 s, and the failed model checks
  skipped the trace rederivation. With the other checks at the same
  times and `mergeOnce` using the whole new limit, the leg reaches
  648 - 180 + 360 = 828 s at the end of the model checks; the
  rederivation, 22 s on the development machine and not measured on the
  slow one, comes on top. That is an estimate of about 850 s against
  900 s. The limit is a ceiling; the run that passed on a rerun did so
  with the check under 180 s.

The run of the pull request of this change records its own step times
the same way.

## The other places

`tests/verification/rule-lifecycle/faults.ts` limits a child test
process of the fault gate, `trace-tool.ts` limits one guided simulator
run to 120 seconds (`EXPORT_TIMEOUT_MS`), and the workflow holds the
`timeout-minutes` of the legs, which stay at 30.
None of them follows the limit of one check, so none changes.

## Checks

- `bun test tests/scripts/verify-models-run.test.ts
  tests/scripts/verify-models-verdict.test.ts`: 66 pass, 0 fail.
- `bun test tests/verification/rule-lifecycle --timeout 120000`: 24
  pass, 0 fail.
- `bunx tsc --noEmit -p .`: exit 0.
- `bun run lint`: exit 0, with the warnings the tree already held.
- `bun run fmt:check`: all files formatted.
- `bun run boundaries:check`: ok.
- `bun run pack:check`: 2463 paths verified.
- `openspec validate model-check-limit`: valid.
