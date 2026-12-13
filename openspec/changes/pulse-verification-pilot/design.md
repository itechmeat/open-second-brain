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
notifications, the act of writing a repair and the two non-notice
`shownWaiting` fallback branches (`question`, `approval` or `action` with
null `waiting`, and `continuing` with null `meanwhile`, both repairing to
`blocked`). Record these exclusions explicitly in `verification/pulse/decisions.md`.
No claim extends to every combination of the separate finite input families below.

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
| `retentionDue`, `archiveWinner`, `archiveSuperseded` | Rule 6 (including that an archive never archives a close another close superseded) and “Retention applies without any session running” |
| `firstClaim`, `repairClaim` | The kinds beside 2.2.0 in the format and “An item is named by a token”, “Items raised at the same time in one project converge by record order” and “A renumbered item is marked for seven days” in `openspec/changes/pulse-repair/specs/pulse-board/spec.md` |

Apply Pulse board rule 1 to unknown items. The format applies the earlier
round rules to current transitions and archives. Use `StoreRecord` in
`src/core/store/envelope.ts` and the exported
`PulseFold`, `FoldedItem`, `ItemFields`, `PulseClose`, `PulseAnswer` and
`DueArchive` declarations in `src/core/pulse/fold.ts` for the input and
observation types. Translate the authority symbols of the spec delta exactly
at the record boundary.

Record the source, pair, status and evidence keys of each definition in
`invariants.md`. Keep the scope, non-goals (including the two non-notice
`shownWaiting` fallback branches and the `reopenOnce` fault scope), a
machine-checked per-id table of full bounds and assumptions keyed to
`checks.json`, and their rationale in `decisions.md`, and keep the
translation dictionary and reproduction commands in `mapping.md`.
Use the statuses of rule 11. A missing source, pair, control, witness, trace,
counter or patch leaves a required row incomplete. A reason for deferral
cannot turn that row green. Completeness tests check the quoted headings and
clauses inside `source-packet.md` without asserting that the unarchived path
`openspec/changes/pulse-repair/specs/pulse-board/spec.md` remains present
after archival into `openspec/specs/pulse-board/spec.md`.

### 2. Finite inputs

Each definition ranges over its own input family, including all listed
alternatives. No input depends on a predicted winner.
Use three symbolic writing devices A, B, C mapped by the published dictionary
to legal lowercase store device ids in ascending code unit order (`dev-a`,
`dev-b`, `dev-c`), one reader except for the two readers of `sameBoard`, one
project with letters `al` and the two possible item ids X and Y. Use distinct
fixed legal ULIDs for each project, item, close reference and envelope,
shared by readers. A duplicate uses the entire original envelope. Equal
content under fresh ids is distinct. Every concrete `StoreRecord` built for
replay or fast-check properties is constructed with `buildRecord` (from
`src/core/store/envelope.ts`, or the `core/store` door once declared) and must
pass `verifyEnvelope(record).ok` equal to `true` before reaching `foldPulse`.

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
| D | H close on A, done, note Done, kept through January 3 (at T plus two in `archiveSuperseded`) |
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
| `archiveWinner` | E D Z, read at T plus two | E Z / E D Z gives recorded archive / live D with Z rejected |
| `archiveSuperseded` | E Z D (D at T plus two), read at T plus three | E Z / E Z D gives recorded archive / live D with archive not recorded and no rejection |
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

Factor the Quint specification up front so Apalache encodes only the state
required for each check. Keep shared pure merge definitions (HLC, device and
id ordering, field register merge, shown-shape projection, round, close,
reopen and archive rules, and token claim walks) in a shared pure module
imported by small per-row (or tightly scoped per-topic) bounded state-machine
modules. Each bounded module carries only the state variables, readers (one
reader except for the two readers of `sameBoard`), time actions (`retentionDue`
only) and delivery alphabet needed for its check, so unrelated state never
enters any of the 45 pulse SMT problems. Keep `model.qnt` and `controls.qnt`
under `verification/pulse/` per rule 12 of `docs/verification.md`, with each
control in `controls.qnt` importing and weakening the exact matching bounded
module via a single rule parameter while preserving its predicate and
environment.

Keep each reader's durable deliveries, time, action and choices and its full
observation as state. Interpret distinct ids once in numeric physical and
counter order, then by device and id in code unit order. Resolve references
at their place in that order, reconsidering rejected inputs on every fold.
An answer after the last counted close makes the item answered with no
current close. Its previous winning note remains in history until displaced.
Losing closes are distinct from rejected records. A reopened round starts
without a winner. A close for an expired date still determines state.

Mirror both archive guards of `src/core/pulse/fold.ts` in the shared pure
Quint fold: admission rejection when an archive's non-null `closes` differs
from the winning close of its round at its place (`applyItemRecord`), and
effective-archive filtering requiring an archive to order after the round's
last close and name either null or the final winning close (`finishItem`).
In `archiveWinner` (`E < D < Z`), the control and code patch weaken only
admission rejection while effective-archive filtering remains active, so both
model and patched code report `Z` missing from `rejected` with `archived`
remaining false. In `archiveSuperseded` (`E < Z < D`), `Z` is validly admitted
before `D`, and the control and code patch weaken only effective-archive
filtering so both report the live later winner `D` as archived with
`archiveRecorded` true.

For `reopenOnce`, record in `verification/pulse/decisions.md` that the single
control and seeded fault target the losing-close guard (`round.winner.ref`
differing from `closes` on `D F L`), while the non-closed-round guard against
a second reopen (`roundStatus(round)` other than `closed` on `D F L K`) is
covered in the ordinary model, kept traces, replay and fast-check properties.

In `model.qnt` check consequences against input facts, independently of
the decision being tested. Never test a helper against itself. Encode each
control in `controls.qnt` by the single change in the delta, retaining
the predicate and environment. In `checks.json` use the definition as id
and name, companion ids suffixed `-control` and `-witness` with `guards`
equal to that id. Give each witness a distinct definition. Use the existing
runner schema and verdicts. Maintain a structured per-id table in
`verification/pulse/decisions.md` holding every invariant's actors, data
alphabet, time choices, step count (`maxSteps`) and assumptions, machine-checked
against `checks.json`, and pair that table with the runner's versions, results
and elapsed times in the verification run record in `review.md`.

### 5. Export and replay

Keep a finite inventory of named action schedules independent of expected
values and of the listing of `traces/`. Derive one JSON trace per distinct
schedule deterministically through the exact `init` and `step` bodies of the
pinned Quint 0.35.0 ordinary module by parameterizing each per-row state
machine on a choice-domain filter: `const guided: bool`, the initial variant
choice and `schedule` (the finite list of step action and argument choices).
Its unguided instantiation (`guided = false`, empty schedule) is the ordinary
module checked by Apalache, where every `oneOf()` and branch explores its full
nondeterministic domain and the schedule index stays constant. Its guided
instantiation (`guided = true`, concrete named schedule) executes the exact
same `init` and `step` bodies while narrowing only `oneOf()` and branch
selection to the scheduled choice.

Guided narrowing is always a subset of the unguided domain, so a guided run can
never execute a choice the ordinary model cannot reach (rule 5 of
`docs/verification.md`). Every `.qnt` file under `verification/pulse/` uses
exactly three forms for `guided`, and no other:

- Every guided choice domain, in `init` and in `step`, is written as
  `<domain>.filter(c => not(guided) or c == <scheduled choice>)`, where
  `<domain>` is the unguided domain and the scheduled choice is the initial
  variant choice in `init` and the choice at the current schedule index in
  `step`.
- Branch selection is an added conjunct
  `not(guided) or <scheduled action at idx> == "<name>"` inside the branch
  named `<name>`, leaving the branch's own guards unchanged.
- The schedule index advances as `idx' = if (guided) idx + 1 else idx`.

A scheduled choice outside its unguided domain or a scheduled branch whose own
guards are false leaves no enabled branch, so the guided run stops early. A
probe with the installed Quint 0.35.0 TypeScript simulator on a two-value
domain exercised these forms. A schedule inside the domain produced the full
trace with every scheduled action and choice. A schedule naming a value outside
the domain stopped after one of three steps, while Quint printed
`[ok] No violation found` and exited 0. Quint's exit code therefore never shows
a narrowed-away choice; the exact length check below is what fails export. The
same probe showed that reading the schedule past its end is a Quint runtime
error (`QNT510`, exit 1), not an empty domain. Export passes `--max-steps` equal
to the schedule length, so a well-formed export never reads past the end, and
that error also fails export.

`tests/verification/pulse/traces.ts` generates a temporary guided instantiation
per named schedule and runs the pinned Quint simulator with
`quint run --backend typescript --mbt --max-samples=1 --max-steps=<N> --out-itf=<path> --main <instance> <file>`,
passing every argument as an element of one argument array. Quint 0.35.0
defaults `quint run` to `--backend rust`, which downloads a separate evaluator
binary from GitHub releases into `QUINT_HOME` on first use. The `verification`
job caches `QUINT_HOME` under a fixed Apalache key that already exists, so that
evaluator would never be cached and every run would download it again. The
exporter therefore always names `--backend typescript`. Its simulator is pure
JavaScript, honours `--mbt` (the run command passes `storeMetadata` to its
`Evaluator`) and needs no download: the probe above left an empty `QUINT_HOME`
and recorded `mbt::actionTaken` and `mbt::nondetPicks` in every state. Because
every domain is a singleton at every index, a single sample is deterministic
and incurs zero Java or Apalache cost. `traces.ts` verifies that the emitted
ITF trace has exact length `N + 1` and matches every scheduled action and
choice in `mbt::actionTaken`, `mbt::nondetPicks` and state variables before
projecting to JSON. Disabling an action in `step` or removing a branch
truncates the guided run and immediately fails export. Neither a hand-built
state sequence nor an implementation result can seed the export.
Reproducibility rests on the choices, independent of solver search order.

Add a structural test in `tests/verification/pulse/` verifying across every
`.qnt` file under `verification/pulse/` that every occurrence of `guided` is one
of the three forms above, written exactly so, and that `guided` alters no guard,
fold rule or observation definition. A domain narrowed in any other way (for
example `if (guided) Set(<scheduled choice>) else <domain>`) fails that test.
Unit tests of `traces.ts` under `tests/verification/pulse/*.test.ts` exercise all
refusals, intermediate-state mismatch detection, disabled-action handling and a
scheduled choice outside its unguided domain through an injected stand-in
exporter so ordinary test shards never spawn Quint or Java. One of those unit
tests asserts that the argument array the exporter builds for Quint contains
`--backend` immediately followed by `typescript`. Real-Quint rederivation
(`traces.ts --check`), the temporary-model disabled-action probe and a one-time
probe in which a scheduled choice outside its unguided domain must fail export
run in the Linux verification environment.

Store format version, schedule and property ids, bound, reader and input
dictionary, initial choices and observation, then every named action with
target, record identity or time choice and resulting observations. Choices
must recover the full concrete input including clock, authority, references,
optional fields and nulls. Omit machine paths, elapsed time and random ids.
Compare parsed values exactly, including array order and field presence.
Format committed files under `verification/pulse/traces/` with `bun run fmt`
(or emit `oxfmt`-clean JSON) so `bun run fmt:check` stays green while
`traces.ts --check` compares parsed values. Reject unknown versions, choices
outside the domain, truncated or extra steps, duplicate keys in the inventory,
empty, missing or extra traces. Generate into fresh space and compare without
updating kept files in CI.

Build every concrete `StoreRecord` via `buildRecord` (from
`src/core/store/envelope.ts`, or the `core/store` door once declared) using
the published lowercase device ids (`dev-a`, `dev-b`, `dev-c`), assert
`verifyEnvelope(record).ok` is `true` before calling `foldPulse(input, { now })`
from `src/core/pulse/fold.ts` in process, and refuse any invalid envelope
(such as an uppercase device id, invalid ULID or mismatched checksum) before
it reaches `foldPulse`. Start each reader with its initial envelopes. Append
exactly one envelope on delivery, change only the supplied time on advance,
and rebuild from unchanged inputs on restart. Read every reader at every
position. Translate symbolic values by the published dictionary, including
explicit nulls. Preserve record identities across redelivery and check the
call inputs with a recording substitute. Compare these model variables to the
real result.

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
date classes and ties. Construct every generated `StoreRecord` with
`buildRecord` using legal lowercase device ids in ascending code unit order
and verify `verifyEnvelope(record).ok` is `true` before calling `foldPulse`.
Test the stated relation at each applicable prefix directly against input
facts. For each definition assert at least ten generated histories per side of
its pair and ten reaching its witness situation. Count a history at most once
per situation before shrinking. Also count the additional histories in
decision 3 by situation with the same minimum. Exclude hand examples. Report
actual counts, configuration and shrink paths.

Keep one patch per definition under `faults/`, acting on the actual merge
rule in a disposable directory outside the checkout. Stage only
`src/core/pulse/fold.ts` (one file per fault, copying no transitive closure
and linking no `node_modules`). Validate and apply the unified diff patch to
that unmodified copy first (enforcing a single target, exact context and
path, link and drive confinement inside the disposable temp root) and verify
that the patched text differs from the clean copy. Only after patching and
confirming text change, rewrite each of `fold.ts`'s direct relative import
specifiers (`./...`, `../...`) to the absolute `file://` URL of exactly the
checkout file it resolves to from `src/core/pulse/`, never to a module door:
a door need not export what `fold.ts` imports (`compareRecords`, `parseHlc`,
`readStreamRecords`, the internals of `../store/fold.ts`), and loading through
it would run the patched copy in a module graph production does not load.
Assert that the resolved real path of each rewritten target equals the real
path that specifier resolves to from the checkout's
`src/core/pulse/fold.ts`, then load via dynamic
`import(pathToFileURL(stagedFile).href)`. Because every
direct import of `fold.ts` is relative, transitive imports (including
`../store/envelope.ts` through `../config.ts` and `./fs-lock.ts` to
`proper-lockfile`) resolve cleanly from the checkout on both Linux and
Windows without duplicating files or breaking under future refactors. For
delivery faults the copy can bypass ordering or deduplication at the fold
input while preserving surrounding rules.

Prove which copy loaded without adding any test-only seam to
`src/core/pulse/fold.ts`: establish clean staged copy parity first (staging
an unpatched copy with rewritten specifiers, asserting strict function-identity
inequality between its `foldPulse` and the checkout's `foldPulse`, and running
the clean properties and replay against it), assert strict inequality between
each patched copy's `foldPulse` and the checkout's `foldPulse`, and verify
that the loader checks resolved `realpath` containment inside the disposable
temp root and refuses any target resolving outside that root. Change only the
intended rule once, then run the same property and discriminating replay
against the patched copy. Require both to fail with the semantic evidence in
the delta. Reject an unapplied, ambiguous, escaping or surviving patch, an
unrelated mismatch, a timeout or a load error. A failure before the required
action cannot count. Remove temporary trees on all exits.

### 7. Integration and risks

The unfiltered real-tree case in `tests/scripts/verify-models-run.test.ts`
assumes only the sample exists. Keep its exact sample assertions, exercise
unfiltered discovery with every protocol and support all 15 pulse triples
with a stand-in. Check the pulse matrix independently of its manifest.
A missing entire triple must fail even though the runner accepts the rest.

Use the Linux `verification` job for real Apalache checks and deterministic
trace rederivation on Quint's TypeScript simulator, which is pure JavaScript
and downloads nothing (`bun tests/verification/pulse/traces.ts --check`, run as
its own step named `Trace rederivation`). The trace step needs no new cache key:
the TypeScript backend never fetches the Rust evaluator that the default
backend would download into `QUINT_HOME`. Keep ordinary test shards under
`tests/verification/pulse/*.test.ts` completely independent of Quint and Java
by testing `traces.ts` through an injected stand-in exporter.

The CI time budget of the `verification` job is part of the contract. The job
in `.github/workflows/ci.yml` runs with `timeout-minutes: 10` (600 seconds),
covering 45 pulse checks, 3 sample checks, 3 self-test checks (51 serial
Apalache invocations in total), `traces.ts --check`, job setup and optional
cold-cache Apalache download. Combined warm execution on Linux of
`bun run verify:models --json`, `bun run verify:models --self-test` and
`bun tests/verification/pulse/traces.ts --check` must complete within half of
the `verification` job's `timeout-minutes` in force (300 seconds at the current
10 minutes), leaving twofold headroom for slow shared runners, setup overhead
and cold-cache downloads. The budget is stated relative to the timeout in force
so that it stays true on every permitted escalation path below. This bound holds
through three mechanisms: upfront per-row Quint module factoring (Decision 4)
keeping every SMT problem minimal, tight step bounds (4 steps, 5 for
`sameBoard`) over 2 to 4 record alphabets, and guided trace rederivation on the
TypeScript simulator (`quint run --backend typescript --mbt --max-samples=1`)
adding zero Apalache invocations and no download.

Measure pulse warm duration early in task 2.3, `traces.ts --check` duration in
task 3.2 and combined warm duration in task 5.3. A local workstation can be
faster than the CI runner the budget protects, so the same sum is also checked
on that runner: after CI, read the durations of the steps `Model checks`,
`Self-test of the model checks` and `Trace rederivation` from the pull
request's verification run and require their sum to be at most half of the job
timeout in force. An overrun, local or on the CI runner, is inconclusive and
fails the gate. If measured warm execution after upfront factoring still
exceeds half of the job timeout in force, do not ship with degraded headroom;
record a contract change per rule 7 of `docs/verification.md` and apply one of
three permitted escalations before merging:

- raise `timeout-minutes` on the `verification` job in
  `.github/workflows/ci.yml` to at least twice the measured combined time,
  keeping `CHECK_TIMEOUT_MS` unchanged;
- add bounded runner concurrency in `scripts/verification/runner.ts`;
- add Apalache server reuse in `scripts/verification/runner.ts`.

Each runner escalation preserves deterministic report order, distinct ITF
paths, strict verdict rules, no retries and the runner unit tests. The runner
escalations shorten only the model checks and cannot reduce trace rederivation
time. Bounded concurrency inside `traces.ts` over independent schedules is the
in-scope remedy for that time: it changes neither the runner nor the timeout,
keeps the emitted traces and their order identical and needs no contract change.

Use native paths for I/O and forward slashes for logical inventory names.
Compare actual directory-entry spelling with exact case on every platform,
including Windows. Use file URLs for dynamic absolute imports, argument
arrays for child calls and accept LF and CRLF transport lines without
altering payload values. Reject paths outside temporary patch roots,
including links and drive-qualified targets.
