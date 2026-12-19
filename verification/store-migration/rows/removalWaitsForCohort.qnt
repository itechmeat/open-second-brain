// One row of the store migration model (`invariants.md`, `decisions.md`).
// `removalWaitsForCohortRow` declares the durable facts, the mechanism and the two
// predicates; `removalWaitsForCohortMachine` is the same bounded machine for every row.

module removalWaitsForCohortRow {
  import domain.* from "./domain"

  pure val WEAK_COHORT_CHECK = "weakCohortCheck"

  pure val REMOVAL_WAITS_FOR_COHORT: Spec = {
    initial: Set("none", "one", "two"),
    attemptChoices: Set("remove", "removeForced"),
    deliveryChoices: Set("switchOne", "retireOne", "lateOne", "recordsInFlight", "recordsArrive"),
    crashChoices: Set("none"),
    resumeChoices: Set("none"),
  }

  pure val DEVICE_ORDER = ["dev-a", "dev-b", "dev-c", "dev-d"]

  type State = {
    cohort: Set[str],
    switched: Set[str],
    retired: Set[str],
    inFlight: Set[str],
    forced: bool,
    removed: bool,
    refused: bool,
    attemptPending: bool,
  }

  pure def pendingDevices(s: State): Set[str] =
    s.cohort.filter(d => not(s.switched.contains(d)) and not(s.retired.contains(d)))

  /** The `cohortRecordsInFlight` fact: devices whose migration records have not arrived. */
  pure def cohortRecordsInFlight(s: State): Set[str] = s.inFlight

  pure def firstIn(order: List[str], candidates: Set[str]): str =
    order.foldl("", (acc, d) => if (acc == "" and candidates.contains(d)) d else acc)

  pure def retiredOf(picked: str): Set[str] =
    if (picked == "none") Set("dev-b", "dev-c")
    else if (picked == "one") Set("dev-b")
    else Set()

  pure def removalWaitsForCohortInit(picked: str, rule: str): State =
    {
      cohort: Set("dev-a", "dev-b", "dev-c"),
      switched: Set("dev-a"),
      retired: retiredOf(picked),
      inFlight: Set(),
      forced: false, removed: false, refused: false, attemptPending: false,
    }

  pure def removalWaitsForCohortEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      not(s.removed) and (choice == "remove" or choice == "removeForced")
    else if (kind == "deliver")
      if (not(s.removed)) {
        if (choice == "switchOne" or choice == "retireOne") pendingDevices(s).size() > 0
        else if (choice == "lateOne") not(s.cohort.contains("dev-d"))
        else if (choice == "recordsInFlight")
          s.switched.filter(d => not(s.inFlight.contains(d))).size() > 0
        else if (choice == "recordsArrive") s.inFlight.size() > 0
        else false
      } else false
    else false

  pure def removalWaitsForCohortStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver") {
      val pending = pendingDevices(s)
      if (choice == "switchOne") {
        val device = firstIn(DEVICE_ORDER, pending)
        { ...s, switched: s.switched.union(Set(device)) }
      } else if (choice == "retireOne") {
        val device = firstIn(DEVICE_ORDER, pending)
        { ...s, retired: s.retired.union(Set(device)) }
      } else if (choice == "lateOne")
        { ...s, cohort: s.cohort.union(Set("dev-d")) }
      else if (choice == "recordsInFlight") {
        val device = firstIn(
          DEVICE_ORDER,
          s.switched.filter(d => not(s.inFlight.contains(d))),
        )
        { ...s, inFlight: s.inFlight.union(Set(device)) }
      } else {
        val device = firstIn(DEVICE_ORDER, s.inFlight)
        { ...s, inFlight: s.inFlight.exclude(Set(device)) }
      }
    } else if (kind == "attempt") {
      val forced2 = s.forced or choice == "removeForced"
      val pending = pendingDevices(s).size() > 0
      val pendingBlock = pending and not(forced2) and rule != WEAK_COHORT_CHECK
      val inFlightBlock = cohortRecordsInFlight(s).size() > 0 and not(forced2)
      if (pendingBlock or inFlightBlock)
        { ...s, forced: forced2, removed: false, refused: true, attemptPending: pending }
      else
        { ...s, forced: forced2, removed: true, refused: false, attemptPending: pending }
    } else s

  /** An unforced removal ran only with no cohort device pending and no records in flight. */
  pure def removalWaitsForCohortHolds(s: State): bool =
    (s.removed and not(s.forced)) implies
      (pendingDevices(s).size() == 0 and cohortRecordsInFlight(s).size() == 0)

  /** A removal attempt was refused with a device still pending and no force. */
  pure def removalWaitsForCohortReached(s: State): bool =
    s.attemptPending and not(s.forced) and s.refused and not(s.removed)
}

module removalWaitsForCohortMachine {
  import domain.* from "./domain"
  import removalWaitsForCohortRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = REMOVAL_WAITS_FOR_COHORT.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = removalWaitsForCohortInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = REMOVAL_WAITS_FOR_COHORT.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      removalWaitsForCohortEnabled(state, "attempt", c, rule),
      state' = removalWaitsForCohortStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = REMOVAL_WAITS_FOR_COHORT.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      removalWaitsForCohortEnabled(state, "deliver", c, rule),
      state' = removalWaitsForCohortStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = REMOVAL_WAITS_FOR_COHORT.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      removalWaitsForCohortEnabled(state, "crash", c, rule),
      state' = removalWaitsForCohortStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = REMOVAL_WAITS_FOR_COHORT.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      removalWaitsForCohortEnabled(state, "resume", c, rule),
      state' = removalWaitsForCohortStep(state, "resume", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "resume",
      choice' = c,
    }
  }

  action idle = {
    all {
      not(guided) or (SCHEDULE.indices().contains(idx) and SCHEDULE[idx].act == "idle"),
      state' = state,
      idx' = if (guided) idx + 1 else idx,
      act' = "idle",
      choice' = "idle",
    }
  }

  action step = any { attempt, deliver, crash, resume, idle }
}

module removalWaitsForCohortModel {
  import domain.* from "./domain"
  import removalWaitsForCohortRow.*
  import removalWaitsForCohortMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val removalWaitsForCohort = removalWaitsForCohortHolds(state)
  val removalWaitsForCohortUnreached = not(removalWaitsForCohortReached(state))
}

module removalWaitsForCohortControl {
  import domain.* from "./domain"
  import removalWaitsForCohortRow.*
  import removalWaitsForCohortMachine(rule = WEAK_COHORT_CHECK, guided = false, INITIAL = "", SCHEDULE = []).*
  val removalWaitsForCohort = removalWaitsForCohortHolds(state)
}
