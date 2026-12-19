// I1, convergence: two devices whose folded owner-record sets are equal
// name the same owner, pending request and request outcomes. The machine
// writes each device's shard records in order, delivers a longer prefix of
// a sender's shard to a receiver, and folds each device's held record set;
// DEVICE_ORDER folds in a device-dependent order instead of the one store
// order every device uses.
module convergenceRow {
  import dream_records.* from "../records"

  pure val VARIANTS = Set("a-first", "b-first")
  pure val WRITE_WHO_VALUES = Set(0, 1)
  pure val WRITE_A_VALUES = Set(0)
  pure val DELIVER_WHO_VALUES = Set(0, 1, 2)
  pure val DELIVER_A_VALUES = Set(0, 1)
  pure val DELIVER_B_VALUES = Set(0)
  pure val LOOK_WHO_VALUES = Set(0)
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
  pure val SETLOCK_A_VALUES = Set(0)

  type State = {
    w0: int,
    w1: int,
    p01: int,
    p10: int,
    p20: int,
    p21: int,
  }
  type Next = { enabled: bool, st: State, record: str }

  pure def startTime(choice: str): int = 0

  pure def initState(choice: str, rule: str): State =
    { w0: 1, w1: 0, p01: 0, p10: 1, p20: 1, p21: 0 }

  pure def seqLen(dev: int): int = if (dev == 0) 2 else if (dev == 1) 4 else 0

  pure def symOfSeq(dev: int, i: int): str =
    if (dev == 0)
      (if (i == 0) C0 else if (i == 1) L0 else "-")
    else if (dev == 1)
      (if (i == 0) C1 else if (i == 1) F1 else if (i == 2) R1
       else if (i == 3) R2 else "-")
    else "-"

  pure def written(st: State, dev: int): int =
    if (dev == 0) st.w0 else if (dev == 1) st.w1 else 0

  pure def pref(st: State, sender: int, device: int): int =
    if (sender == 0)
      (if (device == 0) st.w0 else if (device == 1) st.p10 else st.p20)
    else
      (if (device == 0) st.p01 else if (device == 1) st.w1 else st.p21)

  pure def setPref(st: State, sender: int, device: int, value: int): State =
    if (sender == 0)
      (if (device == 0) { ...st, w0: value }
       else if (device == 1) { ...st, p10: value } else { ...st, p20: value })
    else
      (if (device == 0) { ...st, p01: value }
       else if (device == 1) { ...st, w1: value } else { ...st, p21: value })

  pure def apply(
    choice: str, st: State, act: str, who: int, a: int, b: int, rule: str,
  ): Next = {
    if (act == "write") {
      val len = written(st, who)
      if ((who == 0 or who == 1) and len < seqLen(who)) {
        val st2 = setPref(st, who, who, len + 1)
        { enabled: true, record: symOfSeq(who, len), st: st2 }
      } else { enabled: false, st: st, record: "-" }
    } else if (act == "deliver") {
      if (DEVICES.contains(who) and (a == 0 or a == 1) and a != who) {
        val have = pref(st, a, who)
        val total = written(st, a)
        if (have < total)
          { enabled: true, record: symOfSeq(a, have),
            st: setPref(st, a, who, have + 1) }
        else { enabled: false, st: st, record: "-" }
      } else { enabled: false, st: st, record: "-" }
    } else { enabled: false, st: st, record: "-" }
  }

  type Sum = { owner: int, pend: int, out1: int, out2: int }
  pure val SUMS: Sum = { owner: -1, pend: 0, out1: 0, out2: 0 }
  pure val PEND = 1
  pure val PEND1 = 1
  pure val PEND2 = 2
  pure val GRANT = 2
  pure val LOST = 3

  pure def stepSum(s: Sum, sym: str, rule: str): Sum =
    if (sym == C0) (if (s.owner == -1) { ...s, owner: 0 } else s)
    else if (sym == C1) (if (s.owner == -1) { ...s, owner: 1 } else s)
    else if (sym == F1) (if (s.owner != 1) { ...s, owner: 1, pend: 0 } else s)
    else if (sym == R1) {
      if (s.owner == -1) { ...s, owner: 1, out1: GRANT }
      else if (s.owner != 1) {
        if (rule == GRANT_IMMEDIATE) { ...s, out1: GRANT }
        else { ...s, out1: PEND, pend: PEND1, out2: if (s.pend == PEND2) LOST else s.out2 }
      } else s
    } else if (sym == R2) {
      if (s.owner == -1) { ...s, owner: 1, out2: GRANT }
      else if (s.owner != 1) {
        if (rule == GRANT_IMMEDIATE) { ...s, out2: GRANT }
        else { ...s, out2: PEND, pend: PEND2, out1: if (s.pend == PEND1) LOST else s.out1 }
      } else s
    } else if (sym == L0) {
      if (s.owner == -1) s
      else { ...s, owner: -1, pend: 0,
        out1: if (s.pend == PEND1) LOST else s.out1,
        out2: if (s.pend == PEND2) LOST else s.out2 }
    } else s

  pure def foldCanonical(choice: str, p0: int, p1: int, rule: str): Sum = {
    val s0 = SUMS
    val s1 =
      if (choice == "b-first") {
        val t = if (p1 >= 1) stepSum(s0, C1, rule) else s0
        if (p0 >= 1) stepSum(t, C0, rule) else t
      } else {
        val t = if (p0 >= 1) stepSum(s0, C0, rule) else s0
        if (p1 >= 1) stepSum(t, C1, rule) else t
      }
    val s2 = if (p1 >= 2) stepSum(s1, F1, rule) else s1
    val s3 = if (p1 >= 3) stepSum(s2, R1, rule) else s2
    val s4 = if (p1 >= 4) stepSum(s3, R2, rule) else s3
    if (p0 >= 2) stepSum(s4, L0, rule) else s4
  }

  pure def foldReverse(p0: int, p1: int, rule: str): Sum = {
    val s0 = SUMS
    val s1 = if (p0 >= 2) stepSum(s0, L0, rule) else s0
    val s2 = if (p1 >= 4) stepSum(s1, R2, rule) else s1
    val s3 = if (p1 >= 3) stepSum(s2, R1, rule) else s2
    val s4 = if (p1 >= 2) stepSum(s3, F1, rule) else s3
    val s5 = if (p1 >= 1) stepSum(s4, C1, rule) else s4
    if (p0 >= 1) stepSum(s5, C0, rule) else s5
  }

  pure def foldOf(choice: str, device: int, p0: int, p1: int, rule: str): Sum =
    if (rule == DEVICE_ORDER and device != 0)
      foldReverse(p0, p1, rule)
    else foldCanonical(choice, p0, p1, rule)

  pure def sameSum(x: Sum, y: Sum): bool =
    x.owner == y.owner and x.pend == y.pend
      and x.out1 == y.out1 and x.out2 == y.out2

  pure def sameHeld(st: State, d: int, e: int): bool =
    pref(st, 0, d) == pref(st, 0, e) and pref(st, 1, d) == pref(st, 1, e)

  pure def pairOk(choice: str, st: State, d: int, e: int, rule: str): bool =
    sameSum(
      foldOf(choice, d, pref(st, 0, d), pref(st, 1, d), rule),
      foldOf(choice, e, pref(st, 0, e), pref(st, 1, e), rule),
    )

  pure def holdsRule(choice: str, st: State, rule: str): bool =
    (if (sameHeld(st, 0, 1)) pairOk(choice, st, 0, 1, rule) else true)
      and (if (sameHeld(st, 0, 2)) pairOk(choice, st, 0, 2, rule) else true)
      and (if (sameHeld(st, 1, 2)) pairOk(choice, st, 1, 2, rule) else true)

  pure def hasOwner(st: State, d: int): bool =
    pref(st, 0, d) + pref(st, 1, d) > 0
      and foldOf("a-first", d, pref(st, 0, d), pref(st, 1, d), NO_RULE).owner != -1

  pure def reached(st: State): bool =
    (if (sameHeld(st, 0, 1)) hasOwner(st, 0) else false)
      or (if (sameHeld(st, 0, 2)) hasOwner(st, 0) else false)
      or (if (sameHeld(st, 1, 2)) hasOwner(st, 1) else false)

  pure def crashReached(st: State): bool = false
}

module convergenceMachine {
  import dream_records.* from "../records"
  import convergenceRow.* from "./convergence"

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

module convergenceModel {
  import dream_records.* from "../records"
  import convergenceRow.* from "./convergence"
  import convergenceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val convergence = rowHolds
  val convergenceUnreached = not(rowReached)
  val crashUnreached = not(rowCrash)
}

module convergenceControl {
  import dream_records.* from "../records"
  import convergenceRow.* from "./convergence"
  import convergenceMachine(rule = DEVICE_ORDER, guided = false, INITIAL = "", SCHEDULE = []).*
  val convergence = rowHolds
}
