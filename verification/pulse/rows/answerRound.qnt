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

module answerRoundRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- answerRound: D L Q

  pure val ANSWER_ROUND: Spec = spec(Set(1), Set("D", "L", "Q"), Set("only"))

  pure def answerRoundFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("D")) close(a0, dAt(slot(1)), rule) else a0
    val a2 = if (h.contains("L")) reopen(a1, reopenOf("L", slot(2), "First", "D"), rule, Set("D")) else a1
    val a3 = if (h.contains("Q")) answer(a2, answerOf("Q", slot(3)), rule) else a2
    boardOf(a3, now, rule)
  }

  /** An answer belongs to the round at its place, and an earlier winning note keeps its round. */
  pure def answerRoundHolds(s: State): bool = {
    val round = if (hasOn(s, "D") and hasOn(s, "L")) 2 else 1
    (hasOn(s, "Q") implies roundOfAnswer(xOf(s), "Q") == round)
      and (hasOn(s, "D") implies roundOfAnswer(xOf(s), "D") == 1)
  }

  /** An answer follows a reopen of a close with a note. */
  pure def answerRoundReached(s: State): bool = hasOn(s, "D") and hasOn(s, "L") and hasOn(s, "Q")
}

module answerRoundMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import answerRoundRow.*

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
  def board(d: List[str], now: int): Obs = answerRoundFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = ANSWER_ROUND.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = ANSWER_ROUND.readers.mapBy(_ => ANSWER_ROUND.initial),
      clock' = ANSWER_ROUND.readers.mapBy(_ => ANSWER_ROUND.readAt),
      obs' = ANSWER_ROUND.readers.mapBy(_ => answerRoundFold(picked, ANSWER_ROUND.initial, ANSWER_ROUND.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = ANSWER_ROUND.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = ANSWER_ROUND.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = ANSWER_ROUND.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = ANSWER_ROUND.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      ANSWER_ROUND.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, ANSWER_ROUND.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), ANSWER_ROUND.times.get(clock.get(r)))),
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
module answerRoundModel {
  import merge.* from "../merge"
  import answerRoundRow.*
  import answerRoundMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val answerRound = answerRoundHolds(state)
  val answerRoundUnreached = not(answerRoundReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module answerRoundControl {
  import merge.* from "../merge"
  import answerRoundRow.*
  import answerRoundMachine(rule = FIRST_ROUND, guided = false, INITIAL = "", SCHEDULE = []).*
  val answerRound = answerRoundHolds(state)
}
