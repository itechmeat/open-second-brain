// One row of the store migration model (`invariants.md`, `decisions.md`).
// `oneRunnerPerVaultRow` declares the durable facts, the mechanism and the two
// predicates; `oneRunnerPerVaultMachine` is the same bounded machine for every row.

module oneRunnerPerVaultRow {
  import domain.* from "./domain"

  pure val WEAK_GATE_CHECK = "weakGateCheck"

  pure val ONE_RUNNER_PER_VAULT: Spec = {
    initial: Set("live", "dead"),
    attemptChoices: Set("rollback", "removeLegacy"),
    deliveryChoices: Set("none"),
    crashChoices: Set("dies", "reused"),
    resumeChoices: Set("none"),
  }

  type State = {
    gatePresent: bool,
    gateKind: str,
    gateStart: str,
    holderAlive: bool,
    holderStart: str,
    firstWasRunning: bool,
    secondStarted: bool,
    refused: bool,
  }

  pure def holderMayRun(s: State): bool =
    s.gatePresent and s.holderAlive and (s.gateStart == "" or s.holderStart == s.gateStart)

  pure def oneRunnerPerVaultInit(picked: str, rule: str): State =
    {
      gatePresent: true, gateKind: "migrate", gateStart: "start-1",
      holderAlive: picked == "live",
      holderStart: if (picked == "live") "start-1" else "",
      firstWasRunning: false, secondStarted: false, refused: false,
    }

  pure def oneRunnerPerVaultEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      not(s.secondStarted) and not(s.refused)
        and (choice == "rollback" or choice == "removeLegacy")
    else if (kind == "crash")
      s.gatePresent and s.holderAlive and (choice == "dies" or choice == "reused")
    else false

  pure def oneRunnerPerVaultStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "attempt") {
      val mayRun = holderMayRun(s)
      val firstRunning = s.gateKind == "migrate" and mayRun
      val liveBlock = s.gatePresent and mayRun and rule != WEAK_GATE_CHECK
      // A removal takes over only an earlier removal's gate; a stale
      // migration or rollback gate stays until that run resumes or rolls back.
      val takeoverBlock =
        s.gatePresent and choice == "removeLegacy" and s.gateKind != "removeLegacy"
      val block = liveBlock or takeoverBlock
      if (block)
        { ...s, firstWasRunning: firstRunning, secondStarted: false, refused: true }
      else
        {
          ...s, gatePresent: true, gateKind: choice, gateStart: "start-2",
          holderAlive: true, holderStart: "start-2",
          firstWasRunning: firstRunning, secondStarted: true, refused: false,
        }
    } else if (kind == "crash" and choice == "dies")
      { ...s, holderAlive: false, holderStart: "" }
    else if (kind == "crash" and choice == "reused")
      { ...s, holderAlive: true, holderStart: "other-process" }
    else s

  /** No second runner started while the first migration still held a live gate. */
  pure def oneRunnerPerVaultHolds(s: State): bool =
    not(s.secondStarted and s.firstWasRunning)

  /** A second runner was refused while the first migration's live gate stood. */
  pure def oneRunnerPerVaultReached(s: State): bool =
    s.firstWasRunning and s.refused and not(s.secondStarted) and s.gateKind == "migrate"
}

module oneRunnerPerVaultMachine {
  import domain.* from "./domain"
  import oneRunnerPerVaultRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = ONE_RUNNER_PER_VAULT.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = oneRunnerPerVaultInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = ONE_RUNNER_PER_VAULT.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      oneRunnerPerVaultEnabled(state, "attempt", c, rule),
      state' = oneRunnerPerVaultStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = ONE_RUNNER_PER_VAULT.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      oneRunnerPerVaultEnabled(state, "deliver", c, rule),
      state' = oneRunnerPerVaultStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = ONE_RUNNER_PER_VAULT.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      oneRunnerPerVaultEnabled(state, "crash", c, rule),
      state' = oneRunnerPerVaultStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = ONE_RUNNER_PER_VAULT.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      oneRunnerPerVaultEnabled(state, "resume", c, rule),
      state' = oneRunnerPerVaultStep(state, "resume", c, rule),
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

module oneRunnerPerVaultModel {
  import domain.* from "./domain"
  import oneRunnerPerVaultRow.*
  import oneRunnerPerVaultMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val oneRunnerPerVault = oneRunnerPerVaultHolds(state)
  val oneRunnerPerVaultUnreached = not(oneRunnerPerVaultReached(state))
}

module oneRunnerPerVaultControl {
  import domain.* from "./domain"
  import oneRunnerPerVaultRow.*
  import oneRunnerPerVaultMachine(rule = WEAK_GATE_CHECK, guided = false, INITIAL = "", SCHEDULE = []).*
  val oneRunnerPerVault = oneRunnerPerVaultHolds(state)
}
