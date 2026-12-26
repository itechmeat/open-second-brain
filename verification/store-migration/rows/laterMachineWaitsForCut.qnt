// One row of the store migration model (`invariants.md`, `decisions.md`).
// `laterMachineWaitsForCutRow` declares the durable facts, the mechanism and the two
// predicates; `laterMachineWaitsForCutMachine` is the same bounded machine for every row.

module laterMachineWaitsForCutRow {
  import domain.* from "./domain"

  pure val WEAK_CUT_CHECK = "weakCutCheck"

  pure val LATER_MACHINE_WAITS_FOR_CUT: Spec = {
    initial: Set("missing", "short", "unfinished"),
    attemptChoices: Set("laterMigrate"),
    deliveryChoices: Set("other", "last", "duplicate", "completion"),
    crashChoices: Set("none"),
    resumeChoices: Set("none"),
  }

  type State = {
    marks: bool,
    completion: bool,
    cutCount: int,
    cutLast: str,
    shard: Set[str],
    waiting: bool,
    laterWrote: int,
    switched: bool,
  }

  /** The first machine's completion record is here, and every record its cut names. */
  pure def cutSatisfied(s: State): bool =
    s.completion and s.shard.contains(s.cutLast) and s.shard.size() >= s.cutCount

  /** What the machine decides on: the cut once the completion is here, the import marks before. */
  pure def mayGoOn(s: State): bool =
    if (s.completion) cutSatisfied(s) else not(s.marks)

  pure def laterMachineWaitsForCutInit(picked: str, rule: str): State =
    {
      marks: picked == "unfinished", completion: picked != "unfinished",
      cutCount: if (picked == "unfinished") 0 else 2,
      cutLast: if (picked == "unfinished") "" else "last",
      shard: if (picked == "missing") Set() else Set("last"),
      waiting: false, laterWrote: 0, switched: false,
    }

  pure def laterMachineWaitsForCutEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      choice == "laterMigrate" and not(s.switched)
    else if (kind == "deliver")
      (choice == "other" and not(s.shard.contains("other")))
      or (choice == "last" and not(s.shard.contains("last")))
      or (choice == "duplicate" and s.shard.size() > 0)
      or (choice == "completion" and not(s.completion))
    else false

  pure def laterMachineWaitsForCutStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver")
      if (choice == "duplicate") s
      else if (choice == "completion") { ...s, completion: true, cutCount: 2, cutLast: "last" }
      else { ...s, shard: s.shard.union(Set(if (choice == "last") "last" else "other")) }
    else if (kind == "attempt") {
      val write = mayGoOn(s) or rule == WEAK_CUT_CHECK
      if (write)
        {
          ...s, waiting: false,
          laterWrote: if (s.laterWrote > 0) s.laterWrote else 1,
          switched: true,
        }
      else
        { ...s, waiting: true, switched: false }
    } else s

  /** A later machine wrote only once its store copy held the whole cut. */
  pure def laterMachineWaitsForCutHolds(s: State): bool =
    s.laterWrote > 0 implies cutSatisfied(s)

  /** The cut was short or not known yet, and the later machine waited without writing. */
  pure def laterMachineWaitsForCutReached(s: State): bool =
    not(cutSatisfied(s)) and s.waiting and s.laterWrote == 0 and not(s.switched)
}

module laterMachineWaitsForCutMachine {
  import domain.* from "./domain"
  import laterMachineWaitsForCutRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = LATER_MACHINE_WAITS_FOR_CUT.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = laterMachineWaitsForCutInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = LATER_MACHINE_WAITS_FOR_CUT.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      laterMachineWaitsForCutEnabled(state, "attempt", c, rule),
      state' = laterMachineWaitsForCutStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = LATER_MACHINE_WAITS_FOR_CUT.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      laterMachineWaitsForCutEnabled(state, "deliver", c, rule),
      state' = laterMachineWaitsForCutStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = LATER_MACHINE_WAITS_FOR_CUT.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      laterMachineWaitsForCutEnabled(state, "crash", c, rule),
      state' = laterMachineWaitsForCutStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = LATER_MACHINE_WAITS_FOR_CUT.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      laterMachineWaitsForCutEnabled(state, "resume", c, rule),
      state' = laterMachineWaitsForCutStep(state, "resume", c, rule),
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

module laterMachineWaitsForCutModel {
  import domain.* from "./domain"
  import laterMachineWaitsForCutRow.*
  import laterMachineWaitsForCutMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val laterMachineWaitsForCut = laterMachineWaitsForCutHolds(state)
  val laterMachineWaitsForCutUnreached = not(laterMachineWaitsForCutReached(state))
}

module laterMachineWaitsForCutControl {
  import domain.* from "./domain"
  import laterMachineWaitsForCutRow.*
  import laterMachineWaitsForCutMachine(rule = WEAK_CUT_CHECK, guided = false, INITIAL = "", SCHEDULE = []).*
  val laterMachineWaitsForCut = laterMachineWaitsForCutHolds(state)
}
