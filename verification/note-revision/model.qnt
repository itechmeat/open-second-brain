// The protocol of the revision a caller names in Open Second Brain: one page,
// two writers that go through the note tools, and the owner with an editor. A
// writer reads the page and later sends its text, with the revision it read or
// with none. The owner saves at any step, a writer stops at any step, and a
// lock is taken over from any holder at any step (`decisions.md`).

module noteRevision {
  /** What the page can hold. The revision of a text is the text itself. */
  pure val BASE = "base"
  pure val OWN = "own"
  pure val ONE = "one"
  pure val TWO = "two"
  pure val TEXTS = Set(BASE, OWN, ONE, TWO)
  /** Nothing seen yet, or no result. */
  pure val NONE = "none"

  pure val OWNER = 0
  pure val WRITERS = Set(1, 2)
  /** Whether a call names the revision its writer read. */
  pure val NAMING = Set(true, false)
  /** The free lock. */
  pure val NOBODY = 0

  /** The text a writer sends. */
  pure def textOf(w: int): str = if (w == 1) ONE else TWO
  pure def otherThan(w: int): int = if (w == 1) 2 else 1

  pure val NO_RULE = "none"
  pure val SKIP_NAMED = "skipNamed"
  pure val SKIP_LAST = "skipLast"
  pure val REFUSE_LATE = "refuseLate"

  /** An action with its choices: the writer, the text saved, whether the call names its revision. */
  type Step = { act: str, who: int, text: str, names: bool }

  /** One writer with its one call. */
  type Writer = {
    /** new, read, called, holding, compared, leaving, done or stopped. */
    phase: str,
    /** The revision it read. */
    known: str,
    /** Whether its call names that revision. */
    names: bool,
    /** The page as its call read it. */
    before: str,
    /** none, applied, refused or same (nothing written, the page holds the text). */
    result: str,
    /** Whether the page was at the revision it read at its last comparison. */
    atKnown: bool,
    /** Whether the other writer had renamed by then. */
    afterOther: bool,
    /** Whether the page is as a save of the owner after its last comparison left it, up to its rename. */
    saved: bool,
    /** Whether it renamed its text over the page. */
    wrote: bool,
    /** The phase in which its lock went before its rename, or NONE. */
    lost: str,
  }

  pure val FRESH: Writer = {
    phase: "new", known: NONE, names: false, before: NONE, result: NONE,
    atKnown: false, afterOther: false, saved: false, wrote: false, lost: NONE,
  }

  /** `me` after its lock went before its rename. */
  pure def lose(me: Writer): Writer =
    if (Set("holding", "compared").contains(me.phase)) { ...me, lost: me.phase } else me
}

module machine {
  import noteRevision.* from "./model"

  const rule: str
  const guided: bool
  const SCHEDULE: List[Step]

  /** The text of the page. */
  var page: str
  /** The writer that has the lock of the page, or NOBODY. */
  var holder: int
  var writers: int -> Writer
  var idx: int
  var last: Step

  // The write of `me` named a revision and is applied.
  pure def wonNamed(me: Writer): bool = me.result == "applied" and me.names

  // Both are applied by the revision they both named.
  val bothWon =
    wonNamed(writers.get(1)) and wonNamed(writers.get(2)) and writers.get(1).known == writers.get(2).known

  // The page was at the named revision when `me` compared, although the other had replaced it by then.
  pure def cameBack(me: Writer): bool = me.afterOther and me.atKnown

  pure def lostTurn(me: Writer): bool = me.lost != NONE

  val namedRevision = WRITERS.forall(w => {
    val me = writers.get(w)
    wonNamed(me) implies me.atKnown
  })

  val oneWinner = bothWon implies WRITERS.exists(w => {
    val me = writers.get(w)
    cameBack(me) or lostTurn(me)
  })

  val refusalKeeps = WRITERS.forall(w => {
    val me = writers.get(w)
    me.result == "refused" implies not(me.wrote)
  })

  // A write that named a revision is applied.
  val namedAppliedUnreached = not(WRITERS.exists(w => wonNamed(writers.get(w))))

  // The owner saved between the last comparison and the rename, and the save is replaced.
  val saveReplacedUnreached = not(WRITERS.exists(w => {
    val me = writers.get(w)
    wonNamed(me) and me.saved
  }))

  // Two writers named one revision; one is applied, then the other is refused at its last comparison.
  val oneRefusedUnreached = not(WRITERS.exists(w => {
    val me = writers.get(w)
    val other = writers.get(otherThan(w))
    and { wonNamed(me), other.result == "refused", other.names, other.known == me.known, other.afterOther }
  }))

  // Both are applied, no turn was lost, and the page came back in between.
  val cameBackUnreached = not(and {
    bothWon,
    WRITERS.exists(w => cameBack(writers.get(w))),
    WRITERS.forall(w => not(lostTurn(writers.get(w)))),
  })

  // Both are applied, and one lost its turn between its last comparison and its rename.
  val overtakenUnreached = not(and {
    bothWon,
    WRITERS.forall(w => not(cameBack(writers.get(w)))),
    WRITERS.exists(w => writers.get(w).lost == "compared"),
  })

  // Both are applied, and the only turn lost was lost before a last comparison.
  val overtakenEarlyUnreached = not(and {
    bothWon,
    WRITERS.forall(w => not(cameBack(writers.get(w)))),
    WRITERS.forall(w => writers.get(w).lost != "compared"),
  })

  // A write whose revision the page had when the call began is refused, so at its last comparison.
  val refusedLastUnreached = not(WRITERS.exists(w => {
    val me = writers.get(w)
    and { me.result == "refused", me.names, me.known == me.before }
  }))

  action init = all {
    page' = BASE,
    holder' = NOBODY,
    writers' = WRITERS.mapBy(_ => FRESH),
    idx' = 0,
    last' = { act: "init", who: OWNER, text: NONE, names: false },
  }

  /** The owner saves the page in an editor, with any other text, an old one included. No lock is taken. */
  action save = {
    nondet text = TEXTS.filter(c => not(guided) or c == SCHEDULE[idx].text).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "save",
      text != page,
      page' = text,
      holder' = holder,
      writers' = writers.keys().mapBy(w => {
        ...writers.get(w), saved: writers.get(w).saved or writers.get(w).phase == "compared",
      }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "save", who: OWNER, text: text, names: false },
    }
  }

  /** The writer reads the page and keeps its revision. */
  action read = {
    nondet w = WRITERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val me = writers.get(w)
    all {
      not(guided) or SCHEDULE[idx].act == "read",
      me.phase == "new",
      page' = page,
      holder' = holder,
      writers' = writers.set(w, { ...me, phase: "read", known: page }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "read", who: w, text: NONE, names: false },
    }
  }

  /** The call begins: it reads the page and compares the named revision with what it read. */
  action call = {
    nondet w = WRITERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet names = NAMING.filter(c => not(guided) or c == SCHEDULE[idx].names).oneOf()
    val me = writers.get(w)
    val refused = names and me.known != page and rule != SKIP_NAMED
    val same = not(refused) and page == textOf(w)
    all {
      not(guided) or SCHEDULE[idx].act == "call",
      me.phase == "read",
      page' = page,
      holder' = holder,
      writers' = writers.set(w, {
        ...me,
        phase: if (refused or same) "done" else "called",
        names: names,
        before: page,
        result: if (refused) "refused" else if (same) "same" else NONE,
      }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "call", who: w, text: NONE, names: names },
    }
  }

  /** The writer takes the lock: a free one, or one whose holder is taken for dead, rightly or not. */
  action takeLock = {
    nondet w = WRITERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val me = writers.get(w)
    val other = otherThan(w)
    val before = if (holder == other) writers.set(other, lose(writers.get(other))) else writers
    all {
      not(guided) or SCHEDULE[idx].act == "takeLock",
      me.phase == "called",
      page' = page,
      holder' = w,
      writers' = before.set(w, { ...me, phase: "holding" }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "takeLock", who: w, text: NONE, names: false },
    }
  }

  /** The last comparison: the page as it is now with what the call read. */
  action compare = {
    nondet w = WRITERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val me = writers.get(w)
    val passes = page == me.before or rule == SKIP_LAST
    val same = not(passes) and not(me.names) and page == textOf(w)
    val goesOn = passes or (rule == REFUSE_LATE and not(same))
    all {
      not(guided) or SCHEDULE[idx].act == "compare",
      me.phase == "holding",
      page' = page,
      holder' = holder,
      writers' = writers.set(w, {
        ...me,
        phase: if (goesOn) "compared" else "leaving",
        result: if (passes) NONE else if (same) "same" else "refused",
        atKnown: page == me.known,
        afterOther: writers.get(otherThan(w)).wrote,
      }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "compare", who: w, text: NONE, names: false },
    }
  }

  /** The text of the writer takes the place of the page, whatever the page holds by now. */
  action rename = {
    nondet w = WRITERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val me = writers.get(w)
    val other = writers.get(otherThan(w))
    // What another writer replaces after the save is no longer the save.
    val before = writers.set(otherThan(w), if (other.phase == "compared") { ...other, saved: false } else other)
    all {
      not(guided) or SCHEDULE[idx].act == "rename",
      me.phase == "compared",
      page' = textOf(w),
      holder' = holder,
      writers' = before.set(w, {
        ...me,
        phase: "leaving",
        result: if (me.result == "refused") "refused" else "applied",
        wrote: true,
      }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "rename", who: w, text: NONE, names: false },
    }
  }

  /** The writer gives the lock up and answers. The lock that is there goes, also one taken over meanwhile. */
  action release = {
    nondet w = WRITERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val me = writers.get(w)
    val other = otherThan(w)
    val before = if (holder == other) writers.set(other, lose(writers.get(other))) else writers
    all {
      not(guided) or SCHEDULE[idx].act == "release",
      me.phase == "leaving",
      page' = page,
      holder' = NOBODY,
      writers' = before.set(w, { ...me, phase: "done" }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "release", who: w, text: NONE, names: false },
    }
  }

  /** The process of the writer ends. Its lock and what it wrote stay. */
  action stop = {
    nondet w = WRITERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val me = writers.get(w)
    all {
      not(guided) or SCHEDULE[idx].act == "stop",
      not(Set("done", "stopped").contains(me.phase)),
      page' = page,
      holder' = holder,
      writers' = writers.set(w, { ...me, phase: "stopped" }),
      idx' = if (guided) idx + 1 else idx,
      last' = { act: "stop", who: w, text: NONE, names: false },
    }
  }

  action step = any {
    save, read, call, takeLock, compare, rename, release, stop,
  }
}

module model {
  import noteRevision.* from "./model"
  import machine(rule = NO_RULE, guided = false, SCHEDULE = []).*
}
