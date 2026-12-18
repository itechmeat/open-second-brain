// One row of the store migration model (`invariants.md`, `decisions.md`).
// `lateLinesBeforeRemovalRow` declares the durable facts, the mechanism and the two
// predicates; `lateLinesBeforeRemovalMachine` is the same bounded machine for every row.

module lateLinesBeforeRemovalRow {
  import domain.* from "./domain"

  pure val IGNORE_HELD_BACK = "ignoreHeldBack"

  pure val LATE_LINES_BEFORE_REMOVAL: Spec = {
    initial: Set("sharedOnly", "allPartitions"),
    attemptChoices: Set("remove", "resume"),
    deliveryChoices: Set("privatePage", "archivePage"),
    crashChoices: Set("interrupt"),
    resumeChoices: Set("none"),
  }

  type State = {
    hasPrivate: bool,
    vaultPages: int,
    archivePages: int,
    journal: bool,
    vaultIntact: bool,
    archived: bool,
    marker: bool,
    refused: bool,
  }

  pure def heldBack(s: State): bool =
    (s.vaultPages + s.archivePages) > 0 and not(s.hasPrivate)

  pure def lateLinesBeforeRemovalInit(picked: str, rule: str): State =
    {
      hasPrivate: picked == "allPartitions", vaultPages: 0, archivePages: 0,
      journal: false, vaultIntact: true, archived: false, marker: false, refused: false,
    }

  pure def lateLinesBeforeRemovalEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      if (choice == "remove") not(s.journal) and not(s.marker) and s.vaultIntact
      else if (choice == "resume") s.journal and s.archived and not(s.marker)
      else false
    else if (kind == "deliver")
      if (choice == "privatePage")
        s.vaultIntact and not(s.journal) and not(s.marker) and s.vaultPages == 0
      else if (choice == "archivePage")
        s.archivePages == 0 and s.archived and s.journal and not(s.marker)
      else false
    else if (kind == "crash")
      choice == "interrupt" and not(s.journal) and not(s.marker)
        and s.vaultIntact and not(s.archived) and s.vaultPages == 0
    else false

  pure def lateLinesBeforeRemovalStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver" and choice == "privatePage")
      { ...s, vaultPages: s.vaultPages + 1 }
    else if (kind == "deliver" and choice == "archivePage")
      { ...s, archivePages: s.archivePages + 1 }
    else if (kind == "crash" and choice == "interrupt")
      // A crash after the journal and the move reach the archive, before the
      // final import from the archive reads it back.
      {
        ...s, journal: true, archived: true, vaultIntact: false,
        vaultPages: 0, archivePages: 0, marker: false, refused: false,
      }
    else if (kind == "attempt") {
      // The import from the vault runs first; a held-back item there refuses
      // a fresh removal and puts back a resumed removal's moved roots. Once
      // the roots moved, the import from the archive checks them again and
      // puts back everything it moved.
      val transitionBlocked =
        s.vaultPages > 0 and not(s.hasPrivate) and rule != IGNORE_HELD_BACK
      if (transitionBlocked)
        {
          ...s, vaultPages: s.vaultPages + s.archivePages, archivePages: 0,
          vaultIntact: true, archived: false, journal: false, marker: false,
          refused: true,
        }
      else {
        val archivedPages = s.archivePages + s.vaultPages
        val finalBlocked =
          archivedPages > 0 and not(s.hasPrivate) and rule != IGNORE_HELD_BACK
        if (finalBlocked)
          {
            ...s, vaultPages: archivedPages, archivePages: 0,
            vaultIntact: true, archived: false, journal: false, marker: false,
            refused: true,
          }
        else
          {
            ...s, vaultPages: 0, archivePages: archivedPages,
            vaultIntact: false, archived: true, journal: false, marker: true,
            refused: false,
          }
      }
    } else s

  /** Lines held back for a missing partition keep the tree in the vault. */
  pure def lateLinesBeforeRemovalHolds(s: State): bool =
    (heldBack(s) and not(s.journal)) implies (
      s.vaultIntact and not(s.archived) and not(s.marker) and s.archivePages == 0
    )

  /** The removal refused with held-back lines and left the tree in the vault. */
  pure def lateLinesBeforeRemovalReached(s: State): bool =
    heldBack(s) and s.refused and s.vaultIntact and not(s.archived)
}

module lateLinesBeforeRemovalMachine {
  import domain.* from "./domain"
  import lateLinesBeforeRemovalRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = LATE_LINES_BEFORE_REMOVAL.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = lateLinesBeforeRemovalInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = LATE_LINES_BEFORE_REMOVAL.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      lateLinesBeforeRemovalEnabled(state, "attempt", c, rule),
      state' = lateLinesBeforeRemovalStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = LATE_LINES_BEFORE_REMOVAL.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      lateLinesBeforeRemovalEnabled(state, "deliver", c, rule),
      state' = lateLinesBeforeRemovalStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = LATE_LINES_BEFORE_REMOVAL.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      lateLinesBeforeRemovalEnabled(state, "crash", c, rule),
      state' = lateLinesBeforeRemovalStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = LATE_LINES_BEFORE_REMOVAL.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      lateLinesBeforeRemovalEnabled(state, "resume", c, rule),
      state' = lateLinesBeforeRemovalStep(state, "resume", c, rule),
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

module lateLinesBeforeRemovalModel {
  import domain.* from "./domain"
  import lateLinesBeforeRemovalRow.*
  import lateLinesBeforeRemovalMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val lateLinesBeforeRemoval = lateLinesBeforeRemovalHolds(state)
  val lateLinesBeforeRemovalUnreached = not(lateLinesBeforeRemovalReached(state))
}

module lateLinesBeforeRemovalControl {
  import domain.* from "./domain"
  import lateLinesBeforeRemovalRow.*
  import lateLinesBeforeRemovalMachine(rule = IGNORE_HELD_BACK, guided = false, INITIAL = "", SCHEDULE = []).*
  val lateLinesBeforeRemoval = lateLinesBeforeRemovalHolds(state)
}
