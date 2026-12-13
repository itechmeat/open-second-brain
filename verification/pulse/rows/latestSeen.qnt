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

module latestSeenRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- latestSeen: P Q G F, F names P, Q or none

  pure val LATEST_SEEN: Spec = spec(Set(1), Set("P", "Q", "G", "F"), Set("P", "Q", "null"))

  pure def latestSeenFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val f = fOf(slot(4), W, choice)
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("P")) answer(a0, P1, rule) else a0
    val a2 = if (h.contains("Q")) answer(a1, Q2, rule) else a1
    val a3 = if (h.contains("G")) close(a2, G, rule) else a2
    val a4 = if (h.contains("F")) close(a3, f, rule) else a3
    boardOf(a4, now, rule)
  }

  /** An agent close whose `sees` misses the latest answer held before it is rejected, closed round or not. */
  pure def latestSeenHolds(s: State): bool = {
    val latest = if (hasOn(s, "Q")) "Q" else if (hasOn(s, "P")) "P" else NULL
    Set("G", "F").forall(c => {
      val sees = if (c == "G") "Q" else s.choice
      rejectedOn(s, c) == (hasOn(s, c) and latest != NULL and sees != latest)
    })
  }

  /** Two answers are followed by an agent close naming only the first. */
  pure def latestSeenReached(s: State): bool =
    s.choice == "P" and hasOn(s, "P") and hasOn(s, "Q") and hasOn(s, "F")
}

module latestSeenMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import latestSeenRow.*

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
  def board(d: List[str], now: int): Obs = latestSeenFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = LATEST_SEEN.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = LATEST_SEEN.readers.mapBy(_ => LATEST_SEEN.initial),
      clock' = LATEST_SEEN.readers.mapBy(_ => LATEST_SEEN.readAt),
      obs' = LATEST_SEEN.readers.mapBy(_ => latestSeenFold(picked, LATEST_SEEN.initial, LATEST_SEEN.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = LATEST_SEEN.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = LATEST_SEEN.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = LATEST_SEEN.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = LATEST_SEEN.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      LATEST_SEEN.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, LATEST_SEEN.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), LATEST_SEEN.times.get(clock.get(r)))),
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
module latestSeenModel {
  import merge.* from "../merge"
  import latestSeenRow.*
  import latestSeenMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val latestSeen = latestSeenHolds(state)
  val latestSeenUnreached = not(latestSeenReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module latestSeenControl {
  import merge.* from "../merge"
  import latestSeenRow.*
  import latestSeenMachine(rule = ANY_SEES, guided = false, INITIAL = "", SCHEDULE = []).*
  val latestSeen = latestSeenHolds(state)
}
