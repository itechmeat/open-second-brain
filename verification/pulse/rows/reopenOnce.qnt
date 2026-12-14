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

module reopenOnceRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- reopenOnce: D F L K, L names F or D

  pure val REOPEN_ONCE: Spec = spec(Set(1), Set("D", "F", "L", "K"), Set("F", "D"))

  pure def reopenOnceFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val closes = Set("D", "F").filter(c => h.contains(c))
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("D")) close(a0, dAt(slot(1)), rule) else a0
    val a2 = if (h.contains("F")) close(a1, fOf(slot(2), W, NULL), rule) else a1
    val a3 = if (h.contains("L")) reopen(a2, reopenOf("L", slot(3), "First", choice), rule, closes) else a2
    val a4 = if (h.contains("K")) reopen(a3, reopenOf("K", slot(4), "Second", "D"), rule, closes) else a3
    boardOf(a4, now, rule)
  }

  /** Only the first reopen naming the winning close of the round starts the next round. */
  pure def reopenOnceHolds(s: State): bool = {
    val winner = if (hasOn(s, "D")) "D" else if (hasOn(s, "F")) "F" else NULL
    val lValid = hasOn(s, "L") and winner != NULL and s.choice == winner
    val kValid = not(lValid) and hasOn(s, "K") and winner == "D"
    xOf(s).round == (if (lValid or kValid) 2 else 1)
      and xOf(s).reopenReason == (if (lValid) "First" else if (kValid) "Second" else NULL)
  }

  /** Two competing closes are held and a reopen names the losing one. */
  pure def reopenOnceReached(s: State): bool = s.choice == "F" and hasOn(s, "D") and hasOn(s, "F") and hasOn(s, "L")
}

module reopenOnceMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import reopenOnceRow.*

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
  def board(d: List[str], now: int): Obs = reopenOnceFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = REOPEN_ONCE.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = REOPEN_ONCE.readers.mapBy(_ => REOPEN_ONCE.initial),
      clock' = REOPEN_ONCE.readers.mapBy(_ => REOPEN_ONCE.readAt),
      obs' = REOPEN_ONCE.readers.mapBy(_ => reopenOnceFold(picked, REOPEN_ONCE.initial, REOPEN_ONCE.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = REOPEN_ONCE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = REOPEN_ONCE.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = REOPEN_ONCE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = REOPEN_ONCE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      REOPEN_ONCE.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, REOPEN_ONCE.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), REOPEN_ONCE.times.get(clock.get(r)))),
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
module reopenOnceModel {
  import merge.* from "../merge"
  import reopenOnceRow.*
  import reopenOnceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val reopenOnce = reopenOnceHolds(state)
  val reopenOnceUnreached = not(reopenOnceReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module reopenOnceControl {
  import merge.* from "../merge"
  import reopenOnceRow.*
  import reopenOnceMachine(rule = ANY_REOPEN, guided = false, INITIAL = "", SCHEDULE = []).*
  val reopenOnce = reopenOnceHolds(state)
}
