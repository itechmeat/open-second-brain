# Source packet of observed work

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
cards that the task board of Open Second Brain makes from work it saw. Every
invariant of `invariants.md` is written from the clauses quoted here and from the
public declarations named at the end, never from the implementation or its tests. The
documents are the specification and the design of the change `board-observed-work`.
Three dots mark a part left out.

## S1. One card for the work of a session

Specification, requirement "Observed work becomes a card".

> When a session does work on a request the person typed, the board SHALL hold a `request` card for it in Doing

> **WHEN** the card is still open and a later turn of the session edits files
> **THEN** no second card is made

Design, decision 4.

> Later working turns of the session join the card while it is open; after it is Done, the next working turn makes a new one.

Design, "Verification".

> a session has at most one open card from observed work, those another hand opened again aside

## S2. A worker that dies, and two workers

Design, "Failure cases", the rows of a worker killed between the device record and the
card, or behind the card, and of two workers at once.

> the next look makes the card from the record, or finds it by its retry identity, so no second one is made; the identity holds the working turn, so a later turn with the same title gets its own card

> every event and every look counts the record on; a look that finds another count at its end keeps nothing, and the lines are read again

## S3. When a card is done

Specification, requirement "The card follows the work".

> A card from observed work SHALL go to Done when the turn that did the work is over, a commit since the request touches a file of the work and no file of the work has uncommitted changes in any working tree of the repository the work touched, all as the transcript stood when the worker read it

> **WHEN** a running turn commits a first step and another session on the device sends a prompt
> **THEN** the card stays in Doing until the turn is over

> **WHEN** a rebase brings in a commit made before the request that touches a file of the work, and the work itself was taken back
> **THEN** the card does not go to Done

> **WHEN** a commit holds one of two changed files and the session ends
> **THEN** the card is in To do and its note says that one file is not committed

Design, decision 3.

> A session that ended is looked at until its transcript was read to the end.

Design, decision 5.

> the turn is over (the host reported its end, a newer typed prompt follows, the session ended or its transcript was still for 12 hours)

## S4. When a card waits, and when it goes on

The same requirement.

> It SHALL go to To do with a note of what is open when its session ended, or was silent for twelve hours, with the work not done. From To do it SHALL return to Doing when its session works on.

## S5. A card another hand moved

Specification, requirement "A card another hand moved is left alone".

> The rule SHALL change only cards it made whose column nobody else changed. When a move of the rule and a record of another hand that had not read it stand beside each other, the result SHALL be the same whichever is ordered first

> **WHEN** the person undoes Done and a further commit touches the files
> **THEN** the rule leaves the card where it is

> **WHEN** the person cancels the card and the session works on
> **THEN** the card stays cancelled and the session gets no further card for that request

Design, decision 6.

> When a person or an agent moves, closes, defers or undoes such a card, the rule never moves it again. While it is open, all later work of the session joins it, on new requests too, and it stays where it was put; when it was closed or deferred, the session gets no further card until the person types a new request. Whose move was the last is read from the records applied to the card at that point of the fold, not from what the writer had seen.

## S6. Public declarations

Declarations only: `observeWork` of the group `observed`, with `ObservedEvent`,
`ObservedContext`, `ObservedHost` and `ObservedAnswer`; the columns `doing`, `todo`
and `done` and the rule name `observed` of the board.
