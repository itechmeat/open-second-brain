// One row of the rule lifecycle model: mergeOnceRow declares durable
// records, their fold and the predicates; mergeOnceMachine is the same
// bounded machine in every row.
module mergeOnceRow {
  import records.* from "../records"

  pure val COPY_WITHOUT_CHECK = "copyWithoutCheck"
  pure val VARIANTS = Set("fresh", "owner")
  pure val READERS = Set(1, 2)
  pure val RECORDS = Set(
    "mergeA-shared", "mergeA-private", "mergeA-complete", "retryA",
    "mergeB", "lateEvidence", "ownerStatus",
  )

  type Reg = { value: str, auth: str, stamp: int, rec: str, kind: str }
  type Scene = {
    seenE1: bool,
    seenE2: bool,
    seenEL: bool,
    cA1: int,
    cA2: int,
    cAE: int,
    cB1: int,
    cB2: int,
    cBE: int,
    compA1: bool,
    compA2: bool,
    compAE: bool,
    completedA: bool,
    completedB: bool,
    sawRetry: bool,
    firstCopiedA: bool,
    retriedInterrupted: bool,
    lateOnDropped: int,
    sawOH: bool,
    mergeReported: bool,
    dropped: Reg,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-", kind: "-" }

  pure def setReg(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (better(auth, stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure val START: Scene = {
    seenE1: false,
    seenE2: false,
    seenEL: false,
    cA1: 0,
    cA2: 0,
    cAE: 0,
    cB1: 0,
    cB2: 0,
    cBE: 0,
    compA1: false,
    compA2: false,
    compAE: false,
    completedA: false,
    completedB: false,
    sawRetry: false,
    firstCopiedA: false,
    retriedInterrupted: false,
    lateOnDropped: 0,
    sawOH: false,
    mergeReported: false,
    dropped: EMPTY_REG,
  }

  pure def retryCopyId(source: str): str =
    if (source == "E1") "CA1R" else if (source == "E2") "CA2R" else "CAER"

  pure def bCopyId(source: str): str =
    if (source == "E1") "CB1" else if (source == "E2") "CB2" else "CBE"

  pure def initialRecords(choice: str): List[Stored] = {
    val k: Stored = { id: "K", kind: "rule", auth: "none", stamp: 0,
      value: "confirmed", extra: "unpinned", target: "K" }
    val d: Stored = { id: "D", kind: "rule", auth: "none", stamp: 1,
      value: "confirmed", extra: "unpinned", target: "D" }
    val e1: Stored = { id: "E1", kind: "evidence", auth: "agent", stamp: 0,
      value: "applied", extra: "-", target: "D" }
    val e2: Stored = { id: "E2", kind: "evidence", auth: "agent", stamp: 1,
      value: "applied", extra: "-", target: "D" }
    val oh: Stored = { id: "OH", kind: "owner-status", auth: "human", stamp: 2,
      value: "confirmed", extra: "-", target: "D" }
    if (choice == "owner") [k, d, e1, e2, oh] else [k, d, e1, e2]
  }

  pure def applyStored(acc: Scene, rr: Stored): Scene =
    if (rr.kind == "rule" and rr.target == "D") {
      { ...acc, dropped: setReg(acc.dropped, rr.value, rr.auth, rr.stamp, rr.id, rr.kind) }
    } else if (rr.kind == "evidence" and rr.target == "D") {
      val e1 = acc.seenE1 or rr.id == "E1"
      val e2 = acc.seenE2 or rr.id == "E2"
      val el = acc.seenEL or rr.id == "ELATE"
      { ...acc, seenE1: e1, seenE2: e2, seenEL: el,
        lateOnDropped: if (acc.completedA) acc.lateOnDropped + 1 else acc.lateOnDropped }
    } else if (rr.kind == "copy" and rr.target == "K") {
      val first = rr.id == "CA1" or rr.id == "CA2"
      val c = { ...acc, firstCopiedA: acc.firstCopiedA or first }
      if (rr.extra == "A") {
        if (rr.value == "E1") { ...c, cA1: c.cA1 + 1 }
        else if (rr.value == "E2") { ...c, cA2: c.cA2 + 1 }
        else if (rr.value == "ELATE") { ...c, cAE: c.cAE + 1 }
        else c
      } else if (rr.extra == "B") {
        if (rr.value == "E1") { ...c, cB1: c.cB1 + 1 }
        else if (rr.value == "E2") { ...c, cB2: c.cB2 + 1 }
        else if (rr.value == "ELATE") { ...c, cBE: c.cBE + 1 }
        else c
      } else c
    } else if (rr.kind == "merge") {
      if (rr.extra == "A")
        { ...acc, completedA: true,
          compA1: acc.seenE1, compA2: acc.seenE2, compAE: acc.seenEL,
          mergeReported: true,
          dropped: setReg(acc.dropped, "retired", rr.auth, rr.stamp, rr.id, rr.kind) }
      else if (rr.extra == "B")
        { ...acc, completedB: true, mergeReported: true,
          dropped: setReg(acc.dropped, "retired", rr.auth, rr.stamp, rr.id, rr.kind) }
      else acc
    } else if (rr.kind == "owner-status" and rr.target == "D") {
      { ...acc, sawOH: true,
        dropped: setReg(acc.dropped, rr.value, rr.auth, rr.stamp, rr.id, rr.kind) }
    } else if (rr.kind == "retry") {
      // A retry follows an interrupted merge when the first attempt copied
      // evidence and did not write its retirement.
      { ...acc, sawRetry: true,
        retriedInterrupted: acc.retriedInterrupted
          or (acc.firstCopiedA and not(acc.completedA)) }
    } else acc

  pure def allSourcesCopiedA(sc: Scene): bool =
    (not(sc.seenE1) or sc.cA1 >= 1)
      and (not(sc.seenE2) or sc.cA2 >= 1)
      and (not(sc.seenEL) or sc.cAE >= 1)

  pure def sourcePresent(sc: Scene, source: str): bool =
    if (source == "E1") sc.seenE1
    else if (source == "E2") sc.seenE2
    else if (source == "ELATE") sc.seenEL else false

  pure def sourceCopiedA(sc: Scene, source: str): int =
    if (source == "E1") sc.cA1 else if (source == "E2") sc.cA2
    else if (source == "ELATE") sc.cAE else 0

  pure def copyRecord(
    prefix: str, source: str, writer: str, stamp: int, sc: Scene, rule: str,
  ): List[Stored] = {
    val present = sourcePresent(sc, source)
    val already = sourceCopiedA(sc, source)
    val want = present and (rule == COPY_WITHOUT_CHECK or already == 0)
    if (want)
      if (writer == "A")
        [{ id: retryCopyId(source), kind: "copy", auth: "agent", stamp: stamp,
          value: source, extra: "A", target: "K" }]
      else
        [{ id: bCopyId(source), kind: "copy", auth: "agent", stamp: stamp,
          value: source, extra: "B", target: "K" }]
    else []
  }

  pure def joinThree(a: List[Stored], b: List[Stored], c: List[Stored]): List[Stored] =
    a.foldl(b.foldl(c, (out, rr) => out.append(rr)), (out, rr) => out.append(rr))

  pure def recordsFor(
    x: str, sc: Scene, seen: Set[str], now: int, rule: str,
  ): List[Stored] = {
    val stamp = now + seen.size()
    if (x == "mergeA-shared")
      if (rule == COPY_WITHOUT_CHECK or sc.cA1 == 0)
        [{ id: "CA1", kind: "copy", auth: "agent", stamp: stamp,
          value: "E1", extra: "A", target: "K" }]
      else []
    else if (x == "mergeA-private")
      if (rule == COPY_WITHOUT_CHECK or sc.cA2 == 0)
        [{ id: "CA2", kind: "copy", auth: "agent", stamp: stamp,
          value: "E2", extra: "A", target: "K" }]
      else []
    else if (x == "mergeA-complete")
      [{ id: "RA", kind: "merge", auth: "agent", stamp: stamp,
        value: "merged-into", extra: "A", target: "D" }]
    else if (x == "retryA") {
      val c1 = copyRecord("A", "E1", "A", stamp, sc, rule)
      val c2 = copyRecord("A", "E2", "A", stamp, sc, rule)
      val c3 = copyRecord("A", "ELATE", "A", stamp, sc, rule)
      joinThree(c1, c2, c3).append(
        { id: "RETRY-A", kind: "retry", auth: "agent", stamp: stamp,
          value: "A", extra: "-", target: "A" }).append(
        { id: "RA", kind: "merge", auth: "agent", stamp: stamp,
          value: "merged-into", extra: "A", target: "D" })
    } else if (x == "mergeB") {
      val c1 = copyRecord("B", "E1", "B", stamp, sc, rule)
      val c2 = copyRecord("B", "E2", "B", stamp, sc, rule)
      val c3 = copyRecord("B", "ELATE", "B", stamp, sc, rule)
      joinThree(c1, c2, c3).append(
        { id: "RB", kind: "merge", auth: "agent", stamp: stamp,
          value: "merged-into", extra: "B", target: "D" })
    } else if (x == "lateEvidence")
      [{ id: "ELATE", kind: "evidence", auth: "agent", stamp: stamp,
        value: "applied", extra: "-", target: "D" }]
    else if (x == "ownerStatus")
      [{ id: "OH", kind: "owner-status", auth: "human", stamp: stamp,
        value: "confirmed", extra: "-", target: "D" }]
    else []
  }

  pure def initState(choice: str, rule: str): State = {
    val recs = initialRecords(choice)
    val sc = recs.foldl(START, (acc, rr) => applyStored(acc, rr))
    { facts: READERS.mapBy(_ => sc), seen: READERS.mapBy(_ => idsOf(recs)) }
  }

  pure def applyDeliver(
    choice: str, st: State, r: int, x: str, now: int, rule: str,
  ): Next = {
    if (not(RECORDS.contains(x)) or not(READERS.contains(r))) { enabled: false, st: st }
    else {
      val sc = st.facts.get(r)
      val seen = st.seen.get(r)
      val guardOk = if (x == "mergeA-complete") allSourcesCopiedA(sc) else true
      if (not(guardOk)) { enabled: false, st: st }
      else {
        val recs = recordsFor(x, sc, seen, now, rule)
        val sc2 = recs.foldl(sc, (acc, rr) =>
          if (seen.contains(rr.id)) acc else applyStored(acc, rr))
        val seen2 = seen.union(idsOf(recs))
        { enabled: true,
          st: { facts: st.facts.set(r, sc2), seen: st.seen.set(r, seen2) } }
      }
    }
  }

  pure def holdsOne(o: Scene): bool = {
    val unique = o.cA1 <= 1 and o.cA2 <= 1 and o.cAE <= 1
      and o.cB1 <= 1 and o.cB2 <= 1 and o.cBE <= 1
    val otherPresent = o.completedB or o.cB1 > 0 or o.cB2 > 0 or o.cBE > 0
    val once =
      if (o.completedA and not(otherPresent))
        (not(o.compA1) or o.cA1 == 1)
          and (not(o.compA2) or o.cA2 == 1)
          and (not(o.compAE) or o.cAE == 1)
      else true
    unique and once
  }

  pure def holds(s: State): bool =
    READERS.forall(r => holdsOne(s.facts.get(r)))

  pure def reached(s: State): bool =
    READERS.exists(r => {
      val o = s.facts.get(r)
      o.retriedInterrupted and o.completedA
    })

  pure def createReached(s: State): bool = false

  pure def limitAReached(s: State): bool =
    READERS.exists(r => {
      val o = s.facts.get(r)
      o.completedB and ((o.cA1 > 0 and o.cB1 > 0)
        or (o.cA2 > 0 and o.cB2 > 0) or (o.cAE > 0 and o.cBE > 0))
    })

  pure def limitBReached(s: State): bool =
    READERS.exists(r => {
      val o = s.facts.get(r)
      o.lateOnDropped > 0 and o.cAE == 0 and o.cBE == 0
    })

  pure def limitCReached(s: State): bool = false

  pure def limitDReached(s: State): bool =
    READERS.exists(r => {
      val o = s.facts.get(r)
      o.sawOH and o.mergeReported and o.dropped.value != "retired"
        and (o.cA1 + o.cA2 + o.cAE > 0)
    })
}

module mergeOnceMachine {
  import records.* from "../records"
  import mergeOnceRow.* from "./mergeOnce"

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

module mergeOnceModel {
  import records.* from "../records"
  import mergeOnceRow.* from "./mergeOnce"
  import mergeOnceMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val mergeOnce = holds(st)
  val mergeOnceUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module mergeOnceControl {
  import records.* from "../records"
  import mergeOnceRow.* from "./mergeOnce"
  import mergeOnceMachine(rule = COPY_WITHOUT_CHECK, guided = false, INITIAL = "", SCHEDULE = []).*
  val mergeOnce = holds(st)
}
