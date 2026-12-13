# Design

## Context

The catalogue's reason for tier 2 is the decision made when devices merge.
This pilot exercises the public, pure fold before the unit has a door.
The kernel and store changes are assumed to preserve the record format
and fold signature. No private kernel import is needed.

## Goals / Non-Goals

Inside the model are the records of one project in `shared/pulse`, their
delivery to independent readers, the board each reader can reconstruct and
the time at which it reads. The environment supplies complete envelopes.
It can withhold any suffix, deliver a dependency late, repeat a delivery or
stop between writes. Each prefix is a possible recovery input. Reopening a
reader from just those records is the crash observation. The fold writes
nothing and holds no lease, so it has no interrupted internal write or
failure detector. There is no progress or fairness assumption.

Excluded are allocation under lock, clock production, conflicting content
under one id, incomplete blobs, malformed bodies, legacy numbering, moves,
renames, adoptions, replacement, session lines, checkpoints, rendering,
notifications and the act of writing a repair. No claim extends to every
combination of the separate finite input families below.

## Decisions

### 1. Evidence and vocabulary

Use rule 12 of `docs/verification.md` for the protocol inventory. Capture
the following clauses and type declarations in `source-packet.md` before
formulating the model. Cite headings and the relevant promise in place
so the evidence survives an archive. Keep function bodies and examples
from the test suite out of the packet.

| Definitions in the spec delta | Normative sources |
| --- | --- |
| `sameBoard`, `oncePerId` | `src/core/store/FORMAT.md`, Order and folds, and Pulse board rule 5 on answers |
| `fieldMerge`, `shownShape` | Pulse board rule 2 and the offline edit scenario in `openspec/specs/pulse-board/spec.md` |
| `closeRank`, `latestSeen`, `afterAnswer` | Pulse board rules 3 and 4 and the close, answer and `sees` requirements of that spec |
| `reopenOnce`, `roundFence`, `answerRound` | Rules 3 to 5 and that spec's reopening, current round and answer history requirements |
| `retentionDue`, `archiveWinner` | Rule 6 and “Retention applies without any session running” |
| `firstClaim`, `repairClaim` | The kinds beside 2.2.0 in the format and “An item is named by a token”, “Items raised at the same time in one project converge by record order” and “A renumbered item is marked for seven days” in `openspec/changes/pulse-repair/specs/pulse-board/spec.md` |

Apply Pulse board rule 1 to unknown items. The format applies the earlier
round rules to current transitions and archives. Use `StoreRecord` in
`src/core/store/envelope.ts` and the exported
`PulseFold`, `FoldedItem`, `ItemFields`, `PulseClose`, `PulseAnswer` and
`DueArchive` declarations in `src/core/pulse/fold.ts` for the input and
observation types. Translate the authority symbols of the spec delta exactly
at the record boundary.

Record the source, pair, status and evidence keys of each definition in
`invariants.md`. Keep the scope, bounds, assumptions and their rationale in
`decisions.md` and the translation and reproduction commands in `mapping.md`.
Use the statuses of rule 11. A missing source, pair, control, witness, trace,
counter or patch leaves a required row incomplete. A reason for deferral
cannot turn that row green.

### 2. Finite inputs

Each definition ranges over its own input family, including all listed
alternatives. No input depends on a predicted winner.
Use three possible writing devices A, B, C in ascending code unit order,
one reader except for the two readers of `sameBoard`, one project with
letters `al` and the two possible item ids X and Y. Use distinct fixed legal ULIDs
for each project, item, close reference and envelope, shared by readers. A duplicate
uses the entire original envelope. Equal content under fresh ids is distinct.

Let T be 2030-01-02 at midnight UTC in milliseconds. Initialize with one
`pulse-project` at T minus 20000 and a `pulse-raise` X at T minus 10000,
both on A. Omit X from initialization for the two token rows. X claims 1
and begins as an open question in round one with summary Base, waiting
continuing, meanwhile Work and null details and deadline. Y differs from X
by item id, envelope, device and any claim specified below. Use a fixed
valid body for each role, including all required metadata and literal text.
Publish the complete dictionary and its order in the mapping.

The alphabets in decision 3 give fold order. Unless specified, slot j
counting from one has physical time T minus 1000 plus j, counter zero.
In a tie use the first slot's stamp on both devices. Assign stamps before
omission or permutation. Read at T minus one unless specified.

| Symbol | Delivered record and fixed choices |
| --- | --- |
| U, V | W edits on A, B. U sets summary Red and details Extra. V sets summary Blue and optionally clears details |
| N, M | W edits on A, B. N sets kind notice and clears waiting and meanwhile. M sets only meanwhile to Later |
| P, Q | H answers on A, B with equal answer text Yes and separate ids |
| D | H close on A, done, note Done, kept through January 3 |
| F | W withdrawal on C, note Stop, kept through January 2, with the indicated `sees` or null |
| G | W close on B, done, note Seen, naming Q |
| L, K | Reopens on A, B with reasons First and Second, naming D unless stated, with no field offers |
| E | W withdrawal on C, kept through January 1, null note and null `sees` |
| Z | `pulse-archive-2` on C, retention, round one, naming E, at T plus one |
| X, Y, R | Current raises on A, B and `pulse-renumber` on C naming Y and claiming 2 |

All dates are in 2030. G has the same date as F. D has null `sees`.
All closes have distinct references, null checkpoints and written round one.
Edits, reopens, answers and closes are `pulse-transition` records on X.
Use W for raises, reopens, the project, Z and R. Each reader can lack facts
the writer saw. Admit offline records independently of that reader's local
write checks, including a record ahead of its clock.

### 3. Histories and paired outcomes

For each row, `init` chooses the indicated variants. A step delivers one of
the row's records to one reader, including a repeat, or reads again after a
restart from that reader's durable inputs. In `retentionDue` alone, allow
time to advance from T minus one to T and from T to T plus two, one boundary
at a time. Use one top-level `step` choice of named actions. Explore every
choice at every prefix, including lost or late dependencies. Bound each row
at four steps after initialization except `sameBoard` at five. These are
verification limits, independent of the number of stored examples.

Each line gives the entire delivery alphabet for that check. A slash in a
choice separates the two values of one input fact. Withhold a record by
omitting its delivery. Pairs below state the distinguishing results by hand.
Expand them to complete expected projections for both inputs without using
the model or product to generate the answers.

| Definition | Alphabet and alternatives | Pair to demonstrate |
| --- | --- | --- |
| `sameBoard` | U V tied, V omits details | Left U V, right U V / V U gives Blue and Extra on both either way |
| `oncePerId` | P Q | P Q / P P Q gives ids P then Q in both cases |
| `fieldMerge` | U V, V omits / clears details | Both Blue, with Extra / null |
| `shownShape` | N M | M alone / N M stores Later in both, shows Later on a question / null on a notice with null waiting |
| `closeRank` | D F, F authority W / H | D wins with Done / F wins with Stop, with the winner's date |
| `latestSeen` | P Q G F, F names P, Q or null | P Q F naming P / Q gives answered with F rejected / withdrawn with F counted |
| `afterAnswer` | D P F, F names P | D F / D P F gives D / F, the latter with answers P then F and no D note |
| `reopenOnce` | D F L K, L names F / D | D F L stays done with L rejected / opens round two with First |
| `roundFence` | D L F, F authority W / H | Round two stays open with F rejected / is withdrawn by F |
| `answerRound` | D L Q | D Q / D L Q gives answered with Q in round one / two, Done remains in round one |
| `retentionDue` | E Z | E at T minus one / T gives visible with no archive due / archived with one due entry naming E |
| `archiveWinner` | E D Z, read at T plus two | E Z / E D Z gives recorded archive / live D and rejected Z |
| `firstClaim` | X Y tied, Y claims 1 / 2 | X holds al1, Y shows displaced al1 / undisplaced al2 |
| `repairClaim` | X Y tied, Y claims 1, R | X Y / X Y R leaves Y displaced / holding al2 marked as formerly al1, X unchanged |

Also keep each contested record sequence in reverse delivery order at the
same final time with the same final projection. In D P restart F for
`afterAnswer`, P remains visible after restart. Include these cases too.

- P Q G F with F naming P rejects F with G still winning. P Q F with null `sees` rejects F.
- D F L K with both reopens naming D keeps First and rejects K.
- E then both time advances then Z clears the due entry on recording the archive.
- R Y X rejects R at first. With Y, R is ignored and the rejection disappears. With X, Y loses the collision and R settles it.

### 4. Model and evidence

Keep each reader's durable deliveries, time, action and choices and its full
observation as state. Interpret distinct ids once in numeric physical and
counter order, then by device and id in code unit order. Resolve references
at their place in that order, reconsidering rejected inputs on every fold.
An answer after the last counted close makes the item answered with no
current close. Its previous winning note remains in history until displaced.
Losing closes are distinct from rejected records. A reopened round starts
without a winner. A close for an expired date still determines state.

In `model.qnt` check consequences against input facts, independently of
the decision being tested. Never test a helper against itself. Encode each
control in `controls.qnt` by the single change in the delta, retaining
the predicate and environment. In `checks.json` use the definition as id
and name, companion ids suffixed `-control` and `-witness` with `guards`
equal to that id. Give each witness a distinct definition. Use the existing
runner schema and verdicts. Report assumptions and full bounds beside
the runner's versions and results, keyed to the same ids.

### 5. Export and replay

Keep a finite inventory of named action schedules independent of expected
values and of the listing of `traces/`. Derive one JSON trace per distinct
schedule from the pinned Quint evaluation of the ordinary module. A schedule
selects choices only. Quint model-based testing output (`--mbt`) is one
source of action and choice data. A fixed seed alone proves no coverage. Check that the model actually takes each step. Neither
a hand-built state sequence nor an implementation result can seed the export.
The runner removes its ITF files, and a solver may find different witnesses.
Reproducibility rests on the choices, independent of solver search order.

Store format version, schedule and property ids, bound, reader and input
dictionary, initial choices and observation, then every named action with
target, record identity or time choice and resulting observations. Choices
must recover the full concrete input including clock, authority, references,
optional fields and nulls. Omit machine paths, elapsed time and random ids.
Compare parsed values exactly, including array order and field presence.
Reject unknown versions, choices outside the domain, truncated or extra
steps, duplicate keys in the inventory, empty, missing or extra traces.
Generate into fresh space and compare without updating kept files in CI.

Call `foldPulse(input, { now })` from `src/core/pulse/fold.ts` in process.
Start each reader with its initial envelopes. Append exactly one envelope
on delivery, change only the supplied time on advance, and rebuild from
unchanged inputs on restart. Read every reader at every position. Translate
symbolic values by the published dictionary, including explicit nulls.
Preserve record identities across redelivery and check the call inputs with
a recording substitute. Compare these model variables to the real result.

- Exact membership of `items` by immutable key, and each item's `id`,
  `projectId`, `number`, `displaced`, `was`, `wasUntil`, `round`, `state`,
  `reopenReason`, `archived` and `archiveRecorded`.
- Both `stored` and `fields` with kind, summary, details, waiting, meanwhile
  and deadline. Entire nullable `close` and ordered `answers` as publicly
  declared, including ids where present, dates, devices and timestamps.
- Ordered `rejected` pairs of id and kind and ordered `dueArchives` entries
  with item, round, reason and closes. Exclude diagnostic prose.

### 6. Properties and patches

Use fixed published seeds and run counts with fast-check. Vary deliveries,
ids, clock gaps and each row's choices while preserving the intended order,
date classes and ties. Test the stated relation at each applicable prefix directly
against input facts. For each definition assert at least ten generated
histories per side of its pair and ten reaching its witness situation.
Count a history at most once per situation before shrinking. Also count the
additional histories in decision 3 by situation with the same minimum.
Exclude hand examples. Report actual counts, configuration and shrink paths.

Keep one patch per definition under `faults/`, acting on the actual merge
rule in a disposable copy of `src/core/pulse/fold.ts` and its required
context. For delivery faults the copy can bypass ordering or deduplication
at the fold input. Preserve surrounding
rules. Establish clean parity first. Prove which copy loaded, change only
the intended rule once, then run the same property and discriminating replay
against it. Require both to fail with the semantic evidence in the delta.
Reject an unapplied, ambiguous, escaping or surviving patch, an unrelated
mismatch, a timeout or a load error. A failure before the
required action cannot count. Remove temporary trees on all exits.

### 7. Integration and risks

The unfiltered real-tree case in `tests/scripts/verify-models-run.test.ts`
assumes only the sample exists. Keep its exact sample assertions, exercise
unfiltered discovery with every protocol and support the pulse triples
with a stand-in. Check the pulse matrix independently of its manifest.
A missing entire triple must fail even though the runner accepts the rest.

Use the Linux verification job for real checks and deterministic trace
rederivation. Keep ordinary tests independent of Quint execution. The
serial checker and job time limits remain in force. Measure the combined
cost early. Factor the finite checks if necessary while preserving all
histories and limits. An overrun is inconclusive.

Use native paths for I/O and forward slashes for logical inventory names.
Compare actual directory-entry spelling with exact case on every platform,
including Windows. Use file URLs for dynamic absolute imports, argument
arrays for child calls and accept LF and CRLF transport lines without
altering payload values. Reject paths outside temporary patch roots,
including links and drive-qualified targets.
