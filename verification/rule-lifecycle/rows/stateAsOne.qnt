// One row of the rule lifecycle model: stateAsOneRow declares durable
// records, their fold and the predicates; stateAsOneMachine is the same
// bounded machine in every row.
module stateAsOneRow {
  import records.* from "../records"

  pure val EACH_FIELD_ALONE = "eachFieldAlone"
  pure val VARIANTS = Set("base", "owner-rejected")
  /** One reader: what a device reads depends on the records it holds, never on another device. */
  pure val READERS = Set(1)
  pure val RECORDS = Set(
    "owner-reject", "owner-return", "trial", "owner-deadline", "trial-refresh",
    "pass-late", "owner-restore",
  )

  /** The stamp of the owner's return, a live version written after every record before it. */
  pure val RETURN_STAMP = 6

  type Reg = { value: str, auth: str, stamp: int, rec: str }
  // `rawStatus`, `rawReason` and `rawDeadline` are the plain registers,
  // `lateStatus` the status register over the records from the owner's return
  // on, `trial` the latest record that made the rule unconfirmed with its own
  // deadline and `began` the stamp of the first one that made it unconfirmed.
  // `status`, `reason` and `deadline` are what is read from them.
  type Scene = {
    rawStatus: Reg,
    lateStatus: Reg,
    returned: bool,
    rawReason: Reg,
    rawDeadline: Reg,
    trial: Reg,
    began: int,
    status: Reg,
    reason: str,
    deadline: Reg,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-" }
  pure val BASE_FACT: Reg = { value: "confirmed", auth: "none", stamp: 0, rec: "K" }
  /** A stamp after every record: no trial has begun. */
  pure val NOT_BEGUN = 999

  pure val START: Scene = {
    rawStatus: BASE_FACT,
    lateStatus: EMPTY_REG,
    returned: false,
    rawReason: EMPTY_REG,
    rawDeadline: EMPTY_REG,
    trial: EMPTY_REG,
    began: NOT_BEGUN,
    status: BASE_FACT,
    reason: "-",
    deadline: EMPTY_REG,
  }

  pure def setReg(cur: Reg, value: str, auth: str, rr: Stored): Reg =
    if (better(auth, rr.stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: rr.stamp, rec: rr.id }
    else cur

  // `value` is the status a record offers, `extra` its deadline and `auth`
  // the authority of its other fields; `target` is the authority of the
  // status, which the writer puts at the product's for a live version.
  pure def recFor(x: str): Stored =
    if (x == "owner-reject")
      { id: "H", kind: "owner-reject", auth: "human", stamp: 1,
        value: "retired", extra: "-", target: "human" }
    else if (x == "owner-return")
      { id: "B", kind: "owner-return", auth: "human", stamp: RETURN_STAMP,
        value: "confirmed", extra: "D0", target: "agent" }
    else if (x == "trial")
      { id: "T1", kind: "trial", auth: "agent", stamp: 8,
        value: "unconfirmed", extra: "D1", target: "agent" }
    else if (x == "owner-deadline")
      { id: "D", kind: "owner-deadline", auth: "human", stamp: 9,
        value: "unconfirmed", extra: "D2", target: "agent" }
    else if (x == "trial-refresh")
      { id: "T2", kind: "trial", auth: "agent", stamp: 10,
        value: "unconfirmed", extra: "D1", target: "agent" }
    else if (x == "pass-late")
      { id: "RL", kind: "pass-late", auth: "agent", stamp: 11,
        value: "retired", extra: "-", target: "agent" }
    else if (x == "owner-restore")
      { id: "S", kind: "owner-restore", auth: "agent", stamp: 12,
        value: "confirmed", extra: "-", target: "agent" }
    else NO_REC

  /** The reason the record with this identity retired the rule with; `-` is a cleared one. */
  pure def reasonOf(id: str): str =
    if (id == "H") "user-rejected"
    else if (id == "RL") "expired-unconfirmed"
    else "-"

  /**
   * The state read as one thing over the registers: a retirement ends with
   * the owner's later live version, from which on the later records decide
   * the status, a retired rule takes the reason a register holds as cleared
   * from the record that decides its status, and an unconfirmed rule has the
   * deadline of the record that made it unconfirmed unless the deadline
   * register was won since the present trial began. No record of another
   * status is stamped between two of a trial, so the trial begins with the
   * first record that names it. The control reads every field from its own
   * register.
   */
  pure def readState(sc: Scene, rule: str): Scene = {
    val asOne = rule != EACH_FIELD_ALONE
    val ended = asOne and sc.returned and sc.rawStatus.value == "retired"
      and sc.rawStatus.stamp < RETURN_STAMP
    val status = if (ended) sc.lateStatus else sc.rawStatus
    val reason =
      if (status.value != "retired") "-"
      else if (asOne and sc.rawReason.value == "-") reasonOf(status.rec)
      else sc.rawReason.value
    val own = asOne
      and sc.trial.stamp > sc.rawDeadline.stamp and sc.rawDeadline.stamp < sc.began
    val deadline =
      if (status.value != "unconfirmed") EMPTY_REG
      else if (own) sc.trial
      else sc.rawDeadline
    { ...sc, status: status, reason: reason, deadline: deadline }
  }

  pure def initialRecords(choice: str): List[Stored] = {
    val k: Stored = { id: "K", kind: "base", auth: "none", stamp: 0,
      value: "confirmed", extra: "-", target: "none" }
    if (choice == "owner-rejected") [k, recFor("owner-reject")] else [k]
  }

  /** The registers after one record. */
  pure def offer(acc: Scene, rr: Stored): Scene =
    { ...acc,
      rawStatus: setReg(acc.rawStatus, rr.value, rr.target, rr),
      lateStatus:
        if (rr.stamp >= RETURN_STAMP) setReg(acc.lateStatus, rr.value, rr.target, rr)
        else acc.lateStatus,
      returned: acc.returned or rr.kind == "owner-return" or rr.kind == "owner-restore",
      // The owner's return and restore clear the reason; no other live version names one.
      rawReason:
        if (rr.value == "retired" or rr.kind == "owner-return" or rr.kind == "owner-restore")
          setReg(acc.rawReason, reasonOf(rr.id), rr.auth, rr)
        else acc.rawReason,
      rawDeadline:
        if (rr.extra != "-") setReg(acc.rawDeadline, rr.extra, rr.auth, rr)
        else acc.rawDeadline,
      trial: if (rr.kind == "trial") setReg(acc.trial, rr.extra, rr.auth, rr) else acc.trial,
      began: if (rr.value == "unconfirmed" and rr.stamp < acc.began) rr.stamp else acc.began }

  pure def stepFold(acc: Scene, rr: Stored, rule: str): Scene =
    if (rr.kind == "base") START else readState(offer(acc, rr), rule)

  pure def initState(choice: str, rule: str): State = {
    val recs = initialRecords(choice)
    val sc = recs.foldl(START, (acc, rr) => stepFold(acc, rr, rule))
    { facts: READERS.mapBy(_ => sc), seen: READERS.mapBy(_ => idsOf(recs)) }
  }

  pure def applyDeliver(
    choice: str, st: State, r: int, x: str, now: int, rule: str,
  ): Next = {
    if (not(RECORDS.contains(x)) or not(READERS.contains(r))) { enabled: false, st: st }
    else {
      val rr = recFor(x)
      if (st.seen.get(r).contains(rr.id)) { enabled: true, st: st }
      else {
        val sc = stepFold(st.facts.get(r), rr, rule)
        { enabled: true,
          st: { facts: st.facts.set(r, sc),
                seen: st.seen.set(r, st.seen.get(r).union(Set(rr.id))) } }
      }
    }
  }

  pure def holdsOne(sc: Scene, seen: Set[str]): bool = {
    // The owner's rejection holds until the owner's return, and from the
    // return on nothing written before it decides the status. The owner's
    // restore is written after every other record and decides it as well.
    val statusOk =
      if (seen.contains("S")) sc.status.rec == "S"
      else if (sc.returned) sc.status.stamp >= RETURN_STAMP
      else if (seen.contains("H")) sc.status.rec == "H"
      else true
    // A trial has its own deadline, never the one of an earlier life, and the
    // deadline the owner set during it stays whatever refreshes the rule.
    val deadlineOk =
      if (sc.status.value != "unconfirmed") sc.deadline.value == "-"
      else if (seen.contains("D")) sc.deadline.value == "D2" and sc.deadline.rec == "D"
      else sc.deadline.value == "D1"
    // A retired rule reads with the reason of the record that retired it.
    val reasonOk = sc.reason == reasonOf(sc.status.rec)
    statusOk and deadlineOk and reasonOk
  }

  pure def holds(s: State): bool =
    READERS.forall(r => holdsOne(s.facts.get(r), s.seen.get(r)))

  /** A rule the owner rejected and brought back is on trial, and the older deadline is held at the owner's authority. */
  pure def reached(s: State): bool =
    READERS.exists(r => {
      val sc = s.facts.get(r)
      s.seen.get(r).contains("H") and sc.returned
        and sc.status.value == "unconfirmed" and sc.rawDeadline.rec == "B"
    })

  pure def createReached(s: State): bool = false
  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool = false
  pure def limitDReached(s: State): bool = false
}

module stateAsOneMachine {
  import records.* from "../records"
  import stateAsOneRow.* from "./stateAsOne"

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
    all {
      choice' = picked,
      st' = initState(picked, rule),
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = "-",
    }
  }

  action deliver = {
    nondet r = READERS.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()
    nondet x = RECORDS.filter(c => not(guided) or c == SCHEDULE[idx].record).oneOf()
    val res = applyDeliver(choice, st, r, x, 0, rule)
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      res.enabled,
      choice' = choice,
      st' = res.st,
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      reader' = r,
      record' = x,
    }
  }


  action step = any { deliver }
}

module stateAsOneModel {
  import records.* from "../records"
  import stateAsOneRow.* from "./stateAsOne"
  import stateAsOneMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val stateAsOne = holds(st)
  val stateAsOneUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module stateAsOneControl {
  import records.* from "../records"
  import stateAsOneRow.* from "./stateAsOne"
  import stateAsOneMachine(rule = EACH_FIELD_ALONE, guided = false, INITIAL = "", SCHEDULE = []).*
  val stateAsOne = holds(st)
}
