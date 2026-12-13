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

module retentionDueRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- retentionDue: E Z, time T-1, T, T+2

  pure val RETENTION_DUE: Spec = { ...spec(Set(1), Set("E", "Z"), Set("only")), times: Map(-1 -> 0, 0 -> 2) }

  pure def retentionDueFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val a0 = raised(X_INIT)
    val a1 = if (h.contains("E")) close(a0, E, rule) else a0
    val a2 = if (h.contains("Z")) archive(a1, Z, rule) else a1
    boardOf(a2, now, rule)
  }

  /** A date alone archives a closed item at the end of its day, and an archive stays due until recorded. */
  pure def retentionDueHolds(s: State): bool = {
    val ended = hasOn(s, "E") and s.clock.get(1) >= JAN1_END
    val recorded = hasOn(s, "E") and hasOn(s, "Z")
    val due = s.obs.get(1).due
    xOf(s).archived == (ended or recorded)
      and due == (if (ended and not(recorded)) [{ item: "X", round: 1, closes: "E" }] else [])
  }

  /** The fold reaches the exact end of the day with an archive not recorded. */
  pure def retentionDueReached(s: State): bool = hasOn(s, "E") and not(hasOn(s, "Z")) and s.clock.get(1) == JAN1_END
}

module retentionDueMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import retentionDueRow.*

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
  def board(d: List[str], now: int): Obs = retentionDueFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = RETENTION_DUE.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = RETENTION_DUE.readers.mapBy(_ => RETENTION_DUE.initial),
      clock' = RETENTION_DUE.readers.mapBy(_ => RETENTION_DUE.readAt),
      obs' = RETENTION_DUE.readers.mapBy(_ => retentionDueFold(picked, RETENTION_DUE.initial, RETENTION_DUE.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = RETENTION_DUE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = RETENTION_DUE.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = RETENTION_DUE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = RETENTION_DUE.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      RETENTION_DUE.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, RETENTION_DUE.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), RETENTION_DUE.times.get(clock.get(r)))),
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
module retentionDueModel {
  import merge.* from "../merge"
  import retentionDueRow.*
  import retentionDueMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val retentionDue = retentionDueHolds(state)
  val retentionDueUnreached = not(retentionDueReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module retentionDueControl {
  import merge.* from "../merge"
  import retentionDueRow.*
  import retentionDueMachine(rule = STRICT_TIME, guided = false, INITIAL = "", SCHEDULE = []).*
  val retentionDue = retentionDueHolds(state)
}
