// One row of the rule lifecycle model: stateOnlyRow declares durable
// records, their fold and the predicates; stateOnlyMachine is the same
// bounded machine in every row.
module stateOnlyRow {
  import records.* from "../records"

  pure val STATE_AFTER_SOURCE = "stateAfterSource"
  pure val VARIANTS = Set("base", "already-removed")
  pure val READERS = Set(1, 2)
  pure val RECORDS = Set("remove", "state", "source")

  type Reg = { value: str, auth: str, stamp: int, rec: str, kind: str }
  type Scene = {
    ex: Reg,
    words: Reg,
    status: Reg,
    contentEx: Reg,
    stateWordCount: int,
    sawRemoval: bool,
    sawState: bool,
    sawSource: bool,
  }
  type Obs = {
    ruleExists: bool,
    words: str,
    status: str,
    statusWinnerKind: str,
    statusWinnerId: str,
    contentExists: bool,
    stateWordCount: int,
    sawRemoval: bool,
    sawState: bool,
    sawSource: bool,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-", kind: "-" }

  pure def setReg(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (better(auth, stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure val START: Scene = {
    ex: EMPTY_REG,
    words: EMPTY_REG,
    status: EMPTY_REG,
    contentEx: EMPTY_REG,
    stateWordCount: 0,
    sawRemoval: false,
    sawState: false,
    sawSource: false,
  }

  pure def recFor(x: str, now: int, rule: str): Stored =
    if (x == "remove")
      { id: "RM", kind: "remove", auth: "agent", stamp: now,
        value: "", extra: "-", target: "K" }
    else if (x == "state")
      { id: "ST", kind: "state", auth: "agent", stamp: now,
        value: if (rule == STATE_AFTER_SOURCE) "W2" else "",
        extra: "retired", target: "K" }
    else if (x == "source")
      { id: "SRC", kind: "content", auth: "agent", stamp: now,
        value: "W2", extra: "retired", target: "K" }
    else NO_REC

  pure def initialRecords(choice: str): List[Stored] = {
    val k: Stored = { id: "K", kind: "content", auth: "agent", stamp: 0,
      value: "W", extra: "confirmed", target: "K" }
    val rm: Stored = { id: "RM", kind: "remove", auth: "agent", stamp: 1,
      value: "", extra: "-", target: "K" }
    if (choice == "already-removed") [k, rm] else [k]
  }

  pure def stepFold(acc: Scene, rr: Stored, rule: str): Scene =
    if (rr.kind == "content") {
      val ex = setReg(acc.ex, "yes", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(acc.words, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
      val status = setReg(acc.status, rr.extra, rr.auth, rr.stamp, rr.id, rr.kind)
      val cex = setReg(acc.contentEx, "yes", rr.auth, rr.stamp, rr.id, rr.kind)
      { ...acc, ex: ex, words: words, status: status, contentEx: cex,
        sawSource: acc.sawSource or rr.id != "K" }
    } else if (rr.kind == "remove") {
      val ex = setReg(acc.ex, "no", rr.auth, rr.stamp, rr.id, rr.kind)
      val words = setReg(acc.words, "", rr.auth, rr.stamp, rr.id, rr.kind)
      val status = setReg(acc.status, "none", rr.auth, rr.stamp, rr.id, rr.kind)
      val cex = setReg(acc.contentEx, "no", rr.auth, rr.stamp, rr.id, rr.kind)
      { ...acc, ex: ex, words: words, status: status, contentEx: cex,
        sawRemoval: true }
    } else if (rr.kind == "state") {
      if (rule == STATE_AFTER_SOURCE) {
        val ex = setReg(acc.ex, "yes", rr.auth, rr.stamp, rr.id, rr.kind)
        val words = setReg(acc.words, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
        val status = setReg(acc.status, rr.extra, rr.auth, rr.stamp, rr.id, rr.kind)
        { ...acc, ex: ex, words: words, status: status,
          stateWordCount: acc.stateWordCount + (if (rr.value != "") 1 else 0),
          sawState: true }
      } else {
        val status = setReg(acc.status, rr.extra, "state", rr.stamp, rr.id, rr.kind)
        { ...acc, status: status,
          stateWordCount: acc.stateWordCount + (if (rr.value != "") 1 else 0),
          sawState: true }
      }
    } else acc

  pure def view(sc: Scene): Obs =
    {
      ruleExists: sc.ex.value == "yes",
      words: sc.words.value,
      status: sc.status.value,
      statusWinnerKind: sc.status.kind,
      statusWinnerId: sc.status.rec,
      contentExists: sc.contentEx.value == "yes",
      stateWordCount: sc.stateWordCount,
      sawRemoval: sc.sawRemoval,
      sawState: sc.sawState,
      sawSource: sc.sawSource,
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
      val id0 = recFor(x, now, rule).id
      if (st.seen.get(r).contains(id0)) { enabled: true, st: st }
      else {
        val rr = recFor(x, now + st.seen.get(r).size(), rule)
        val sc = stepFold(st.facts.get(r), rr, rule)
        { enabled: true,
          st: { facts: st.facts.set(r, sc),
                seen: st.seen.set(r, st.seen.get(r).union(Set(rr.id))) } }
      }
    }
  }

  pure def holdsOne(o: Obs): bool = {
    val noStateWords = o.stateWordCount == 0
    val stateNeverExists = o.ruleExists == o.contentExists
    val stateLoses =
      if (o.sawSource and o.sawState) o.statusWinnerKind != "state" else true
    val removalKept =
      if (o.sawRemoval and not(o.sawSource)) not(o.ruleExists) else true
    noStateWords and stateNeverExists and stateLoses and removalKept
  }

  pure def holds(s: State): bool =
    READERS.forall(r => holdsOne(view(s.facts.get(r))))

  pure def reached(s: State): bool =
    READERS.exists(r => {
      val o = view(s.facts.get(r))
      o.sawRemoval and o.sawState
    })

  pure def createReached(s: State): bool = false
  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool = false
  pure def limitDReached(s: State): bool = false
}

module stateOnlyMachine {
  import records.* from "../records"
  import stateOnlyRow.* from "./stateOnly"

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

module stateOnlyModel {
  import records.* from "../records"
  import stateOnlyRow.* from "./stateOnly"
  import stateOnlyMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val stateOnly = holds(st)
  val stateOnlyUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module stateOnlyControl {
  import records.* from "../records"
  import stateOnlyRow.* from "./stateOnly"
  import stateOnlyMachine(rule = STATE_AFTER_SOURCE, guided = false, INITIAL = "", SCHEDULE = []).*
  val stateOnly = holds(st)
}
