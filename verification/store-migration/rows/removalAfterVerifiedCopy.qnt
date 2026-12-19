// One row of the store migration model (`invariants.md`, `decisions.md`).
// `removalAfterVerifiedCopyRow` declares the durable facts, the mechanism and the two
// predicates; `removalAfterVerifiedCopyMachine` is the same bounded machine for every row.

module removalAfterVerifiedCopyRow {
  import domain.* from "./domain"

  pure val IGNORE_GAP = "ignoreGap"

  pure val REMOVAL_AFTER_VERIFIED_COPY: Spec = {
    initial: Set("two"),
    attemptChoices: Set("importRecords", "verifyImport", "remove"),
    deliveryChoices: Set("loseShard"),
    crashChoices: Set("none"),
    resumeChoices: Set("none"),
  }

  type State = {
    legacyItems: int,
    journaled: int,
    stored: int,
    migrated: bool,
    switched: bool,
    refused: bool,
    removeTried: bool,
    removed: bool,
  }

  pure def gapPresent(s: State): bool =
    s.journaled < s.legacyItems or s.stored < s.legacyItems

  pure def removalAfterVerifiedCopyInit(picked: str, rule: str): State =
    {
      legacyItems: 2, journaled: 0, stored: 0, migrated: false,
      switched: false, refused: false, removeTried: false, removed: false,
    }

  pure def removalAfterVerifiedCopyEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      if (choice == "importRecords") not(s.migrated) and not(s.removed)
      else if (choice == "verifyImport") s.migrated and not(s.switched) and not(s.removed)
      else if (choice == "remove") s.migrated and not(s.removeTried) and not(s.removed)
      else false
    else if (kind == "deliver")
      choice == "loseShard" and s.migrated and not(s.switched) and not(s.removed) and s.stored > 0
    else false

  pure def removalAfterVerifiedCopyStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver")
      // The event shards vanish after the import and before verification
      // reads the written records back.
      { ...s, stored: 0 }
    else if (kind == "attempt" and choice == "importRecords") {
      // The import writes every item's journal row and store record.
      {
        ...s, journaled: s.legacyItems, stored: s.legacyItems, migrated: true,
        switched: false, refused: false,
      }
    } else if (kind == "attempt" and choice == "verifyImport") {
      // Verification reads the journal and the store back: a gap keeps the
      // machine unswitched and refuses it.
      val gap = gapPresent(s)
      val block = gap and rule != IGNORE_GAP
      if (block)
        { ...s, switched: false, refused: true }
      else
        { ...s, switched: true, refused: false }
    } else if (kind == "attempt" and choice == "remove") {
      if (s.switched)
        { ...s, removeTried: true, removed: true, refused: false }
      else
        { ...s, removeTried: true, removed: false, refused: true }
    } else s

  /** A gap in the verified copy blocks both the switch and the removal. */
  pure def removalAfterVerifiedCopyHolds(s: State): bool =
    (s.switched implies not(gapPresent(s))) and (s.removed implies not(gapPresent(s)))

  /** A verification gap left the machine unswitched and refused an attempted removal. */
  pure def removalAfterVerifiedCopyReached(s: State): bool =
    gapPresent(s) and s.migrated and s.refused and not(s.switched) and not(s.removed)
      and s.removeTried
}

module removalAfterVerifiedCopyMachine {
  import domain.* from "./domain"
  import removalAfterVerifiedCopyRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = REMOVAL_AFTER_VERIFIED_COPY.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = removalAfterVerifiedCopyInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = REMOVAL_AFTER_VERIFIED_COPY.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      removalAfterVerifiedCopyEnabled(state, "attempt", c, rule),
      state' = removalAfterVerifiedCopyStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = REMOVAL_AFTER_VERIFIED_COPY.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      removalAfterVerifiedCopyEnabled(state, "deliver", c, rule),
      state' = removalAfterVerifiedCopyStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = REMOVAL_AFTER_VERIFIED_COPY.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      removalAfterVerifiedCopyEnabled(state, "crash", c, rule),
      state' = removalAfterVerifiedCopyStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = REMOVAL_AFTER_VERIFIED_COPY.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      removalAfterVerifiedCopyEnabled(state, "resume", c, rule),
      state' = removalAfterVerifiedCopyStep(state, "resume", c, rule),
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

module removalAfterVerifiedCopyModel {
  import domain.* from "./domain"
  import removalAfterVerifiedCopyRow.*
  import removalAfterVerifiedCopyMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val removalAfterVerifiedCopy = removalAfterVerifiedCopyHolds(state)
  val removalAfterVerifiedCopyUnreached = not(removalAfterVerifiedCopyReached(state))
}

module removalAfterVerifiedCopyControl {
  import domain.* from "./domain"
  import removalAfterVerifiedCopyRow.*
  import removalAfterVerifiedCopyMachine(rule = IGNORE_GAP, guided = false, INITIAL = "", SCHEDULE = []).*
  val removalAfterVerifiedCopy = removalAfterVerifiedCopyHolds(state)
}
