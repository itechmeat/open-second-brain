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

module shownShapeRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- shownShape: N M

  pure val SHOWN_SHAPE: Spec = spec(Set(1), Set("N", "M"), Set("only"))

  pure def shownShapeFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("N")) edit(a0, N, rule) else a0
    val a2 = if (h.contains("M")) edit(a1, M, rule) else a1
    boardOf(a2, now, rule)
  }

  /** A notice hides waiting and meanwhile while the registers keep what merged. */
  pure def shownShapeHolds(s: State): bool = {
    val x = xOf(s)
    val meanwhile = if (hasOn(s, "M")) "Later" else if (hasOn(s, "N")) NULL else "Work"
    val notice = hasOn(s, "N")
    x.stored.meanwhile == meanwhile
      and (notice implies (x.fields.waiting == NULL and x.fields.meanwhile == NULL))
      and (not(notice) implies x.fields == x.stored)
  }

  /** A notice edit and a later meanwhile edit are both held. */
  pure def shownShapeReached(s: State): bool = hasOn(s, "N") and hasOn(s, "M")
}

module shownShapeMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import shownShapeRow.*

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
  def board(d: List[str], now: int): Obs = shownShapeFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = SHOWN_SHAPE.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = SHOWN_SHAPE.readers.mapBy(_ => SHOWN_SHAPE.initial),
      clock' = SHOWN_SHAPE.readers.mapBy(_ => SHOWN_SHAPE.readAt),
      obs' = SHOWN_SHAPE.readers.mapBy(_ => shownShapeFold(picked, SHOWN_SHAPE.initial, SHOWN_SHAPE.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = SHOWN_SHAPE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = SHOWN_SHAPE.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = SHOWN_SHAPE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = SHOWN_SHAPE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      SHOWN_SHAPE.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, SHOWN_SHAPE.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), SHOWN_SHAPE.times.get(clock.get(r)))),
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
module shownShapeModel {
  import merge.* from "../merge"
  import shownShapeRow.*
  import shownShapeMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val shownShape = shownShapeHolds(state)
  val shownShapeUnreached = not(shownShapeReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module shownShapeControl {
  import merge.* from "../merge"
  import shownShapeRow.*
  import shownShapeMachine(rule = SHOW_MEANWHILE, guided = false, INITIAL = "", SCHEDULE = []).*
  val shownShape = shownShapeHolds(state)
}
