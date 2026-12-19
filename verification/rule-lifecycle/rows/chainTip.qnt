// One row of the rule lifecycle model: chainTipRow declares durable
// records, their fold and the predicates; chainTipMachine is the same
// bounded machine in every row.
module chainTipRow {
  import records.* from "../records"

  pure val UNKNOWN_TIP = "unknownTip"
  pure val VARIANTS = Set("d1", "d2")
  pure val READERS = Set(1, 2)
  pure val RECORDS = Set("supersede-A-B", "supersede-A-B-2", "supersede-B-A", "rule-B")

  type Reg = { value: str, auth: str, stamp: int, rec: str, kind: str }
  type Scene = {
    existsA: bool,
    existsB: bool,
    supA: Reg,
    supB: Reg,
    maxDepth: int,
    tip: str,
    steps: int,
    cycle: bool,
    resolvedAll: bool,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }
  type WAcc = {
    cur: str,
    steps: int,
    visited: Set[str],
    done: bool,
    cycle: bool,
    resolvedAll: bool,
  }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-", kind: "-" }

  pure def setReg(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (better(auth, stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure val START: Scene = {
    existsA: true,
    existsB: false,
    supA: EMPTY_REG,
    supB: EMPTY_REG,
    maxDepth: 2,
    tip: "A",
    steps: 0,
    cycle: false,
    resolvedAll: true,
  }

  pure def recFor(x: str, now: int): Stored =
    if (x == "supersede-A-B")
      { id: "SAB", kind: "supersede", auth: "agent", stamp: now,
        value: "B", extra: "-", target: "A" }
    else if (x == "supersede-A-B-2")
      { id: "SAB2", kind: "supersede", auth: "agent", stamp: now,
        value: "B", extra: "-", target: "A" }
    else if (x == "supersede-B-A")
      { id: "SBA", kind: "supersede", auth: "agent", stamp: now,
        value: "A", extra: "-", target: "B" }
    else if (x == "rule-B")
      { id: "RB", kind: "rule", auth: "agent", stamp: now,
        value: "confirmed", extra: "-", target: "B" }
    else NO_REC

  pure def initialRecords(choice: str): List[Stored] = {
    val a: Stored = { id: "A", kind: "rule", auth: "agent", stamp: 0,
      value: "confirmed", extra: "-", target: "A" }
    [a]
  }

  pure def existsNode(node: str, eB: bool, supB: str): bool =
    node == "A" or (node == "B" and (eB or supB != "-"))

  pure def supOf(node: str, supA: str, supB: str): str =
    if (node == "A") supA else if (node == "B") supB else "-"

  pure def walkOnce(w: WAcc, eB: bool, supA: str, supB: str, rule: str): WAcc =
    if (w.done) w
    else if (not(existsNode(w.cur, eB, supB))) {
      if (rule == UNKNOWN_TIP)
        { ...w, done: true, cycle: false, resolvedAll: true }
      else { ...w, done: true, cycle: false, resolvedAll: false }
    } else {
      val sup = supOf(w.cur, supA, supB)
      if (sup == "-") { ...w, done: true, cycle: false, resolvedAll: true }
      else if (w.visited.contains(sup)) { ...w, done: true, cycle: true, resolvedAll: true }
      else { ...w, cur: sup, steps: w.steps + 1, visited: w.visited.union(Set(sup)) }
    }

  pure def computeWalk(sc: Scene, rule: str): Scene = {
    val sa = sc.supA.value
    val sb = sc.supB.value
    val w0: WAcc = { cur: "A", steps: 0, visited: Set("A"), done: false,
      cycle: false, resolvedAll: false }
    val w1 = walkOnce(w0, sc.existsB, sa, sb, rule)
    val w2 = if (w1.done or w1.steps >= sc.maxDepth) w1
      else walkOnce(w1, sc.existsB, sa, sb, rule)
    val wf = if (w2.done) w2
      else { ...w2, done: true, cycle: true, resolvedAll: true }
    { ...sc, tip: wf.cur, steps: wf.steps, cycle: wf.cycle, resolvedAll: wf.resolvedAll }
  }

  pure def applyStored(acc: Scene, rr: Stored, rule: str): Scene = {
    val sc1 =
      if (rr.kind == "rule" and rr.target == "A") { ...acc, existsA: true }
      else if (rr.kind == "rule" and rr.target == "B") { ...acc, existsB: true }
      else if (rr.kind == "supersede" and rr.target == "A")
        { ...acc, supA: setReg(acc.supA, rr.value, rr.auth, rr.stamp, rr.id, rr.kind) }
      else if (rr.kind == "supersede" and rr.target == "B")
        { ...acc, supB: setReg(acc.supB, rr.value, rr.auth, rr.stamp, rr.id, rr.kind) }
      else acc
    computeWalk(sc1, rule)
  }

  pure def initState(choice: str, rule: str): State = {
    val recs = initialRecords(choice)
    val base = { ...START, maxDepth: if (choice == "d1") 1 else 2 }
    val sc = recs.foldl(base, (acc, rr) => applyStored(acc, rr, rule))
    { facts: READERS.mapBy(_ => sc), seen: READERS.mapBy(_ => idsOf(recs)) }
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
        val sc = applyStored(st.facts.get(r), rr, rule)
        { enabled: true,
          st: { facts: st.facts.set(r, sc),
                seen: st.seen.set(r, st.seen.get(r).union(Set(rr.id))) } }
      }
    }
  }

  pure def tipLive(o: Scene): bool =
    if (o.tip == "A") o.existsA and o.supA.value == "-"
    else if (o.tip == "B") o.existsB and o.supB.value == "-"
    else false

  pure def holdsOne(o: Scene): bool =
    if (o.resolvedAll and not(o.cycle)) tipLive(o) else true

  pure def holds(s: State): bool =
    READERS.forall(r => holdsOne(s.facts.get(r)))

  pure def reached(s: State): bool =
    READERS.exists(r => {
      val o = s.facts.get(r)
      not(o.cycle) and not(o.resolvedAll)
    })

  pure def createReached(s: State): bool = false
  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool = false
  pure def limitDReached(s: State): bool = false
}

module chainTipMachine {
  import records.* from "../records"
  import chainTipRow.* from "./chainTip"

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

module chainTipModel {
  import records.* from "../records"
  import chainTipRow.* from "./chainTip"
  import chainTipMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val chainTip = holds(st)
  val chainTipUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module chainTipControl {
  import records.* from "../records"
  import chainTipRow.* from "./chainTip"
  import chainTipMachine(rule = UNKNOWN_TIP, guided = false, INITIAL = "", SCHEDULE = []).*
  val chainTip = holds(st)
}
