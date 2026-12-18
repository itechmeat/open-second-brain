// One row of the store migration model (`invariants.md`, `decisions.md`).
// `importOnceRow` declares the durable facts, the mechanism and the two
// predicates; `importOnceMachine` is the same bounded machine for every row.

module importOnceRow {
  import domain.* from "./domain"

  pure val WEAK_STORE_MARKS = "weakStoreMarks"

  pure val IMPORT_ONCE: Spec = {
    initial: Set("ready", "busy"),
    attemptChoices: Set("runCrashA", "runCrashB", "runClean", "secondRun"),
    deliveryChoices: Set("none"),
    crashChoices: Set("dies", "reused"),
    resumeChoices: Set("resume"),
  }

  type State = {
    recordsA: int,
    recordsB: int,
    journalA: int,
    journalB: int,
    phase: str,
    gatePresent: bool,
    gateAlive: bool,
    gateStart: str,
    procStart: str,
    secondRefused: bool,
  }

  pure def gatewayHeldLive(s: State): bool =
    s.gatePresent and s.gateAlive and s.gateStart != "" and s.procStart == s.gateStart

  pure def knownA(s: State, rule: str): bool =
    s.journalA > 0 or (rule != WEAK_STORE_MARKS and s.recordsA > 0)

  pure def knownB(s: State, rule: str): bool =
    s.journalB > 0 or (rule != WEAK_STORE_MARKS and s.recordsB > 0)

  pure def importOnceInit(picked: str, rule: str): State =
    if (picked == "busy")
      {
        recordsA: 0, recordsB: 0, journalA: 0, journalB: 0, phase: "in-progress",
        gatePresent: true, gateAlive: true, gateStart: "start-1", procStart: "start-1",
        secondRefused: false,
      }
    else
      {
        recordsA: 0, recordsB: 0, journalA: 0, journalB: 0, phase: "idle",
        gatePresent: false, gateAlive: false, gateStart: "", procStart: "",
        secondRefused: false,
      }

  pure def importOnceEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      if (choice == "runCrashA" or choice == "runCrashB" or choice == "runClean")
        s.phase == "idle"
      else if (choice == "secondRun")
        s.phase == "in-progress" and gatewayHeldLive(s)
      else false
    else if (kind == "crash")
      s.gatePresent and s.gateAlive and (choice == "dies" or choice == "reused")
    else if (kind == "resume")
      choice == "resume" and s.phase == "in-progress" and not(gatewayHeldLive(s))
    else false

  pure def importOnceStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "attempt" and choice == "runCrashA") {
      // Fresh run: the first item's record is written, then the run dies
      // before its journal row; the gate is released by the failed run.
      {
        ...s, recordsA: s.recordsA + 1, journalA: s.journalA,
        phase: "in-progress", gatePresent: false, gateAlive: false,
        gateStart: "", procStart: "", secondRefused: false,
      }
    } else if (kind == "attempt" and choice == "runCrashB") {
      {
        ...s, recordsA: s.recordsA + 1, journalA: s.journalA + 1,
        recordsB: s.recordsB + 1, journalB: s.journalB,
        phase: "in-progress", gatePresent: false, gateAlive: false,
        gateStart: "", procStart: "", secondRefused: false,
      }
    } else if (kind == "attempt" and choice == "runClean") {
      {
        ...s, recordsA: s.recordsA + 1, journalA: s.journalA + 1,
        recordsB: s.recordsB + 1, journalB: s.journalB + 1,
        phase: "done", gatePresent: false, gateAlive: false,
        gateStart: "", procStart: "", secondRefused: false,
      }
    } else if (kind == "attempt" and choice == "secondRun") {
      // A second runner found the live migration gate and wrote nothing.
      { ...s, secondRefused: true }
    } else if (kind == "crash" and choice == "dies")
      { ...s, gateAlive: false, procStart: "" }
    else if (kind == "crash" and choice == "reused")
      { ...s, gateAlive: true, procStart: "other-process" }
    else if (kind == "resume") {
      // The resumed run rebuilds what it knows from the journal and the
      // store's migrated marks, then imports each unknown item once.
      val aKnown = knownA(s, rule)
      val bKnown = knownB(s, rule)
      val recordsA2 = if (aKnown) s.recordsA else s.recordsA + 1
      val journalA2 = if (aKnown) s.journalA else s.journalA + 1
      val recordsB2 = if (bKnown) s.recordsB else s.recordsB + 1
      val journalB2 = if (bKnown) s.journalB else s.journalB + 1
      {
        ...s, recordsA: recordsA2, journalA: journalA2,
        recordsB: recordsB2, journalB: journalB2, phase: "done",
        gatePresent: false, gateAlive: false, gateStart: "", procStart: "",
        secondRefused: false,
      }
    } else s

  /** Every item has at most one migrated record in the store. */
  pure def importOnceHolds(s: State): bool =
    s.recordsA <= 1 and s.recordsB <= 1
      and (s.phase == "done" implies (s.recordsA == 1 and s.recordsB == 1))

  /** A crash left the first item's record without its journal row. */
  pure def importOnceReached(s: State): bool =
    s.phase == "in-progress" and s.recordsA == 1 and s.journalA == 0 and s.recordsB == 0
}

module importOnceMachine {
  import domain.* from "./domain"
  import importOnceRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = IMPORT_ONCE.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = importOnceInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = IMPORT_ONCE.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      importOnceEnabled(state, "attempt", c, rule),
      state' = importOnceStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = IMPORT_ONCE.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      importOnceEnabled(state, "deliver", c, rule),
      state' = importOnceStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = IMPORT_ONCE.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      importOnceEnabled(state, "crash", c, rule),
      state' = importOnceStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = IMPORT_ONCE.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      importOnceEnabled(state, "resume", c, rule),
      state' = importOnceStep(state, "resume", c, rule),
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

module importOnceModel {
  import domain.* from "./domain"
  import importOnceRow.*
  import importOnceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val importOnce = importOnceHolds(state)
  val importOnceUnreached = not(importOnceReached(state))
}

module importOnceControl {
  import domain.* from "./domain"
  import importOnceRow.*
  import importOnceMachine(rule = WEAK_STORE_MARKS, guided = false, INITIAL = "", SCHEDULE = []).*
  val importOnce = importOnceHolds(state)
}
