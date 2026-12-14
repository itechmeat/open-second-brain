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

module firstClaimRow {
  import merge.* from "../merge"
  import records.* from "../records"
  // ---- firstClaim: X Y tied, Y claims 1 or 2

  pure val FIRST_CLAIM: Spec = { ...spec(Set(1), Set("X", "Y"), Set("1", "2")), initial: ["PRJ"] }
  pure def yClaim(choice: str): int = if (choice == "2") 2 else 1

  pure def firstClaimFold(choice: str, d: List[str], now: int, rule: str): Obs = {
    val h = heldOf(d)
    val y = raiseOf("Y", slot(1), yClaim(choice))
    val w1 = if (h.contains("X")) raiseX(NO_WALK, X_TIED, rule) else NO_WALK
    val w2 = if (h.contains("Y")) raiseY(w1, y, rule) else w1
    walkBoard(w2, y, now)
  }

  /** The first claim keeps its number and a later raise of it is shown displaced. */
  pure def firstClaimHolds(s: State): bool =
    (hasOn(s, "X") implies (xOf(s).number == 1 and not(xOf(s).displaced)))
      and (hasOn(s, "Y") implies (
        yOf(s).number == yClaim(s.choice) and yOf(s).displaced == (hasOn(s, "X") and yClaim(s.choice) == 1)
      ))

  /** Two devices claim the same number at equal clocks. */
  pure def firstClaimReached(s: State): bool = s.choice == "1" and hasOn(s, "X") and hasOn(s, "Y")
}

module firstClaimMachine {
  import merge.* from "../merge"
  import records.* from "../records"
  import firstClaimRow.*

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
  def board(d: List[str], now: int): Obs = firstClaimFold(choice, d, now, rule)

  val state: State = { choice: choice, deliveries: deliveries, clock: clock, obs: obs }

  action init = {
    nondet picked = FIRST_CLAIM.variants.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      choice' = picked,
      deliveries' = FIRST_CLAIM.readers.mapBy(_ => FIRST_CLAIM.initial),
      clock' = FIRST_CLAIM.readers.mapBy(_ => FIRST_CLAIM.readAt),
      obs' = FIRST_CLAIM.readers.mapBy(_ => firstClaimFold(picked, FIRST_CLAIM.initial, FIRST_CLAIM.readAt, rule)),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action deliver = {
    nondet r = FIRST_CLAIM.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = FIRST_CLAIM.alphabet.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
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
    nondet r = FIRST_CLAIM.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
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
    nondet r = FIRST_CLAIM.readers.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      FIRST_CLAIM.times.keys().contains(clock.get(r)),
      choice' = choice,
      deliveries' = deliveries,
      clock' = clock.set(r, FIRST_CLAIM.times.get(clock.get(r))),
      obs' = obs.set(r, board(deliveries.get(r), FIRST_CLAIM.times.get(clock.get(r)))),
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
module firstClaimModel {
  import merge.* from "../merge"
  import firstClaimRow.*
  import firstClaimMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val firstClaim = firstClaimHolds(state)
  val firstClaimUnreached = not(firstClaimReached(state))
}

// The negative control: the same machine, fold, domain and invariant with
// only the row's one rule weakened.
module firstClaimControl {
  import merge.* from "../merge"
  import firstClaimRow.*
  import firstClaimMachine(rule = GRANT_ALL, guided = false, INITIAL = "", SCHEDULE = []).*
  val firstClaim = firstClaimHolds(state)
}
