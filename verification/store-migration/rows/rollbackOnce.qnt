// One row of the store migration model (`invariants.md`, `decisions.md`).
// `rollbackOnceRow` declares the durable facts, the mechanism and the two
// predicates; `rollbackOnceMachine` is the same bounded machine for every row.

module rollbackOnceRow {
  import domain.* from "./domain"

  pure val ABSENT_CHECK = "absentCheck"

  pure val ROLLBACK_ONCE: Spec = {
    initial: Set("idle", "busy"),
    attemptChoices: Set("rollback"),
    deliveryChoices: Set("late", "lateAgain"),
    crashChoices: Set("dies", "reused"),
    resumeChoices: Set("none"),
  }

  type State = {
    store: Set[str],
    snapshot: Set[str],
    writesR1: int,
    writesR2: int,
    switched: bool,
    rolledBack: bool,
    gatePresent: bool,
    gateAlive: bool,
    gateStart: str,
    procStart: str,
    refused: bool,
  }

  pure def gateHeldLive(s: State): bool =
    s.gatePresent and s.gateAlive and (s.gateStart == "" or s.procStart == s.gateStart)

  pure def rollbackOnceInit(picked: str, rule: str): State =
    if (picked == "busy")
      {
        store: Set("r1"), snapshot: Set("r1"), writesR1: 0, writesR2: 0,
        switched: true, rolledBack: false,
        gatePresent: true, gateAlive: true, gateStart: "start-1", procStart: "start-1",
        refused: false,
      }
    else
      {
        store: Set("r1"), snapshot: Set("r1"), writesR1: 0, writesR2: 0,
        switched: true, rolledBack: false,
        gatePresent: false, gateAlive: false, gateStart: "", procStart: "",
        refused: false,
      }

  pure def rollbackOnceEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      choice == "rollback" and s.switched and not(s.rolledBack)
    else if (kind == "deliver")
      if (not(s.rolledBack) and s.switched) {
        if (choice == "late") not(s.store.contains("r2"))
        else if (choice == "lateAgain") s.store.contains("r2")
        else false
      } else false
    else if (kind == "crash")
      s.gatePresent and s.gateAlive and (choice == "dies" or choice == "reused")
    else false

  pure def rollbackOnceStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver")
      { ...s, store: s.store.union(Set("r2")) }
    else if (kind == "crash" and choice == "dies")
      { ...s, gateAlive: false, procStart: "" }
    else if (kind == "crash" and choice == "reused")
      { ...s, gateAlive: true, procStart: "other-process" }
    else if (kind == "attempt") {
      val blocked = s.gatePresent and gateHeldLive(s)
      if (blocked)
        { ...s, refused: true }
      else {
        // The rollback restores the snapshot tree, then writes back each
        // store record whose item the restored tree lacks; a record the tree
        // holds is skipped. The weakened check treats every record as absent.
        val r1Absent = s.store.contains("r1")
          and (rule == ABSENT_CHECK or not(s.snapshot.contains("r1")))
        val r2Absent = s.store.contains("r2")
        {
          ...s,
          writesR1: s.writesR1 + (if (r1Absent) 1 else 0),
          writesR2: s.writesR2 + (if (r2Absent) 1 else 0),
          switched: false, rolledBack: true,
          gatePresent: false, gateAlive: false, gateStart: "", procStart: "",
          refused: false,
        }
      }
    } else s

  /** A record the snapshot already holds is never written back; a late one is written once. */
  pure def rollbackOnceHolds(s: State): bool =
    s.writesR1 == 0
      and s.writesR2 <= 1
      and (s.rolledBack implies (
        (s.store.contains("r2") implies s.writesR2 == 1)
        and (not(s.store.contains("r2")) implies s.writesR2 == 0)
      ))

  /** The late record was written back once and the snapshot record not at all. */
  pure def rollbackOnceReached(s: State): bool =
    s.rolledBack and s.store.contains("r2") and s.writesR1 == 0 and s.writesR2 == 1
}

module rollbackOnceMachine {
  import domain.* from "./domain"
  import rollbackOnceRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = ROLLBACK_ONCE.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = rollbackOnceInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = ROLLBACK_ONCE.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      rollbackOnceEnabled(state, "attempt", c, rule),
      state' = rollbackOnceStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = ROLLBACK_ONCE.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      rollbackOnceEnabled(state, "deliver", c, rule),
      state' = rollbackOnceStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = ROLLBACK_ONCE.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      rollbackOnceEnabled(state, "crash", c, rule),
      state' = rollbackOnceStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = ROLLBACK_ONCE.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      rollbackOnceEnabled(state, "resume", c, rule),
      state' = rollbackOnceStep(state, "resume", c, rule),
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

module rollbackOnceModel {
  import domain.* from "./domain"
  import rollbackOnceRow.*
  import rollbackOnceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val rollbackOnce = rollbackOnceHolds(state)
  val rollbackOnceUnreached = not(rollbackOnceReached(state))
}

module rollbackOnceControl {
  import domain.* from "./domain"
  import rollbackOnceRow.*
  import rollbackOnceMachine(rule = ABSENT_CHECK, guided = false, INITIAL = "", SCHEDULE = []).*
  val rollbackOnce = rollbackOnceHolds(state)
}
