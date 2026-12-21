# Evidence

All measurements ran in this worktree with Bun 1.5.0 on Linux. The base is the tree's HEAD (the rule lifecycle door, with the rule writers taking the claims operations from their caller's policy). Saved base measurements, traces and the disposable copies used for timing lived in a temporary directory outside the checkout and were removed at the end.

## Load sets

`bun run boundaries:measure -- --save` on the base and on the head, compared point by point:

| Load point | Base | Head |
| --- | --- | --- |
| `src/core/rules/index.ts` (eager closure of the door) | 414 files | 2 files: `index.ts`, `open.ts` (+`open.ts`, -413) |
| Other static load points | 306 | 0 grown |
| Files `open.ts` imports | 1 point (`scoped-rules.ts`, 228 files) | 80 points: 79 new, `scoped-rules.ts` unchanged at 228 files |

`bun run boundaries:measure -- --compare <base> --accept openspec/changes/rules-light-door/accepted-loads.json` prints `load points 386 added 79 removed 0 findings 0` and 80 `route` lines, one per file `open.ts` imports. The base has 307 load points and the head 386. `src/core/rules/scoped-rules.ts` was a load point on the base, a dynamic import of `src/cli/dispatch.ts`; on the head its importers are `src/cli/dispatch.ts` and `src/core/rules/open.ts` and its load set of 228 files is the same set. Of the 307 base points only the door's own set differs. `bun run boundaries:update -- --base HEAD` updates no file.

The `route` lines by group, the file and the size of its load set:

| Group | Files and load sets |
| --- | --- |
| `facts` | `gates/repair-key.ts` 1, `gates/view-names.ts` 1, `gates/view-paths.ts` 2, `lifecycle/page-axes.ts` 1, `lifecycle/session-codec.ts` 1, `preference-provenance.ts` 1, `signal-archive.ts` 1, `trust/assess-rule-quality.ts` 1, `trust/compute-trust-verdict.ts` 1, `trust/instruction-file-ceiling.ts` 1, `trust/retrieval-receipts.ts` 1, `trust/role.ts` 1, `trust/rules-block-id.ts` 1, `trust/self-approval-guardrail.ts` 1, `active-budget.ts` 2, `active-budget-pressure.ts` 3 |
| `signals` | `signal.ts` 242, `signal-state.ts` 210 |
| `preferencePages` | `preference-page-write.ts` 245, `preference-store.ts` 165 |
| `preferences` | `preference.ts` 244, `preference-txn.ts` 246, `preferences-collect.ts` 248, `preference-body.ts` 166 |
| `pages` | `memory-pages.ts` 201, `memory-page-records.ts` 257 |
| `gates` | `write-disposition.ts` 71, `gates/view-guard.ts` 92, `trust/owner-write-gate.ts` 78 |
| `checks` | `gates/recoverability.ts` 70, `gates/durability.ts` 70, `gates/legacy-archive.ts` 166, `gates/role-tokens.ts` 167, `commitment.ts` 71, `confidence.ts` 71 |
| `subjects` | `rule-subject.ts` 55, `rule-subject-write.ts` 205, `rule-subject-store.ts` 201, `rule-subject-summary.ts` 208, `rule-subject-place.ts` 190, `rule-classify.ts` 207, `rule-state-place.ts` 187 |
| `evidence` | `apply-evidence.ts` 249, `evidence.ts` 72, `evidence-read.ts` 219, `most-applied.ts` 218, `pref-audit.ts` 206 |
| `lifecycle` | `merge.ts` 275, `merge-candidates.ts` 248, `lifecycle/correction.ts` 279, `lifecycle/curator.ts` 215, `lifecycle/tombstone.ts` 278, `lifecycle/tombstone-read.ts` 230, `lifecycle/temporal-replace.ts` 260, `lifecycle/memory-target.ts` 256, `lifecycle/edit-history.ts` 210, `retire-siblings.ts` 73, `signal-retire.ts` 259 |
| `expiry` | `expiration.ts` 12, `expiration-set.ts` 278, `retention.ts` 258 |
| `digests` | `active.ts` 274, `compiled-digest-path.ts` 190, `lessons.ts` 284, `lessons-promotion.ts` 286 |
| `capture` | `capture-boundary.ts` 70, `session-mining-ledger.ts` 226, `session-mining-surveys.ts` 162 |
| `extraction` | `extract-signals.ts` 274, `dead-letter.ts` 163 |
| `standing` | `standing-rules.ts` 213, `standing-rules-write.ts` 227, `scoped-rules.ts` 228 (existing point), `scoped-rule-key.ts` 24 |
| `trust` | `trust/retrieval-gate.ts` 75, `trust/untrusted-provenance.ts` 23, `trust/operator-summary.ts` 248, `trust/compute-verification-delta.ts` 245 |
| `mirror` | `shared-namespace.ts` 245 |
| `prefilter` | `extract-signals-prefilter.ts` 320 |

## Traced routes and hooks

Files under `src/` (and `hooks/` for hooks) a fresh process resolves under the resolve tracer, against the route fixture; hooks run with stdin `{}`. Both trees were traced by one script; the route tests and the hook pin test, run again on the head, gave the same figures.

| Route | Base | Head | Delta |
| --- | --- | --- | --- |
| CLI `feedback` | 643 | 541 | -102 |
| CLI `apply-evidence` | 556 | 410 | -146 |
| CLI `retention` | 556 | 438 | -118 |
| CLI `reject` | 634 | 544 | -90 |
| CLI `merge` | 631 | 533 | -98 |
| CLI `audit` | 556 | 410 | -146 |
| CLI `lifecycle` | 640 | 543 | -97 |
| CLI `expire` | 631 | 524 | -107 |
| CLI `rules` | 556 | 376 | -180 |
| CLI `standing-rules` | 583 | 415 | -168 |
| CLI `extract-signals` | 633 | 552 | -81 |
| CLI `signal` | 556 | 440 | -116 |
| CLI `lessons` | 652 | 551 | -101 |
| MCP `brain_feedback`, `brain_apply_evidence` | 1699 | 1674 | -25 |
| MCP `brain_retention`, `brain_audit`, `brain_rules` | 1699 | 1673 | -26 |
| MCP `brain_expire` | 1721 | 1695 | -26 |
| MCP `brain_extract_signals` | 1721 | 1714 | -7 |
| MCP `brain_lifecycle` | 1699 | 1679 | -20 |
| CLI `brain note` / MCP `brain_note` | 507 / 1671 | 507 / 1671 | 0 |
| Claims, secrets and policy CLI routes (9) and MCP tools (7) | 368 to 706 / 1674 to 1693 | equal | 0 |
| All 23 hooks | 77 to 1033 | equal | 0 |

The only file any route gained is `src/core/rules/open.ts`, at the 21 owned routes. No other route and no hook gained or lost a file. The route pins of `tests/cli/rules-door.test.ts` and `tests/mcp/rules-door.test.ts` are set to the head figures, read from the traced file count of each route test; `brain note` and `brain_note` are pinned at 507 and 1671. Each route test also keeps, unchanged, its ceiling of 600 files over the figure before the rule lifecycle door (`BASE_PINS`, and `BRAIN_NOTE_BASE` of 516 and 1689); those older figures are not the base of this table.

Each owned pin equals its figure: with every owned pin lowered by one, all 21 owned route tests fail. The hook pin test `tests/hooks/hook-load-pins.test.ts` passes unchanged, and each of its 24 rows traces the same figure on the base and on the head.

The `brain lessons` verbs bind the `digests` group and pass their synchronous block helpers the three members they read, and `classifySession` of the session census binds the `capture` member it reads; a group bound again in one process resolves from the module cache. Traced again after those edits, every owned route and `brain note` and `brain_note` give exactly the figures above. The only hook that reaches the session census, `backlog-nudge`, loads `capture` in `buildMiningCensus` before any call of `classifySession`, so that binding adds no file.

## Time

Interleaved runs of the base and the head, 3 batches of 30 after 3 warm-up rounds, each run against a fresh fixture copy. Median (p10 to p90) in ms; per batch, the difference of the medians with its 95% bootstrap interval. Entry is process start to the handler, operation is handler to exit. Load average 1.6 to 2.0 during the runs.

| Route | Base | Head | Difference per batch |
| --- | --- | --- | --- |
| `brain rules unclassified`, wall | 85.0 (83.7 to 86.0) | 69.4 (68.2 to 71.1) | -15.6 [-16.3, -15.2]; -15.0 [-15.5, -14.4]; -15.6 [-16.0, -14.6] |
| `brain rules`, entry | 54.4 | 54.6 | +0.2 [-0.4, +0.6]; +0.5 [+0.1, +0.9]; +0.2 [-0.0, +0.7] |
| `brain rules`, operation | 25.9 | 10.6 | -15.5 [-15.7, -15.1]; -15.0 [-15.3, -14.8]; -15.3 [-15.6, -15.0] |
| `brain feedback`, wall | 157.3 (154.8 to 161.2) | 149.2 (147.0 to 153.2) | -8.3 [-9.5, -6.8]; -8.1 [-9.0, -6.7]; -8.1 [-9.3, -5.7] |
| `brain feedback`, entry | 60.9 | 60.7 | -0.2 [-0.9, +0.4]; -0.4 [-0.8, +0.2]; +0.4 [-0.5, +1.0] |
| `brain feedback`, operation | 90.4 | 83.3 | -7.2 [-8.5, -6.4]; -7.3 [-8.2, -6.4]; -6.9 [-8.2, -6.1] |
| `brain note`, wall | 103.9 (102.1 to 109.9) | 103.8 (101.7 to 107.6) | +1.2 [-1.1, +3.4]; -0.5 [-1.3, +0.2]; -0.1 [-1.7, +1.2] |

MCP server, one process per run (module load, first call, second call):

| Tool | First call base / head | First call difference per batch | Second call | Module load difference |
| --- | --- | --- | --- | --- |
| `brain_rules` | 14.6 / 11.7 | -2.8 [-3.2, -2.7]; -3.0 [-3.2, -2.8]; -2.9 [-3.1, -2.7] | 1.8 / 1.8 | +0.8 [-0.8, +2.2]; +0.3 [-1.2, +1.8]; -1.1 [-2.3, +0.8] |
| `brain_note` | 27.0 / 27.0 | -0.1 [-0.5, +0.3]; -0.2 [-0.3, +0.2]; -0.0 [-0.2, +0.3] | 8.5 / 8.7, intervals include 0 | +0.2 [-1.7, +1.5]; -1.3 [-2.1, +0.2]; +0.2 [-0.9, +1.6] |

The complete operation of both owned CLI routes is faster in every batch, and the entry phase differs by at most half a millisecond, so lazy loading did not move the delay into execution. Every interval of `brain note` and `brain_note` includes 0.

## Checks

| Check | Result |
| --- | --- |
| `bunx tsc --noEmit -p .` | exit 0 |
| `bun run lint` | exit 0; 1410 warnings, the same set as the base |
| `bun run fmt:check`, `bun run check:paths:strict` | exit 0 |
| `bun run boundaries:check -- --base HEAD`, `bun run boundaries:catalogue` | exit 0 |
| `cli-surface`, `mcp-surface`, `plugin-surface`, `store-golden` checks | exit 0, unchanged |
| `bun run catalog:check`, `bun run pack:check`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check` | exit 0 |
| `bun run check:hermes-scan` | exit 0 |
| `openspec validate rules-light-door --strict` | valid |
| `bun test tests/core/architecture tests/contract --parallel` | 2197 pass, 1 skip, 0 fail, 119 files |
| Door, load and route tests (`tests/contract/rules-door.test.ts`, `rules-loads.test.ts`, `tests/cli/rules-door.test.ts`, `tests/mcp/rules-door.test.ts`) and `tests/cli/brain-lessons.test.ts` | 77 pass, 0 fail |
| `bun test tests/hooks/hook-load-pins.test.ts` | 24 pass, 0 fail; each row traces the same figure on the base |
| Census tests under `tests/mcp/` and the visibility census | 72 pass, 0 fail; tables and populations unchanged |
| `bun test tests/verification --parallel` | 361 pass, 0 fail |
| `bun tests/verification/rule-lifecycle/faults.ts` in a minimal environment | exit 0; 8 seeded faults caught |
| `bun run verify:models --only rule-lifecycle --json` | 26 checks, each with its expected result |
| Python plugin tests with `scripts/` first on `PATH` | 232 tests OK, 2 skipped on Linux |
| `bun test --parallel` (the whole suite, each file isolated) | 42740 pass, 66 skip, 3 fail: the two HEAD-method tests of `tests/core/pulse/web-app.test.ts` and `web-server.test.ts` (the runtime adds a `connection` header) and one case of `tests/mcp/shared/fd-channel.test.ts`; each fails the same way on the base |

The two known violations fail their tests: a value re-export of `appendApplyEvidence` added to the door fails the door test, and a static import of `./signal.ts` added to `open.ts` fails the load test.

## Censuses

Both censuses read the opener forms through `tests/helpers/rules-opener-forms.ts`. Their fixture cases cover 12 followed forms (several groups bound with `let` and a type annotation, a group bound across the formatter's lines, members destructured under aliases, a bound group destructured in a second statement, the door bound to a name, the door imported as a namespace, the opener destructured from the door under an alias, the opener imported by a static value import under an alias, a handle bound first, a member called inline, a member passed on as a value, an opener member wrapped on two lines) and 11 refused forms (a bound group passed on, spread or read by a computed key, a bound handle returned, a group loaded without a binding, a group load chained, an opener member of another shape, an inline member the opener does not define, the opener read by a computed key, reached through a `then` chain or through a door taken from a value). Each of the 31 rules was removed alone and both census tests run: every removal fails at least one case. On the real tree, the 45 files under `src/` that name the door or the opener use only followed forms, and the census table and the visibility population are unchanged.

The census of durable writes also follows a claims operation the caller supplies on its `policy`, read over the joined lines of a function so a call the formatter splits before `.member(` still counts. The two rules hold together: with the joined reading replaced by a reading per line, only the split policy case fails; with the rules handle reading removed, only the rules cases (and the header count of rows with no handler ancestor) fail.

Every seeded fault of `verification/rule-lifecycle/faults/` applies unchanged: the faults patch inner files this change does not touch. The gate `bun tests/verification/rule-lifecycle/faults.ts` exits 0 on the head, each of the 8 faults failing its named replay test with its named wrong result.
