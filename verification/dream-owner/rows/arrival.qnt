// I1, convergence, over the order of arrival. Devices 1 and 2 keep the place
// at which each owner record reached them, and one repeated delivery. Device
// 0 only writes: its two records are on its shard from the start, which loses
// no order, because no other device can tell when they were written. A
// device's fold takes the records of its set in one written order and does
// not read the places of arrival, so two devices with equal sets name the
// same owner, pending request and outcomes by construction: the row does not
// show that a fold sorts (`invariants.md`). ARRIVAL_ORDER folds in the order
// of arrival and applies a repeated record again.
module arrivalRow {
  import dream_records.* from "../records"

  pure val VARIANTS = Set("a-first", "b-first")
  pure val WRITE_WHO_VALUES = Set(1, 2)
  pure val WRITE_A_VALUES = Set(0)
  pure val DELIVER_WHO_VALUES = Set(1, 2)
  pure val DELIVER_A_VALUES = DEVICES
  pure val DELIVER_B_VALUES = Set(0, 1)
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

  /**
   * One device: how many records of each shard it holds, always a prefix, and
   * the place at which each record first arrived, 0 for one it does not hold.
   */
  type Dev = {
    zero: int,
    one: int,
    two: int,
    c0: int,
    c1: int,
    r1: int,
    r2: int,
    l0: int,
    count: int,
    again: int,
    againAfter: int,
  }
  type State = { d1: Dev, d2: Dev }
  type Next = { enabled: bool, st: State, record: str }

  pure def startTime(choice: str): int = 0

  pure val NO_REPEAT = 99
  pure val EMPTY: Dev =
    { zero: 0, one: 0, two: 0, c0: 0, c1: 0, r1: 0, r2: 0, l0: 0, count: 0, again: NO_REPEAT, againAfter: 0 }

  pure def initState(choice: str, rule: str): State =
    { d1: EMPTY, d2: EMPTY }

  /** Device 0 claimed and gave the role up, device 1 claims and asks, device 2 asks. */
  pure def seqLen(dev: int): int = if (dev == 2) 1 else 2
  pure def codeOfSeq(dev: int, i: int): int =
    if (dev == 0) (if (i == 0) K_C0 else K_L0)
    else if (dev == 1) (if (i == 0) K_C1 else K_R1)
    else K_R2_OF_2
  pure def symOf(code: int): str =
    if (code == K_C0) C0 else if (code == K_L0) L0 else if (code == K_C1) C1
    else if (code == K_R1) R1 else R2

  pure def devOf(st: State, device: int): Dev = if (device == 1) st.d1 else st.d2

  pure def setDev(st: State, device: int, d: Dev): State =
    if (device == 1) { ...st, d1: d } else { ...st, d2: d }

  /** How many records the sender has on its own shard. */
  pure def writtenOf(st: State, sender: int): int =
    if (sender == 0) seqLen(0) else heldOf(devOf(st, sender), sender)

  /** How many records of the sender's shard the device holds. */
  pure def heldOf(d: Dev, sender: int): int =
    if (sender == 0) d.zero else if (sender == 1) d.one else d.two

  pure def arrive(d: Dev, code: int): Dev = {
    val place = d.count + 1
    if (code == K_C0) { ...d, zero: 1, c0: place, count: place }
    else if (code == K_C1) { ...d, one: 1, c1: place, count: place }
    else if (code == K_R1) { ...d, one: 2, r1: place, count: place }
    else if (code == K_R2_OF_2) { ...d, two: 1, r2: place, count: place }
    else { ...d, zero: 2, l0: place, count: place }
  }

  pure def apply(
    choice: str, st: State, act: str, who: int, a: int, b: int, rule: str,
  ): Next = {
    val own = devOf(st, who)
    if (act == "write") {
      val len = heldOf(own, who)
      val code = codeOfSeq(who, len)
      if (len < seqLen(who))
        { enabled: true, record: symOf(code), st: setDev(st, who, arrive(own, code)) }
      else { enabled: false, st: st, record: "-" }
    } else if (act == "deliver") {
      val have = heldOf(own, a)
      if (a != who and b == 0 and have < writtenOf(st, a)) {
        val code = codeOfSeq(a, have)
        { enabled: true, record: symOf(code), st: setDev(st, who, arrive(own, code)) }
      } else if (a != who and b == 1 and have > 0 and own.again == NO_REPEAT) {
        val code = codeOfSeq(a, have - 1)
        { enabled: true, record: "repeat",
          st: setDev(st, who, { ...own, again: code, againAfter: own.count }) }
      } else { enabled: false, st: st, record: "-" }
    } else { enabled: false, st: st, record: "-" }
  }

  pure def foldHeld(held: bool, code: int, f: OwnerFold, rule: str): OwnerFold =
    if (held) stepFold(f, code, rule) else f

  /**
   * The store's order, written out and not computed from the places of
   * arrival: the two claims race, the requests and the relinquish follow. Each fold has a name: the checker copies an argument to every
   * place that uses it, so nested calls would grow with each record.
   */
  pure def foldSorted(choice: str, d: Dev, rule: str): OwnerFold = {
    val a = foldHeld(d.zero >= 1, K_C0, INIT_FOLD, rule)
    val ab = foldHeld(d.one >= 1, K_C1, a, rule)
    val b = foldHeld(d.one >= 1, K_C1, INIT_FOLD, rule)
    val ba = foldHeld(d.zero >= 1, K_C0, b, rule)
    val claims = if (choice == "b-first") ba else ab
    val asked = foldHeld(d.one >= 2, K_R1, claims, rule)
    val both = foldHeld(d.two >= 1, K_R2_OF_2, asked, rule)
    foldHeld(d.zero >= 2, K_L0, both, rule)
  }

  /** The record that arrived at a place, and a repeat that came right after it. */
  pure def foldPlace(d: Dev, place: int, f: OwnerFold, rule: str): OwnerFold = {
    val once = if (d.c0 == place) stepFold(f, K_C0, rule)
      else if (d.c1 == place) stepFold(f, K_C1, rule)
      else if (d.r1 == place) stepFold(f, K_R1, rule)
      else if (d.r2 == place) stepFold(f, K_R2_OF_2, rule)
      else if (d.l0 == place) stepFold(f, K_L0, rule)
      else f
    if (d.again != NO_REPEAT and d.againAfter == place) stepFold(once, d.again, rule) else once
  }

  pure def foldArrived(d: Dev, rule: str): OwnerFold = {
    val f1 = foldPlace(d, 1, INIT_FOLD, rule)
    val f2 = foldPlace(d, 2, f1, rule)
    val f3 = foldPlace(d, 3, f2, rule)
    val f4 = foldPlace(d, 4, f3, rule)
    foldPlace(d, 5, f4, rule)
  }

  pure def foldOf(choice: str, d: Dev, rule: str): OwnerFold =
    if (rule == ARRIVAL_ORDER) foldArrived(d, rule) else foldSorted(choice, d, rule)

  /** The two devices hold the same set of records: equal prefixes of every shard. */
  pure def sameHeld(d: Dev, e: Dev): bool =
    d.zero == e.zero and d.one == e.one and d.two == e.two

  pure def sameOrder(d: Dev, e: Dev): bool =
    d.c0 == e.c0 and d.c1 == e.c1 and d.r1 == e.r1 and d.r2 == e.r2 and d.l0 == e.l0

  pure def sameFold(x: OwnerFold, y: OwnerFold): bool =
    sameOwner(x, y) and samePending(x, y) and sameOutcomes(x, y)

  pure def holdsRule(choice: str, st: State, rule: str): bool =
    not(sameHeld(st.d1, st.d2))
      or sameFold(foldOf(choice, st.d1, rule), foldOf(choice, st.d2, rule))

  /** The two devices hold the same set, which reached them in two orders. */
  pure def reached(st: State): bool =
    sameHeld(st.d1, st.d2) and not(sameOrder(st.d1, st.d2))

  pure def crashReached(st: State): bool = false
}

module arrivalMachine {
  import dream_records.* from "../records"
  import arrivalRow.* from "./arrival"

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

module arrivalModel {
  import dream_records.* from "../records"
  import arrivalRow.* from "./arrival"
  import arrivalMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val convergenceArrival = rowHolds
  val arrivalUnreached = not(rowReached)
  val crashUnreached = not(rowCrash)
}

module arrivalControl {
  import dream_records.* from "../records"
  import arrivalRow.* from "./arrival"
  import arrivalMachine(rule = ARRIVAL_ORDER, guided = false, INITIAL = "", SCHEDULE = []).*
  val convergenceArrival = rowHolds
}
