// I2, local gate soundness: a device passes the live gate only if its own
// fold names it owner, the look handed no pending request over, a
// non-forced claim waited one look, forced and unbound roles pass at once,
// and unreadable owner records refuse. The gate folds compact owner facts
// over the held records and records each pass's facts in the observation
// summary the invariant reads.
module gateRow {
  import dream_records.* from "../records"

  pure val VARIANTS = Set("fresh", "noted")
  pure val WRITE_WHO_VALUES = Set(1)
  pure val WRITE_A_VALUES = Set(1, 3, 5)
  pure val DELIVER_WHO_VALUES = Set(0)
  pure val DELIVER_A_VALUES = Set(1)
  pure val DELIVER_B_VALUES = Set(0)
  pure val LOOK_WHO_VALUES = Set(0)
  pure val GATE_WHO_VALUES = Set(0, 1)
  pure val STARTPASS_WHO_VALUES = Set(0, 1)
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
  pure val SETLOCK_WHO_VALUES = Set(0)
  pure val SETLOCK_A_VALUES = Set(0, 1, 2)

  type GFold = { owner: int, via: int, since: int, pend: int }
  pure val GINIT: GFold = { owner: -1, via: 0, since: 0, pend: 0 }
  pure val VIA_NONE = 0
  pure val VIA_CLAIM = 1
  pure val VIA_FORCE = 2
  pure val VIA_REQUEST = 3
  pure val VIA_RELEASE = 4

  type State = {
    wc1: bool,
    wf1: bool,
    wr1: bool,
    h0c1: bool,
    h0f1: bool,
    h0r1: bool,
    relL1: bool,
    seen0: int,
    seen1: int,
    unread0: bool,
    ticket0: int,
    ticket1: int,
    lockHolder: int,
    lockLive: bool,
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
      h0c1: false,
      h0f1: false,
      h0r1: false,
      relL1: false,
      seen0: if (choice == "noted") 1 else 0,
      seen1: 0,
      unread0: false,
      ticket0: 0,
      ticket1: 0,
      lockHolder: NULL_DEV,
      lockLive: false,
      bad: false,
      claimPassSeen: false,
    }

  pure def seenOf(st: State, device: int): int =
    if (device == 0) st.seen0 else st.seen1

  pure def setSeen(st: State, device: int, value: int): State =
    if (device == 0) { ...st, seen0: value } else { ...st, seen1: value }

  pure def ticketOf(st: State, device: int): int =
    if (device == 0) st.ticket0 else st.ticket1

  pure def setTicket(st: State, device: int, value: int): State =
    if (device == 0) { ...st, ticket0: value } else { ...st, ticket1: value }

  pure def gStepFold(f: GFold, code: int): GFold =
    if (code == 0) (if (f.owner == -1) { ...f, owner: 0, via: VIA_CLAIM, since: 1 } else f)
    else if (code == 1) (if (f.owner == -1) { ...f, owner: 1, via: VIA_CLAIM, since: 2 } else f)
    else if (code == 2) (if (f.owner != 1) { ...f, owner: 1, via: VIA_FORCE, since: 3, pend: 0 } else f)
    else if (code == 3) {
      if (f.owner == -1) { ...f, owner: 1, via: VIA_REQUEST, since: 4, pend: 0 }
      else if (f.owner != 1) { ...f, pend: 1 }
      else f
    } else if (code == 4) {
      if (f.owner != -1 and f.pend == 1)
        { ...f, owner: 1, via: VIA_RELEASE, since: 5, pend: 0 }
      else f
    } else f

  pure def foldDevice(st: State, device: int): GFold = {
    val s0 = GINIT
    val s1 = if (device == 0) gStepFold(s0, 0) else s0
    val s2 =
      if (device == 0) (if (st.h0c1) gStepFold(s1, 1) else s1)
      else (if (st.wc1) gStepFold(s1, 1) else s1)
    val s3 =
      if (device == 0) (if (st.h0f1) gStepFold(s2, 2) else s2)
      else (if (st.wf1) gStepFold(s2, 2) else s2)
    val s4 =
      if (device == 0) (if (st.h0r1) gStepFold(s3, 3) else s3)
      else (if (st.wr1) gStepFold(s3, 3) else s3)
    if (device == 0 and st.relL1) gStepFold(s4, 4) else s4
  }

  pure def apply(
    choice: str, st: State, act: str, who: int, a: int, b: int, rule: str,
  ): Next = {
    if (act == "write") {
      if (who == 1 and (a == 1 or a == 3 or a == 5)) {
        if (a == 1 and not(st.wc1))
          { enabled: true, record: C1, st: { ...st, wc1: true } }
        else if (a == 3 and not(st.wf1))
          { enabled: true, record: F1, st: { ...st, wf1: true } }
        else if (a == 5 and not(st.wr1))
          { enabled: true, record: R1, st: { ...st, wr1: true } }
        else { enabled: false, st: st, record: "-" }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "deliver") {
      val sym =
        if (st.wc1 and not(st.h0c1)) C1
        else if (st.wf1 and not(st.h0f1)) F1
        else if (st.wr1 and not(st.h0r1)) R1 else "-"
      if (who == 0 and a == 1 and sym != "-") {
        val st2 =
          if (sym == C1) { ...st, h0c1: true }
          else if (sym == F1) { ...st, h0f1: true }
          else { ...st, h0r1: true }
        { enabled: true, record: sym, st: st2 }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "gate") {
      if (who == 0 or who == 1) {
        val before = foldDevice(st, who)
        val canRel = who == 0 and not(st.unread0) and before.owner == 0
          and before.pend == 1 and not(st.lockLive) and not(st.relL1)
        val stRel = if (canRel) { ...st, relL1: true } else st
        val after = foldDevice(stRel, who)
        val unread = who == 0 and st.unread0
        val isClaim = after.owner == who and after.via == VIA_CLAIM
          and after.since != 0
        val seenBefore = isClaim and seenOf(st, who) == after.since
        val seen2 =
          if (isClaim and not(seenBefore) and rule != NO_CLAIM_SETTLE)
            setSeen(stRel, who, after.since)
          else stRel
        val seenNow = isClaim and seenOf(seen2, who) == after.since
        val mode =
          if (canRel) 0
          else if (after.owner == -1) 2
          else if (after.owner != who) 0
          else if (after.via == VIA_CLAIM and not(seenBefore)
            and rule != NO_CLAIM_SETTLE) 0
          else 1
        val passed = not(unread) and mode != 0
        val badPass = passed and
          (unread or canRel or
            (if (after.owner == -1) false
             else after.owner != who or (after.via == VIA_CLAIM and not(seenBefore))))
        val claimPass = passed and after.owner == who and after.via == VIA_CLAIM
          and seenBefore
        { enabled: true, record: if (passed) "pass" else "refuse",
          st: { ...seen2,
                ticket0: if (who == 0) mode else seen2.ticket0,
                ticket1: if (who == 1) mode else seen2.ticket1,
                bad: seen2.bad or badPass,
                claimPassSeen: seen2.claimPassSeen or claimPass,
                relL1: seen2.relL1 or canRel } }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "startPass") {
      if (who == 0 or who == 1) {
        val mode = ticketOf(st, who)
        val before = foldDevice(st, who)
        val unread = who == 0 and st.unread0
        val isClaim = before.owner == who and before.via == VIA_CLAIM
          and before.since != 0
        val seenNow = isClaim and seenOf(st, who) == before.since
        val settled = not(isClaim) or seenNow or rule == NO_CLAIM_SETTLE
        val lockBlocked = st.lockLive and st.lockHolder != who
        val passed = not(unread) and mode != 0 and not(lockBlocked)
          and (if (before.owner == -1) mode == 2
               else before.owner == who and settled)
        val badPass = passed and
          (unread or mode == 0 or
            (if (before.owner == -1) mode != 2
             else before.owner != who or (before.via == VIA_CLAIM and not(seenNow))))
        { enabled: mode != 0, record: if (passed) "pass" else "refuse",
          st: { ...st,
                ticket0: if (who == 0) 0 else st.ticket0,
                ticket1: if (who == 1) 0 else st.ticket1,
                lockHolder: if (passed) who else st.lockHolder,
                lockLive: if (passed) true else st.lockLive,
                bad: st.bad or badPass } }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "setUnreadable") {
      if (who == 0 and (a == 0 or a == 1))
        { enabled: true, record: "unreadable", st: { ...st, unread0: a == 1 } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "setLock") {
      if (who == 0 and (a == 0 or a == 1 or a == 2))
        { enabled: true, record: "lock",
          st: { ...st,
                lockHolder: if (a == 0) NULL_DEV else who,
                lockLive: a == 1 } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "crash") {
      if (who == 0)
        { enabled: true, record: "crash",
          st: { ...st, ticket0: 0,
                lockLive: if (st.lockHolder == 0) false else st.lockLive } }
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
