// One row of the pulse pilot (`invariants.md`): module `<row>Row` holds the
// row's domain, its fold (the shared rules of `merge.qnt` applied in fold
// order to what a reader holds) and its two predicates, the invariant,
// stated from the input facts a reader holds, and the witness situation,
// read from the history alone. Module `<row>Machine` is the bounded state
// machine around that fold (`decisions.md`, "Model layout"). Every row file
// holds the same machine around its own fold and domain: Apalache
// cannot instantiate a module with an operator, and a fold chosen by the
// row's name would make every check flatten every row, so each row repeats
// the machine and `tests/verification/pulse/machines.test.ts` holds the
// copies identical apart from the row's name. `rule` is the merge rule the
// row's control weakens, or NO_RULE; the three schedule parameters narrow
// the choices to one named schedule for trace export and change nothing
// else (`decisions.md`, "Guided export").
//
// A step delivers one record of the alphabet to one reader (a repeat
// included), restarts a reader from its durable deliveries, or advances a
// reader's time by one boundary where the row allows it. Each reader's
// observation is the fold of exactly what it holds at the time it reads.

module archiveWinnerRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- archiveWinner: E D Z, read at T+2

  pure val ARCHIVE_WINNER: Spec = { ...spec(Set(1), Set("E", "D", "Z"), Set("only")), readAt: 2 }

  pure def archiveWinnerFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("E")) close(a0, E, rule) else a0
    val a2 = if (h.contains("D")) close(a1, dAt(slot(2)), rule) else a1
    val a3 = if (h.contains("Z")) archive(a2, Z, rule) else a2
    boardOf(a3, now, rule)
  }

  /** An archive naming a close that does not win at its place is rejected on admission. */
  pure def archiveWinnerHolds(s: State): bool =
    rejectedOn(s, "Z") == (hasOn(s, "Z") and not(hasOn(s, "E") and not(hasOn(s, "D"))))

  /** An archive of an expired close orders after its unexpired successor. */
  pure def archiveWinnerReached(s: State): bool = hasOn(s, "E") and hasOn(s, "D") and hasOn(s, "Z")
}

module archiveWinnerMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import archiveWinnerRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  /** The initial variant of the row's inputs. */
  var choice: str
  /** Each reader's durable deliveries in arrival order, repeats included. */
  var deliveries: int -> List[str]
  /** Each reader's time, as an offset in milliseconds from T. */
  var clock: int -> int
  /** Each reader's observation of the board. */
  var obs: int -> Obs
  /** The position in SCHEDULE of the next scheduled step. */
  var idx: int
  /** The action of the last step and its choices. */
  var act: str
  var reader: int
  var record: str

  /** The board a reader folds from `d` at `now` under the chosen variant. */
  def board(d: List[str], now: int): Obs = archiveWinnerFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = ARCHIVE_WINNER.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = ARCHIVE_WINNER.readers.mapBy(_ => ARCHIVE_WINNER.initial),
      clock' = ARCHIVE_WINNER.readers.mapBy(_ => ARCHIVE_WINNER.readAt),
      obs' = ARCHIVE_WINNER.readers.mapBy(_ => archiveWinnerFold(picked, ARCHIVE_WINNER.initial, ARCHIVE_WINNER.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = ARCHIVE_WINNER.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = ARCHIVE_WINNER.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      choice' = choice,
      deliveries' = deliveries.set(r, deliveries.get(r).append(x)),
      clock' = clock,
      obs' = obs.set(r, board(deliveries.get(r).append(x), clock.get(r))),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      reader' = r,
      record' = x,
    }
  }

  action restart = {
    nondet r = ARCHIVE_WINNER.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "restart",
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock,
      obs' = obs.set(r, board(deliveries.get(r), clock.get(r))),
      idx' = if (guided) idx + 1 else idx,
      act' = "restart",
      reader' = r,
      record' = NULL,
    }
  }

  action advance = {
    nondet r = ARCHIVE_WINNER.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      ARCHIVE_WINNER.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, ARCHIVE_WINNER.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), ARCHIVE_WINNER.times.get(clock.get(r)))),
      idx' = if (guided) idx + 1 else idx,
      act' = "advance",
      reader' = r,
      record' = NULL,
    }
  }

  action step = any { deliver, restart, advance }
}

// The ordinary model: no rule weakened; the invariant and the witness,
// false exactly when the row's situation is reached.
module archiveWinnerModel {
  import merge.* from "../merge"
  import archiveWinnerRow.*
  import archiveWinnerMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val archiveWinner = archiveWinnerHolds(state)
  val archiveWinnerUnreached = not(archiveWinnerReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module archiveWinnerControl {
  import merge.* from "../merge"
  import archiveWinnerRow.*
  import archiveWinnerMachine(rule = ANY_ARCHIVE_REF, guided = false, INITIAL = "", SCHEDULE = []).*
  val archiveWinner = archiveWinnerHolds(state)
}
