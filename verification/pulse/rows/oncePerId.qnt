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

module oncePerIdRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- oncePerId: P Q, equal text

  pure val ONCE_PER_ID: Spec = spec(Set(1), Set("P", "Q"), Set("only"))

  /** The answer `r` applied `n` times, up to the four deliveries the step bound allows. */
  pure def repeated(a: Acc, r: Input, n: int, rule: str): Acc =
    [1, 2, 3, 4].foldl(a, (acc, i) => if (i <= n) answer(acc, r, rule) else acc)

  pure def oncePerIdFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val a0 = raised(X_INIT)
    // Under REPEAT_IDS every delivery of an id is applied, not one per id.
    val a1 =
      if (rule == REPEAT_IDS) repeated(a0, P1, count(d, "P"), rule)
      else if (h.contains("P")) answer(a0, P1, rule)
      else a0
    val a2 =
      if (rule == REPEAT_IDS) repeated(a1, Q2, count(d, "Q"), rule)
      else if (h.contains("Q")) answer(a1, Q2, rule)
      else a1
    boardOf(a2, now, rule)
  }

  /** Each delivered answer appears exactly once, the others not at all. */
  pure def oncePerIdHolds(s: State): bool =
    Set("P", "Q").forall(id => answerCount(xOf(s), id) == (if (hasOn(s, id)) 1 else 0))

  /** Both answers are held and one of them was delivered twice. */
  pure def oncePerIdReached(s: State): bool =
    hasOn(s, "P") and hasOn(s, "Q") and (count(held(s, 1), "P") > 1 or count(held(s, 1), "Q") > 1)
}

module oncePerIdMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import oncePerIdRow.*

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
  def board(d: List[str], now: int): Obs = oncePerIdFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = ONCE_PER_ID.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = ONCE_PER_ID.readers.mapBy(_ => ONCE_PER_ID.initial),
      clock' = ONCE_PER_ID.readers.mapBy(_ => ONCE_PER_ID.readAt),
      obs' = ONCE_PER_ID.readers.mapBy(_ => oncePerIdFold(picked, ONCE_PER_ID.initial, ONCE_PER_ID.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = ONCE_PER_ID.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = ONCE_PER_ID.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = ONCE_PER_ID.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = ONCE_PER_ID.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      ONCE_PER_ID.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, ONCE_PER_ID.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), ONCE_PER_ID.times.get(clock.get(r)))),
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
module oncePerIdModel {
  import merge.* from "../merge"
  import oncePerIdRow.*
  import oncePerIdMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val oncePerId = oncePerIdHolds(state)
  val oncePerIdUnreached = not(oncePerIdReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module oncePerIdControl {
  import merge.* from "../merge"
  import oncePerIdRow.*
  import oncePerIdMachine(rule = REPEAT_IDS, guided = false, INITIAL = "", SCHEDULE = []).*
  val oncePerId = oncePerIdHolds(state)
}
