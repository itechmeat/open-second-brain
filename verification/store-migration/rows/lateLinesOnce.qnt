// One row of the store migration model (`invariants.md`, `decisions.md`).
// `lateLinesOnceRow` declares the durable facts, the mechanism and the two
// predicates; `lateLinesOnceMachine` is the same bounded machine for every row.

module lateLinesOnceRow {
  import domain.* from "./domain"

  pure val IGNORE_PREFIX_CHECKSUM = "ignorePrefixChecksum"

  pure val LATE_LINES_ONCE: Spec = {
    initial: Set("one"),
    attemptChoices: Set("firstImport", "lateImport"),
    deliveryChoices: Set("append", "editAppend", "edit"),
    crashChoices: Set("none"),
    resumeChoices: Set("none"),
  }

  type State = {
    line1: str,
    hasLine2: bool,
    importedV1: int,
    importedV2: int,
    imported2: int,
    hasWatermark: bool,
    knownLine1: str,
    knownLines: int,
  }

  pure def currentLines(s: State): int = if (s.hasLine2) 2 else 1

  pure def settled(s: State): bool =
    s.hasWatermark and s.knownLine1 == s.line1 and s.knownLines == currentLines(s)

  pure def lateLinesOnceInit(picked: str, rule: str): State =
    {
      line1: "v1", hasLine2: false, importedV1: 0, importedV2: 0, imported2: 0,
      hasWatermark: false, knownLine1: "", knownLines: 0,
    }

  pure def lateLinesOnceEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      (choice == "firstImport" and not(s.hasWatermark))
      or (choice == "lateImport" and s.hasWatermark)
    else if (kind == "deliver")
      choice == "append" or choice == "editAppend" or choice == "edit"
    else false

  pure def lateLinesOnceStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver")
      if (choice == "append") { ...s, hasLine2: true }
      else if (choice == "edit") { ...s, line1: "v2" }
      else { ...s, line1: "v2", hasLine2: true }
    else if (kind == "attempt" and choice == "firstImport") {
      val v1 = if (s.line1 == "v1") 1 else 0
      val v2 = if (s.line1 == "v2") 1 else 0
      val l2 = if (s.hasLine2) 1 else 0
      {
        ...s, importedV1: s.importedV1 + v1, importedV2: s.importedV2 + v2,
        imported2: s.imported2 + l2, hasWatermark: true,
        knownLine1: s.line1, knownLines: currentLines(s),
      }
    } else if (kind == "attempt" and choice == "lateImport") {
      // The prefix checksum decides whether the grown file is read from the
      // last stop or whole; an ignored checksum appends only the new lines.
      val lines = currentLines(s)
      val samePrefix = s.line1 == s.knownLine1
      val unchanged = samePrefix and lines == s.knownLines
      val grew = lines > s.knownLines
      val canAppend = grew and (samePrefix or rule == IGNORE_PREFIX_CHECKSUM)
      val start = if (unchanged) lines else if (canAppend) s.knownLines else 0
      val readLine1 = start == 0
      val readLine2 = s.hasLine2 and start <= 1
      val addV1 = if (readLine1 and s.line1 == "v1" and s.importedV1 == 0) 1 else 0
      val addV2 = if (readLine1 and s.line1 == "v2" and s.importedV2 == 0) 1 else 0
      val addL2 = if (readLine2 and s.imported2 == 0) 1 else 0
      {
        ...s, importedV1: s.importedV1 + addV1, importedV2: s.importedV2 + addV2,
        imported2: s.imported2 + addL2, hasWatermark: true,
        knownLine1: s.line1, knownLines: lines,
      }
    } else s

  /** Once settled, every current line version is imported exactly once. */
  pure def lateLinesOnceHolds(s: State): bool =
    (settled(s) implies (
      (s.line1 == "v1" implies s.importedV1 == 1)
      and (s.line1 == "v2" implies s.importedV2 == 1)
      and (s.hasLine2 implies s.imported2 == 1)
    ))
      and s.importedV1 <= 1 and s.importedV2 <= 1 and s.imported2 <= 1

  /** An edited first line and an appended line are both settled and imported once. */
  pure def lateLinesOnceReached(s: State): bool =
    settled(s) and s.line1 == "v2" and s.hasLine2
      and s.importedV1 == 1 and s.importedV2 == 1 and s.imported2 == 1
}

module lateLinesOnceMachine {
  import domain.* from "./domain"
  import lateLinesOnceRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = LATE_LINES_ONCE.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = lateLinesOnceInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = LATE_LINES_ONCE.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      lateLinesOnceEnabled(state, "attempt", c, rule),
      state' = lateLinesOnceStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = LATE_LINES_ONCE.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      lateLinesOnceEnabled(state, "deliver", c, rule),
      state' = lateLinesOnceStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = LATE_LINES_ONCE.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      lateLinesOnceEnabled(state, "crash", c, rule),
      state' = lateLinesOnceStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = LATE_LINES_ONCE.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      lateLinesOnceEnabled(state, "resume", c, rule),
      state' = lateLinesOnceStep(state, "resume", c, rule),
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

module lateLinesOnceModel {
  import domain.* from "./domain"
  import lateLinesOnceRow.*
  import lateLinesOnceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val lateLinesOnce = lateLinesOnceHolds(state)
  val lateLinesOnceUnreached = not(lateLinesOnceReached(state))
}

module lateLinesOnceControl {
  import domain.* from "./domain"
  import lateLinesOnceRow.*
  import lateLinesOnceMachine(rule = IGNORE_PREFIX_CHECKSUM, guided = false, INITIAL = "", SCHEDULE = []).*
  val lateLinesOnce = lateLinesOnceHolds(state)
}
