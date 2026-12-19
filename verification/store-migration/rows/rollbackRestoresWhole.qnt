// One row of the store migration model (`invariants.md`, `decisions.md`).
// `rollbackRestoresWholeRow` declares the durable facts, the mechanism and the two
// predicates; `rollbackRestoresWholeMachine` is the same bounded machine for every row.

module rollbackRestoresWholeRow {
  import domain.* from "./domain"

  pure val LATE_STATE = "lateState"

  pure val ROLLBACK_RESTORES_WHOLE: Spec = {
    initial: Set("prepared"),
    attemptChoices: Set(
      "rollbackClean",
      "rollbackCrashAfterReplay",
      "rollbackCrashAfterRestore",
      "rollbackCrashBeforeState",
      "rollbackCrashDuringRestore",
    ),
    deliveryChoices: Set("none"),
    crashChoices: Set("none"),
    resumeChoices: Set("resume"),
  }

  type State = {
    switched: bool,
    lateInStore: bool,
    recordPresent: bool,
    snapshotPresent: bool,
    restoredState: bool,
    journalDone: bool,
  }

  pure def rollbackRestoresWholeInit(picked: str, rule: str): State =
    {
      switched: true, lateInStore: true, recordPresent: false,
      snapshotPresent: true, restoredState: false, journalDone: false,
    }

  pure def rollbackRestoresWholeEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      s.switched and not(s.restoredState)
        and (choice == "rollbackClean"
          or choice == "rollbackCrashAfterReplay"
          or choice == "rollbackCrashAfterRestore"
          or choice == "rollbackCrashBeforeState"
          or choice == "rollbackCrashDuringRestore")
    else if (kind == "resume")
      choice == "resume" and s.switched
    else false

  pure def rollbackRestoresWholeStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "attempt" and choice == "rollbackCrashDuringRestore") {
      // The restore deleted the legacy tree and dies before it copied the
      // snapshot back: no snapshot row, no record, no restored state file.
      {
        ...s, recordPresent: false, snapshotPresent: false,
        restoredState: false, journalDone: false, switched: true,
      }
    } else if (kind == "attempt" and choice == "rollbackCrashBeforeState") {
      // The tree is restored from the snapshot, and the run dies before it
      // records its restored state in rollback.json.
      {
        ...s, recordPresent: false, snapshotPresent: true,
        restoredState: false, journalDone: false, switched: true,
      }
    } else if (kind == "attempt" and choice == "rollbackCrashAfterRestore") {
      // Restore replaces the tree with the snapshot; the late record is not
      // replayed yet and the run dies after recording its restored state.
      {
        ...s, recordPresent: false, snapshotPresent: true,
        restoredState: true, journalDone: false, switched: true,
      }
    } else if (kind == "attempt" and choice == "rollbackCrashAfterReplay") {
      // Restore, replay the absent record into the tree and journal it; the
      // run dies before the replay finishes, keeping the recorded state.
      {
        ...s, recordPresent: s.lateInStore, snapshotPresent: true,
        restoredState: true, journalDone: s.lateInStore, switched: true,
      }
    } else if (kind == "attempt" and choice == "rollbackClean") {
      {
        ...s, recordPresent: s.lateInStore, snapshotPresent: true,
        restoredState: false, journalDone: false, switched: false,
      }
    } else if (kind == "resume") {
      // A resume keeps the tree it already restored; the weakened rule
      // ignores the recorded state, restores the old snapshot over the
      // replayed record, and then skips the journaled record. A run with
      // no recorded state restores the whole snapshot again.
      val restoreRuns = not(s.restoredState) or rule == LATE_STATE
      val snapshotAfter = if (restoreRuns) true else s.snapshotPresent
      val afterRestore = if (restoreRuns) false else s.recordPresent
      val afterReplay =
        if (s.journalDone) afterRestore
        else (if (s.lateInStore) true else afterRestore)
      {
        ...s, switched: false, recordPresent: afterReplay, snapshotPresent: snapshotAfter,
        restoredState: false, journalDone: false,
      }
    } else s

  /** An interrupted restore that resumes keeps the snapshot and every replayed record. */
  pure def rollbackRestoresWholeHolds(s: State): bool =
    (not(s.switched) implies (s.snapshotPresent and (not(s.lateInStore) or s.recordPresent)))
      and (s.journalDone implies (s.restoredState and s.recordPresent))

  /** A crashed replay left its restored state and record in place. */
  pure def rollbackRestoresWholeReached(s: State): bool =
    s.restoredState and s.journalDone and s.recordPresent and s.snapshotPresent
}

module rollbackRestoresWholeMachine {
  import domain.* from "./domain"
  import rollbackRestoresWholeRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = ROLLBACK_RESTORES_WHOLE.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = rollbackRestoresWholeInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = ROLLBACK_RESTORES_WHOLE.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      rollbackRestoresWholeEnabled(state, "attempt", c, rule),
      state' = rollbackRestoresWholeStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = ROLLBACK_RESTORES_WHOLE.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      rollbackRestoresWholeEnabled(state, "deliver", c, rule),
      state' = rollbackRestoresWholeStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = ROLLBACK_RESTORES_WHOLE.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      rollbackRestoresWholeEnabled(state, "crash", c, rule),
      state' = rollbackRestoresWholeStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = ROLLBACK_RESTORES_WHOLE.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      rollbackRestoresWholeEnabled(state, "resume", c, rule),
      state' = rollbackRestoresWholeStep(state, "resume", c, rule),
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

module rollbackRestoresWholeModel {
  import domain.* from "./domain"
  import rollbackRestoresWholeRow.*
  import rollbackRestoresWholeMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val rollbackRestoresWhole = rollbackRestoresWholeHolds(state)
  val rollbackRestoresWholeUnreached = not(rollbackRestoresWholeReached(state))
}

module rollbackRestoresWholeControl {
  import domain.* from "./domain"
  import rollbackRestoresWholeRow.*
  import rollbackRestoresWholeMachine(rule = LATE_STATE, guided = false, INITIAL = "", SCHEDULE = []).*
  val rollbackRestoresWhole = rollbackRestoresWholeHolds(state)
}
