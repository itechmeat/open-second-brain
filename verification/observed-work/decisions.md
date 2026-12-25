# Decisions of the observed work model

The choices of the observed work model of Open Second Brain and why they were made.
The rules are those of [the verification rules](../../docs/verification.md); the
design is the change `board-observed-work`.

## Boundary

Inside the model are one session of at most three turns with two files, its device
record, the cards the rule makes for it, and two workers, one of which may begin while
the other still runs because that one was wrongly judged dead. The environment is
everything else and may act between any two steps: the person who types a request, a
turn that nobody typed, the edits, commits by the session or by anybody else, a file
changed or taken back by hand, the reported end of a turn or of the session, a worker
that reads only a part of the transcript, stops between its two halves or right behind
the card it made, and another hand that moves, closes, cancels or opens a card again at
any time.

## Outside the model

The text of a card and its quote, whether a request can be quoted, private regions and
secrets, sessions that make no card (a child session, a headless run, an ignored one),
a session that captured through the board tool, the limits of time, size and number,
the silence of twelve hours, a removed folder, a failed edit and the dates of commits.
So are work in another repository or in another working tree, an open child card, the
settings of a session, the last look at an expired record, and the claims and proposals
of a card. Tests of the board, the sessions door and the group `repository` hold these. The model
takes the answer of git as true at the moment it is asked. That the rule moves no card
it did not make is held by the permission tests: the model has no card of another
maker.

## Rules of the design the model holds

1. The device record is written before the board. The first version of the model wrote
   it afterwards, and `oneOpenCard` broke: the rule closed a card, the worker died, and
   the next one took the same turn for new work. Read under rule 8 of the verification
   rules, this was a defect of the design. The trace `stopped-before-the-card` has the
   worker that dies in between.
2. The transcript is read first and git is asked second. A change that comes between
   the two is then seen by git and keeps the card open.
3. Done and To do are judged only by a look that read the transcript to its end. The
   control `judgeUnreadControl` shows what happens otherwise, the trace
   `read-in-parts` what the rule does.
4. A reported end holds only while the transcript has not grown since.
5. A card is found by the session and its first working turn. The trace
   `two-workers-one-card` has two workers that both read the turn before either made
   the card.
6. After a close by another hand the next card needs a request typed later than the
   last turn taken in; after a close by the rule the next working turn begins one. The
   trace is `cancelled-by-hand`.
7. A card goes back from To do to Doing only for work read after it was moved there.

## A fault of the code the replay found

The trace `late-worker-behind-the-park` differed from the code at its last step. A
worker had read the work before the session ended. Another one read the end and moved
the card to To do. The first one went on and moved it back to Doing, because it
compared the work it held with its own, older copy of the device record. The card would
have stayed in Doing after the end of its session until the next look. The code now
asks the standing record whether there is work later than the move.

## A correction of the model

The model first kept in `parked` the length of the transcript at the moment of the
move. The code keeps the last work it had read. The two differ when the session works
on between the two halves of a look: with the length, the later edit counts as known
and the card stays in To do though its session works on, which S4 forbids. The model
now keeps what the code keeps, and the trace `works-on-before-the-park` holds it. Read
under rule 8 this was a wrong model. No invariant, bound or environment action changed,
and the ten checks were run again on the corrected model.

## Assumptions

1. Two workers at most run at the same time, and a worker begins beside a running one
   once in a history (`MISJUDGED = 1`).
2. A worker's second half asks git and writes the board in one step. In the code a
   move by another hand can fall between the two; the permission table then refuses the
   rule's record, because it asks for the last move at the moment of the write. The
   trace `moved-while-a-worker-asks-git` has the move before that step.
   Work the session adds between a worker's look and its close is not in that close: the
   card can go to Done while a newer turn has changed a file. The trace
   `late-worker-of-the-piece-before` has it. Turns another look had already joined to the
   piece get no card of their own then; the next working turn begins one.
3. A commit counts from the beginning of the first working turn on. The model numbers
   commits by the turn they were made in, not by the clock.
4. The files of a turn are known from the transcript. A file the shell changed is seen
   only when the session commits it, which is outside the model.

## Guided export

The machine is parameterized by `rule`, `guided`, `SCHEDULE` and `MISJUDGED`. The
ordinary model and the controls take `guided = false` with an empty schedule. The trace
export takes `guided = true` with one named schedule, which narrows each choice to the
scheduled value and leaves every guard and rule unchanged. Every use of `guided` is one
of three forms, which `tests/verification/observed-work/guided.ts` checks:

1. a choice `nondet <name> = <domain>.filter(c => not(guided) or c == <scheduled choice>).oneOf()`, the whole line;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

A kept trace is one run and costs little to check, so it may be longer than the bound
of the checker, up to 16 steps.

## Model layout

`model.qnt` holds the pure definitions, the one machine with its invariants and
witnesses, and the ordinary model. `controls.qnt` holds the four controls, each an
instance of the same machine with one weakened rule (`invariants.md`, "The controls").
The variables `close`, `move` and `heldBack` only record what happened for the
invariants and the witnesses; no guard reads them. `close` keeps the state of git at the
moment of the close, and the work and the end of its turn as they really were when the
worker looked, also where it had not read them.

## Bounds

The table is held to `checks.json` by a test. Every row has one session, three turns,
two files, two workers and four cards.

| Id              | maxSteps | The control                                                                       |
| --------------- | -------- | --------------------------------------------------------------------------------- |
| oneOpenCard     | 8        | `noIdentityControl`: a request, an edit and two whole looks                       |
| doneIsCommitted | 7        | `firstCommitControl`: two files, one of them committed, the end and one look      |
| handsOff        | 8        | `anyHandControl`: a card in To do, a move by hand back to Doing and one more look |

`doneIsCommitted` has seven steps because at eight its check took 300 seconds, too near
the limit of 360 that the runner gives one check. Both its controls break and its
witness is reached within seven. Beyond the bound, a random simulation of 1,500,000 runs of 16 steps found no
violation of the three invariants. It is a search, not a proof.

## Properties

`tests/verification/observed-work/properties.ts` draws histories of two sessions that
work in one checkout with three files. A history is the template of a situation with up
to three random actions before it and up to eight after it. A run of the worker goes to
its end, stops at a read of the board, or is late: it holds what it read of the
transcript or of the commits while others run. Twenty-four histories per template are
drawn with the seed 20261225 plus the index of the template, and the invariant is
checked after every action. An action that cannot happen in the state it meets is
passed over. The counted situations, each reached by at least ten histories:

1. `oneOpenCard`: later work joined an open card, work after a card that is done, work
   after a card closed by hand, a stopped run, a late run, open cards of both sessions;
2. `doneIsCommitted`: a card closed by the rule, a part of the work not committed, a
   commit in a running turn, a card moved to To do and one moved back, a stopped run, a
   late run;
3. `handsOff`: a card held back though its work is committed, a card opened again, a
   card closed by hand while its session worked on, a late run.

A run of 480 histories per template, twenty times as many, found no violation either.

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, pinned in `package.json` and in
`scripts/verification/runner.ts`. The ten
checks of `checks.json` ran one after the other in 255 seconds on a development machine
of 16 cores at a load of about 10. The longest were `doneIsCommitted` with 42 seconds
and `oneOpenCard` with 39. Rule 13 allows a leg of 30 minutes 900 seconds. The time on
the run of the pull request is not measured yet.
