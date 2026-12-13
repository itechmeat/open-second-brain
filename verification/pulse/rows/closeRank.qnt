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

module closeRankRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- closeRank: D F, F at authority W or H

  pure val CLOSE_RANK: Spec = spec(Set(1), Set("D", "F"), Set("W", "H"))

  pure def closeRankFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val f = fOf(slot(2), authOf(choice), NULL)
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("D")) close(a0, dAt(slot(1)), rule) else a0
    val a2 = if (h.contains("F")) close(a1, f, rule) else a1
    boardOf(a2, now, rule)
  }

  /** Without an answer between them, authority and then fold order decide between closes. */
  pure def closeRankHolds(s: State): bool = {
    val winner =
      if (hasOn(s, "D") and hasOn(s, "F")) (if (authOf(s.choice) >= H) "F" else "D")
      else if (hasOn(s, "D")) "D"
      else if (hasOn(s, "F")) "F"
      else NULL
    xOf(s).close == winner
  }

  /** An agent close orders after a human close in one round. */
  pure def closeRankReached(s: State): bool = s.choice == "W" and hasOn(s, "D") and hasOn(s, "F")
}

module closeRankMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import closeRankRow.*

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
  def board(d: List[str], now: int): Obs = closeRankFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = CLOSE_RANK.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = CLOSE_RANK.readers.mapBy(_ => CLOSE_RANK.initial),
      clock' = CLOSE_RANK.readers.mapBy(_ => CLOSE_RANK.readAt),
      obs' = CLOSE_RANK.readers.mapBy(_ => closeRankFold(picked, CLOSE_RANK.initial, CLOSE_RANK.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = CLOSE_RANK.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = CLOSE_RANK.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = CLOSE_RANK.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = CLOSE_RANK.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      CLOSE_RANK.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, CLOSE_RANK.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), CLOSE_RANK.times.get(clock.get(r)))),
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
module closeRankModel {
  import merge.* from "../merge"
  import closeRankRow.*
  import closeRankMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val closeRank = closeRankHolds(state)
  val closeRankUnreached = not(closeRankReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module closeRankControl {
  import merge.* from "../merge"
  import closeRankRow.*
  import closeRankMachine(rule = LATER_WINS, guided = false, INITIAL = "", SCHEDULE = []).*
  val closeRank = closeRankHolds(state)
}
