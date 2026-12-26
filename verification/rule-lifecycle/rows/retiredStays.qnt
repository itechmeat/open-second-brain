// One row of the rule lifecycle model: retiredStaysRow declares durable
// records, their fold and the predicates; retiredStaysMachine is the same
// bounded machine in every row.
module retiredStaysRow {
  import records.* from "../records"

  pure val MERGE_WITHOUT_PRESENCE = "mergeWithoutPresence"
  pure val VARIANTS = Set("fresh", "retired")
  pure val READERS = Set(1, 2)
  pure val RECORDS = Set(
    "retire-agent", "retire-model", "owner-reject", "owner-write",
    "merge-local", "merge-stale", "create", "restore",
  )

  type Reg = { value: str, auth: str, stamp: int, rec: str, kind: str }
  type Scene = {
    st: Reg,
    reason: Reg,
    words: Reg,
    principle: Reg,
    retAuth: Reg,
    everRetired: bool,
    sawLateWrite: bool,
    sawOwnerReject: bool,
    createApplied: bool,
    createNewLife: bool,
    mergeResult: str,
    badRevival: bool,
    badNewLife: bool,
  }
  type Obs = {
    status: str,
    reason: str,
    words: str,
    principle: str,
    statusWinner: str,
    statusWinnerKind: str,
    statusWinnerAuth: str,
    retireAuth: str,
    everRetired: bool,
    sawRetire: bool,
    sawLateWrite: bool,
    sawOwnerReject: bool,
    createApplied: bool,
    createNewLife: bool,
    mergeResult: str,
    badRevival: bool,
    badNewLife: bool,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-", kind: "-" }

  pure def setReg(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (better(auth, stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure val START: Scene = {
    st: EMPTY_REG,
    reason: EMPTY_REG,
    words: EMPTY_REG,
    principle: EMPTY_REG,
    retAuth: EMPTY_REG,
    everRetired: false,
    sawLateWrite: false,
    sawOwnerReject: false,
    createApplied: false,
    createNewLife: false,
    mergeResult: "-",
    badRevival: false,
    badNewLife: false,
  }

  pure def recFor(x: str): Stored =
    if (x == "retire-agent")
      { id: "R", kind: "retire", auth: "agent", stamp: 1,
        value: "stale-no-evidence", extra: "-", target: "K" }
    else if (x == "retire-model")
      { id: "RM", kind: "retire", auth: "model", stamp: 1,
        value: "stale-no-evidence", extra: "-", target: "K" }
    else if (x == "owner-reject")
      { id: "H", kind: "owner-reject", auth: "human", stamp: 1,
        value: "user-rejected", extra: "-", target: "K" }
    else if (x == "owner-write")
      { id: "O", kind: "owner-write", auth: "human", stamp: 2,
        value: "confirmed", extra: "-", target: "K" }
    else if (x == "merge-local")
      { id: "M", kind: "merge-local", auth: "agent", stamp: 3,
        value: "confirmed", extra: "-", target: "K" }
    else if (x == "merge-stale")
      { id: "X", kind: "merge-stale", auth: "agent", stamp: 4,
        value: "confirmed", extra: "-", target: "K" }
    else if (x == "create")
      { id: "C", kind: "create", auth: "agent", stamp: 5,
        value: "W2", extra: "P2", target: "K" }
    else if (x == "restore")
      { id: "S", kind: "restore", auth: "agent", stamp: 6,
        value: "confirmed", extra: "-", target: "K" }
    else NO_REC

  pure def initialRecords(choice: str): List[Stored] = {
    val k: Stored = { id: "K", kind: "set", auth: "model", stamp: 0,
      value: "W1", extra: "P1", target: "K" }
    val r: Stored = { id: "R", kind: "retire", auth: "agent", stamp: 1,
      value: "stale-no-evidence", extra: "-", target: "K" }
    if (choice == "retired") [k, r] else [k]
  }

  /**
   * A restore of the owner ends the retirements before it, one that arrives
   * later included, so the rule reads as the restore left it.
   */
  pure def readRestored(sc: Scene, restored: bool): Scene =
    if (restored and sc.st.value == "retired") {
      val back: Reg = { value: "confirmed", auth: "agent", stamp: 6, rec: "S", kind: "restore" }
      { ...sc, st: back, reason: { ...back, value: "-" } }
    } else sc

  pure def stepFold(acc: Scene, rr: Stored, rule: str): Scene = {
    val wasRetired = acc.st.value == "retired"
    val lateKind = rr.kind == "merge-local" or rr.kind == "merge-stale"
      or rr.kind == "create" or rr.kind == "owner-write"
    val base = { ...acc, sawLateWrite: acc.sawLateWrite or (acc.everRetired and lateKind) }
    val folded = if (rr.kind == "set") {
      val st = setReg(base.st, "confirmed", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(base.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(base.words, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      val principle = setReg(base.principle, rr.extra, rr.auth, rr.stamp, rr.id, rr.kind)
      { ...base, st: st, reason: reason, words: words, principle: principle }
    } else if (rr.kind == "retire" or rr.kind == "owner-reject") {
      val st = setReg(base.st, "retired", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(base.reason, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      val retAuth = setReg(base.retAuth, rr.auth, rr.auth, rr.stamp, rr.id, rr.kind)
      { ...base, st: st, reason: reason, retAuth: retAuth,
        everRetired: true,
        sawOwnerReject: base.sawOwnerReject or rr.kind == "owner-reject" }
    } else if (rr.kind == "owner-write") {
      val st = setReg(base.st, "confirmed", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(base.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
      { ...base, st: st, reason: reason }
    } else if (rr.kind == "merge-local") {
      if (wasRetired and rule != MERGE_WITHOUT_PRESENCE)
        { ...base, mergeResult: "keep-not-found" }
      else {
        val st = setReg(base.st, "confirmed", rr.auth, rr.stamp, rr.id, rr.kind)
        val reason = setReg(base.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
        { ...base, st: st, reason: reason, mergeResult: "confirmed",
          badRevival: base.badRevival or wasRetired }
      }
    } else if (rr.kind == "merge-stale") {
      val st = setReg(base.st, "confirmed", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(base.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
      val badRev = base.badRevival
        or (wasRetired and st.value != "retired" and base.retAuth.value == "human")
      { ...base, st: st, reason: reason, mergeResult: "confirmed",
        badRevival: badRev }
    } else if (rr.kind == "create") {
      val st = setReg(base.st, "confirmed", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(base.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(base.words, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      val principle = setReg(base.principle, rr.extra, rr.auth, rr.stamp, rr.id, rr.kind)
      val clean = st.value == "confirmed" and st.kind == "create"
        and reason.value == "-" and words.value == "W2"
        and principle.value == "P2" and base.retAuth.value != "human"
      if (wasRetired and base.retAuth.value != "human")
        { ...base, st: st, reason: reason, words: words, principle: principle,
          createApplied: true,
          badRevival: base.badRevival or not(clean),
          badNewLife: base.badNewLife or not(clean) }
      else
        { ...base, st: st, reason: reason, words: words, principle: principle,
          createApplied: true }
    } else if (rr.kind == "restore") {
      // The command refuses a rule that is not retired and one the owner retired.
      if (not(wasRetired) or base.retAuth.value == "human") base
      else {
        val st = setReg(base.st, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
        val reason = setReg(base.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
        { ...base, st: st, reason: reason }
      }
    } else base
    val out = readRestored(folded, acc.st.kind == "restore")
    val newLife = out.createApplied and out.everRetired
      and out.retAuth.value != "human"
      and out.st.value == "confirmed" and out.st.kind == "create"
      and out.reason.value == "-" and out.words.value == "W2"
      and out.principle.value == "P2"
    { ...out, createNewLife: newLife }
  }

  pure def view(sc: Scene): Obs =
    {
      status: sc.st.value,
      reason: sc.reason.value,
      words: sc.words.value,
      principle: sc.principle.value,
      statusWinner: sc.st.rec,
      statusWinnerKind: sc.st.kind,
      statusWinnerAuth: sc.st.auth,
      retireAuth: sc.retAuth.value,
      everRetired: sc.everRetired,
      sawRetire: sc.everRetired,
      sawLateWrite: sc.sawLateWrite,
      sawOwnerReject: sc.sawOwnerReject,
      createApplied: sc.createApplied,
      createNewLife: sc.createNewLife,
      mergeResult: sc.mergeResult,
      badRevival: sc.badRevival,
      badNewLife: sc.badNewLife,
    }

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

  pure def holdsOne(o: Obs): bool = {
    val ownerRejectHeld =
      if (o.sawOwnerReject and o.statusWinnerKind != "owner-write"
          and o.statusWinnerKind != "restore")
        o.status == "retired" and o.statusWinnerKind == "owner-reject"
      else true
    not(o.badRevival) and not(o.badNewLife) and ownerRejectHeld
  }

  pure def holds(s: State): bool =
    READERS.forall(r => holdsOne(view(s.facts.get(r))))

  pure def reached(s: State): bool =
    READERS.exists(r => {
      val o = view(s.facts.get(r))
      o.everRetired and o.sawLateWrite
    })

  pure def createReached(s: State): bool =
    READERS.exists(r => {
      val o = view(s.facts.get(r))
      o.createApplied and o.createNewLife
    })

  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool =
    READERS.exists(r => {
      val o = view(s.facts.get(r))
      o.everRetired and o.status != "retired" and o.statusWinnerKind == "merge-stale"
    })
  pure def limitDReached(s: State): bool = false
}

module retiredStaysMachine {
  import records.* from "../records"
  import retiredStaysRow.* from "./retiredStays"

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

module retiredStaysModel {
  import records.* from "../records"
  import retiredStaysRow.* from "./retiredStays"
  import retiredStaysMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val retiredStays = holds(st)
  val retiredStaysUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module retiredStaysControl {
  import records.* from "../records"
  import retiredStaysRow.* from "./retiredStays"
  import retiredStaysMachine(rule = MERGE_WITHOUT_PRESENCE, guided = false, INITIAL = "", SCHEDULE = []).*
  val retiredStays = holds(st)
}
