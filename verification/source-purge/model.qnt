// The protocol of forgetting a folder of sources in Open Second Brain: one
// folder, the entries made from its files, and the two commands of the forget.
// The preview shows what would go. The confirmation names that preview, traces
// again, refuses another set, and removes in up to three appends. Another
// process can add, replace or remove an entry before, between and after them,
// and the process of the forget can stop between any two (`decisions.md`).

module folderPurge {
  // A set of entries of the folder. The page is written again when its file is
  // taken in again, and is then another entry; the signal lies in the private
  // partition and the others in the shared one; the rule rests on the signal; the
  // late signal is not there at first.
  type Held = { page: bool, again: bool, signal: bool, rule: bool, late: bool }

  pure val NOTHING: Held =
    { page: false, again: false, signal: false, rule: false, late: false }
  pure val AT_FIRST: Held =
    { page: true, again: false, signal: true, rule: true, late: false }
  pure val ONLY_LATE: Held =
    { page: false, again: false, signal: false, rule: false, late: true }
  pure val ONLY_AGAIN: Held =
    { page: false, again: true, signal: false, rule: false, late: false }
  pure val PAGES: Held =
    { page: true, again: true, signal: false, rule: false, late: false }
  pure val ONLY_SIGNAL: Held =
    { page: false, again: false, signal: true, rule: false, late: false }
  pure val ONLY_RULE: Held =
    { page: false, again: false, signal: false, rule: true, late: false }
  pure val FIRST_SHARED: Held =
    { page: true, again: true, signal: false, rule: false, late: true }

  pure def inBoth(a: Held, b: Held): Held = {
    page: a.page and b.page,
    again: a.again and b.again,
    signal: a.signal and b.signal,
    rule: a.rule and b.rule,
    late: a.late and b.late,
  }
  pure def inEither(a: Held, b: Held): Held = {
    page: a.page or b.page,
    again: a.again or b.again,
    signal: a.signal or b.signal,
    rule: a.rule or b.rule,
    late: a.late or b.late,
  }
  pure def without(a: Held, b: Held): Held = {
    page: a.page and not(b.page),
    again: a.again and not(b.again),
    signal: a.signal and not(b.signal),
    rule: a.rule and not(b.rule),
    late: a.late and not(b.late),
  }
  pure def within(a: Held, b: Held): bool = without(a, b) == NOTHING

  pure val NO_RULE = "none"
  pure val SKIP_COMPARE = "skipCompare"

  type Step = { act: str }
}

module machine {
  import folderPurge.* from "./model"

  const rule: str
  const guided: bool
  const SCHEDULE: List[Step]

  /** The entries a reader finds now. */
  var entries: Held
  /** Every entry there ever was. */
  var arrived: Held
  /** The entries another process removed or replaced. */
  var others: Held
  /** The entries a forget removed. */
  var removed: Held
  /** What the latest preview held; its hash stands for it. */
  var shown: Held
  /** What the second trace of the latest accepted confirmation found. */
  var plan: Held
  /** The preview that confirmation named. */
  var confirmed: Held
  /** What that confirmation removed. */
  var wiped: Held
  /** The latest command: none, previewed, refused, traced, shared, signals or done. */
  var phase: str
  /** Whether the process of the forget runs. */
  var up: bool
  /** Whether a confirmation ever stopped after its first append. */
  var stopped: bool
  var idx: int
  var act: str

  val writing = phase == "traced" or phase == "shared" or phase == "signals"

  /** The entries nobody removed: what is left, by the record of what happened. */
  val rest = without(without(arrived, others), removed)

  val purgeMatches = and {
    within(wiped, confirmed),
    act == "preview" implies shown == rest,
  }

  // A confirmation met another set than its preview held.
  val refusedUnreached = phase != "refused"

  // A confirmation stopped behind its first append, and a later one finished.
  val finishedAgainUnreached = not(phase == "done" and stopped and entries == NOTHING)

  // An entry was replaced behind the second trace while it was still there, and
  // the forget left it alone.
  val replacedBehindTraceUnreached =
    not(phase == "done" and plan.page and others.page and entries.again)

  action init = all {
    entries' = AT_FIRST,
    arrived' = AT_FIRST,
    others' = NOTHING,
    removed' = NOTHING,
    shown' = NOTHING,
    plan' = NOTHING,
    confirmed' = NOTHING,
    wiped' = NOTHING,
    phase' = "none",
    up' = true,
    stopped' = false,
    idx' = 0,
    act' = "init",
  }

  /** The preview: a trace that writes nothing. */
  action preview = {
    all {
      not(guided) or SCHEDULE[idx].act == "preview",
      up,
      not(writing),
      entries' = entries,
      arrived' = arrived,
      others' = others,
      removed' = removed,
      shown' = entries,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = wiped,
      phase' = "previewed",
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "preview",
    }
  }

  /** The confirmation names the latest preview and traces again. */
  action confirm = {
    val accepted = entries == shown or rule == SKIP_COMPARE
    all {
      not(guided) or SCHEDULE[idx].act == "confirm",
      up,
      not(writing),
      shown != NOTHING,
      entries' = entries,
      arrived' = arrived,
      others' = others,
      removed' = removed,
      shown' = shown,
      plan' = if (accepted) entries else plan,
      confirmed' = if (accepted) shown else confirmed,
      wiped' = if (accepted) NOTHING else wiped,
      phase' = if (accepted) "traced" else "refused",
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "confirm",
    }
  }

  /** The first step, in the shared partition. An entry the trace held goes as it was then. */
  action appendShared = {
    val gone = inBoth(inBoth(plan, entries), FIRST_SHARED)
    all {
      not(guided) or SCHEDULE[idx].act == "appendShared",
      phase == "traced",
      entries' = without(entries, gone),
      arrived' = arrived,
      others' = others,
      removed' = inEither(removed, gone),
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = inEither(wiped, gone),
      phase' = "shared",
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "appendShared",
    }
  }

  /** The first step, in the private partition. */
  action appendPrivate = {
    val gone = inBoth(inBoth(plan, entries), ONLY_SIGNAL)
    all {
      not(guided) or SCHEDULE[idx].act == "appendPrivate",
      phase == "shared",
      entries' = without(entries, gone),
      arrived' = arrived,
      others' = others,
      removed' = inEither(removed, gone),
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = inEither(wiped, gone),
      phase' = "signals",
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "appendPrivate",
    }
  }

  /** The second step: the rules whose signals went. */
  action appendRules = {
    val gone = if (entries.signal) NOTHING else inBoth(inBoth(plan, entries), ONLY_RULE)
    all {
      not(guided) or SCHEDULE[idx].act == "appendRules",
      phase == "signals",
      entries' = without(entries, gone),
      arrived' = arrived,
      others' = others,
      removed' = inEither(removed, gone),
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = inEither(wiped, gone),
      phase' = "done",
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "appendRules",
    }
  }

  /** Another process writes a signal that cites the folder. */
  action arrive = {
    all {
      not(guided) or SCHEDULE[idx].act == "arrive",
      not(arrived.late),
      entries' = inEither(entries, ONLY_LATE),
      arrived' = inEither(arrived, ONLY_LATE),
      others' = others,
      removed' = removed,
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = wiped,
      phase' = phase,
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "arrive",
    }
  }

  /** A file of the folder is taken in again: its page is written anew. */
  action takeIn = {
    all {
      not(guided) or SCHEDULE[idx].act == "takeIn",
      not(arrived.again),
      entries' = inEither(without(entries, PAGES), ONLY_AGAIN),
      arrived' = inEither(arrived, ONLY_AGAIN),
      others' = inEither(others, inBoth(entries, PAGES)),
      removed' = removed,
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = wiped,
      phase' = phase,
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "takeIn",
    }
  }

  /** Another process removes the page. */
  action leave = {
    all {
      not(guided) or SCHEDULE[idx].act == "leave",
      entries.page or entries.again,
      entries' = without(entries, PAGES),
      arrived' = arrived,
      others' = inEither(others, inBoth(entries, PAGES)),
      removed' = removed,
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = wiped,
      phase' = phase,
      up' = up,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "leave",
    }
  }

  /** The process is lost; what it wrote stays. */
  action crash = {
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      up,
      entries' = entries,
      arrived' = arrived,
      others' = others,
      removed' = removed,
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = wiped,
      phase' = "none",
      up' = false,
      stopped' = (stopped or phase == "shared" or phase == "signals"),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
    }
  }

  action restart = {
    all {
      not(guided) or SCHEDULE[idx].act == "restart",
      not(up),
      entries' = entries,
      arrived' = arrived,
      others' = others,
      removed' = removed,
      shown' = shown,
      plan' = plan,
      confirmed' = confirmed,
      wiped' = wiped,
      phase' = phase,
      up' = true,
      stopped' = stopped,
      idx' = if (guided) idx + 1 else idx,
      act' = "restart",
    }
  }

  action step = any {
    preview, confirm, appendShared, appendPrivate, appendRules, arrive, takeIn, leave, crash,
    restart,
  }
}

module model {
  import folderPurge.* from "./model"
  import machine(rule = NO_RULE, guided = false, SCHEDULE = []).*
}
