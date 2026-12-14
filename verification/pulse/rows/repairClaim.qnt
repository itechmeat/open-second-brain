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

module repairClaimRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- repairClaim: X Y tied, Y claims 1, R renumbers Y to 2

  pure val REPAIR_CLAIM: Spec = { ...spec(Set(1), Set("X", "Y", "R"), Set("only")), initial: ["PRJ"] }
  pure val Y_TIED: Input = raiseOf("Y", slot(1), 1)

  pure def repairClaimFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val w1 = if (h.contains("X")) raiseX(NO_WALK, X_TIED, rule) else NO_WALK
    val w2 = if (h.contains("Y")) raiseY(w1, Y_TIED, rule) else w1
    val w3 = if (h.contains("R")) renumberY(w2, R, rule) else w2
    walkBoard(w3, Y_TIED, now)
  }

  /** A renumber to a free number settles a displaced item and leaves the holder as it is. */
  pure def repairClaimHolds(s: State): bool = {
    val collision = hasOn(s, "X") and hasOn(s, "Y")
    val repaired = collision and hasOn(s, "R")
    (hasOn(s, "X") implies (xOf(s).number == 1 and not(xOf(s).displaced) and xOf(s).was == NO_NUMBER))
      and (hasOn(s, "Y") implies (
        if (repaired) yOf(s).number == 2 and not(yOf(s).displaced) and yOf(s).was == 1
        else yOf(s).number == 1 and yOf(s).displaced == collision and yOf(s).was == NO_NUMBER
      ))
      and (hasOn(s, "R") implies rejectedOn(s, "R") == not(hasOn(s, "Y")))
  }

  /** A free renumber follows a collision. */
  pure def repairClaimReached(s: State): bool = hasOn(s, "X") and hasOn(s, "Y") and hasOn(s, "R")
}

module repairClaimMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import repairClaimRow.*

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
  def board(d: List[str], now: int): Obs = repairClaimFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = REPAIR_CLAIM.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = REPAIR_CLAIM.readers.mapBy(_ => REPAIR_CLAIM.initial),
      clock' = REPAIR_CLAIM.readers.mapBy(_ => REPAIR_CLAIM.readAt),
      obs' = REPAIR_CLAIM.readers.mapBy(_ => repairClaimFold(picked, REPAIR_CLAIM.initial, REPAIR_CLAIM.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = REPAIR_CLAIM.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = REPAIR_CLAIM.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = REPAIR_CLAIM.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = REPAIR_CLAIM.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      REPAIR_CLAIM.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, REPAIR_CLAIM.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), REPAIR_CLAIM.times.get(clock.get(r)))),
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
module repairClaimModel {
  import merge.* from "../merge"
  import repairClaimRow.*
  import repairClaimMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val repairClaim = repairClaimHolds(state)
  val repairClaimUnreached = not(repairClaimReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module repairClaimControl {
  import merge.* from "../merge"
  import repairClaimRow.*
  import repairClaimMachine(rule = IGNORE_RENUMBER, guided = false, INITIAL = "", SCHEDULE = []).*
  val repairClaim = repairClaimHolds(state)
}
