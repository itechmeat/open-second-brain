# Source packet of the pulse board merge

The sources of rule 2 of [the verification rules](../../docs/verification.md)
for the pulse verification pilot of Open Second Brain. Every invariant of
`invariants.md` is written from the clauses quoted here and from the public
type declarations named at the end, never from the fold's code or its tests.
Each clause is cited by its document and heading, so the citation stays
true after a change that holds it is archived into `openspec/specs/`.

## S1. Order and folds

Document: `src/core/store/FORMAT.md`, heading "Order and folds".

> All machines order records by `hlc`, then `device`, then `id`, each
> compared as written (numbers for the clock, code unit order for the
> strings). The same set of records gives the same order on every machine,
> in any delivery order. A record that is delivered twice (for example
> after a file was restored) is applied once, by its `id`.

> Precedence by authority: a human record beats an agent record, which
> beats a decision-model record.

> Within one authority, the record with the later clock wins.

## S2. Pulse board, rule 1: rejected records

Document: `src/core/store/FORMAT.md`, heading "Pulse board", rule 1.

> A record of a kind whose body defines a `ref` (a slot, an item, a close)
> whose `ref` repeats one earlier in fold order, a record that names an
> unknown item, claim or close, and a body that fails its shape are
> rejected: listed, never applied.

## S3. Pulse board, rule 2: fields

Document: `src/core/store/FORMAT.md`, heading "Pulse board", rule 2.

> Fields: one register per item field, seeded by the item record, changed
> by `pulse-edit`, and offered `waiting` and `meanwhile` by an accepted
> reopen that gives them, resolved by authority, then clock (see
> "Authority"). Each field resolves on its own, so edits that were each
> valid where they were written may merge into a shape the item rule
> forbids (a `notice` with a `meanwhile`, a `question` with no `waiting`);
> the fold shows a shape the rule accepts: a `notice` shows neither, a kind
> that needs `waiting` and has none shows `blocked`, and `continuing` with
> no `meanwhile` shows `blocked`. An item valid after the merge is shown as
> it merged. A write compares the values it is given with the registers as
> they merged, not with the shown repair, so an edit of a repaired shape
> writes what it was asked for.

Document: `openspec/specs/pulse-board/spec.md`, requirement "An item has a
closed kind and bounded text" (the offline edit clause).

> A `notice` SHALL carry no `waiting` and no `meanwhile`. [...] Offline
> edits on two devices SHALL merge into a shape this rule accepts.

## S4. Pulse board, rule 3: rounds

Document: `src/core/store/FORMAT.md`, heading "Pulse board", rule 3.

> Rounds: round 1 starts with the item record. Every close, answer and
> reopen belongs to the round current at its place in fold order, whatever
> round its writer had seen. An agent's close whose `round` is lower than
> the round at its place is rejected: its writer had not seen the reopen
> that ended that round. An agent's close is rejected whenever its round
> holds an owner answer at its place, whatever the round's status, and its
> `sees` is not the id of that latest owner answer: its writer had not seen
> the answer. A human record is never rejected for its round and a human
> close is never judged by `sees`. A close wins its round when the round
> has no winner, when its authority is not below the winner's, or when the
> winner's place is before the round's latest owner answer: a close that
> orders after that answer supersedes a winner from before it, whatever the
> authorities. A close that loses a closed round changes nothing but the
> round's list of closes: the place of the last counted close, which the
> state and the archive rule read, moves only when the close wins the
> round or the round is not closed at its place. A reopen is accepted when
> the current round is closed at its place, `closes` names that round's
> winning close, and no earlier reopen named that close; it starts the next
> round, so a round is reopened once per close.

## S5. Pulse board, rules 4 and 5: state and answers

Document: `src/core/store/FORMAT.md`, heading "Pulse board", rules 4 and 5.

> State: a round that holds a close, with no owner answer of the round
> ordering after its last close, is closed in the state of its winning
> close (authority, then clock), which also gives its retention and note;
> else a round with an owner answer is `answered`; else it is `open`.

> Answers: every `pulse-answer` and the non-null `answer` of each round's
> winning close, each with its round, authority and clock, and the id of
> the record it comes from, which a close's `sees` names. A close without
> an answer removes none.

## S6. Pulse board, rule 6: archive

Document: `src/core/store/FORMAT.md`, heading "Pulse board", rule 6.

> Archive: an item leaves the board when its current round is closed and
> its retention has passed at the time of the fold, or a `pulse-archive`
> names that round and names in `closes` the winning close or nothing (an
> archive never archives another round, nor a close another close
> superseded). A close's retention ends at the end of the UTC day
> `keep_until`, [...]. An archived item stays readable by its number, and
> a reopen brings it back in a new round. The write path appends one
> `pulse-archive` per archived round that has none; a second one changes
> nothing.

Document: `openspec/specs/pulse-board/spec.md`, requirement "Retention
applies without any session running".

> An item past its retention SHALL leave the board at the next fold on any
> machine, from the records and the time of the fold, with no agent or
> session acting. Leaving the board SHALL be recorded by an archive record
> at the next board write of any device, naming the close whose retention
> passed, never by deleting a record. An archive naming a close that is not
> the winning close of its round at its place SHALL archive nothing.

## S7. The close, answer and round requirements

Document: `openspec/specs/pulse-board/spec.md`.

Requirement "An item keeps every answer":

> The answers of an item SHALL be every owner answer (the verb's `answer`)
> and the answer text of the winning close of each round [...], each with
> its round, its authority and its time. A close without an answer text
> SHALL remove no answer.

Requirement "The owner's close cannot be undone by an agent's stale write":

> Within one round of an item, the closing state SHALL be resolved by
> authority, then clock: a human record beats an agent record.

Requirement "An informed agent close after a later owner answer supersedes
the owner's close":

> An agent's close that orders after a later owner answer of the round and
> names it in `sees` SHALL supersede the owner's earlier close, whatever
> the authorities: the round's state, retention and note are then the
> agent's close's.

Requirement "A reopening starts a new round, once per close":

> A reopen SHALL carry a reason and name the winning close of the item's
> current round (the handler names it), and is accepted once per close; it
> starts a new round in state `open`, which a close or answer that belongs
> to an earlier round SHALL NOT settle.

Requirement "A close or answer belongs to the round current at its place":

> Every close and answer SHALL belong to the round that is current at its
> place in fold order, whatever round the device that wrote it had seen. An
> agent's close written before its device saw the reopen that ended its
> round SHALL be rejected and change nothing. The owner's answer and close
> SHALL never be dropped because their device had not received a reopen or
> a close; an answer that orders after the round's last close makes it
> `answered`.

Requirement "An agent's close names the owner's answer it saw":

> When the round holds an owner answer at the close's place, in any
> status, an agent close whose `sees` does not name it SHALL be rejected;
> one that names it counts as written now. A close after the round's latest
> owner answer SHALL supersede any earlier winner, whatever the
> authorities.

## S8. Tokens: the kinds beside 2.2.0

Document: `src/core/store/FORMAT.md`, heading "The kinds beside 2.2.0".

> `pulse-raise`: `{ "item", "project_id", "claim": { "n" }, "kind",
> "summary", "details" | null, "waiting" | null, "meanwhile" | null,
> "deadline" | null, "key" | null, "session" | null, [...] "text",
> "authority" }`. An item named by a token: its project's letters and `n`.

> `pulse-renumber`: `{ "item", "claim": { "n" }, "text", "authority" }`. A
> new number for an item displaced from the number its raise claimed.

> A `pulse-transition` and a `pulse-archive-2` are applied as the 2.2.0
> kind of the same change, by the same round, authority and archive rules.

Document: the pulse-board specification, requirement "An item is named by
a token" (the change `pulse-repair`, archived into
`openspec/specs/pulse-board/spec.md` once it is released).

> Every item raised after this change SHALL be named by a token: the
> project's letters followed by a decimal number [...]. No token SHALL hold
> a device id or a machine name.

Same document, requirement "Items raised at the same time in one project
converge by record order".

> After sync every machine SHALL compute the same result from the same
> records: the claim first in the store's record order keeps the number;
> each later item SHALL be displaced. [...] When two machines append a
> renumber for the same displacement, the first in record order SHALL hold
> and the other SHALL be ignored.

Same document, requirement "A renumbered item is marked for seven days".

> After a renumber the page SHALL mark the item "was `<old>`" for seven
> days after the renumber record's clock.

## S9. Public types

The input and observation types of the fold, read as declarations only:

1. `StoreRecord` in `src/core/store/envelope.ts`: the envelope (`id`,
   `hlc`, `device`, `agent`, `kind`, `body`, `sum` and the rest), built by
   `buildRecord` and checked by `verifyEnvelope`.
2. `PulseFold`, `FoldedItem`, `ItemFields`, `PulseClose`, `PulseAnswer` and
   `DueArchive` in `src/core/pulse/fold.ts`, and the entry point
   `foldPulse(input, { now })`.
3. `RejectedRecord` in `src/core/store/fold.ts`: the `id`, `kind` and
   reason of a rejected record. The reason is prose and is not compared.
