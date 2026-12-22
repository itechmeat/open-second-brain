# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md` and this folder. Part 1 holds sections 0 to 5. Part 2 holds sections 6 to 9, which starts from the merged part 1 and the declared `core/dream`.

## Rules

1. A test of section 1 that concerns a file is green before that file changes. A test of section 1 that fails on the present code and is not one of C1 to C5 is a finding: state it in the design first.
2. Never read or write real user state and never ask a model. Every test uses temporary folders and synthetic data.
3. Keep evidence of a run under one temporary folder outside the checkout and remove it at the end. Runs with a guard removed, catch lines and load sets go into `evidence.md` of this folder.
4. Write the failing test first. Keep every new file below 700 lines. Relocate no file and leave no shim; the three files that join a neighbour are deleted. Do not let a file above 700 lines grow.
5. Compare loads as sets. A file that Decision 7 does not name for a point, or a total above the base, stops the slice. No pin is raised.
6. No `require` or other alternate loading form. No dynamic import outside `open.ts` and `dream-operations.ts`, except at the point of use of a caller, and none inside an operation that writes.
7. When a figure differs from the design, the measurement holds and the design is corrected in the same pull request.

## Order of the slices

Files without a folder lie in `src/core/topics/`. "Shared with" names the open change that edits the same file. Compare the lists with the open branches again before a slice starts.

**Can start now, free of every neighbour.** Lane A holds new files only, and its test of a file is green before another lane changes that file. C1 to C4 are written on the branch of the corrections, which edits `candidates.ts`, `plan.ts`, `planning.ts`, `decide-operations.ts`, `actions.ts`, `write.ts` and the callers of 2.4. The lanes C and D share `actions.ts` with it and with each other: they start after that branch is merged, D first.

| Lane | Slices | Files it touches | Shared with |
| --- | --- | --- | --- |
| A | 1.1 to 1.6 | new files under `tests/core/topics/`, `tests/cli/` and `tests/contract/` | nothing |
| B | 2.1 to 2.4 | the files named above | the change of the corrections, which writes them |
| C | 3.2 | `actions.ts`, `constants.ts`, `src/cli/topic.ts`, `src/mcp/brain/topic-tools.ts` | the board change, in the last two files, for its registration import only |
| D | 3.3 | `decide-operations.ts`, `verdicts.ts`, `verdict-writes.ts`, `decide-questions.ts`, `wording-operation.ts`; imports in `planning.ts`, `decide-produce.ts`, `review.ts` and `actions.ts` | the corrections |
| E | 3.1 | `fold.ts`, `undo-fold.ts`, `records.ts`, `topic-names.ts` | nothing |

**Can start now, after lanes above.** 2.5 and 3.4 follow the corrections.

| Slice | Needs | Files it touches | Shared with |
| --- | --- | --- | --- |
| 2.4, in the change of the corrections | nothing | `write.ts`, `note-topic.ts`, `actions.ts`, `src/cli/topic.ts`, `src/cli/brain/verbs/note.ts`, `src/mcp/brain/topic-tools.ts`, `src/mcp/brain/evidence-tools.ts`, `src/core/board/route-completion.ts` | the board change, in `route-completion.ts` |
| 2.5 | 2.4 | `write.ts`, `src/core/board/route-completion.ts` | the corrections; the board change, in the second |
| 3.4 | C, D, 2.4 | `actions.ts`, `review.ts`, `verdicts.ts`, the new `dream-operations.ts`; `src/cli/topic.ts`, `src/mcp/brain/topic-tools.ts`; `src/core/delivery/digest.ts`, `src/cli/brain/verbs/digest.ts`, `src/mcp/brain/brief-view-tools.ts`, `src/mcp/resources.ts`, `src/mcp/resources-digest-readers.ts` | nothing known |

**Waits for the corrections of the dream,** which edit `decide-auto.ts`, `lane-tasks.ts` and the commands of `src/cli/dream/`:

| Slice | Files it touches | Shared with |
| --- | --- | --- |
| 4.1, 4.2 | `decide-auto.ts`, `decide-produce.ts`, `planning.ts`, `plan-outcome.ts`, `dream-topic-step.ts`; `dream-pass-steps.ts` and `lane-tasks.ts` of `src/core/upkeep/maintenance/`; `src/core/delivery/store-status.ts`; `src/cli/brain/verbs/dream.ts`, `src/cli/dream/run.ts`, `src/mcp/brain/dream-tools.ts` | the dream change |
| 4.3 to 4.5 | the files of 4.1, `decide-operations.ts`, `verdicts.ts`, `dream-operations.ts`; `dream-queue-check.ts`, `run.ts` and `store-side-pass.ts` of `src/core/brain/doctor/`; `src/cli/dream/queue.ts`, `src/cli/dream/status.ts`, `src/cli/dream/owner.ts`, `src/mcp/brain/dream-owner-tool.ts`, `src/mcp/dream-executor.ts` | the dream change; the board change, which registers at the same surfaces |
| 5.1, 5.2 | the files of Decision 5 | as above |

The dream change moves the same callers to its own door. Section 4 here goes before that step or after it, never at the same time.

**Waits for the declaration of `core/dream`:** sections 6 to 9.

**Store migration.** No file is shared. Its change edits `store-write.ts`, `store-open.ts` and `store-paths.ts`, which this unit imports. Run the tests of topics again after it merges.

# Part 1

## 0. Base

- [x] 0.1 Measure files, names, edges, carried entries, catches, hooks and routes, and remove each guard once. The results stand in the design.
- [x] 0.2 Repeat it on the merged base with the commands of the design's context and `--save`. Add the successful forms of `topic show` and `brain note --topic`, and the maintenance lane with a free index lock. The figures stand in the evidence.
- [x] 0.3 Record the set and order of the registered work operations at the doctor, `dream status`, `dream queue`, `dream owner`, `brain_dream_owner`, the executor server and a pass. Run the tests of `tests/core/topics` and the topic tests under `tests/cli`, `tests/mcp` and `tests/contract`, and record the counts.

## 1. Promises without a test (design Decision 2)

- [x] 1.1 G1, G2, G3 and G10: `tests/core/topics/planning-refusals.test.ts`.
- [x] 1.2 G4 for the seven closed questions. The row of the wording comes with 2.3.
- [x] 1.3 G7: `tests/contract/topics-two-vaults.test.ts`, through the present files until 6.1.
- [x] 1.4 G8: `tests/cli/topics-one-store.test.ts`. The case of `dream run` is held by `tests/cli/dream-one-brain.test.ts`, "o2b dream run --config learns from and writes to that brain only".
- [x] 1.5 G9: a held migration gate, on a brain that keeps its pages and on one served from the store.
- [x] 1.6 G11: `tests/core/topics/assign-lane-entry.test.ts`; no test held it.
- [x] 1.7 G12 in `tests/core/topics/fold-undo-cycle.test.ts`.
- [x] 1.8 Remove the guard of each new test once and record the failing assertion.

## 2. Corrections (design Decision 2)

Each is one commit that depends on no seam. 2.1 to 2.4 are merged from the change that writes them.

- [x] 2.1 C1 with G6 in `tests/core/topics/signal-lifecycle.test.ts`. `isTopicPlanningInput` keeps the lifecycle records, and `topicCandidates` follows `foldSignals`. Cover: rejected through the review lane, private by a field, private by a record of the private partition, removed, captured private, a pending lifecycle body. Check each other caller of `topicCandidates`: it hands over the lifecycle records or has the verdict of the held listing already.
- [x] 2.2 C2. Cover local and remote reach, text and JSON of the command, the tool and its output schema, and the resource of a topic. Regenerate the MCP surface snapshot, and re-vendor for Hermes, only if the schema changed and the tool is curated.
- [x] 2.3 C3 with the last row of G4.
- [x] 2.4 C4 with G5. The writer checks the vault its context names, or the configured one. `topic` answers a frozen vault as refused.
- [x] 2.5 C5 with G13, after 2.4: `write.ts` and the second append of `route-completion.ts`.

## 3. Names and files (design Decisions 3 and 6)

- [x] 3.1 `scopedRuleKey` comes from the `core/text` door; `undo-fold.ts` joins `records.ts`.
- [x] 3.2 The two lists of actions move to `constants.ts`.
- [x] 3.3 Written together with 3.4, since `plan.ts` loads `verdicts.ts` on routes that load no file of the dream. The standing verdicts and `judgedHistoryNotes` move to `verdicts.ts`; `wording-operation.ts` joins `decide-questions.ts`. Tests change paths only.
- [x] 3.4 T7. The merge hints take the reader of the queue; `loadTopicReviewOperations` passes it at the review of the command, of the tool and at the three callers of the digest. The handler of `brain_topic` becomes asynchronous. Compare the load sets of `topic list`, `brain note --topic` and `brain digest`: each shrinks.

## 4. Ports (design Decision 4)

Each slice begins with the failing cases of a missing member and brings the catches around it.

- [ ] 4.1 T1. The listing prints no `host` line. Done: the outcome of the last planning pass takes the device and the platform folders from the status block, and the closed questions refuse a missing host operation by name (`questions-host-facts.test.ts`). Open: the device and the agent of `decide-auto.ts` and `planning.ts`, whose callers are in the dream and the lane.
- [ ] 4.2 T2 and the type of the owner protection; `decide-produce.ts` joins `decide-auto.ts`. Done: the type and the join. Open: T2, whose callers are in the dream and the lane. A setting that cannot be read gives the default budget, as on the base.
- [ ] 4.3 T3 in the composer. Compare questions, thresholds and records with the base through a fake provider.
- [ ] 4.4 T4 and T5. The step takes its operations from `dreamPassHost`.
- [ ] 4.5 T6. The explicit registration at every surface, `dream owner` and `brain_dream_owner` among them; the effect import of `queue/rollup-work.ts` leaves; `tests/core/brain/dream-queue/surface-registrations.test.ts` runs the surfaces and compares set and order with 0.3. The callers of `runDoctor` are the commands, the tools and the repair file; each awaits the registration before the call.
- [ ] 4.6 `tests/contract/topics-operations.test.ts`; its part for T7 came with 3.4. No file but the composer has a value edge to the dream or the decision model.

## 5. Refusals and acceptance of part 1 (design Decision 5)

- [ ] 5.1 One line of evidence for each of the 15 catches and for the callers of the last row, each with a case or with the reason why no port call lies inside.
- [ ] 5.2 The entries check before the early answers for a missing store and a missing device.
- [ ] 5.3 The violations of Decision 1 for part 1 in a disposable copy, `bun run boundaries:update` and `bun run boundaries:check`, both with `-- --base origin/main`, the load comparison, `bun run fmt:check`, `bun run check:paths:strict`, `bun run catalog:check`, the full suite in four shards.

# Part 2

## 6. Door (design Decision 8)

- [ ] 6.1 `index.ts`, `open.ts`, `tests/helpers/topics-groups.ts`, `tests/contract/topics-door.test.ts` and `topics-loads.test.ts`.
- [ ] 6.2 The composer opens the door of the dream. The types of the dream come from its door.

## 7. Consumers (design Decision 8)

7.1 to 7.4 share no file and can be coded side by side after 6.1.

- [ ] 7.1 `src/cli/topic.ts`, `src/cli/brain/verbs/note.ts`, `src/mcp/brain/topic-tools.ts`, `src/mcp/brain/evidence-tools.ts`, and the type import of `src/mcp/tool-error-codes.ts`.
- [ ] 7.2 `src/core/delivery/digest.ts`, `src/cli/brain/verbs/digest.ts`, `src/mcp/brain/brief-view-tools.ts`, `src/mcp/resources.ts`, `src/mcp/resources-digest-readers.ts`, `src/mcp/resources-topic-readers.ts`.
- [ ] 7.3 `src/cli/brain/verbs/dream.ts`, `src/cli/dream/run.ts`, `src/mcp/brain/dream-tools.ts`, and the two files of the lane.
- [ ] 7.4 The three doctor files of 4.5, `src/cli/dream/queue.ts`, `src/cli/dream/status.ts` and `src/mcp/dream-executor.ts`.
- [ ] 7.5 The type imports of the recorded importers move to the door. Pin the recorded edges.
- [ ] 7.6 The two route tests. Lower a pin that has slack.

## 8. Declaration (design Decisions 9 and 10)

- [ ] 8.1 `module.json` from the listing, the catalogue row in both forms, `accepted-loads.json`, `bun run boundaries:update -- --base origin/main`, `bun run scripts/pack-manifest.ts --write`.
- [ ] 8.2 `docs/modules/core/topics.md` with its seven promises, each with its test, and its exceptions; `tests/contract/topics-promises.test.ts`.
- [ ] 8.3 Update the catalogue files the checks name.

## 9. Acceptance

- [ ] 9.1 Run the violations of Decision 1 for part 2 in a disposable copy, and each promise with its guard removed.
- [ ] 9.2 Run `bun run boundaries:check -- --base origin/main`, `bun run boundaries:measure -- --module core/topics`, the comparison with the saved base, `bun run fmt:check`, `bun run check:paths:strict`, `bun run catalog:check`, `bunx openspec validate topics-door --strict`, the full suite in four shards, and the Python plugin tests if a tool description changed.
- [ ] 9.3 Remove the evidence folder and every temporary worktree.
