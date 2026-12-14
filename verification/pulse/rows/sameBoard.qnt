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

module sameBoardRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- sameBoard: U V tied, V omits details; two readers

  pure val SAME_BOARD: Spec = { ...spec(Set(1, 2), Set("U", "V"), Set("tied")) }
  pure val V_TIED: Input = vAt(slot(1))

  pure def sameBoardFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val a0 = raised(X_INIT)
    // Under ARRIVAL_ORDER a reader that got V first applies V before U.
    val vFirst = rule == ARRIVAL_ORDER and h.contains("U") and h.contains("V") and firstAt(d, "V") < firstAt(d, "U")
    val first = if (vFirst) V_TIED else U
    val second = if (vFirst) U else V_TIED
    val a1 = if (h.contains(first.name)) edit(a0, first, rule) else a0
    val a2 = if (h.contains(second.name)) edit(a1, second, rule) else a1
    boardOf(a2, now, rule)
  }

  /** Readers holding the same records at the same time see the same board. */
  pure def sameBoardHolds(s: State): bool = {
    val same = Set("U", "V").forall(r => has(held(s, 1), r) == has(held(s, 2), r))
    (same and s.clock.get(1) == s.clock.get(2)) implies s.obs.get(1) == s.obs.get(2)
  }

  /** Both readers hold both edits, delivered in opposite orders. */
  pure def sameBoardReached(s: State): bool = {
    val a = held(s, 1)
    val b = held(s, 2)
    has(a, "U") and has(a, "V") and has(b, "U") and has(b, "V")
      and (firstAt(a, "U") < firstAt(a, "V")) != (firstAt(b, "U") < firstAt(b, "V"))
  }
}

module sameBoardMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import sameBoardRow.*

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
  def board(d: List[str], now: int): Obs = sameBoardFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = SAME_BOARD.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = SAME_BOARD.readers.mapBy(_ => SAME_BOARD.initial),
      clock' = SAME_BOARD.readers.mapBy(_ => SAME_BOARD.readAt),
      obs' = SAME_BOARD.readers.mapBy(_ => sameBoardFold(picked, SAME_BOARD.initial, SAME_BOARD.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = SAME_BOARD.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = SAME_BOARD.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = SAME_BOARD.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = SAME_BOARD.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      SAME_BOARD.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, SAME_BOARD.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), SAME_BOARD.times.get(clock.get(r)))),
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
module sameBoardModel {
  import merge.* from "../merge"
  import sameBoardRow.*
  import sameBoardMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val sameBoard = sameBoardHolds(state)
  val sameBoardUnreached = not(sameBoardReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module sameBoardControl {
  import merge.* from "../merge"
  import sameBoardRow.*
  import sameBoardMachine(rule = ARRIVAL_ORDER, guided = false, INITIAL = "", SCHEDULE = []).*
  val sameBoard = sameBoardHolds(state)
}
