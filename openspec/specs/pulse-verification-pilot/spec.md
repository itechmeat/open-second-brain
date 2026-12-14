# pulse-verification-pilot Specification

## Purpose

Define what establishes bounded agreement between a design model and the pulse board merge in Open Second Brain.

## Requirements

### Requirement: The claim has an independent source and a finite domain

The pilot SHALL follow `docs/verification.md` at `verification/pulse/` and `tests/verification/pulse/`. Each invariant SHALL have a sentence supported by a named specification clause and public types, an evidence status and a pair of hand-worked inputs differing in one fact with both expected observations. The bound SHALL specify devices, readers, input records, time choices and steps. The claim covers safety of the observed fold within that domain.

#### Scenario: A proposed law has no source

- **WHEN** only a function body or a test suggests a rule
- **THEN** the rule remains an open question and cannot count as a gated property

#### Scenario: A delivery precedes its dependency

- **WHEN** a reader receives a renumber before the raise it names and later receives that raise
- **THEN** both prefixes are reachable and the later fold considers the renumber again

### Requirement: Each merge rule has a reachable challenge

For each row below the ordinary model SHALL satisfy the named definition. A separate control module SHALL reuse the model with only the indicated rule weakened and violate that same definition. A witness on the ordinary model SHALL be false exactly on reaching the input situation in its column. All three checks SHALL use the same data, environment and step bound. The situation SHALL be identified from the history independently of a correct outcome.

#### Scenario: The model and a faulty copy face the same case

- **WHEN** the checks exercise the following matrix
- **THEN** each ordinary invariant holds, its control fails, its witness fails on reaching the stated situation and its isolated patch produces the specified wrong result

The lower authority is called W and human authority H. A winner carries its state, note and retention together. A reference to an answer denotes its envelope id. A reference to a close denotes its body reference.

| Definition and promise | Witness situation | Single control change | Required wrong result from the corresponding code patch |
| --- | --- | --- | --- |
| `sameBoard` — Readers with the same record set at the same time agree on the projection. | Both have the same two competing edits in opposite orders | Process edits in arrival order | The two stored summaries differ |
| `oncePerId` — Each distinct owner answer appears once even when the text is identical. | Two equal answers with distinct ids and a redelivery of one | Admit repeat ids | One answer id occurs twice |
| `fieldMerge` — The latest offer at equal authority wins per field, including explicit clears. | Two summary offers with a later explicit clear of earlier details | Skip the clear | Stored details survive the clear |
| `shownShape` — A notice hides waiting and meanwhile while preserving the merged registers. | A notice edit and a later offline meanwhile edit | Expose the merged meanwhile on the notice | Shown meanwhile is non-null |
| `closeRank` — Without an intervening answer, authority then fold order decides between closes. | A W close after an H close in one round | Let the later close win regardless of rank | The W withdrawal replaces the H decision |
| `latestSeen` — A W close missing the latest answer of its round at its place is rejected even if the round is closed. | Two answers followed by a W close naming only the first | Accept any non-null answer id | The stale close escapes rejection and withdraws an answered item |
| `afterAnswer` — An informed W close after an answer supersedes an H winner from before that answer. | H close, owner answer, W close naming it | Retain the earlier authority comparison across an answer | The H close remains the winner |
| `reopenOnce` — Only the first valid reopen naming the current winning close starts the next round. | Two competing closes and a reopen naming the loser | Permit a reopen naming the losing close | The losing reference starts round two |
| `roundFence` — A W close written for an earlier round is rejected while an H close takes the round at its place. | A W close for round one orders after a valid reopen | Accept the old written round | The reopened item is withdrawn instead of open |
| `answerRound` — An owner answer belongs to the round at its place and earlier winning notes keep their original rounds. | An answer follows a reopen of a close with a note | Attribute the answer to the initial round | The new answer carries round one |
| `retentionDue` — A date alone archives a closed item at the end of its UTC day and leaves an archive due until recorded. | The fold reaches the exact boundary with a close whose archive has yet to be recorded | Require time strictly beyond the boundary | The item is still visible and the due entry is missing |
| `archiveWinner` — An archive naming a superseded close at its place is rejected on admission. | An archive for an expired close orders after its unexpired successor | Accept a mismatched close reference on admission | The obsolete archive id is missing from rejections |
| `archiveSuperseded` — An earlier archive admitted for a close cannot hide a later superseding close. | An archive for an expired close orders before its unexpired successor | Count any admitted archive of the round without checking the winning close or close order | The live later winner is archived with archive recorded |
| `firstClaim` — The first claim keeps a token and the later colliding raise shows that token displaced. | Two devices claim the same number in one project at equal clocks | Grant both raises the number | Both items show the same token without displacement |
| `repairClaim` — A renumber to a free number settles a displaced item and leaves the holder untouched. | A free renumber follows a collision | Ignore the free renumber | The loser remains displaced at its original token |

#### Scenario: A true invariant over an unreachable race

- **WHEN** the ordinary model excludes reopens naming a losing close and the witness therefore passes
- **THEN** the gate fails even though the invariant passes

#### Scenario: A weaker control changes the question

- **WHEN** a control uses another invariant, additional records or a deeper bound
- **THEN** its counterexample cannot qualify the property and the evidence check fails

### Requirement: Kept traces are executions of the current model

Each kept trace SHALL be derived from the ordinary Quint model's own `init` and `step` by narrowing only choice selection to a reproducible schedule, recording every action, choice and expected observation from the initial state. CI SHALL independently rederive the complete expected collection and reject any discrepancy. The collection SHALL cover both sides of every pair, every witness situation and every patch's discriminating prefixes.

#### Scenario: The last state hides a change

- **WHEN** a kept trace differs at an intermediate state but rejoins the same final state
- **THEN** freshness fails with the trace identity and position of the difference

#### Scenario: A guided choice lies outside the ordinary domain

- **WHEN** a schedule names a choice that the ordinary model's domain for that step does not contain
- **THEN** the guided run stops early and export fails on the trace length even though Quint exits 0

#### Scenario: A trace disappears

- **WHEN** a file is removed or an intended run is disabled in the model
- **THEN** rederivation fails even if all remaining files replay

### Requirement: Replay compares the real fold at every prefix

Replay SHALL build valid store envelopes passing `verifyEnvelope` and call the unchanged `foldPulse` with delivered records in arrival order and explicit fold time at every prefix. It SHALL compare every mapped field directly with the stored model observation, preserving nulls, identities, sequence order and multiplicity, and identify trace, reader, step, action, field path, expected and actual values on mismatch.

#### Scenario: A translator masks a defect

- **WHEN** a synthetic fold returns answers reversed, drops a nullable field or exposes an invalid waiting value
- **THEN** each discrepancy fails at its first affected prefix without repair by the adapter

#### Scenario: An input is delivered twice

- **WHEN** a trace repeats an envelope
- **THEN** the fold receives both copies and replay checks the resulting answer count and ids

#### Scenario: An invalid store envelope is supplied

- **WHEN** an input record carries an uppercase device id or a mismatched body checksum
- **THEN** envelope verification refuses it before `foldPulse` is called

### Requirement: Generated histories and seeded faults discriminate each rule

Each row SHALL have a reproducible fast-check property on the real fold, positive thresholds for its required situations and an isolated patch implementing the control's semantic defect. The unchanged property and replay SHALL pass on clean code. On the patched copy the row's own property SHALL yield a reproducible shrunk counterexample with its named wrong result and replay SHALL detect that defect. Infrastructure failures SHALL fail the proof.

#### Scenario: The generator avoids a conflict

- **WHEN** a restricted generator cannot produce the required conflict
- **THEN** its counter falls below threshold and the same coverage check rejects it

#### Scenario: A different failure is reported

- **WHEN** the copy fails to load, the patch misses or only another property fails
- **THEN** the fault has no qualifying counterexample and the proof fails

### Requirement: The existing gates cover the pilot

The Linux verification job SHALL include pulse through the existing all-protocol run with the pinned Quint and Apalache tools. Each invariant requires `PASS`, each control and witness requires `FAIL` on its named definition with fresh trace evidence. Any mismatch or `INCONCLUSIVE` SHALL fail the run without retry. The sample and its self-test SHALL keep their existing meaning. Ordinary tests SHALL exercise replay, properties and fault detection on Linux and Windows without a solver or network.

#### Scenario: A known violation appears as the invariant

- **WHEN** an isolated pulse list directs the ordinary invariant at its own defective control
- **THEN** the ordinary command exits 1 naming the invariant as an unexpected failure even when both companions fail as expected

#### Scenario: A path differs only in case

- **WHEN** a trace or patch key has the wrong case on a case-insensitive file system
- **THEN** the inventory rejects it just as on Linux

### Requirement: Verification runs stay within the CI time budget

Combined warm execution on Linux of all model checks, the sample self-test and trace rederivation SHALL finish within half of the `verification` job's `timeout-minutes` in force (300 seconds at the current 10 minutes), leaving twofold headroom under that timeout. Raising the job timeout, adding bounded runner concurrency or adding Apalache server reuse to restore headroom SHALL be recorded as a contract change.

#### Scenario: Factored checks hold the warm budget

- **WHEN** `bun run verify:models --json`, `bun run verify:models --self-test` and `bun tests/verification/pulse/traces.ts --check` run on Linux with cached Apalache
- **THEN** all checks return their expected words and combined elapsed time stays within half of the `verification` job's `timeout-minutes` in force (300 seconds at the current 10 minutes)

#### Scenario: Measured warm time exceeds the headroom

- **WHEN** measured warm execution after module factoring exceeds half of the `verification` job's `timeout-minutes` in force
- **THEN** acceptance blocks until one of three permitted escalations restores twofold headroom as a recorded contract change: raising the `verification` job timeout, adding bounded runner concurrency, or adding Apalache server reuse

### Requirement: Trace rederivation needs no solver and no download

The budget SHALL rest on small per-row Quint modules sharing pure fold rules and on pure JavaScript trace rederivation in Quint's TypeScript simulator, run as `quint run --backend typescript --mbt --max-samples=1 --max-steps=<N> --out-itf=<path> --main <instance> <file>`, which invokes no Apalache and downloads no evaluator binary.

#### Scenario: The default simulator backend is avoided

- **WHEN** the exporter builds the arguments of a guided run
- **THEN** they name `--backend typescript`, so the run neither uses Apalache nor fetches the evaluator binary of the default Rust backend
