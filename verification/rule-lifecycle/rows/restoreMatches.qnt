// One row of the rule lifecycle model: restoreMatchesRow declares durable
// records, their fold and the predicates; restoreMatchesMachine is the same
// bounded machine in every row.
module restoreMatchesRow {
  import records.* from "../records"

  pure val ANY_HASH = "anyHash"
  pure val VARIANTS = Set("late-use", "no-use", "owner-rejected")
  /** One reader: the restore plans over what its own device holds. */
  pure val READERS = Set(1)
  // The first four are the steps of the owner's command, which may be repeated;
  // the others are records of another writer, each made when it is delivered.
  pure val RECORDS = Set(
    "preview", "apply", "write", "write-half",
    "owner-reject", "retire-again", "late-use", "outdated-use",
  )
  pure val COMMANDS = Set("preview", "apply", "write", "write-half")

  // `ret` is the retirement that decides the status and `retAuth` its
  // authority; `late` a use dated before the retirement that it did not know,
  // `outdated` a use that calls the rule obsolete. `shown` is the retirement the
  // hash of the last preview names, `armed` the one the accepted plan names
  // and `asked` the one the hash given with it names. `ended`, `endedAuth` and
  // `endedAsked` say which retirement the last restore ended.
  type Scene = {
    status: str,
    ret: str,
    retAuth: str,
    late: bool,
    outdated: bool,
    shown: str,
    armed: str,
    asked: str,
    result: str,
    ended: str,
    endedAuth: str,
    endedAsked: str,
    staleAsked: bool,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }

  pure val START: Scene = {
    status: "confirmed",
    ret: "-",
    retAuth: "none",
    late: false,
    outdated: false,
    shown: "-",
    armed: "-",
    asked: "-",
    result: "-",
    ended: "-",
    endedAuth: "none",
    endedAsked: "-",
    staleAsked: false,
  }

  pure def recFor(x: str): Stored =
    if (x == "owner-reject")
      { id: "H", kind: "retire", auth: "human", stamp: 0,
        value: "user-rejected", extra: "-", target: "K" }
    else if (x == "retire-again")
      { id: "R2", kind: "retire", auth: "agent", stamp: 0,
        value: "stale-no-evidence", extra: "-", target: "K" }
    else if (x == "late-use")
      { id: "V", kind: "use", auth: "agent", stamp: 0,
        value: "applied", extra: "-", target: "K" }
    else if (x == "outdated-use")
      { id: "U", kind: "use", auth: "agent", stamp: 0,
        value: "outdated", extra: "-", target: "K" }
    else if (COMMANDS.contains(x))
      { id: x, kind: x, auth: "human", stamp: 0,
        value: "-", extra: "-", target: "K" }
    else NO_REC

  pure def initialRecords(choice: str): List[Stored] = {
    val r: Stored = { id: "R", kind: "retire", auth: "agent", stamp: 0,
      value: "stale-no-evidence", extra: "-", target: "K" }
    if (choice == "no-use") [r]
    else if (choice == "owner-rejected") [recFor("owner-reject"), recFor("late-use")]
    else [r, recFor("late-use")]
  }

  /** The retirement a restore would end, `-` when the rule is not in the class that comes back. */
  pure def planned(sc: Scene): str =
    if (sc.status == "retired" and rank(sc.retAuth) < rank("human")
        and sc.late and not(sc.outdated)) sc.ret
    else "-"

  /** The plan is computed again and another hash is refused. The control takes any hash. */
  pure def accept(sc: Scene, rule: str): Scene = {
    val plan = planned(sc)
    val stale = sc.shown != "-" and plan != sc.shown
    val taken = sc.shown != "-" and plan != "-" and (plan == sc.shown or rule == ANY_HASH)
    { ...sc,
      armed: if (taken) plan else "-",
      asked: if (taken) sc.shown else "-",
      result: if (taken) "accepted" else "refused",
      staleAsked: sc.staleAsked or stale }
  }

  /**
   * One rule under its lock: only the retirement of the accepted plan is ended.
   * A half write is the first record alone, which clears the retirement and
   * names no status, so the rule still reads as retired.
   */
  pure def write(sc: Scene, whole: bool): Scene =
    if (sc.armed == "-") sc
    else if (sc.status != "retired" or sc.ret != sc.armed)
      { ...sc, armed: "-", asked: "-", result: "changed" }
    else if (not(whole)) { ...sc, armed: "-", asked: "-", result: "stopped" }
    else
      { ...sc, status: "confirmed", ret: "-", retAuth: "none",
        armed: "-", asked: "-", result: "restored",
        ended: sc.ret, endedAuth: sc.retAuth, endedAsked: sc.asked }

  pure def stepFold(acc: Scene, rr: Stored, rule: str): Scene =
    if (rr.kind == "preview")
      { ...acc, shown: planned(acc), result: if (planned(acc) == "-") "nothing" else "listed" }
    else if (rr.kind == "apply") accept(acc, rule)
    else if (rr.kind == "write") write(acc, true)
    else if (rr.kind == "write-half") write(acc, false)
    else if (rr.kind == "retire") {
      // Each retirement is made after every record before it, so only the
      // owner's authority stands against a later one.
      if (acc.status == "retired" and rank(rr.auth) < rank(acc.retAuth)) acc
      else { ...acc, status: "retired", ret: rr.id, retAuth: rr.auth }
    }
    else if (rr.kind == "use" and rr.value == "outdated") { ...acc, outdated: true }
    else if (rr.kind == "use") { ...acc, late: true }
    else acc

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
        // A command is asked again; a record counts once by its identity.
        val seen = if (COMMANDS.contains(x)) Set() else Set(rr.id)
        { enabled: true,
          st: { facts: st.facts.set(r, sc),
                seen: st.seen.set(r, st.seen.get(r).union(seen)) } }
      }
    }
  }

  pure def holds(s: State): bool =
    READERS.forall(r => {
      val sc = s.facts.get(r)
      sc.ended == "-" or (sc.ended == sc.endedAsked and sc.endedAuth != "human")
    })

  /** The hash of a preview comes back after the retirement it names has gone. */
  pure def reached(s: State): bool =
    READERS.exists(r => s.facts.get(r).staleAsked)

  pure def createReached(s: State): bool = false
  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool = false
  pure def limitDReached(s: State): bool = false
}

module restoreMatchesMachine {
  import records.* from "../records"
  import restoreMatchesRow.* from "./restoreMatches"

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

module restoreMatchesModel {
  import records.* from "../records"
  import restoreMatchesRow.* from "./restoreMatches"
  import restoreMatchesMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val restoreMatches = holds(st)
  val restoreMatchesUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module restoreMatchesControl {
  import records.* from "../records"
  import restoreMatchesRow.* from "./restoreMatches"
  import restoreMatchesMachine(rule = ANY_HASH, guided = false, INITIAL = "", SCHEDULE = []).*
  val restoreMatches = holds(st)
}
