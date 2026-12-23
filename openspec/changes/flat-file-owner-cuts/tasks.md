# Tasks

One pull request. Slices 1 and 2 touch no file of an open branch and can be prepared now.

## Rules

1. No behaviour changes. Pin first, then cut.
2. An existing test may gain the new argument and nothing else.
3. Each handed-over input has a case for its absence, which is refused by name with nothing written.
4. A load point that gains a file stops the slice, and no pin is raised.
5. Tests use temporary folders and synthetic data.

## 1. Event trace (can start now)

Files: `src/core/audit/event-trace.ts`, `src/cli/brain/verbs/event-trace.ts`, `src/mcp/brain/pack-receipt-tools.ts`, `tests/core/brain/event-trace.test.ts` and a new test.

- [x] 1.1 Pin the complete output of the command and the answer of the tool for a day with a hidden page, before any edit.
- [x] 1.2 `view` is required, `ownerScope` leaves the selector. The command passes the unfiltered rule by name, the tool its composed rule. The pins hold.

## 2. Write binding (can start now)

File: `src/core/brain/policy/write-binding/index.ts`.

- [x] 2.1 Pin the next command of each refused destination and the failure for a missing code.
- [x] 2.2 Read the registry directly.

## 3. Artifact view type (waits for dream, view and upkeep)

- [ ] 3.1 Declare the type beside the view; `reach-read.ts` takes it from there.

## 4. Device id (waits for dream and the callers its branch edits)

- [ ] 4.1 Pin the names of records with an id, without one and on a machine that opted out, on a store-only vault and on one with files.
- [ ] 4.2 The reader through `signal.ts` and its callers. Cases: missing, `undefined`, empty, `null`, and not called on a vault with files.
- [ ] 4.3 The same for the write session and its panel.

## 5. Recompile operations (waits for upkeep)

- [ ] 5.1 The entry type in `upkeep/hygiene/types.ts`, the three operations as required inputs, one case for each missing one.

## 6. The snapshot inventory (waits for dream, view and upkeep)

- [ ] 6.1 Split `manifest.ts` as Decision 6 says. The snapshot tests change only their import.

## 7. Acceptance

- [ ] 7.1 On a scratch copy with the owners of `forwarder-removal`, the cycle test passes and the cycle has four members. Putting one cut import back makes it fail; do this for each of the six.
- [ ] 7.2 The raw comparison of loads reports no added file. Type check, lint, format, `boundaries:check`, the surface snapshots and the tests of every touched operation pass.
- [ ] 7.3 Archive this change in the same pull request.
