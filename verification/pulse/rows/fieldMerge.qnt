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

module fieldMergeRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- fieldMerge: U V, V omits or clears details

  pure val FIELD_MERGE: Spec = spec(Set(1), Set("U", "V"), Set("keep", "clear"))

  pure def fieldMergeFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val v = if (choice == "clear") vClearAt(slot(2)) else vAt(slot(2))
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("U")) edit(a0, U, rule) else a0
    val a2 = if (h.contains("V")) edit(a1, v, rule) else a1
    boardOf(a2, now, rule)
  }

  /** The later offer at equal authority holds each field, an explicit clear included. */
  pure def fieldMergeHolds(s: State): bool = {
    val summary = if (hasOn(s, "V")) "Blue" else if (hasOn(s, "U")) "Red" else "Base"
    val details =
      if (hasOn(s, "V") and s.choice == "clear") NULL else if (hasOn(s, "U")) "Extra" else NULL
    xOf(s).stored.summary == summary and xOf(s).stored.details == details
  }

  /** Both summary offers are held and the later one clears the details. */
  pure def fieldMergeReached(s: State): bool = s.choice == "clear" and hasOn(s, "U") and hasOn(s, "V")
}

module fieldMergeMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import fieldMergeRow.*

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
  def board(d: List[str], now: int): Obs = fieldMergeFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = FIELD_MERGE.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = FIELD_MERGE.readers.mapBy(_ => FIELD_MERGE.initial),
      clock' = FIELD_MERGE.readers.mapBy(_ => FIELD_MERGE.readAt),
      obs' = FIELD_MERGE.readers.mapBy(_ => fieldMergeFold(picked, FIELD_MERGE.initial, FIELD_MERGE.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = FIELD_MERGE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = FIELD_MERGE.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = FIELD_MERGE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = FIELD_MERGE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      FIELD_MERGE.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, FIELD_MERGE.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), FIELD_MERGE.times.get(clock.get(r)))),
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
module fieldMergeModel {
  import merge.* from "../merge"
  import fieldMergeRow.*
  import fieldMergeMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val fieldMerge = fieldMergeHolds(state)
  val fieldMergeUnreached = not(fieldMergeReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module fieldMergeControl {
  import merge.* from "../merge"
  import fieldMergeRow.*
  import fieldMergeMachine(rule = SKIP_CLEAR, guided = false, INITIAL = "", SCHEDULE = []).*
  val fieldMerge = fieldMergeHolds(state)
}
