// One row of the store migration model (`invariants.md`, `decisions.md`).
// `nothingLeavesUnkeptRow` declares the durable facts, the mechanism and the two
// predicates; `nothingLeavesUnkeptMachine` is the same bounded machine for every row.

module nothingLeavesUnkeptRow {
  import domain.* from "./domain"

  pure val MARKER_EARLY = "markerEarly"

  pure val NOTHING_LEAVES_UNKEPT: Spec = {
    initial: Set("one", "two"),
    attemptChoices: Set("remove", "resume"),
    deliveryChoices: Set("collide", "clear"),
    crashChoices: Set("none"),
    resumeChoices: Set("none"),
  }

  type State = {
    allRoots: Set[str],
    vaultRoots: Set[str],
    archiveRoots: Set[str],
    blocked: str,
    journal: bool,
    marker: bool,
    interrupted: bool,
  }

  pure def nothingLeavesUnkeptInit(picked: str, rule: str): State = {
    val roots = if (picked == "two") Set("Brain", ".open-second-brain") else Set("Brain")
    {
      allRoots: roots, vaultRoots: roots, archiveRoots: Set(), blocked: "none",
      journal: false, marker: false, interrupted: false,
    }
  }

  pure def nothingLeavesUnkeptEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      if (choice == "remove") not(s.journal) and not(s.marker)
      else if (choice == "resume") s.journal and not(s.marker)
      else false
    else if (kind == "deliver")
      if (choice == "collide") s.blocked == "none"
      else if (choice == "clear") s.blocked != "none"
      else false
    else false

  pure def nothingLeavesUnkeptStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver")
      { ...s, blocked: if (choice == "collide") "Brain" else "none" }
    else if (kind == "attempt") {
      // A fresh removal writes its journal before the first move; the second
      // destination collision stops the move loop with a root still in the
      // vault and no marker. Resume moves what is left, then writes the marker
      // last; the weakened rule writes the marker before the moves.
      val earlyMarker = rule == MARKER_EARLY
      if (s.blocked == "Brain") {
        val openMoved =
          if (s.vaultRoots.contains(".open-second-brain")) Set(".open-second-brain") else Set()
        val vaultAfter = s.vaultRoots.filter(r => not(openMoved.contains(r)))
        val archiveAfter = s.archiveRoots.union(openMoved)
        {
          ...s, vaultRoots: vaultAfter, archiveRoots: archiveAfter,
          journal: true, marker: earlyMarker, interrupted: vaultAfter.size() > 0,
        }
      } else {
        {
          ...s, vaultRoots: Set(), archiveRoots: s.archiveRoots.union(s.vaultRoots),
          journal: false, marker: true, interrupted: false,
        }
      }
    } else s

  pure def accounted(s: State): bool =
    s.vaultRoots.union(s.archiveRoots) == s.allRoots
      and s.allRoots.filter(r => s.vaultRoots.contains(r) and s.archiveRoots.contains(r)).size() == 0

  /** Every root is in the vault or the archive once, and the marker is written only after all moved. */
  pure def nothingLeavesUnkeptHolds(s: State): bool =
    accounted(s)
      and (s.marker implies (s.vaultRoots.size() == 0 and s.archiveRoots == s.allRoots))

  /** Every root is archived once and the marker is set. */
  pure def nothingLeavesUnkeptReached(s: State): bool =
    s.marker and s.vaultRoots.size() == 0 and s.archiveRoots == s.allRoots and not(s.journal)
}

module nothingLeavesUnkeptMachine {
  import domain.* from "./domain"
  import nothingLeavesUnkeptRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = NOTHING_LEAVES_UNKEPT.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = nothingLeavesUnkeptInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = NOTHING_LEAVES_UNKEPT.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      nothingLeavesUnkeptEnabled(state, "attempt", c, rule),
      state' = nothingLeavesUnkeptStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = NOTHING_LEAVES_UNKEPT.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      nothingLeavesUnkeptEnabled(state, "deliver", c, rule),
      state' = nothingLeavesUnkeptStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = NOTHING_LEAVES_UNKEPT.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      nothingLeavesUnkeptEnabled(state, "crash", c, rule),
      state' = nothingLeavesUnkeptStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = NOTHING_LEAVES_UNKEPT.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      nothingLeavesUnkeptEnabled(state, "resume", c, rule),
      state' = nothingLeavesUnkeptStep(state, "resume", c, rule),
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

module nothingLeavesUnkeptModel {
  import domain.* from "./domain"
  import nothingLeavesUnkeptRow.*
  import nothingLeavesUnkeptMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val nothingLeavesUnkept = nothingLeavesUnkeptHolds(state)
  val nothingLeavesUnkeptUnreached = not(nothingLeavesUnkeptReached(state))
}

module nothingLeavesUnkeptControl {
  import domain.* from "./domain"
  import nothingLeavesUnkeptRow.*
  import nothingLeavesUnkeptMachine(rule = MARKER_EARLY, guided = false, INITIAL = "", SCHEDULE = []).*
  val nothingLeavesUnkept = nothingLeavesUnkeptHolds(state)
}
