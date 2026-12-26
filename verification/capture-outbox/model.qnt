// The capture outbox of Open Second Brain: four events of one session, the
// worker, a child that captures for it and may outlive it, a store that closes
// and opens. An event is a file of the outbox from its rename to its removal.
// `rule` names the one rule a control weakens; the ordinary model weakens
// none (`decisions.md`).

module outbox {
  // The end of a session, the second firing of the same end, the start of the
  // resumed session, and its own end. RESUME is the one event that is no end.
  pure val EVENTS = Set("end", "echo", "resume", "end2")
  pure val RESUME = "resume"
  pure val WORKER = "worker"
  pure val CHILD = "child"
  pure val HANDS = Set("worker", "child")
  pure val NULL = "null"

  pure val MAX_ATTEMPTS = 3

  // "fresh": nothing happened. "refused": the first end has its fact and its
  // line, and the store refused its two parts. "ended": the first end left the
  // outbox. "aside": the same, and the start of the resumed session was parked.
  // "echoed": the second firing left the outbox before the first was written.
  // "orphaned": a child is about to capture the first end, and its worker is dead.
  // "behindParked": as "aside", and the end of the resumed session waits.
  // "behindLost": the first end left the outbox, the start was lost, and the end
  // of the resumed session waits. "worn": the start crashed twice and waits, and
  // the store is closed.
  // A kept trace reaches each of them from "fresh" (`decisions.md`).
  pure val INITIAL_STATES = Set(
    "fresh", "refused", "ended", "aside", "echoed", "orphaned", "behindParked", "behindLost",
    "worn")

  pure val NO_RULE = "none"
  pure val REMOVE_FIRST = "removeFirst"
  pure val NO_LOOK = "noLook"
  pure val LOOK_FROM_SECOND_ATTEMPT = "lookFromSecondAttempt"
  pure val REFUSAL_COUNTS = "refusalCounts"
  pure val FOUND_ENDS_ALL = "foundEndsAll"
  pure val LINE_AFTER_REFUSAL = "lineAfterRefusal"
  pure val WORKER_HOLDS_LOCK = "workerHoldsLock"
  pure val LOCK_PER_EVENT = "lockPerEvent"
  pure val LOG_ALONE = "logAlone"
  pure val EARLIER_LINE_ONLY = "earlierLineOnly"
  pure val WAITING_ALONE = "waitingAlone"
  pure val ANY_LATER_EVENT = "anyLaterEvent"
  pure val NO_SIZE = "noSize"
  pure val RESUMED_AT_LOOK = "resumedAtLook"

  type Step = { act: str, who: str, event: str }

  // What a process holds: its next step, the event, the session's lock, the
  // attempt it was given, whether the store refused a part, whether the event
  // is a second firing, whether the session ran again at the first look, and for
  // a child whether its worker waits for it.
  type Hand = {
    pc: str, event: str, locks: bool, at: int, refused: bool, second: bool, resumed: bool,
    awaited: bool,
  }

  pure val IDLE: Hand = {
    pc: "idle", event: NULL, locks: false, at: 0, refused: false, second: false, resumed: false,
    awaited: false,
  }

  /** The order of the times of the events. */
  pure def timeOf(e: str): int =
    if (e == "end") 1 else if (e == "echo") 2 else if (e == "resume") 3 else 4

  pure def isEnd(e: str): bool = e != RESUME

  /** The resumed session ran between the times of two events. */
  pure def runBetween(a: str, b: str): bool = (a == "end2") != (b == "end2")

  /** Facts are recognised by content, and the second firing has the content of the first. */
  pure def contentOf(e: str): str = if (e == "echo") "end" else e
}

module machine {
  import outbox.* from "./model"

  const rule: str
  // Where a history may begin: every initial state for the model, one of them for
  // a control, whose violation is then one of the same machine with all of them.
  const STARTS: Set[str]
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  // The outbox: where an event is, and the attempts its file name counts.
  var place: str -> str
  var attempts: str -> int
  // The attempts that ended with a dead or failed capture, and the events the
  // store refused.
  var crashes: str -> int
  var refusals: str -> int
  // The store: facts by content, lines and end parts by event.
  var open: bool
  var facts: str -> bool
  var lines: str -> int
  var pulseEnded: str -> bool
  var gapsPromoted: str -> bool
  var worker: Hand
  var child: Hand
  // What the witnesses and `runningSessionKept` read.
  var found: bool
  var seconds: bool
  var omitted: bool
  var endedRunning: bool
  var idx: int
  var act: str

  def lined(e: str): bool = lines.get(e) > 0

  def waits(e: str): bool = place.get(e) == "waiting"

  def inOutbox(e: str): bool = waits(e) or place.get(e) == "parked"

  /** The process `hand` keeps nobody from an event: a lock is that of the whole session. */
  def lets(hand: Hand, e: str): bool = or {
    not(hand.locks),
    rule == LOCK_PER_EVENT and hand.event != e,
  }

  /**
   * What tells the ends of two runs of the session apart: the event between them,
   * as a line or in the outbox, or, when that event was lost, the size of the
   * transcript, which has grown.
   */
  def runKnown: bool = or {
    lined(RESUME),
    inOutbox(RESUME) and rule != LOG_ALONE,
    place.get(RESUME) == "lost" and rule != NO_SIZE,
  }

  /** The log holds an end of the same run of the session, before this one or after it. */
  def secondFiring(e: str): bool = and {
    isEnd(e),
    EVENTS.exists(x => and {
      isEnd(x),
      x != e,
      lined(x),
      rule != EARLIER_LINE_ONLY or timeOf(x) < timeOf(e),
      not(runBetween(x, e) and runKnown),
    }),
  }

  /** The outbox or the log knows an event of the session behind this end that is no end. */
  def resumedAfter(e: str): bool = or {
    e != "end2" and (if (rule == WAITING_ALONE) waits(RESUME) else inOutbox(RESUME) or lined(RESUME)),
    rule == ANY_LATER_EVENT and EVENTS.exists(x => timeOf(x) > timeOf(e) and inOutbox(x)),
  }

  /** What is so: the session runs again, and its start reached the outbox. */
  def runsAgain(e: str): bool =
    e != "end2" and place.get(RESUME) != "none" and place.get(RESUME) != "lost"

  // Invariants.

  val noEventLost =
    EVENTS.forall(e => place.get(e) == "left" implies and {
      facts.get(contentOf(e)),
      lined(e) or (e == "end" and lined("echo")) or (e == "echo" and lined("end")),
    })

  val oneLinePerEvent = and {
    lines.get("end") + lines.get("echo") <= 1,
    lines.get("resume") <= 1,
    lines.get("end2") <= 1,
  }

  val refusalParksNothing =
    EVENTS.forall(e => place.get(e) == "parked" implies crashes.get(e) >= MAX_ATTEMPTS)

  val endPartsRun =
    EVENTS.forall(e => (isEnd(e) and place.get(e) == "left") implies and {
      gapsPromoted.get(e),
      pulseEnded.get(e) or runsAgain(e),
    })

  val runningSessionKept = not(endedRunning)

  // Witnesses: each is false when the situation is reached.

  val neverLeftAfterRefusal =
    EVENTS.forall(e => not(place.get(e) == "left" and refusals.get(e) > 0))

  val neverLaterEndLeft = place.get("end2") != "left"

  val neverFoundLine = not(found)

  val neverSecondFiring = not(seconds)

  val neverRefusedToTheLimit =
    EVENTS.forall(e => not(waits(e) and refusals.get(e) >= MAX_ATTEMPTS))

  val neverEndLeftAfterCrash =
    EVENTS.forall(e => not(isEnd(e) and place.get(e) == "left" and crashes.get(e) > 0))

  val neverOmitted = not(omitted)

  action init = {
    nondet picked = STARTS.filter(c => not(guided) or c == INITIAL).oneOf()
    val behindParked = picked == "behindParked"
    val behindLost = picked == "behindLost"
    val aside = picked == "aside" or behindParked
    val ended = picked == "ended" or aside or behindLost
    val worn = picked == "worn"
    val echoed = picked == "echoed"
    val orphaned = picked == "orphaned"
    val endStored = ended or picked == "refused"
    all {
      place' = Map(
        "end" -> if (ended) "left" else if (picked == "refused" or orphaned) "waiting" else "none",
        "echo" -> if (echoed) "left" else "none",
        "resume" -> if (aside) "parked" else if (behindLost) "lost" else if (worn) "waiting" else "none",
        "end2" -> if (behindParked or behindLost) "waiting" else "none"),
      attempts' = Map(
        "end" -> if (ended or orphaned) 1 else 0,
        "echo" -> if (echoed) 1 else 0,
        "resume" -> if (aside) MAX_ATTEMPTS else if (worn) 2 else 0,
        "end2" -> 0),
      crashes' = Map(
        "end" -> if (orphaned) 1 else 0,
        "echo" -> 0,
        "resume" -> if (aside) MAX_ATTEMPTS else if (worn) 2 else 0,
        "end2" -> 0),
      refusals' = Map(
        "end" -> if (picked == "refused") 1 else 0, "echo" -> 0, "resume" -> 0, "end2" -> 0),
      open' = not(worn),
      facts' = Map("end" -> (endStored or echoed), "echo" -> false, "resume" -> false, "end2" -> false),
      lines' = Map(
        "end" -> if (endStored) 1 else 0, "echo" -> if (echoed) 1 else 0, "resume" -> 0, "end2" -> 0),
      pulseEnded' = Map("end" -> ended, "echo" -> echoed, "resume" -> false, "end2" -> false),
      gapsPromoted' = Map("end" -> ended, "echo" -> echoed, "resume" -> false, "end2" -> false),
      worker' = IDLE,
      child' = if (orphaned)
          { ...IDLE, pc: "fact", event: "end", locks: rule != WORKER_HOLDS_LOCK, at: 1 }
        else IDLE,
      found' = false,
      seconds' = false,
      omitted' = false,
      endedRunning' = false,
      idx' = 0,
      act' = "init",
    }
  }

  // What an action leaves as it is.

  action sameFiles = all { place' = place, attempts' = attempts, sameCounts }

  action sameCounts = all { crashes' = crashes, refusals' = refusals }

  action sameStore = all { open' = open, facts' = facts, lines' = lines, sameParts }

  action sameParts = all { pulseEnded' = pulseEnded, gapsPromoted' = gapsPromoted }

  action sameHands = all { worker' = worker, child' = child }

  action sameLooks = all { found' = found, seconds' = seconds }

  action samePulse = all { omitted' = omitted, endedRunning' = endedRunning }

  /**
   * A hook renames its file into the outbox. The host does not wait for the
   * hook of an end, so an end may arrive late and behind its second firing; the
   * end of the resumed session follows the start the host waited for.
   */
  action write = {
    nondet e = EVENTS.filter(c => not(guided) or c == SCHEDULE[idx].event).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "write",
      place.get(e) == "none",
      e != "end2" or place.get(RESUME) != "none",
      place' = place.set(e, "waiting"),
      attempts' = attempts, sameCounts, sameStore, sameHands, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "write",
    }
  }

  /** The start of the resumed session never reaches the outbox: its hook was killed. */
  action lose = all {
    not(guided) or SCHEDULE[idx].act == "lose",
    place.get(RESUME) == "none",
    place' = place.set(RESUME, "lost"),
    attempts' = attempts, sameCounts, sameStore, sameHands, sameLooks, samePulse,
    idx' = if (guided) idx + 1 else idx,
    act' = "lose",
  }

  /** The store closes when it is open, and opens when it is closed. */
  action turnStore = all {
    not(guided) or SCHEDULE[idx].act == "turnStore",
    open' = not(open),
    facts' = facts, lines' = lines, sameParts, sameFiles, sameHands, sameLooks, samePulse,
    idx' = if (guided) idx + 1 else idx,
    act' = "turnStore",
  }

  /** An event may be taken: it waits, has an attempt left, and its lock is free. */
  def takeable(e: str): bool = and {
    worker.pc == "idle",
    waits(e),
    attempts.get(e) < MAX_ATTEMPTS,
    lets(child, e),
  }

  /** The capturer's first look, under the lock, at the attempt `at`: the event's own line. */
  def lineFound(e: str, at: int): bool =
    lined(e) and rule != NO_LOOK and (rule != LOOK_FROM_SECOND_ATTEMPT or at > 1)

  /** The step behind the line of an event. */
  def behindLine(e: str): str = if (isEnd(e)) "pulse" else "settle"

  /** Where a capture starts: a line that is found stands for the facts before it. */
  def firstStep(e: str, stands: bool): str =
    if (not(stands)) "fact" else if (rule == FOUND_ENDS_ALL) "settle" else behindLine(e)

  /** The worker takes the lock, renames the event to its next attempt and looks. */
  action claim = {
    nondet e = EVENTS.filter(c => not(guided) or c == SCHEDULE[idx].event).oneOf()
    val at = attempts.get(e) + 1
    val stands = lineFound(e, at)
    val second = secondFiring(e)
    all {
      not(guided) or SCHEDULE[idx].act == "claim",
      takeable(e),
      place' = if (rule == REMOVE_FIRST) place.set(e, "left") else place,
      attempts' = attempts.set(e, at),
      worker' = {
        pc: firstStep(e, stands), event: e, locks: true, at: at,
        refused: false, second: second, resumed: resumedAfter(e), awaited: false,
      },
      child' = child,
      found' = (found or stands),
      seconds' = (seconds or (second and not(stands))),
      sameCounts, sameStore, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "claim",
    }
  }

  /** The same for an event of other settings: the worker starts a child and waits for it. */
  action delegate = {
    nondet e = EVENTS.filter(c => not(guided) or c == SCHEDULE[idx].event).oneOf()
    val at = attempts.get(e) + 1
    all {
      not(guided) or SCHEDULE[idx].act == "delegate",
      takeable(e),
      child.pc == "idle",
      place' = place,
      attempts' = attempts.set(e, at),
      worker' = { ...IDLE, pc: "waits", event: e, locks: true, at: at },
      child' = { ...IDLE, pc: "started", event: e, at: at, awaited: true },
      sameCounts, sameStore, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "delegate",
    }
  }

  /**
   * The child takes the lock over from its worker, or a free one when the worker
   * is gone, and looks. It leaves when a later worker has the lock or the event
   * is no longer at the attempt it was started for.
   */
  action childTakes = {
    val e = child.event
    val mine = and {
      waits(e),
      attempts.get(e) == child.at,
      child.awaited or lets(worker, e),
    }
    val stands = lineFound(e, child.at)
    val second = secondFiring(e)
    all {
      not(guided) or SCHEDULE[idx].act == "childTakes",
      child.pc == "started",
      child' = if (not(mine)) IDLE
        else {
          ...child, pc: firstStep(e, stands), locks: rule != WORKER_HOLDS_LOCK, second: second,
          resumed: resumedAfter(e),
        },
      worker' = if (child.awaited and rule != WORKER_HOLDS_LOCK) { ...worker, locks: false } else worker,
      found' = (found or (mine and stands)),
      seconds' = (seconds or (mine and second and not(stands))),
      sameFiles, sameStore, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "childTakes",
    }
  }

  /** The facts and signals of the event: stored, or refused while the store is closed. */
  action fact = {
    nondet h = HANDS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val hand = if (h == CHILD) child else worker
    val after = { ...hand, pc: "line", refused: not(open) }
    all {
      not(guided) or SCHEDULE[idx].act == "fact",
      hand.pc == "fact",
      facts' = if (open) facts.set(contentOf(hand.event), true) else facts,
      worker' = if (h == CHILD) worker else after,
      child' = if (h == CHILD) after else child,
      open' = open, lines' = lines, sameParts, sameFiles, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "fact",
    }
  }

  /**
   * The line of the event. A second firing writes none, a refused fact forbids
   * it, a closed store refuses it.
   */
  action line = {
    nondet h = HANDS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val hand = if (h == CHILD) child else worker
    val refused = or {
      hand.refused and rule != LINE_AFTER_REFUSAL,
      not(open) and not(hand.second),
    }
    val after = { ...hand, pc: if (refused) "settle" else behindLine(hand.event), refused: refused }
    all {
      not(guided) or SCHEDULE[idx].act == "line",
      hand.pc == "line",
      lines' = if (refused or hand.second) lines
        else lines.set(hand.event, lines.get(hand.event) + 1),
      worker' = if (h == CHILD) worker else after,
      child' = if (h == CHILD) after else child,
      open' = open, facts' = facts, sameParts, sameFiles, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "line",
    }
  }

  /**
   * The end of the session's lines on the pulse board, left out when the session
   * runs again. That is asked in this step: the start may have come since the look.
   */
  action pulse = {
    nondet h = HANDS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val hand = if (h == CHILD) child else worker
    val omits = if (rule == RESUMED_AT_LOOK) hand.resumed else resumedAfter(hand.event)
    val after = { ...hand, pc: "gaps", refused: not(omits) and not(open) }
    all {
      not(guided) or SCHEDULE[idx].act == "pulse",
      hand.pc == "pulse",
      pulseEnded' = if (omits or not(open)) pulseEnded else pulseEnded.set(hand.event, true),
      worker' = if (h == CHILD) worker else after,
      child' = if (h == CHILD) after else child,
      omitted' = (omitted or omits),
      endedRunning' = (endedRunning or (not(omits) and open and runsAgain(hand.event))),
      gapsPromoted' = gapsPromoted,
      open' = open, facts' = facts, lines' = lines, sameFiles, sameLooks,
      idx' = if (guided) idx + 1 else idx,
      act' = "pulse",
    }
  }

  /** The promotion of the session's recall gaps; a refused pulse part does not stop it. */
  action gaps = {
    nondet h = HANDS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val hand = if (h == CHILD) child else worker
    val after = { ...hand, pc: "settle", refused: hand.refused or not(open) }
    all {
      not(guided) or SCHEDULE[idx].act == "gaps",
      hand.pc == "gaps",
      gapsPromoted' = if (open) gapsPromoted.set(hand.event, true) else gapsPromoted,
      worker' = if (h == CHILD) worker else after,
      child' = if (h == CHILD) after else child,
      pulseEnded' = pulseEnded,
      open' = open, facts' = facts, lines' = lines, sameFiles, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "gaps",
    }
  }

  /** A capture is through: at its last step, or at its first when the store is closed. */
  def through(hand: Hand): bool = hand.pc == "settle" or (hand.pc == "fact" and not(open))

  /** A child that is through hands its event back to its worker, or ends alone. */
  action childEnds = all {
    not(guided) or SCHEDULE[idx].act == "childEnds",
    through(child),
    child' = IDLE,
    worker' = if (child.awaited)
        { ...worker, pc: "settle", locks: true, refused: child.refused or child.pc == "fact" }
      else worker,
    sameFiles, sameStore, sameLooks, samePulse,
    idx' = if (guided) idx + 1 else idx,
    act' = "childEnds",
  }

  /** The captured event is removed; a refused one goes back to the attempt before. */
  action settle = {
    val e = worker.event
    val refused = worker.refused or worker.pc == "fact"
    all {
      not(guided) or SCHEDULE[idx].act == "settle",
      through(worker),
      place' = if (refused) place else place.set(e, "left"),
      attempts' = if (refused and rule != REFUSAL_COUNTS) attempts.set(e, attempts.get(e) - 1)
        else attempts,
      refusals' = if (refused) refusals.set(e, refusals.get(e) + 1) else refusals,
      worker' = IDLE,
      child' = child, crashes' = crashes, sameStore, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "settle",
    }
  }

  /**
   * The worker or the child dies or throws, at any step. The attempt fails once:
   * a child whose worker died goes on alone, and its own end counts nothing more.
   */
  action crash = {
    nondet h = HANDS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val hand = if (h == CHILD) child else worker
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      hand.pc != "idle",
      crashes' = if (h == CHILD and not(child.awaited)) crashes
        else crashes.set(hand.event, crashes.get(hand.event) + 1),
      worker' = if (h == CHILD and not(child.awaited)) worker else IDLE,
      child' = if (h == CHILD) IDLE else { ...child, awaited: false },
      place' = place, attempts' = attempts, refusals' = refusals,
      sameStore, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
    }
  }

  /** The worker sets an event aside whose attempts are used up. */
  action park = {
    nondet e = EVENTS.filter(c => not(guided) or c == SCHEDULE[idx].event).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "park",
      worker.pc == "idle",
      waits(e),
      attempts.get(e) == MAX_ATTEMPTS,
      lets(child, e),
      place' = place.set(e, "parked"),
      attempts' = attempts, sameCounts, sameStore, sameHands, sameLooks, samePulse,
      idx' = if (guided) idx + 1 else idx,
      act' = "park",
    }
  }

  action step = any {
    write, lose, turnStore, claim, delegate, childTakes, fact, line, pulse, gaps,
    childEnds, settle, crash, park,
  }
}

// The four modules below begin in a part of the nine initial states each and in all
// of them together. `noEventLost` is checked in them, since one check of all nine
// takes too long.

module modelFirstEnd {
  import outbox.* from "./model"
  import machine(rule = NO_RULE, STARTS = Set("fresh", "refused", "ended"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module modelInterrupted {
  import outbox.* from "./model"
  import machine(rule = NO_RULE, STARTS = Set("orphaned", "worn"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module modelParkedStart {
  import outbox.* from "./model"
  import machine(rule = NO_RULE, STARTS = Set("aside", "behindParked"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module modelTwoEnds {
  import outbox.* from "./model"
  import machine(rule = NO_RULE, STARTS = Set("echoed", "behindLost"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module model {
  import outbox.* from "./model"
  import machine(rule = NO_RULE, STARTS = INITIAL_STATES, guided = false, INITIAL = "", SCHEDULE = []).*
}
