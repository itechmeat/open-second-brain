# Invariants of the rule lifecycle

The nine definitions of the rule lifecycle model of Open Second Brain, in the
order of the acceptance matrix. Each has one sentence, its sources in
`source-packet.md`, a pair of hand-worked inputs that differ in one fact with
both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys:
the invariant check, its control and its witness in `checks.json`.

## Statuses

Every row is **accepted**: it has a source, a pair, a negative control that
reports `FAIL` at the same bound and a reachable witness that reports `FAIL` at
the same bound. Its traces are derived from the row machine and kept under
`traces/`. Conformance through the door and the seeded faults belong to the
change that declares the module.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness |
| --- | --- | --- | --- | --- | --- |
| `retireKeeps` | No retirement, merge, supersede, tombstone or expiry this module writes removes a rule's words or evidence; only a forget or a create over the retired rule does. | S1, S2, S4 | accepted | `RETIRE_AS_REMOVAL` | `retireKeepsUnreached` |
| `retiredStays` | A retired rule becomes non-retired on a device only through a later write of the owner, or for a rule retired at agent or model authority through a write issued by a device that had not folded it, or through a create of its slug that starts a new life with none of the old fields. | S1, S2, S4, S6 | accepted | `MERGE_WITHOUT_PRESENCE` | `retiredStaysUnreached` |
| `ownerWins` | On every device that folds the owner's record of a rule's status, subject or words, no write at agent or model authority to the same incarnation changes what that device folds for that field, in any delivery order; the owner's restore, a status held at agent authority, stands against every retirement made before it. | S2, S4 | accepted | `PASS_AT_HUMAN` | `ownerWinsUnreached` |
| `mergeOnce` | On the device that writes a merge, interrupted and retried there, no two copies name the same `merged_from` record; while it folds no merge of the same pair by another device, each evidence record it folded for the dropped rule counts exactly once on the kept rule from the point it wrote the retirement. | S1, S2, S4 | accepted | `COPY_WITHOUT_CHECK` | `mergeOnceUnreached` |
| `chainTip` | A chain walk reports a resolved live tip only for a rule the walking device folds unsuperseded; a dangling successor gives `resolvedAll` false, and a cycle or an exhausted depth gives `cycle` true. | S4, S5 | accepted | `UNKNOWN_TIP` | `chainTipUnreached` |
| `stateOnly` | A state record carries no words, never makes a rule exist or brings back one a removal ended, and loses to the record it comes from wherever both are read. | S2, S4 | accepted | `STATE_AFTER_SOURCE` | `stateOnlyUnreached` |
| `strikeGate` | An agent's rule about the person whose words the owner did not write is refused exactly when its strike identity holds at least the limit of strikes stamped from 30 days before to one day after the write, both ends included, and the write carries no sentence of the owner. | S2, S3, S4 | accepted | `NO_STRIKE_WINDOW` | `strikeGateUnreached` |
| `stateAsOne` | The state of a rule is read as one thing: the owner's rejection decides the status until the owner's return, and from it on only the records written since; a retired rule reads with the reason of the record that retired it; a rule on trial has the deadline of its own trial, never the one of an earlier life, whatever authority holds that one, and the deadline the owner sets during the trial stays when a device that has not read it writes the trial again. | S2 | accepted | `EACH_FIELD_ALONE` | `stateAsOneUnreached` |
| `restoreMatches` | A restore brings a rule back only while the retirement that was previewed holds, and never one the owner retired. | S6 | accepted | `ANY_HASH` | `restoreMatchesUnreached` |

The accepted limits have their own witnesses: `mergeOnce-limitA` for
concurrent merges of one pair on two devices, `mergeOnce-limitB` for late
evidence on the dropped rule, `retiredStays-limitC` for a merge by a device
that had not folded an automatic retirement, and `mergeOnce-limitD` for a merge
whose retirement loses to the owner's status. The create over a rule the pass
retired has the witness `retiredStays-create`.

## Pairs worked by hand

1. `retireKeeps`. Left: a module retirement is delivered for a rule with words
   W and one evidence record. Right: an environment **forget** of the same rule
   is delivered. S2 and S4 keep every field on a retirement and remove every
   field on a removal. Left: the rule is retired and still reads words W and
   evidence one. Right: the rule is gone.
2. `retiredStays`. Left: a merge record written by a device that had **not**
   folded the automatic retirement is delivered, so the rule (retired at agent
   authority) comes back confirmed; a create of its slug after that retirement
   starts a new life with no old field. Right: a merge written by a device
   that **did** fold the retirement is refused with `keep-not-found`, and a
   create over the owner's rejection stays retired with the owner's status
   record winning.
3. `ownerWins`. Left: the owner's rejection and the pass's stale retirement of
   the same rule stamped later are delivered in that order. Right: the same
   records are delivered in the **reverse** order. S2 resolves each field by
   authority, then clock. Both sides fold status retired with reason
   `user-rejected`, and the owner's record wins `status`; the same check holds
   for the owner's words against a later agent write and the owner's subject
   against a later agent classification.
4. `mergeOnce`. Left: one shared and one private evidence record are merged
   once, so the kept rule counts two and each `merged_from` identity appears
   once. Right: the merge is interrupted between the shared and the private
   copy and retried on the same device; the retry fills the missing copy, the
   kept rule still counts two, and each `merged_from` appears once. The
   machine keeps the other device's merge of the same pair enabled, so the
   exclusion of the second copy lies in the sentence and not in the actions.
5. `chainTip`. Left: rule A is superseded by B and B's record is delivered, or
   A is superseded by B and B by A, or A is superseded by B and walked with
   depth one; the walk gives `(B, 1, false, true)` for the live successor and
   `(B, 1, true, true)` for the cycle and the exhausted depth. Right: the same
   supersede record of A by B is delivered **without** B's record; the walk
   gives `(B, 1, false, false)`.
6. `stateOnly`. Left: on a device holding the removal and a state record of the
   rule, with **no** later content record, the rule is absent. Right: the same
   inputs **with** a later content record, the rule is present. When the
   source content record and its state record are both read, the source record
   wins `status`; the two sides are told apart by the winning record identity,
   not by its value.
7. `strikeGate`. Left: with limit two, two strikes stamped 30 days before the
   write and a feedback write carrying no owner sentence are delivered. Right:
   the same two strikes stamped **31** days before. S3 and S4 count strikes
   from 30 days before to one day after the write. Left: the write is refused
   with `person_rule_gated` and the gate's remedy, and no strike is added.
   Right: the write is accepted.
8. `stateAsOne`. Left: a rule the owner rejected and brought back is put on
   trial by an agent with the deadline D1; the owner's return holds the older
   deadline D0 at the owner's authority. Right: the same records, and then the
   owner's deadline D2 stamped **after** the trial. S2 gives a trial the
   deadline of the record that made the rule unconfirmed unless the register
   was won since the trial began. Left: the rule reads D1 from the trial's
   record. Right: it reads D2 from the owner's record.
9. `restoreMatches`. Left: a rule the pass retired while its device had not read
   a use of it is previewed, the hash of the preview is given back and the rule
   is written. Right: the same preview, and then the owner rejects the rule
   **before** the hash is given back. S6 computes the plan again and refuses
   another hash. Left: the rule is confirmed. Right: the answer is a refusal and
   the rule stays retired by the owner.

## Additional cases

1. `retiredStays`: the owner's later write revives the rule; a create over the
   rule the pass retired returns a new life with new words and principle and
   no field of the old life; a create over the owner's rejected rule stays
   retired and the owner's status record wins; a merge delivered after the
   owner's rejection loses to the owner's authority.
2. `ownerWins`: the owner's words and subject are each checked against a later
   agent write in both delivery orders; without the owner's reject the pass's
   stale retirement stands with reason `stale-no-evidence`.
3. `mergeOnce`: an interrupted merge retried with the other device's merge
   delivered between the attempts copies no record twice on the writer; late
   evidence appended to the dropped rule stays there and is absent from the
   kept rule.
4. `strikeGate`: the strike stamped exactly one day after the write counts, the
   strike stamped one and a half days after does not; half a day after counts;
   29 days before counts; a valid owner sentence accepts at the limit; a
   fabricated quote gives the remedy followed by the owner's quote; an agent's
   classification about the person is refused with the remedy alone, one about
   a project is never gated, and one of a rule whose subject the owner
   classified answers `owner-holds`; a classification equal to
   the one the device folds is `unchanged`; the owner's write and existing
   classification are never refused or counted; a feedback write whose
   supplied agent name differs from its strike identity is counted against the
   identity; the other agent's strikes are not counted.
5. `stateAsOne`: the owner's return after the owner's rejection is confirmed, in
   both delivery orders of the two; a pass that retires the rule after it leaves
   a whole retirement with the reason `expired-unconfirmed`, although the return
   holds the reason register as cleared, and the rejection delivered after both
   changes nothing. A refresh by a machine that has not read the owner's
   deadline does not replace it. The owner's restore of a trial that ran out is
   written after every other record and decides the status.
6. `retiredStays` and `ownerWins`: the owner's restore ends the retirement of the
   pass, is refused over the owner's rejection and holds when an earlier
   rejection arrives after it; the words the owner wrote stay the owner's.
7. `restoreMatches`: the pass of another machine retires the rule again, or a use
   calls it obsolete, between the preview and the hash, and the hash is refused;
   the owner rejects the rule, or it is retired again, between the accepted hash
   and the write, and the write leaves the rule alone; a write that stopped after
   its first record leaves the rule retired and the same hash finishes it; a rule
   without a use the retirement did not know is not listed until such a use
   arrives, and one the owner rejected is never listed.
