// I2, local gate soundness: a device passes the live gate only if its own
// fold names it owner, the look handed no pending request over, a
// non-forced claim waited one look, forced and unbound roles pass at once,
// and unreadable owner records refuse. The gate folds compact owner facts
// over the held records and records each pass's facts in the observation
// summary the invariant reads.
module gateRow {
  import dream_records.* from "../records"

  pure val VARIANTS = Set("fresh", "noted")
  pure val WRITE_WHO_VALUES = Set(1, 2)
  pure val WRITE_A_VALUES = Set(1, 3, 5, 7)
  pure val DELIVER_WHO_VALUES = Set(0, 1, 2)
  pure val DELIVER_A_VALUES = Set(0, 1, 2)
  pure val DELIVER_B_VALUES = Set(0)
  pure val LOOK_WHO_VALUES = Set(0)
  pure val GATE_WHO_VALUES = Set(0, 1, 2)
  pure val STARTPASS_WHO_VALUES = Set(0, 1, 2)
  pure val RELINQUISH_WHO_VALUES = Set(0)
  pure val RELEASE_WHO_VALUES = Set(0)
  pure val RELEASE_A_VALUES = Set(0)
  pure val SETUNREADABLE_WHO_VALUES = Set(0)
  pure val SETUNREADABLE_A_VALUES = Set(0, 1)
  pure val DELIVERREPLAY_WHO_VALUES = Set(0)
  pure val DELIVERREPLAY_A_VALUES = Set(0)
  pure val DELIVERSHARD_WHO_VALUES = Set(0)
  pure val DELIVERSHARD_A_VALUES = Set(0)
  pure val RUNWINDOW_WHO_VALUES = Set(0)
  pure val RUNWINDOW_A_VALUES = Set(0)
  pure val CRASH_WHO_VALUES = Set(0)
  pure val SETLOCK_WHO_VALUES = Set(0, 1, 2)
  pure val SETLOCK_A_VALUES = Set(0, 1, 2)

  pure val WRITE_C1 = 1
  pure val WRITE_F1 = 3
  pure val WRITE_R1 = 5
  pure val WRITE_R2 = 7

  type GFold = { owner: int, since: int, pend: int }
  pure val GINIT: GFold = { owner: -1, since: 0, pend: 0 }
  pure val CLAIM_FOLD: GFold = { owner: 0, since: 1, pend: 0 }
  pure val CLAIM_SINCE_C0 = 1
  pure val CLAIM_SINCE_C1 = 2
  pure def isClaimFold(f: GFold): bool =
    f.owner != -1 and (f.since == CLAIM_SINCE_C0 or f.since == CLAIM_SINCE_C1)

  type State = {
    wc1: bool,
    wf1: bool,
    wr1: bool,
    wr2: bool,
    oc1: int,
    of1: int,
    or1: int,
    p01: int,
    p02: int,
    p10: int,
    relL1: bool,
    relL2: bool,
    r2BeforeRel: bool,
    seen0: int,
    seen1: int,
    seen2: int,
    unread0: bool,
    ticket0: int,
    ticket1: int,
    ticket2: int,
    lock0: bool,
    lock1: bool,
    lock2: bool,
    bad: bool,
    claimPassSeen: bool,
  }
  type Next = { enabled: bool, st: State, record: str }

  pure def startTime(choice: str): int = 0

  pure def initState(choice: str, rule: str): State =
    {
      wc1: false,
      wf1: false,
      wr1: false,
      wr2: false,
      oc1: 0,
      of1: 0,
      or1: 0,
      p01: 0,
      p02: 0,
      p10: 0,
      relL1: false,
      relL2: false,
      r2BeforeRel: false,
      seen0: if (choice == "noted") 1 else 0,
      seen1: 0,
      seen2: 0,
      unread0: false,
      ticket0: 0,
      ticket1: 0,
      ticket2: 0,
      lock0: false,
      lock1: false,
      lock2: false,
      bad: false,
      claimPassSeen: false,
    }

  pure def seenOf(st: State, device: int): int =
    if (device == 0) st.seen0 else if (device == 1) st.seen1 else st.seen2

  pure def setSeen(st: State, device: int, value: int): State =
    if (device == 0) { ...st, seen0: value }
    else if (device == 1) { ...st, seen1: value }
    else { ...st, seen2: value }

  pure def ticketOf(st: State, device: int): int =
    if (device == 0) st.ticket0 else if (device == 1) st.ticket1 else st.ticket2

  pure def setTicket(st: State, device: int, value: int): State =
    if (device == 0) { ...st, ticket0: value }
    else if (device == 1) { ...st, ticket1: value }
    else { ...st, ticket2: value }

  pure def lockOf(st: State, device: int): bool =
    if (device == 0) st.lock0 else if (device == 1) st.lock1 else st.lock2

  pure def setLockOf(st: State, device: int, value: bool): State =
    if (device == 0) { ...st, lock0: value }
    else if (device == 1) { ...st, lock1: value }
    else { ...st, lock2: value }

  pure def writtenCount(st: State): int =
    (if (st.wc1) 1 else 0) + (if (st.wf1) 1 else 0)
      + (if (st.wr1) 1 else 0)

  pure def device2Written(st: State): int = if (st.wr2) 1 else 0

  pure def codeAtOrder(st: State, order: int): int =
    if (st.wc1 and st.oc1 == order) 1
    else if (st.wf1 and st.of1 == order) 2
    else if (st.wr1 and st.or1 == order) 3
    else 0

  pure def recordAt(st: State, order: int): str =
    if (st.wc1 and st.oc1 == order) C1
    else if (st.wf1 and st.of1 == order) F1
    else if (st.wr1 and st.or1 == order) R1
    else "-"

  pure def gStepFold(f: GFold, code: int): GFold =
    if (code == 1) (if (f.owner == -1) { owner: 1, since: 2, pend: 0 } else f)
    else if (code == 2) (if (f.owner != 1) { owner: 1, since: 3, pend: 0 } else f)
    else if (code == 3) {
      if (f.owner == -1) { owner: 1, since: 4, pend: 0 }
      else if (f.owner != 1) { ...f, pend: 1 }
      else f
    } else if (code == 4) {
      if (f.owner != -1 and f.pend == 1) { owner: 1, since: 5, pend: 0 }
      else f
    } else if (code == 5) {
      if (f.owner == -1) { owner: 2, since: 6, pend: 0 }
      else if (f.owner != 2) { ...f, pend: 2 }
      else f
    } else if (code == 6) {
      if (f.owner == 0 and f.pend == 2) { owner: 2, since: 7, pend: 0 }
      else f
    } else f

  pure def foldWritten(st: State, start: GFold, limit: int): GFold = {
    val s1 = if (limit >= 1) gStepFold(start, codeAtOrder(st, 1)) else start
    val s2 = if (limit >= 2) gStepFold(s1, codeAtOrder(st, 2)) else s1
    val s3 = if (limit >= 3) gStepFold(s2, codeAtOrder(st, 3)) else s2
    if (limit >= 4) gStepFold(s3, codeAtOrder(st, 4)) else s3
  }

  pure def foldDevice(st: State, device: int): GFold = {
    if (device == 0) {
      val s2 = foldWritten(st, CLAIM_FOLD, st.p01)
      val s3 = if (st.p02 >= 1 and st.r2BeforeRel) gStepFold(s2, 5) else s2
      val s4 = if (st.relL1) gStepFold(s3, 4) else s3
      val s5 = if (st.p02 >= 1 and not(st.r2BeforeRel)) gStepFold(s4, 5) else s4
      if (st.relL2) gStepFold(s5, 6) else s5
    } else if (device == 1) {
      val s1 = if (st.p10 >= 1) CLAIM_FOLD else GINIT
      val s2 = foldWritten(st, s1, writtenCount(st))
      if (st.p10 >= 2) gStepFold(s2, 4) else s2
    } else (if (st.wr2) gStepFold(GINIT, 5) else GINIT)
  }

  pure def apply(
    choice: str, st: State, act: str, who: int, a: int, b: int, rule: str,
  ): Next = {
    if (act == "write") {
      val order = writtenCount(st) + 1
      if (who == 1 and a == WRITE_C1 and not(st.wc1))
        { enabled: true, record: C1, st: { ...st, wc1: true, oc1: order } }
      else if (who == 1 and a == WRITE_F1 and not(st.wf1))
        { enabled: true, record: F1, st: { ...st, wf1: true, of1: order } }
      else if (who == 1 and a == WRITE_R1 and not(st.wr1))
        { enabled: true, record: R1, st: { ...st, wr1: true, or1: order } }
      else if (who == 2 and a == WRITE_R2 and not(st.wr2))
        { enabled: true, record: R2, st: { ...st, wr2: true } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "deliver") {
      if (who == 0 and a == 1 and st.p01 < writtenCount(st)) {
        val sym = recordAt(st, st.p01 + 1)
        { enabled: true, record: sym, st: { ...st, p01: st.p01 + 1 } }
      } else if (who == 0 and a == 2 and st.p02 < device2Written(st)) {
        { enabled: true, record: R2, st: { ...st, p02: st.p02 + 1 } }
      } else if (who == 1 and a == 0 and st.p10 < 1 + (if (st.relL1) 1 else 0)) {
        val sym = if (st.p10 == 0) C0 else L1
        { enabled: true, record: sym, st: { ...st, p10: st.p10 + 1 } }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "gate") {
      if (who == 0 or who == 1 or who == 2) {
        if (who == 0 and st.unread0) {
          { enabled: true, record: "refuse", st: { ...st, ticket0: 0 } }
        } else {
          val before = foldDevice(st, who)
          val mayRel = who == 0 and before.owner == 0 and not(st.lock0)
          val canRel1 = mayRel and before.pend == 1 and not(st.relL1)
          val canRel2 = mayRel and before.pend == 2 and not(st.relL2)
          val canRel = canRel1 or canRel2
          val stRel = if (canRel1) { ...st, relL1: true, r2BeforeRel: st.wr2 }
            else if (canRel2) { ...st, relL2: true } else st
          val after = if (canRel1) gStepFold(before, 4)
            else if (canRel2) gStepFold(before, 6) else before
          val unread = who == 0 and st.unread0
          val isClaim = after.owner == who and isClaimFold(after) and after.since != 0
          val seenBefore = isClaim and seenOf(st, who) == after.since
          val seen2 =
            if (isClaim and not(seenBefore) and rule != NO_CLAIM_SETTLE)
              setSeen(stRel, who, after.since)
            else stRel
          val mode =
            if (canRel) 0
            else if (after.owner == -1) 2
            else if (after.owner != who) 0
            else if (isClaimFold(after) and not(seenBefore)
              and rule != NO_CLAIM_SETTLE) 0
            else 1
          val passed = not(unread) and mode != 0
          val badPass = passed and
            (unread or canRel or
              (if (after.owner == -1) false
               else after.owner != who or (isClaimFold(after) and not(seenBefore))))
          val claimPass = passed and after.owner == who and isClaimFold(after)
            and seenBefore
          { enabled: true, record: if (passed) "pass" else "refuse",
            st: { ...seen2,
                  ticket0: if (who == 0) mode else seen2.ticket0,
                  ticket1: if (who == 1) mode else seen2.ticket1,
                  ticket2: if (who == 2) mode else seen2.ticket2,
                  bad: seen2.bad or badPass,
                  claimPassSeen: seen2.claimPassSeen or claimPass } }
        }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "startPass") {
      if (who == 0 or who == 1 or who == 2) {
        val mode = ticketOf(st, who)
        val before = foldDevice(st, who)
        val unread = who == 0 and st.unread0
        val isClaim = before.owner == who and isClaimFold(before)
          and before.since != 0
        val seenNow = isClaim and seenOf(st, who) == before.since
        val settled = not(isClaim) or seenNow or rule == NO_CLAIM_SETTLE
        val lockBlocked = lockOf(st, who)
        val passed = not(unread) and mode != 0 and not(lockBlocked)
          and (if (rule == START_UNCHECKED) true
               else if (before.owner == -1) mode == 2
               else before.owner == who and mode == 1 and settled)
        val badPass = passed and
          (unread or mode == 0 or
            (if (before.owner == -1) mode != 2
             else before.owner != who or mode != 1
               or (isClaimFold(before) and not(seenNow))))
        val stNext = { ...setTicket(st, who, 0),
                       bad: st.bad or badPass }
        { enabled: mode != 0, record: if (passed) "pass" else "refuse",
          st: if (passed) setLockOf(stNext, who, true) else stNext }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "setUnreadable") {
      if (who == 0 and (a == 0 or a == 1))
        { enabled: true, record: "unreadable", st: { ...st, unread0: a == 1 } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "setLock") {
      if ((who == 0 or who == 1 or who == 2) and (a == 0 or a == 1 or a == 2))
        { enabled: true, record: "lock",
          st: setLockOf(st, who, a == 1) }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "crash") {
      if (who == 0)
        { enabled: true, record: "crash",
          st: { ...setTicket(st, 0, 0), lock0: false } }
      else if (who == 1)
        { enabled: true, record: "crash",
          st: { ...setTicket(st, 1, 0), lock1: false } }
      else if (who == 2)
        { enabled: true, record: "crash",
          st: { ...setTicket(st, 2, 0), lock2: false } }
      else { enabled: false, st: st, record: "-" }
    } else { enabled: false, st: st, record: "-" }
  }

  pure def holdsRule(choice: str, st: State, rule: str): bool = not(st.bad)
  pure def reached(st: State): bool = st.claimPassSeen
  pure def crashReached(st: State): bool = false
}

module gateMachine {
  import dream_records.* from "../records"
  import gateRow.* from "./gate"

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

module gateModel {
  import dream_records.* from "../records"
  import gateRow.* from "./gate"
  import gateMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val localGateSound = rowHolds
  val localGateUnreached = not(rowReached)
  val crashUnreached = not(rowCrash)
}

module gateControl {
  import dream_records.* from "../records"
  import gateRow.* from "./gate"
  import gateMachine(rule = NO_CLAIM_SETTLE, guided = false, INITIAL = "", SCHEDULE = []).*
  val localGateSound = rowHolds
}

/** The start of a pass that skips its second look under the pass lock. */
module gateStartControl {
  import dream_records.* from "../records"
  import gateRow.* from "./gate"
  import gateMachine(rule = START_UNCHECKED, guided = false, INITIAL = "", SCHEDULE = []).*
  val localGateSound = rowHolds
}

/** A start refused because the role moved after the gate passed. */
module gateStartWitness {
  import dream_records.* from "../records"
  import gateRow.* from "./gate"
  import gateMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val startRefusedUnreached = not(act == "startPass" and record == "refuse"
    and foldDevice(st, reader).owner != reader and foldDevice(st, reader).owner != -1)
}
