// One row of the rule lifecycle model: retireKeepsRow declares durable
// records, their fold and the predicates; retireKeepsMachine is the same
// bounded machine in every row.
module retireKeepsRow {
  import records.* from "../records"

  pure val RETIRE_AS_REMOVAL = "retireAsRemoval"
  pure val VARIANTS = Set("single", "double")
  pure val READERS = Set(1, 2)
  pure val RECORDS = Set(
    "retire-agent", "retire-human", "retire-model",
    "merge-agent", "supersede-agent", "expire-agent", "tombstone-agent",
    "forget", "create", "evidence-2",
  )

  type Reg = { value: str, auth: str, stamp: int, rec: str, kind: str }
  type Scene = {
    ex: Reg,
    words: Reg,
    principle: Reg,
    status: Reg,
    reason: Reg,
    cw: Reg,
    life: Reg,
    sawRetire: bool,
    forgot: bool,
    recreated: bool,
    evidenceRecords: int,
  }
  type Obs = {
    exists: bool,
    words: str,
    principle: str,
    status: str,
    reason: str,
    evidence: int,
    wordsFromContent: str,
    evidenceFromRecords: int,
    sawRetire: bool,
    forgot: bool,
    recreated: bool,
    retired: bool,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str], records: int -> List[Stored] }
  type Next = { enabled: bool, st: State }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-", kind: "-" }

  pure def setReg(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (better(auth, stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure val START: Scene = {
    ex: { ...EMPTY_REG, value: "no" },
    words: EMPTY_REG,
    principle: EMPTY_REG,
    status: EMPTY_REG,
    reason: EMPTY_REG,
    cw: EMPTY_REG,
    life: { ...EMPTY_REG, value: "1" },
    sawRetire: false,
    forgot: false,
    recreated: false,
    evidenceRecords: 0,
  }

  pure def recFor(x: str, now: int): Stored =
    if (x == "retire-agent")
      { id: "R-agent", kind: "retire", auth: "agent", stamp: now,
        value: "stale-no-evidence", extra: "-", target: "K" }
    else if (x == "retire-human")
      { id: "R-human", kind: "retire", auth: "human", stamp: now,
        value: "user-rejected", extra: "-", target: "K" }
    else if (x == "retire-model")
      { id: "R-model", kind: "retire", auth: "model", stamp: now,
        value: "stale-no-evidence", extra: "-", target: "K" }
    else if (x == "merge-agent")
      { id: "M-agent", kind: "merge", auth: "agent", stamp: now,
        value: "merged-into", extra: "-", target: "K" }
    else if (x == "supersede-agent")
      { id: "S-agent", kind: "supersede", auth: "agent", stamp: now,
        value: "superseded-by-context", extra: "-", target: "K" }
    else if (x == "expire-agent")
      { id: "E-agent", kind: "expire", auth: "agent", stamp: now,
        value: "expired-unconfirmed", extra: "-", target: "K" }
    else if (x == "tombstone-agent")
      { id: "T-agent", kind: "tombstone", auth: "agent", stamp: now,
        value: "superseded-by-context", extra: "-", target: "K" }
    else if (x == "forget")
      { id: "F", kind: "remove", auth: "agent", stamp: now,
        value: "", extra: "-", target: "K" }
    else if (x == "create")
      { id: "N", kind: "create", auth: "agent", stamp: now,
        value: "W2", extra: "P2", target: "2" }
    else if (x == "evidence-2")
      { id: "V3", kind: "evidence", auth: "agent", stamp: now,
        value: "applied", extra: "1", target: "K" }
    else NO_REC

  pure def initialRecords(choice: str): List[Stored] = {
    val k: Stored = { id: "K", kind: "set", auth: "agent", stamp: 0,
      value: "W", extra: "P1", target: "K" }
    val v1: Stored = { id: "V1", kind: "evidence", auth: "agent", stamp: 0,
      value: "applied", extra: "1", target: "K" }
    val v2: Stored = { id: "V2", kind: "evidence", auth: "agent", stamp: 1,
      value: "applied", extra: "1", target: "K" }
    if (choice == "double") [k, v1, v2] else [k, v1]
  }

  pure def evidenceIn(rs: List[Stored], life: str): int =
    rs.foldl(0, (n, rr) =>
      if (rr.kind == "evidence" and rr.extra == life) n + 1 else n)

  pure def stepFold(acc: Scene, rr: Stored, rule: str): Scene =
    if (rr.kind == "set") {
      val ex = setReg(acc.ex, "yes", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(acc.words, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      val principle = setReg(acc.principle, rr.extra, rr.auth, rr.stamp, rr.id, rr.kind)
      val status = setReg(acc.status, "confirmed", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(acc.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
      val cw = setReg(acc.cw, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      { ...acc, ex: ex, words: words, principle: principle, status: status,
        reason: reason, cw: cw }
    } else if (rr.kind == "create") {
      val ex = setReg(acc.ex, "yes", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(acc.words, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      val principle = setReg(acc.principle, rr.extra, rr.auth, rr.stamp, rr.id, rr.kind)
      val status = setReg(acc.status, "confirmed", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(acc.reason, "-", rr.auth, rr.stamp, rr.id, rr.kind)
      val cw = setReg(acc.cw, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      val life = setReg(acc.life, rr.target, rr.auth, rr.stamp, rr.id, rr.kind)
      { ...acc, ex: ex, words: words, principle: principle, status: status,
        reason: reason, cw: cw, life: life, recreated: true,
        evidenceRecords: if (rr.target == acc.life.value) acc.evidenceRecords else 0 }
    } else if (rr.kind == "evidence") {
      if (rr.extra == acc.life.value) { ...acc, evidenceRecords: acc.evidenceRecords + 1 }
      else acc
    } else if (rr.kind == "remove") {
      val ex = setReg(acc.ex, "no", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(acc.words, "", rr.auth, rr.stamp, rr.id, rr.kind)
      val principle = setReg(acc.principle, "", rr.auth, rr.stamp, rr.id, rr.kind)
      val status = setReg(acc.status, "none", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(acc.reason, "", rr.auth, rr.stamp, rr.id, rr.kind)
      { ...acc, ex: ex, words: words, principle: principle, status: status,
        reason: reason, forgot: true }
    } else if (rr.kind == "retire" and rule == RETIRE_AS_REMOVAL) {
      val ex = setReg(acc.ex, "no", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(acc.words, "", rr.auth, rr.stamp, rr.id, rr.kind)
      val principle = setReg(acc.principle, "", rr.auth, rr.stamp, rr.id, rr.kind)
      val status = setReg(acc.status, "none", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(acc.reason, "", rr.auth, rr.stamp, rr.id, rr.kind)
      { ...acc, ex: ex, words: words, principle: principle, status: status,
        reason: reason, sawRetire: true }
    } else if (rr.kind == "retire" or rr.kind == "merge" or rr.kind == "supersede"
      or rr.kind == "expire" or rr.kind == "tombstone") {
      val status = setReg(acc.status, "retired", rr.auth, rr.stamp, rr.id, rr.kind)
      val reason = setReg(acc.reason, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      { ...acc, status: status, reason: reason, sawRetire: true }
    } else acc

  pure def view(sc: Scene, rs: List[Stored]): Obs =
    {
      exists: sc.ex.value == "yes",
      words: sc.words.value,
      principle: sc.principle.value,
      status: sc.status.value,
      reason: sc.reason.value,
      evidence: if (sc.ex.value == "yes") sc.evidenceRecords else 0,
      wordsFromContent: sc.cw.value,
      evidenceFromRecords: evidenceIn(rs, sc.life.value),
      sawRetire: sc.sawRetire,
      forgot: sc.forgot,
      recreated: sc.recreated,
      retired: sc.status.value == "retired",
    }

  pure def initState(choice: str, rule: str): State = {
    val recs = initialRecords(choice)
    val sc = recs.foldl(START, (acc, rr) => stepFold(acc, rr, rule))
    { facts: READERS.mapBy(_ => sc), seen: READERS.mapBy(_ => idsOf(recs)),
      records: READERS.mapBy(_ => dedupRecs(recs)) }
  }

  pure def applyDeliver(
    choice: str, st: State, r: int, x: str, now: int, rule: str,
  ): Next = {
    if (not(RECORDS.contains(x)) or not(READERS.contains(r))) { enabled: false, st: st }
    else {
      val id0 = recFor(x, now).id
      if (st.seen.get(r).contains(id0)) { enabled: true, st: st }
      else {
        val rr = recFor(x, now + st.seen.get(r).size())
        val sc = stepFold(st.facts.get(r), rr, rule)
        { enabled: true,
          st: { facts: st.facts.set(r, sc),
                seen: st.seen.set(r, st.seen.get(r).union(Set(rr.id))),
                records: st.records.set(r, appendRecord(st.records.get(r), rr)) } }
      }
    }
  }

  pure def holdsOne(o: Obs): bool =
    if (o.sawRetire and not(o.forgot) and not(o.recreated))
      o.exists and o.words == o.wordsFromContent
        and o.evidence == o.evidenceFromRecords
    else true

  pure def holds(s: State): bool =
    READERS.forall(r => holdsOne(view(s.facts.get(r), s.records.get(r))))

  pure def reached(s: State): bool =
    READERS.exists(r => {
      val o = view(s.facts.get(r), s.records.get(r))
      o.sawRetire and o.exists and o.words == o.wordsFromContent
        and o.evidence == o.evidenceFromRecords and o.status == "retired"
        and not(o.forgot) and not(o.recreated)
    })

  pure def createReached(s: State): bool = false
  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool = false
  pure def limitDReached(s: State): bool = false
}

module retireKeepsMachine {
  import records.* from "../records"
  import retireKeepsRow.* from "./retireKeeps"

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

module retireKeepsModel {
  import records.* from "../records"
  import retireKeepsRow.* from "./retireKeeps"
  import retireKeepsMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val retireKeeps = holds(st)
  val retireKeepsUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module retireKeepsControl {
  import records.* from "../records"
  import retireKeepsRow.* from "./retireKeeps"
  import retireKeepsMachine(rule = RETIRE_AS_REMOVAL, guided = false, INITIAL = "", SCHEDULE = []).*
  val retireKeeps = holds(st)
}
