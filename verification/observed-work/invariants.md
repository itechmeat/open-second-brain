# Invariants of observed work

The three definitions of the observed work model of Open Second Brain. Each has one
sentence, its sources in `source-packet.md`, hand-worked pairs that differ in one
fact, its status under rule 11 of [the verification rules](../../docs/verification.md),
and its controls and witnesses in `checks.json`.

A _working turn_ is a turn that changed a file. The _work_ of a card is every file
changed from its first working turn on. _The rule_ is the board's own hand: the code
that makes and moves these cards. _Another hand_ is a person or an agent.

## Statuses

Every row is **conformant**, not yet gated. It has a source, a pair, negative
controls that report `FAIL` and a reachable witness that reports `FAIL`, all at the
bound of the row. Its kept traces in `traces/` are derived from the model and replay
against the code, a generated property reaches its counted situations, and a seeded
fault in `faults/` makes that property report the named wrong result (`mapping.md`).

## The rows

| Definition        | Sentence                                                                                                                                                                     | Sources | Witnesses       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------- |
| `oneOpenCard`     | A session has at most one open card from observed work, those another hand opened again aside.                                                                               | S1, S2  | `neverJoined`   |
| `doneIsCommitted` | When the rule closed a card, a commit since the work began touched a file of the work and no file of the work had uncommitted changes; the work, and that its turn was over, are taken as the transcript stood when the worker looked. | S3      | `neverClosed`   |
| `handsOff`        | The rule moves no card whose last move was another hand's.                                                                                                                   | S5      | `neverHeldBack` |

S4 has no invariant of its own: it says where a card goes, not what must never
happen. The replay compares the column after every step, so a wrong move to To do or
back fails there.

A card that another hand opened again is left out of `oneOpenCard`. It was closed once,
and later work got its own card: the next working turn after a close by the rule (S1),
or work on a request typed after a close by another hand (S5). S5 forbids the rule to
touch the first one. Two open cards are then what the other hand made.

## The controls

Each control is the same machine with one rule weakened.

| Module               | Rule           | Breaks            | What the rule does                                                 |
| -------------------- | -------------- | ----------------- | ------------------------------------------------------------------ |
| `noIdentityControl`  | `NO_IDENTITY`  | `oneOpenCard`     | A worker does not look for the card of its working turn            |
| `firstCommitControl` | `FIRST_COMMIT` | `doneIsCommitted` | A card is done at the first commit, whatever else is not committed |
| `judgeUnreadControl` | `JUDGE_UNREAD` | `doneIsCommitted` | The work is judged before the transcript was read to its end       |
| `anyHandControl`     | `ANY_HAND`     | `handsOff`        | The rule does not ask whose move of the card was the last          |

## Pairs worked by hand

"Left" and "right" differ in the one fact in **bold**. The results follow from the
quoted sources.

1. `oneOpenCard`. A session worked in its first turn and has a card; its second turn
   changes a file. Left: the card is **open**. Right: the card is **done**. S1 lets
   the work join on the left, one card. On the right the second turn makes a new one:
   two cards, one of them open.
2. `oneOpenCard`, a crash. A worker read the first working turn and dies. Left:
   **before** it made the card. Right: **behind** it. S2 asks for one card in both.
   Left: the next worker makes it. Right: the next worker finds it.
3. `doneIsCommitted`. A turn changed two files and the session ended. Left: the
   commit holds **one** of them. Right: it holds **both**. S3 leaves the card in To do
   on the left and closes it on the right.
4. `doneIsCommitted`, the turn. A turn changed a file and committed it. Left: the turn
   **runs on**. Right: the turn is **over**. S3 keeps the card in Doing on the left
   and closes it on the right.
5. `doneIsCommitted`, an unread part. The first file is committed and the turn is
   over. Left: the transcript **goes on behind** what the worker read, with a second
   changed file. Right: the worker read it **to its end**, and there is no second
   file. S3 looks at a session until its transcript was read to the end: the card
   stays open on the left and is done on the right.
6. `handsOff`. A card waits in To do, and then its work is committed. Left: **the
   rule** put it there when the session ended. Right: **the person** did. S3 closes
   the card on the left; S5 leaves it in To do on the right.
