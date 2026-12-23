// I3, quiescent agreement: once every record is delivered to every device,
// every device the fold names owner has looked since, and no request is
// pending, every device names the same owner and outcome, and within one
// ownership period at most one request is granted. Period grants are
// counted from the folded outcomes, never set by a granting branch, and
// the fold is the shared fold of records.qnt.
module quiescenceRow {
  import dream_records.* from "../records"

  pure val VARIANTS = Set("dirty", "clean", "split")
  pure val WRITE_WHO_VALUES = Set(1)
  pure val WRITE_A_VALUES = Set(0)
  pure val DELIVER_WHO_VALUES = DEVICES
  pure val DELIVER_A_VALUES = DEVICES
  pure val DELIVER_B_VALUES = Set(0)
  pure val LOOK_WHO_VALUES = DEVICES
  pure val GATE_WHO_VALUES = Set(0)
  pure val STARTPASS_WHO_VALUES = Set(0)
  pure val RELINQUISH_WHO_VALUES = Set(0)
  pure val RELEASE_WHO_VALUES = Set(0)
  pure val RELEASE_A_VALUES = Set(0)
  pure val SETUNREADABLE_WHO_VALUES = Set(0)
  pure val SETUNREADABLE_A_VALUES = Set(0)
  pure val DELIVERREPLAY_WHO_VALUES = Set(0)
  pure val DELIVERREPLAY_A_VALUES = Set(0)
  pure val DELIVERSHARD_WHO_VALUES = Set(0)
  pure val DELIVERSHARD_A_VALUES = Set(0)
  pure val RUNWINDOW_WHO_VALUES = Set(0)
  pure val RUNWINDOW_A_VALUES = Set(0)
  pure val CRASH_WHO_VALUES = Set(0)
  pure val SETLOCK_WHO_VALUES = Set(0)
  pure val SETLOCK_A_VALUES = Set(0, 1)

  type State = {
    w0: int,
    w1: int,
    rel: int,
    p01: int,
    p10: int,
    p20: int,
    p21: int,
    w2: int,
    p02: int,
    p12: int,
    d0: bool,
    d1: bool,
    d2: bool,
    lockLive: bool,
  }
  type Next = { enabled: bool, st: State, record: str }

  pure def startTime(choice: str): int = 0

  pure def initState(choice: str, rule: str): State = {
    val dirty = choice == "dirty"
    {
      w0: 1,
      w1: if (choice == "split") 1 else 2,
      rel: 0,
      p01: 0,
      p10: 1,
      p20: 1,
      p21: 0,
      w2: if (choice == "split") 1 else 0,
      p02: 0,
      p12: 0,
      d0: dirty,
      d1: dirty,
      d2: dirty,
      lockLive: false,
    }
  }

  pure def pref(st: State, sender: int, device: int): int =
    if (sender == 0)
      (if (device == 0) st.w0 else if (device == 1) st.p10 else st.p20)
    else if (sender == 1)
      (if (device == 0) st.p01 else if (device == 1) st.w1 else st.p21)
    else
      (if (device == 0) st.p02 else if (device == 1) st.p12 else st.w2)

  pure def setPref(st: State, sender: int, device: int, value: int): State =
    if (sender == 0)
      (if (device == 0) { ...st, w0: value }
       else if (device == 1) { ...st, p10: value } else { ...st, p20: value })
    else if (sender == 1)
      (if (device == 0) { ...st, p01: value }
       else if (device == 1) { ...st, w1: value } else { ...st, p21: value })
    else
      (if (device == 0) { ...st, p02: value }
       else if (device == 1) { ...st, p12: value } else { ...st, w2: value })

  /** Whether device 2 wrote the second request; it never writes another record. */
  pure def split(st: State): bool = st.w2 == 1
  /** How many records device 1 holds of itself once it wrote its forced claim. */
  pure def forcedLen(st: State): int = if (split(st)) 2 else 3

  pure def dirtyOf(st: State, device: int): bool =
    if (device == 0) st.d0 else if (device == 1) st.d1 else st.d2

  pure def setDirty(st: State, device: int, value: bool): State =
    if (device == 0) { ...st, d0: value }
    else if (device == 1) { ...st, d1: value } else { ...st, d2: value }

  pure def relSymOf(code: int): str =
    if (code == 1) L0 else if (code == 2) L1 else if (code == 3) L2 else "-"

  pure def qFoldAt(st: State, device: int, rule: str): OwnerFold = {
    val q0 = pref(st, 0, device)
    val q1 = pref(st, 1, device)
    val s0 = INIT_FOLD
    val s1 = if (q0 >= 1) stepFold(s0, K_C0, rule) else s0
    val s2 = if (q1 >= 1) stepFold(s1, K_R1, rule) else s1
    val s3 =
      if (split(st)) (if (pref(st, 2, device) >= 1) stepFold(s2, K_R2_OF_2, rule) else s2)
      else (if (q1 >= 2) stepFold(s2, K_R2, rule) else s2)
    val s4 = if (q1 >= forcedLen(st)) stepFold(s3, K_F1, rule) else s3
    val relCode = if (q0 >= 2) st.rel else 0
    if (relCode == 1) stepFold(s4, K_L0, rule)
    else if (relCode == 2) stepFold(s4, K_L1, rule)
    else if (relCode == 3)
      (if (split(st)) stepFold(s4, K_L2_TO_2, rule) else stepFold(s4, K_L2, rule))
    else s4
  }

  pure def apply(
    choice: str, st: State, act: str, who: int, a: int, b: int, rule: str,
  ): Next = {
    if (act == "write") {
      if (who == 1 and st.w1 < forcedLen(st))
        { enabled: true, record: F1,
          st: { ...st, w1: forcedLen(st), d1: true } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "deliver") {
      if (DEVICES.contains(who) and DEVICES.contains(a) and a != who) {
        val have = pref(st, a, who)
        val total = pref(st, a, a)
        if (have < total)
          { enabled: true, record: "deliver",
            st: setDirty(setPref(st, a, who, have + 1), who, true) }
        else { enabled: false, st: st, record: "-" }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "look") {
      if (DEVICES.contains(who)) {
        // Only device 0 releases, so only its fold is read.
        val before = qFoldAt(st, 0, rule)
        val relCode =
          if (before.pend == 1) 2 else if (before.pend == 2) 3 else 0
        val canRel = who == 0 and before.owner == 0 and relCode != 0
          and not(st.lockLive) and st.w0 == 1
        val st2 = if (canRel) { ...st, w0: 2, rel: relCode } else st
        val st3 = setDirty(st2, who, false)
        { enabled: true, record: if (canRel) relSymOf(relCode) else "look", st: st3 }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "relinquish") {
      if (who == 0) {
        val before = qFoldAt(st, 0, rule)
        if (before.owner == 0 and st.w0 == 1)
          { enabled: true, record: L0, st: { ...st, w0: 2, rel: 1, d0: true } }
        else { enabled: false, st: st, record: "-" }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "setLock") {
      if (who == 0 and (a == 0 or a == 1))
        { enabled: true, record: "lock", st: { ...st, lockLive: a == 1 } }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "crash") {
      if (who == 0)
        { enabled: true, record: "crash",
          st: { ...st, d0: true, lockLive: false } }
      else { enabled: false, st: st, record: "-" }
    } else { enabled: false, st: st, record: "-" }
  }

  pure def isComplete(st: State): bool =
    DEVICES.forall(d =>
      pref(st, 0, d) == st.w0 and pref(st, 1, d) == st.w1
        and pref(st, 2, d) == st.w2)

  pure def periodOkFold(f: OwnerFold): bool = {
    val g1 = f.out1 == OUT_GRANTED
    val g2 = f.out2 == OUT_GRANTED
    val samePeriod = g1 and g2 and f.p1 == f.p2
    val other1 =
      if (g1 and f.out2 != OUT_NONE and f.p2 == f.p1) f.out2 == OUT_LOST else true
    val other2 =
      if (g2 and f.out1 != OUT_NONE and f.p1 == f.p2) f.out1 == OUT_LOST else true
    val pendingGone =
      if (f.pend == 0)
        f.out1 != OUT_PENDING and f.out2 != OUT_PENDING
      else true
    not(samePeriod) and other1 and other2 and pendingGone
  }

  pure def quiescent(st: State, rule: str): bool = {
    val f0 = qFoldAt(st, 0, rule)
    val f1 = qFoldAt(st, 1, rule)
    val f2 = qFoldAt(st, 2, rule)
    val complete = isComplete(st)
    val pendingNone = f0.pend == 0 and f1.pend == 0 and f2.pend == 0
    val looked0 = if (f0.owner == NULL_DEV) true else not(dirtyOf(st, f0.owner))
    val looked1 = if (f1.owner == NULL_DEV) true else not(dirtyOf(st, f1.owner))
    val looked2 = if (f2.owner == NULL_DEV) true else not(dirtyOf(st, f2.owner))
    complete and pendingNone and looked0 and looked1 and looked2
  }

  pure def sameFold(a: OwnerFold, b: OwnerFold): bool =
    a.owner == b.owner and a.out1 == b.out1 and a.out2 == b.out2
      and a.pend == b.pend

  pure def holdsRule(choice: str, st: State, rule: str): bool = {
    val f0 = qFoldAt(st, 0, rule)
    val f1 = qFoldAt(st, 1, rule)
    val f2 = qFoldAt(st, 2, rule)
    val periodOk = periodOkFold(f0) and periodOkFold(f1) and periodOkFold(f2)
    val agreement = sameFold(f0, f1) and sameFold(f0, f2)
    periodOk and (if (quiescent(st, rule)) agreement else true)
  }

  pure def reached(st: State): bool = {
    val f0 = qFoldAt(st, 0, NO_RULE)
    val f1 = qFoldAt(st, 1, NO_RULE)
    val f2 = qFoldAt(st, 2, NO_RULE)
    quiescent(st, NO_RULE)
      and (f0.out1 == OUT_GRANTED or f0.out2 == OUT_GRANTED
        or f1.out1 == OUT_GRANTED or f1.out2 == OUT_GRANTED
        or f2.out1 == OUT_GRANTED or f2.out2 == OUT_GRANTED)
  }

  pure def crashReached(st: State): bool = false
}

module quiescenceMachine {
  import dream_records.* from "../records"
  import quiescenceRow.* from "./quiescence"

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

module quiescenceModel {
  import dream_records.* from "../records"
  import quiescenceRow.* from "./quiescence"
  import quiescenceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val quiescentAgreement = rowHolds
  val quiescentUnreached = not(rowReached)
  val crashUnreached = not(rowCrash)
}

module quiescenceControl {
  import dream_records.* from "../records"
  import quiescenceRow.* from "./quiescence"
  import quiescenceMachine(rule = GRANT_IMMEDIATE, guided = false, INITIAL = "", SCHEDULE = []).*
  val quiescentAgreement = rowHolds
}

/** Requests of two devices, the first superseded and the second granted. */
module quiescenceSplitWitness {
  import dream_records.* from "../records"
  import quiescenceRow.* from "./quiescence"
  import quiescenceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val supersededUnreached = not(split(st) and quiescent(st, NO_RULE)
    and qFoldAt(st, 0, NO_RULE).out1 == OUT_LOST and qFoldAt(st, 0, NO_RULE).out2 == OUT_GRANTED)
}
