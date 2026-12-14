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

module roundFenceRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- roundFence: D L F, F at authority W or H

  pure val ROUND_FENCE: Spec = spec(Set(1), Set("D", "L", "F"), Set("W", "H"))

  pure def roundFenceFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("D")) close(a0, dAt(slot(1)), rule) else a0
    val a2 = if (h.contains("L")) reopen(a1, reopenOf("L", slot(2), "First", "D"), rule, Set("D")) else a1
    val a3 = if (h.contains("F")) close(a2, fOf(slot(3), authOf(choice), NULL), rule) else a2
    boardOf(a3, now, rule)
  }

  /** An agent close written for round one after a valid reopen is rejected; a human one takes round two. */
  pure def roundFenceHolds(s: State): bool = {
    val reopened = hasOn(s, "D") and hasOn(s, "L")
    rejectedOn(s, "F") == (hasOn(s, "F") and reopened and s.choice == "W")
      and ((hasOn(s, "F") and reopened and s.choice == "H") implies (xOf(s).round == 2 and xOf(s).close == "F"))
  }

  /** An agent close for round one orders after a valid reopen. */
  pure def roundFenceReached(s: State): bool = s.choice == "W" and hasOn(s, "D") and hasOn(s, "L") and hasOn(s, "F")
}

module roundFenceMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import roundFenceRow.*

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
  def board(d: List[str], now: int): Obs = roundFenceFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = ROUND_FENCE.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = ROUND_FENCE.readers.mapBy(_ => ROUND_FENCE.initial),
      clock' = ROUND_FENCE.readers.mapBy(_ => ROUND_FENCE.readAt),
      obs' = ROUND_FENCE.readers.mapBy(_ => roundFenceFold(picked, ROUND_FENCE.initial, ROUND_FENCE.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = ROUND_FENCE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = ROUND_FENCE.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = ROUND_FENCE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = ROUND_FENCE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      ROUND_FENCE.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, ROUND_FENCE.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), ROUND_FENCE.times.get(clock.get(r)))),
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
module roundFenceModel {
  import merge.* from "../merge"
  import roundFenceRow.*
  import roundFenceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val roundFence = roundFenceHolds(state)
  val roundFenceUnreached = not(roundFenceReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module roundFenceControl {
  import merge.* from "../merge"
  import roundFenceRow.*
  import roundFenceMachine(rule = OLD_ROUND, guided = false, INITIAL = "", SCHEDULE = []).*
  val roundFence = roundFenceHolds(state)
}
