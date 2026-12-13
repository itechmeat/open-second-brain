# Decisions of the pulse model

The choices of the model of the pulse board merge in Open Second Brain and
why they were made. The rules are those of
[the verification rules](../../docs/verification.md); the design is the
change `pulse-verification-pilot`.

## Boundary

Inside the model are the records of one project in `shared/pulse`, their
delivery to independent readers, the board each reader folds from what it
holds and the time at which it reads. The environment supplies complete
envelopes. It can withhold any record, deliver a dependency late, repeat a
delivery or stop between deliveries; each prefix is a possible recovery
input, and a restart folds the reader again from exactly what it holds. The
fold writes nothing and holds no lease, so it has no interrupted internal
write and no failure detector. There is no progress or fairness
assumption: every property is a safety property, reported as no violation
up to the bound.

## Outside the model

Allocation under the board lock, the production of clocks, conflicting
content under one id, incomplete blobs, malformed bodies, the numbers of
release 2.2.0, moves, renames, adoptions, replacements, session lines,
checkpoints, rendering, notifications and the act of writing a repair.

The shown shape of fields has three repairs (S3). The model covers the
notice repair only. The two others are excluded: a `question`, `approval`
or `action` with a null `waiting`, and `continuing` with a null
`meanwhile`, both shown as `blocked`. No row's records reach either shape:
every raise is a question waiting `continuing` with meanwhile Work, and no
edit or reopen of a row clears the waiting of a question or the meanwhile
of a `continuing` item.

No claim extends to a combination of the separate input families of the
rows. Each row has its own records, readers and time choices, listed
below.

## Model layout

`merge.qnt` holds the pure rules every row shares: register offers, the
round, close, answer, reopen and archive rules, the shown shape, the view
of an item and the token walk. Both archive guards of the fold are
modelled: admission rejects an archive whose non-null `closes` is not the
winning close of its round at its place (`archive`), and only an admitted
archive that orders after the round's last counted close and names the
final winner or nothing takes the round off the board (`recordedArchive`).

`records.qnt` holds the records every row draws from, the domain type a
row declares and the reading helpers its predicates share.

`rows/<row>.qnt` holds one row in four modules. `<row>Row` holds the row's
domain, its fold and its two predicates; a fold applies the shared rules
once per record the reader holds, in fold order, so every record is
reconsidered on every fold and a record that arrived before its dependency
is judged again when the dependency arrives. `<row>Machine` is the machine
around that fold. `<row>Model` instantiates it with no rule weakened and
defines the row's invariant and witness; `<row>Control` instantiates the
same machine with the row's one weakened rule and the same invariant.

This layout departs from the files `model.qnt` and `controls.qnt` of rule
12, for the time budget of the CI job. Apalache cannot instantiate a module
with an operator, so a machine shared by every row would have to choose
the fold by the row's name, and Quint flattens every module of each file a
check loads. Measured on Linux with Quint 0.35.0: a file of all fifteen
ordinary models took 19 seconds to compile for a single check, a check of
the shared machine choosing its fold by name 24 seconds, and a check of one
row file about 10 seconds, of which under one second is the compile of the
row itself. Each row file therefore repeats the machine, the model and the
control around its own fold, and `tests/verification/pulse/machines.test.ts`
holds the copies identical apart from the row's names and the control's
rule.

## State

Each reader keeps its deliveries in arrival order (repeats included), its
time and its observation; the machine keeps the row's variant, the action
of the last step and its choices. The observation is what the replay
compares: items X and Y with their number, displacement, mark "was" and its
end, round, state, reopen reason, archive flags, stored and shown fields,
winning close and answers; the rejected records in fold order; the owed
archives.

A record is named by its symbol and a close by the symbol of its record;
`mapping.md` translates each symbol into its envelope, its ids, clock,
device and body.

## Guided export

Each machine is parameterized by `guided`, `INITIAL` and `SCHEDULE`. The
ordinary model and the controls take `guided = false` with an empty
schedule, so every choice explores its whole domain. The trace export
takes `guided = true` with one named schedule, which narrows each choice to
the scheduled value and leaves every guard, fold rule and observation
unchanged. The declaration `const guided: bool` and the instance bindings
`guided = false` and `guided = true` name the parameter; every use of it is
one of three forms, which `tests/verification/pulse/guided.test.ts`
checks:

1. a choice domain `<domain>.filter(c => not(guided) or c == <scheduled choice>)`;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

## Faults of `reopenOnce`

The control and the seeded fault of `reopenOnce` weaken one guard: a reopen
naming a close of the round that is not its winner (L naming the losing F
in D, F, L). The other guard, that a reopen of a round that is not closed
is rejected (K after an accepted L in D, F, L, K), is covered by the
ordinary model, whose invariant requires the reason First and round two
whenever L is accepted, and not by a control of its own; once the row is
conformant its kept traces, replay and generated property cover it too.

## Bounds and assumptions

The table is read by `tests/verification/pulse/completeness.test.ts`, which
holds it to `checks.json`: one row per invariant id, with that id's
`maxSteps`. Readers are numbered from one. Times are offsets from T
(2030-01-02T00:00:00Z) in milliseconds; "time choices" lists each reading
time a reader starts at or may advance to.

| Id | Readers | Alphabet | Variants | Time choices | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- |
| sameBoard | 2 | U V | tied | -1 | 5 | U and V share the stamp of slot one; V omits details |
| oncePerId | 1 | P Q | only | -1 | 4 | P and Q carry the equal text Yes under distinct ids |
| fieldMerge | 1 | U V | keep clear | -1 | 4 | V omits or clears details |
| shownShape | 1 | N M | only | -1 | 4 | N makes a notice and clears waiting and meanwhile; M offers meanwhile only |
| closeRank | 1 | D F | W H | -1 | 4 | F has null sees; no answer is delivered |
| latestSeen | 1 | P Q G F | P Q null | -1 | 4 | G names Q; the variant is what F names |
| afterAnswer | 1 | D P F | only | -1 | 4 | F names P |
| reopenOnce | 1 | D F L K | F D | -1 | 4 | F has null sees; the variant is what L names; K names D |
| roundFence | 1 | D L F | W H | -1 | 4 | F is written for round one with null sees; L names D |
| answerRound | 1 | D L Q | only | -1 | 4 | L names D |
| retentionDue | 1 | E Z | only | -1 0 2 | 4 | time advances from -1 to 0 and from 0 to 2, one boundary per step |
| archiveWinner | 1 | E D Z | only | 2 | 4 | Z names E; D at slot two |
| archiveSuperseded | 1 | E Z D | only | 3 | 4 | Z names E; D at offset 2 |
| firstClaim | 1 | X Y | 1 2 | -1 | 4 | X is not delivered at the start; the variant is Y's claim |
| repairClaim | 1 | X Y R | only | -1 | 4 | X is not delivered at the start; Y claims 1; R renumbers Y to 2 |

Every row starts each reader with the project record and, except the two
token rows, the raise of X. A step is one delivery of a record of the
alphabet to one reader (a repeat included), one restart of a reader, or,
in `retentionDue` alone, one advance of a reader's time.
