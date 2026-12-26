# Decisions of the rule lifecycle model

The choices of the rule lifecycle model of Open Second Brain and why they were
made. The rules are those of [the verification rules](../../docs/verification.md);
the design is the change `rule-lifecycle-door`.

## Boundary

Inside the model are the records this module writes for a rule and their
order: creation and evidence, retirement by reject, by the pass and by the
signal path, merge, tombstone and supersede, expiry, state records, subjects
and strikes, and the chain walk that reads them. Each delivered record is a
data record with its envelope identity, kind, authority, stamp, value, extra
field and target. The environment chooses the record data, its authority, the
delivery order (each record has one fixed envelope stamp and is delivered
unchanged to every reader), delivery to another device late, twice and out of
order, a crash between two records of one write as a partial delivery prefix, a
forget,
and the write instant of the strike gate through the `write-now` and
`write-later` variants. The model holds the five states of the lifecycle
diagram. No invariant rests on a limit of the pass: the owner's later write, a
write of a device that had not folded the retirement, a merge into the rule
and a create of its slug are all reachable.

## Outside the model

The legacy write-then-remove move, page rendering, the hold check's project
detection, the preference-signal prefilter, lesson promotion, and the pass's
choice of transitions beyond the fact that no invariant rests on it, the
shared and private partitions a device holds (every row folds one store), and
the merge's refusal to retire a pinned rule into an unpinned one, which
`mergePreferences` checks before it writes any record, so no delivery order
reaches it. The model uses synthetic data only; it holds no credential, key or endpoint value.

## Model layout

Rule 12's one-file-per-invariant layout applies: each row is one file
`rows/<id>.qnt` with `<id>Row`, `<id>Machine`, `<id>Model` and `<id>Control`,
and the shared pure definitions are in `records.qnt`. The machine, model and
control copies are the same text apart from the row's names and the control's
rule, held by `tests/verification/rule-lifecycle/machines.test.ts`. The same
test holds the bounds table below to `checks.json`. The machine has one action,
`deliver`, which applies one record of the environment to one reader; a crash
between the two records of one write is the partial prefix that leaves the
first record delivered, and repeated delivery of the same record identity
leaves the reader unchanged.

## State

Each reader's state is the folded outcome of its delivered data records and
the record identities it has seen. The outcome differs by row: existence,
words, evidence counter, content words, retirement, forget and create flags
(`retireKeeps`); status, reason, words, principle, winner identity, authority
and kind, retirement authority, create and late write flags (`retiredStays`);
the winning record and value of status, words and subject, the owner's latest
records and the owner and automatic flags (`ownerWins`); evidence source flags,
copy counters per source and writing device, completion flags, the sources at
the completing retirement, retry, late evidence, owner status and dropped
status (`mergeOnce`); the walk result, rule existence and links (`chainTip`);
existence, words, status winner and content existence among removal, state
record and content record (`stateOnly`); the request results with their
writer identity, supplied name, write instant, writer strike stamps, folded and
requested class, sentence, outcome, reason and remedy (`strikeGate`); and the
plain status, reason and deadline registers, the status register over the
records since the owner's return, the latest trial, the stamp the trial began
with, and the status, reason and deadline read from them (`stateAsOne`); and the
retirement that holds and its authority, the uses the class is judged by, the
retirement the last preview, the accepted plan and the last restore name, and the
answer of the last command (`restoreMatches`). Each
invariant reads folded outcomes and raw facts, never a control rule.

## Guided export

Each machine is parameterized by `guided`, `INITIAL` and `SCHEDULE`. The
ordinary model and controls take `guided = false` with an empty schedule, so
every choice explores its whole domain. The export takes `guided = true` with
one named schedule, narrowing only the choice and the schedule index and
leaving every guard, rule and observation unchanged. Every use of `guided` is
one of three forms, which `tests/verification/rule-lifecycle/guided.ts` checks:

1. a choice `nondet <name> = <domain>.filter(c => not(guided) or c == <scheduled choice>).oneOf()`, the whole line;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

## The owner's records

No product writer records the owner's `confirmed`: the preference store writes
derived fields at agent authority unless the caller names them decided, and
only `moveToRetired` names `status`. The replay therefore makes the owner's
status by the owner's reject through the door (`moveToRetired` at human), the
owner's words by `writePreference` at human (the principle is not a derived
field), and the owner's subject by a classification at human. The `ownerWins`
row carries owner status, words and subject records at human authority, equal
authority records at different stamps, agent and model writes, and the create
that writes its fields through the same registers, so the owner's records still
win and no register is reset. It keeps the owner's fields within one incarnation;
the new-life clearing of a create after a pass retirement is modeled by the
`retiredStays` row.

The owner's return after a rejection and the deadline of a trial are modeled by
the `stateAsOne` row, which holds the rule that the state of a preference is
read as one thing. They have a row of their own because with these records in
`ownerWins` the check of that row did not end within the limit of one check.
The owner's return is the write of a device that has read the rejection: it
clears `retired_at`, or names a `created_at` no earlier than the rejection. A
confirmation the owner writes on a device that has not read the rejection is an
edit of the old version and ends nothing, which the format says and the fold
tests hold; the rows do not carry it, and the owner's deadline of this row is
such an edit too. The replay of an order that delivers the return first
therefore makes both records on the owner's device and copies them in the order
of the trace. The row has one reader: what a device reads depends on the
records it holds and never on another device, so a second one adds no case.

## The owner's restore

The restore of a rule the pass retired is an owner's write: a state record that
clears `retired_at` at the owner's authority, and the status with its time at
agent authority. The rows `retiredStays`, `ownerWins` and `stateAsOne` carry it as
one record stamped after the others. In the first two the command runs on the
device that is delivered to, so it does nothing over a rule that is not retired or
that the owner retired. A rejection of the owner stamped before the restore, by a
device whose records arrive later, is ended by it: of two decisions of the owner
the later one holds. The reason of that rejection stays beside the restored status,
as the reason of the accepted limit 3 does, because an agent's authority does not
clear it; the replay leaves it out while the rule is live.

The row `restoreMatches` holds the command itself. Its records are the steps of the
command, which may be repeated, and the records of another writer, each made when
it is delivered, so a later delivery is a later record. The class is reduced to
the two facts that move it, a use the retirement did not know and a use that calls
the rule obsolete; the law of the classes belongs to the property tests of the
plan. The hash is the retirement it covers. The row has one reader: the command
plans over what its own device holds.

## Bound choices

The `chainTip` row chooses depth one and depth two (`d1` and `d2`); the
production limit and its one-hop-past walk belong to the property tests
excluded from this model evidence. Each invariant row models one rule.

## Controls and witnesses

`RETIRE_AS_REMOVAL` writes a retirement as a removal; `MERGE_WITHOUT_PRESENCE`
lets a local merge attempt after a folded retirement apply without the presence
check; `PASS_AT_HUMAN` writes the pass's stale retirement at the owner's
authority; `COPY_WITHOUT_CHECK` lets a retry copy every evidence record without
the `merged_from` skip; `UNKNOWN_TIP` reads a dangling successor as a resolved
tip; `STATE_AFTER_SOURCE` stamps the state record after its source, lets it
propose existence and gives it the source words; `NO_STRIKE_WINDOW` counts
every strike of the writing identity without the 30-day to one-day window;
`EACH_FIELD_ALONE` reads status, reason and deadline each from its own register;
and `ANY_HASH` takes whatever hash is given back and restores by the plan of now.
Each control weakens one rule of the product, which can disable more than one
conjunct at once: `STATE_AFTER_SOURCE` fails `stateOnly` through the state
record's words, so its `stateLoses` and `removalKept` conjuncts have no control
of their own, and `PASS_AT_HUMAN` fails `ownerWins` through the status field
only, so its words and subject conjuncts have none either. `EACH_FIELD_ALONE`
breaks all three conjuncts of `stateAsOne` at once; the seeded faults
`stateAsOne-return.patch` and `stateAsOne-deadline.patch` break the owner's
return and the owner's deadline one at a time, each caught by the replay.
`ANY_HASH` breaks the first conjunct of `restoreMatches`, the previewed
retirement; the owner's retirement is held in the ordinary row by the class and by
the check under the lock.

Each witness is false exactly when its restricted situation is reached in the
ordinary row: a retired rule still holding its words; a retired rule with a
later automatic write delivered; an owner field with a later automatic write
delivered; a merge retried after an interrupted first attempt; a dangling successor; a state record after a
removal; the strike limit reached; a rejected rule on trial after the
owner's return while the return still holds the deadline register; and a hash
given back after the retirement it names has gone. The create witness of `retiredStays`
shows the create over a rule the pass retired starting a new life, and the four
limit witnesses show their accepted situations. Kept traces cover two owner
records at distinct stamps in `ownerWins`, a create over the owner's
rejection that keeps the owner's status (`ownerWins-create`) and a create
after a pass retirement that wins by its later stamp (`ownerWins-create-new`),
two supersede records in
`chainTip`, a partial merge in `mergeOnce`, a state record without its source
in `stateOnly`, write times one half-day apart in `strikeGate`, and the
strike gate boundary, identity, owner sentence and equal class cases.

## Accepted limits

Four behaviours of the code break a stronger sentence and are kept, with a
witness schedule and a committed trace each:

1. Two devices that merge the same pair before either folds the other's merge
   each copy the evidence under new record identities, so the kept rule counts
   each record twice (`mergeOnce-limitA`). The row computes the other device's
   copies from what the receiving reader holds, skipping a source whose copy
   by the first device it holds, while the first device's copies never read
   the other's; the witness therefore delivers the other device's merge first,
   the one order in which neither merge reflects the other. A fix needs the
   fold of storage to count copies once per `merged_from` source.
2. Evidence appended to the dropped rule before its device folds the merge
   stays on the retired dropped rule and is not counted on the kept rule
   (`mergeOnce-limitB`). A fix needs late evidence forwarded to the kept rule.
3. A merge issued by a device that has not folded an automatic retirement
   brings the rule back at a later clock, which `retiredStays` allows
   (`retiredStays-limitC`). A fix needs a fence for writes of such devices.
4. A merge at agent authority whose retirement loses to the owner's status
   still copies the evidence, so it counts on both rules (`mergeOnce-limitD`).
   A fix needs the merge to refuse before copying when its retirement cannot
   win, which changes command output.

## Bounds and assumptions

The table is held to `checks.json` by the protocol's tests. Readers are two
devices unless the row notes otherwise; authorities are human, agent and
model; the strike gate takes the limit two and the half-day offsets from the
write instant.

| Id | Readers | Alphabet | Variants | Time choices | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- |
| retireKeeps | 2 | retire, merge, supersede, expire, tombstone, forget, create, evidence | single double | delivery order | 3 | A content record starts words W with one or two evidence records; records carry authority and stamp, and the fold applies each record by authority then stamp; only forget and create remove fields, while evidence counters count every record of the preference across incarnations |
| retiredStays | 2 | retire, owner reject, owner write, merge local, merge stale, create, restore | fresh retired | delivery order | 3 | The restore applies only to a rule retired below the owner's authority and is stamped last; the create starts a new life only after a pass retirement, clears the old fields, and loses status to the owner's rejection; the local merge applies only before a folded retirement unless its control weakens it |
| ownerWins | 2 | owner status, owner words at two stamps, owner subject, agent and model words and subject, pass retirement at agent and model, create, restore | base owner-rejected | delivery order | 3 | Records carry authority and stamp; the register resolves by authority then stamp; the owner latest record is compared with the folded winner, and create writes its fields through the same registers, so the owner's records still win; the restore is the owner's latest word on the status, held at agent authority |
| mergeOnce | 2 | merge A shared, private and complete, retry A, merge B, late evidence, owner status | fresh owner | delivery order | 4 | E1 and E2 are evidence records of the dropped rule; copy records carry a source and writing device and are counted without a cap; the shared and private copies can be interrupted before the retirement; the owner status variant starts with the owner's status record |
| chainTip | 2 | supersede A by B at two stamps, supersede B by A, rule B | d1 d2 | delivery order | 3 | The walk starts at A with depth one or two; a chain link is resolved by authority then stamp; a dangling successor is a node with no rule and no link |
| stateOnly | 2 | remove, state, source | base already-removed | delivery order | 3 | A state record carries no words and proposes no existence in the ordinary fold and offers its status at its own authority, so the source record, written later at the same authority, wins status wherever both are read; the source record carries words and status; the already-removed variant starts with a removal |
| strikeGate | 2 | strikes of agent a and b at offsets, feedback, classification about the person or a project, owner write, owner class | write-now write-later | write 0 or 1 | 3 | Limit two; strikes carry authenticated identity and half-day stamp; feedback carries writer identity, supplied name and sentence state; classification compares its class with the folded subject, is gated only for a person class, and answers owner-holds over a subject the owner classified; the write instant variants set the write time one half-day apart |
| stateAsOne | 1 | owner reject, owner return, trial, owner deadline, trial refresh, late pass retirement, owner restore | base owner-rejected | delivery order | 3 | The stamps follow the order of the alphabet; a live version offers its status at agent authority and its deadline at the writer's; no record of another status is stamped between two of a trial, so the trial begins with the first record that names it |
| restoreMatches | 1 | preview, apply, write, half write, owner reject, second pass retirement, late use, outdated use | late-use no-use owner-rejected | delivery order | 5 | The commands may be repeated and the records of another writer come once; a record is made when it is delivered; the hash is the retirement it covers; the class is a late use and no outdated one |

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, the versions `scripts/verify-models.ts`
pins. The twenty-six checks of the first seven rows ran serially in 307 seconds
on a development machine with a warm Apalache; the longest, the invariant
`mergeOnce` at 4 steps, took 86 seconds. The rederivation of the sixty
kept traces took 22 seconds on the TypeScript simulator. The sum of the
protocol is 329 seconds, within the 900 seconds rule 13 allows a leg of 30
minutes.

The same check is the slowest where the machine is slow: on one run of
the leg it reached the limit of one check, 180 seconds at the time, and
ended `INCONCLUSIVE`, while the next slowest check took 62 seconds. That
limit is 360 seconds since the change `model-check-limit`, so the check
has room on a slow machine. By estimate the leg stays within its budget:
that run took 648 seconds with the check stopped at 180 seconds and the
trace rederivation skipped. With the other checks at the same times the
model checks end by 828 seconds when the check uses the whole limit, and
the rederivation, 22 seconds on a development machine, brings that to
about 850 seconds, under the 900 seconds of rule 13. No bound, model, trace,
fault or verdict rule changed, and a check that reaches the limit still
ends `INCONCLUSIVE` and fails the gate.

The three checks of `stateAsOne` were added later. On the same machine under a
heavy load all twenty-nine checks ran in 816 seconds, 74 of them for the new
row, so by proportion the row adds about 31 seconds on a machine at rest and the
rederivation of its seven traces about 3; the sum of the protocol is then about
363 seconds. On the slow leg above, which took about twice the time of the
development machine, the row adds about 65 seconds. That gives about 750 seconds
when `mergeOnce` takes twice its time there, and about 920 when it uses its whole
limit of 360 seconds, which is over the 900 of rule 13. The time of the leg on
the run of the pull request decides.

The three checks of `restoreMatches` were added later, and the owner's restore to
the alphabets of `retiredStays`, `ownerWins` and `stateAsOne`. On the development
machine the new row took 20 seconds for its three checks at 5 steps. The eleven
checks of the three rows took 164 seconds with the restore and 231 without it,
under different loads of the machine, so the wider alphabets add less than the
load does; the slowest of them, the invariant `ownerWins`, took 46 seconds. The
eighty-one traces are derived in 26 seconds. By proportion the new row adds about
40 seconds to the slow leg above.
