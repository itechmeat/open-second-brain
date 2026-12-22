## 1. The limit

- [x] 1.1 Raise `CHECK_TIMEOUT_MS` in `scripts/verification/runner.ts`
  from 180000 to 360000, with its comment naming rule 7 and rule 13.
- [x] 1.2 Pin the limit in `tests/scripts/verify-models-run.test.ts`:
  every call of the checker receives it.
- [x] 1.3 Run `bun test tests/scripts/verify-models-run.test.ts
  tests/scripts/verify-models-verdict.test.ts`.

## 2. The record

- [x] 2.1 State the contract change with the measured reason in
  `verification/README.md` and in "Versions and time" of
  `verification/rule-lifecycle/decisions.md`.
- [x] 2.2 Check that `faults.ts`, `trace-tool.ts` and the workflow name
  no value that follows: they do not.
- [x] 2.3 Run `bun run verify:models --only rule-lifecycle --json` and
  record the time of the protocol against the budget of rule 13 in
  `evidence.md`.

## 3. The checks

- [x] 3.1 `bun test tests/verification/rule-lifecycle --timeout 120000`.
- [x] 3.2 `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`,
  `bun run boundaries:check`, `bun run pack:check`, `openspec validate
  model-check-limit`.
