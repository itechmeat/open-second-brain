// I4, hand-over continuity: a device that became owner through a release
// runs no replay window until it holds the coverage the release names, that
// window's admission and the shard offset; after a forced take it continues
// from the newest coverage it holds. A release reads the pending request
// and appends its record in two steps, so a crash can fall between them.
module handoverRow {
  import dream_records.* from "../records"

  pure val VARIANTS = Set("warm", "cold")
  pure val WRITE_WHO_VALUES = Set(1)
  pure val WRITE_A_VALUES = Set(4)
  pure val DELIVER_WHO_VALUES = Set(0, 1)
  pure val DELIVER_A_VALUES = Set(0, 1)
  pure val DELIVER_B_VALUES = Set(0)
  pure val LOOK_WHO_VALUES = Set(0)
  pure val GATE_WHO_VALUES = Set(0)
  pure val STARTPASS_WHO_VALUES = Set(0)
  pure val RELINQUISH_WHO_VALUES = Set(0)
  pure val RELEASE_WHO_VALUES = Set(0)
  pure val RELEASE_A_VALUES = Set(0)
  pure val SETUNREADABLE_WHO_VALUES = Set(0)
  pure val SETUNREADABLE_A_VALUES = Set(0, 1)
  pure val DELIVERREPLAY_WHO_VALUES = Set(1)
  pure val DELIVERREPLAY_A_VALUES = Set(0, 1)
  pure val DELIVERSHARD_WHO_VALUES = Set(1)
  pure val DELIVERSHARD_A_VALUES = Set(0, 1)
  pure val RUNWINDOW_WHO_VALUES = Set(1)
  pure val RUNWINDOW_A_VALUES = Set(0, 1, 2)
  pure val CRASH_WHO_VALUES = Set(0)
  pure val SETLOCK_WHO_VALUES = Set(0)
  pure val SETLOCK_A_VALUES = Set(0)

  type HFold = { owner: int, via: int, pend: int }
  pure val HINIT: HFold = { owner: -1, via: 0, pend: 0 }
  pure val HVIA_NONE = 0
  pure val HVIA_FORCE = 2
  pure val HVIA_RELEASE = 4
  pure val HVIA_REQUEST = 3

  type State = {
    wF1: bool,
    released: bool,
    releasing: bool,
    releaseCovered: int,
    releaseCrashed: bool,
    d0F1: bool,
    unread0: bool,
    d1C0: bool,
    d1Rel: bool,
    coverage0: int,
    coverage1: int,
    admission0: int,
    admission1: int,
    offset0: int,
    offset1: int,
    badWindow: bool,
    releaseWaitSeen: bool,
  }
  type Next = { enabled: bool, st: State, record: str }

  pure def startTime(choice: str): int = 0

  pure def initState(choice: str, rule: str): State = {
    val initial = if (choice == "warm") 1 else 0
    {
      wF1: false,
      released: false,
      releasing: false,
      releaseCovered: NO_WINDOW,
      releaseCrashed: false,
      d0F1: false,
      unread0: false,
      d1C0: false,
      d1Rel: false,
      coverage0: initial,
      coverage1: NO_WINDOW,
      admission0: initial,
      admission1: NO_WINDOW,
      offset0: initial,
      offset1: 0,
      badWindow: false,
      releaseWaitSeen: false,
    }
  }

  pure def stepH(f: HFold, code: int): HFold =
    if (code == 0) (if (f.owner == -1) { ...f, owner: 0 } else f)
    else if (code == 1) (if (f.owner != 1) { ...f, owner: 1, via: HVIA_FORCE, pend: 0 } else f)
    else if (code == 2) {
      if (f.owner == -1) { ...f, owner: 1, via: HVIA_REQUEST, pend: 0 }
      else if (f.owner != 1) { ...f, pend: 1 }
      else f
    } else if (code == 3) {
      if (f.owner == -1) { ...f, owner: 1, via: HVIA_REQUEST, pend: 0 }
      else if (f.owner != 1) { ...f, pend: 2 }
      else f
    } else if (code == 4) {
      if (f.owner != -1 and f.pend == 2)
        { ...f, owner: 1, via: HVIA_RELEASE, pend: 0 }
      else f
    } else f

  pure def fold0(st: State): HFold = {
    val s0 = HINIT
    val s1 = stepH(s0, 0)
    val forced = if (st.d0F1) stepH(s1, 1) else s1
    val s2 = stepH(forced, 2)
    val s3 = stepH(s2, 3)
    if (st.released) stepH(s3, 4) else s3
  }

  pure def fold1(st: State): HFold = {
    val s0 = HINIT
    val s1 = if (st.d1C0) stepH(s0, 0) else s0
    val s2 = if (st.wF1) stepH(s1, 1) else s1
    val s3 = stepH(s2, 2)
    val s4 = stepH(s3, 3)
    if (st.d1Rel) stepH(s4, 4) else s4
  }

  pure def maxInt(x: int, y: int): int = if (x > y) x else y

  pure def readyAt(st: State): bool =
    st.releaseCovered == NO_WINDOW
      or (st.coverage1 >= st.releaseCovered
        and st.admission1 >= st.releaseCovered
        and st.offset1 >= 1)

  pure def apply(
    choice: str, st: State, act: str, who: int, a: int, b: int, rule: str,
  ): Next = {
    if (act == "write") {
      if (who == 1 and not(st.wF1))
        { enabled: true, record: F1, st: { ...st, wF1: true } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "deliver") {
      val sym =
        if (who == 1 and a == 0 and not(st.d1C0)) C0
        else if (who == 1 and a == 0 and st.d1C0 and st.released and not(st.d1Rel)) L2
        else if (who == 0 and a == 1 and st.wF1 and not(st.d0F1)) F1
        else "-"
      if (sym == F1)
        { enabled: true, record: F1, st: { ...st, d0F1: true } }
      else if (sym == C0)
        { enabled: true, record: C0, st: { ...st, d1C0: true } }
      else if (sym == L2)
        { enabled: true, record: L2, st: { ...st, d1Rel: true } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "release") {
      if (not(st.releasing)) {
        val before = fold0(st)
        if (who == 0 and not(st.released) and before.owner == 0 and before.pend != 0)
          { enabled: true, record: "release-read", st: { ...st, releasing: true } }
        else { enabled: false, st: st, record: "-" }
      } else {
        val again = fold0(st)
        val stillOwed = again.owner == 0 and again.pend != 0
        if (who == 0 and rule != SKIP_SECOND_READ and (not(stillOwed) or st.unread0))
          { enabled: true, record: "release-none", st: { ...st, releasing: false } }
        else if (who == 0)
          { enabled: true, record: "release-append",
            st: { ...st, released: true, releasing: false,
                  releaseCovered: st.coverage0 } }
        else { enabled: false, st: st, record: "-" }
      }
    } else if (act == "deliverReplay") {
      if (who == 1 and a == 0)
        { enabled: true, record: "replay",
          st: { ...st,
                coverage1: maxInt(st.coverage1, st.coverage0),
                admission1: maxInt(st.admission1, st.admission0) } }
      else if (who == 1 and a == 1)
        { enabled: true, record: "coverage",
          st: { ...st, coverage1: maxInt(st.coverage1, st.coverage0) } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "setUnreadable") {
      if (who == 0 and (a == 0 or a == 1))
        { enabled: true, record: "unreadable", st: { ...st, unread0: a == 1 } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "deliverShard") {
      if (who == 1 and (a == 0 or a == 1))
        { enabled: true, record: "shard",
          st: { ...st, offset1: maxInt(st.offset1, a) } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "runWindow") {
      if (who == 1 and (a == 0 or a == 1 or a == 2)) {
        val before = fold1(st)
        val newest = st.coverage1
        val ready = readyAt(st)
        val ownerOk = before.owner == 1
        val releaseWait = before.via == HVIA_RELEASE and st.released and not(ready)
          and rule != SKIP_WAIT_FOR_SYNC
        val forceBehind = before.via == HVIA_FORCE and a <= newest
        val ran = ownerOk and not(releaseWait) and not(forceBehind)
        val bad = ran and
          ((before.via == HVIA_RELEASE and not(ready))
            or (before.via == HVIA_FORCE and a <= newest))
        val waitSeen = before.via == HVIA_RELEASE and not(ready) and not(ran)
        { enabled: true, record: if (ran) "ran" else "waits",
          st: { ...st,
                coverage1: if (ran) maxInt(newest, a) else newest,
                badWindow: st.badWindow or bad,
                releaseWaitSeen: st.releaseWaitSeen or waitSeen } }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "crash") {
      if (who == 0)
        { enabled: true, record: "crash",
          st: { ...st,
                releaseCrashed: st.releaseCrashed or st.releasing,
                releasing: false } }
      else { enabled: false, st: st, record: "-" }
    } else { enabled: false, st: st, record: "-" }
  }

  pure def holdsRule(choice: str, st: State, rule: str): bool = not(st.badWindow)
  pure def reached(st: State): bool = st.releaseWaitSeen
  pure def crashReached(st: State): bool = st.releaseCrashed
}

module handoverMachine {
  import dream_records.* from "../records"
  import handoverRow.* from "./handover"

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var choice: str
  var st: State
  var idx: int
  var act: str
  var reader: int
  var record: str

  action init = {
    nondet picked = VARIANTS.filter(c => not(guided) or c == INITIAL).oneOf()
    val s0 = initState(picked, rule)
    all {
      choice' = picked,
      st' = s0,
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = "-",
    }
  }

  action write = {
    nondet who = WRITE_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = WRITE_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    val res = apply(choice, st, "write", who, a, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "write",
      res.enabled,
      choice' = choice,
      st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "write",
      reader' = who,
      record' = res.record,
    }
  }

  action deliver = {
    nondet who = DELIVER_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = DELIVER_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    nondet b = DELIVER_B_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].b).oneOf()
    val res = apply(choice, st, "deliver", who, a, b, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      res.enabled,
      choice' = choice,
      st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      reader' = who,
      record' = res.record,
    }
  }

  action look = {
    nondet who = LOOK_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val res = apply(choice, st, "look", who, 0, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "look",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "look",
      reader' = who, record' = res.record,
    }
  }

  action gate = {
    nondet who = GATE_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val res = apply(choice, st, "gate", who, 0, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "gate",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "gate",
      reader' = who, record' = res.record,
    }
  }

  action startPass = {
    nondet who = STARTPASS_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val res = apply(choice, st, "startPass", who, 0, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "startPass",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "startPass",
      reader' = who, record' = res.record,
    }
  }

  action relinquish = {
    nondet who = RELINQUISH_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val res = apply(choice, st, "relinquish", who, 0, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "relinquish",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "relinquish",
      reader' = who, record' = res.record,
    }
  }

  action release = {
    nondet who = RELEASE_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = RELEASE_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    val res = apply(choice, st, "release", who, a, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "release",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "release",
      reader' = who, record' = res.record,
    }
  }

  action setUnreadable = {
    nondet who = SETUNREADABLE_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = SETUNREADABLE_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    val res = apply(choice, st, "setUnreadable", who, a, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "setUnreadable",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "setUnreadable",
      reader' = who, record' = res.record,
    }
  }

  action deliverReplay = {
    nondet who = DELIVERREPLAY_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = DELIVERREPLAY_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    val res = apply(choice, st, "deliverReplay", who, a, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "deliverReplay",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "deliverReplay",
      reader' = who, record' = res.record,
    }
  }

  action deliverShard = {
    nondet who = DELIVERSHARD_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = DELIVERSHARD_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    val res = apply(choice, st, "deliverShard", who, a, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "deliverShard",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "deliverShard",
      reader' = who, record' = res.record,
    }
  }

  action runWindow = {
    nondet who = RUNWINDOW_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = RUNWINDOW_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    val res = apply(choice, st, "runWindow", who, a, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "runWindow",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "runWindow",
      reader' = who, record' = res.record,
    }
  }

  action crash = {
    nondet who = CRASH_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    val res = apply(choice, st, "crash", who, 0, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      reader' = who, record' = res.record,
    }
  }

  action setLock = {
    nondet who = SETLOCK_WHO_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet a = SETLOCK_A_VALUES.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    val res = apply(choice, st, "setLock", who, a, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "setLock",
      res.enabled, choice' = choice, st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "setLock",
      reader' = who, record' = res.record,
    }
  }

  action step = any {
    write, deliver, look, gate, startPass, relinquish, release,
    setUnreadable, deliverReplay, deliverShard, runWindow, crash, setLock,
  }
  val rowHolds = holdsRule(choice, st, rule)
  val rowReached = reached(st)
  val rowCrash = crashReached(st)
}

module handoverModel {
  import dream_records.* from "../records"
  import handoverRow.* from "./handover"
  import handoverMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val handoverContinuity = rowHolds
  val handoverUnreached = not(rowReached)
  val crashUnreached = not(rowCrash)
}

module handoverControl {
  import dream_records.* from "../records"
  import handoverRow.* from "./handover"
  import handoverMachine(rule = SKIP_WAIT_FOR_SYNC, guided = false, INITIAL = "", SCHEDULE = []).*
  val handoverContinuity = rowHolds
}

/** What the append of a release rests on: the second read under the pass lock. */
module handoverReleaseModel {
  import dream_records.* from "../records"
  import handoverRow.* from "./handover"
  import handoverMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val releaseSound = not(record == "release-append" and (st.d0F1 or st.unread0))
  val releaseNoneUnreached = not(record == "release-none" and st.d0F1)
  val releaseUnreadUnreached = not(record == "release-none" and st.unread0 and not(st.d0F1))
}

module handoverReleaseControl {
  import dream_records.* from "../records"
  import handoverRow.* from "./handover"
  import handoverMachine(rule = SKIP_SECOND_READ, guided = false, INITIAL = "", SCHEDULE = []).*
  val releaseSound = not(record == "release-append" and (st.d0F1 or st.unread0))
}

/** A device that holds the coverage a release names and not its admission waits. */
module handoverAdmissionWitness {
  import dream_records.* from "../records"
  import handoverRow.* from "./handover"
  import handoverMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val admissionWaitUnreached = not(act == "runWindow" and record == "waits" and st.d1Rel
    and st.coverage1 >= st.releaseCovered and st.admission1 < st.releaseCovered)
}
