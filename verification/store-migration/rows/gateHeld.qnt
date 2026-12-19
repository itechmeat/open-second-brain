// One row of the store migration model (`invariants.md`, `decisions.md`).
// `gateHeldRow` declares the durable facts, the mechanism and the two
// predicates; `gateHeldMachine` is the same bounded machine for every row.

module gateHeldRow {
  import domain.* from "./domain"

  pure val SKIP_HOLDER_CHECK = "skipHolderCheck"

  pure val GATE_HELD: Spec = {
    initial: Set("live", "dead"),
    attemptChoices: Set("forceRelease"),
    deliveryChoices: Set("none"),
    crashChoices: Set("dies", "reused"),
    resumeChoices: Set("none"),
  }

  type State = {
    gatePresent: bool,
    holderPid: int,
    holderStart: str,
    procAlive: bool,
    procStart: str,
    lastAttemptRunning: bool,
    lastAttemptRefused: bool,
    lastAttemptReleased: bool,
  }

  pure def holderProvablyRuns(s: State): bool =
    s.gatePresent and s.procAlive and s.holderStart != "" and s.procStart == s.holderStart

  pure def gateHeldInit(picked: str, rule: str): State =
    if (picked == "live")
      {
        gatePresent: true, holderPid: 1, holderStart: "start-1",
        procAlive: true, procStart: "start-1",
        lastAttemptRunning: false, lastAttemptRefused: false, lastAttemptReleased: false,
      }
    else
      {
        gatePresent: true, holderPid: 1, holderStart: "",
        procAlive: false, procStart: "",
        lastAttemptRunning: false, lastAttemptRefused: false, lastAttemptReleased: false,
      }

  pure def gateHeldEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt") s.gatePresent and choice == "forceRelease"
    else if (kind == "crash") s.gatePresent and (choice == "dies" or choice == "reused")
    else false

  pure def gateHeldStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "attempt") {
      val running = holderProvablyRuns(s)
      val refuse = running and rule != SKIP_HOLDER_CHECK
      if (refuse)
        {
          ...s, lastAttemptRunning: running,
          lastAttemptRefused: true, lastAttemptReleased: false,
        }
      else
        {
          ...s, gatePresent: false, holderPid: 0, holderStart: "",
          procAlive: false, procStart: "",
          lastAttemptRunning: running, lastAttemptRefused: false,
          lastAttemptReleased: true,
        }
    } else if (kind == "crash" and choice == "dies")
      { ...s, procAlive: false, procStart: "" }
    else if (kind == "crash" and choice == "reused")
      { ...s, procAlive: true, procStart: "other-process" }
    else s

  /** Every attempt that found a provably running holder was refused and kept the gate. */
  pure def gateHeldHolds(s: State): bool =
    s.lastAttemptRunning implies
      (s.lastAttemptRefused and not(s.lastAttemptReleased) and s.gatePresent)

  /** The last attempt examined a gate whose holder provably ran and was refused. */
  pure def gateHeldReached(s: State): bool =
    s.lastAttemptRunning and s.lastAttemptRefused and s.gatePresent and not(s.lastAttemptReleased)
}

module gateHeldMachine {
  import domain.* from "./domain"
  import gateHeldRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = GATE_HELD.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = gateHeldInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = GATE_HELD.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      gateHeldEnabled(state, "attempt", c, rule),
      state' = gateHeldStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = GATE_HELD.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      gateHeldEnabled(state, "deliver", c, rule),
      state' = gateHeldStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = GATE_HELD.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      gateHeldEnabled(state, "crash", c, rule),
      state' = gateHeldStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = GATE_HELD.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      gateHeldEnabled(state, "resume", c, rule),
      state' = gateHeldStep(state, "resume", c, rule),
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

module gateHeldModel {
  import domain.* from "./domain"
  import gateHeldRow.*
  import gateHeldMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val gateHeld = gateHeldHolds(state)
  val gateHeldUnreached = not(gateHeldReached(state))
}

module gateHeldControl {
  import domain.* from "./domain"
  import gateHeldRow.*
  import gateHeldMachine(rule = SKIP_HOLDER_CHECK, guided = false, INITIAL = "", SCHEDULE = []).*
  val gateHeld = gateHeldHolds(state)
}
