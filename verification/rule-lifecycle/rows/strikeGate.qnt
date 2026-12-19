// One row of the rule lifecycle model: strikeGateRow declares durable
// records, their fold and the predicates; strikeGateMachine is the same
// bounded machine in every row.
module strikeGateRow {
  import records.* from "../records"

  pure val NO_STRIKE_WINDOW = "noStrikeWindow"
  pure val CLASS_NEW_STAMP = 1
  pure val CLASS_PROJECT_STAMP = 2
  pure val CLASS_SAME_STAMP = 3
  pure val OWNER_CLASS_STAMP = 4
  pure val VARIANTS = Set("write-now", "write-later")
  pure val READERS = Set(1, 2)
  pure val RECORDS = Set(
    "strike-a-31", "strike-a-31t", "strike-a-30", "strike-a-30t",
    "strike-a-29", "strike-a-half", "strike-a-plus1", "strike-a-plus15",
    "strike-b-30", "strike-b-30t",
    "feedback-plain", "feedback-fabricated", "feedback-valid", "feedback-supplied",
    "classification-new", "classification-same", "classification-project",
    "owner-write", "owner-class",
  )

  type Reg = { value: str, auth: str, stamp: int, rec: str, kind: str }
  type Strike = { agent: str, stamp: int }
  type Result = {
    kind: str,
    writerIdentity: str,
    suppliedName: str,
    writeAt: int,
    visibleStrikes: List[Strike],
    requestedClass: str,
    foldedClass: str,
    foldedAuth: str,
    sentence: str,
    outcome: str,
    reason: str,
    remedy: str,
  }
  type Scene = { subject: Reg, strikes: List[Strike], results: List[Result] }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-", kind: "-" }

  pure def setReg(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (better(auth, stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure val START: Scene = {
    subject: { ...EMPTY_REG, value: "unclassified" },
    strikes: [],
    results: [],
  }

  pure def startTime(choice: str): int =
    if (choice == "write-later") 1 else 0

  pure def recFor(x: str, now: int): Stored =
    if (x == "strike-a-31")
      { id: "SA31", kind: "strike", auth: "agent", stamp: -62,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-a-31t")
      { id: "SA31T", kind: "strike", auth: "agent", stamp: -62,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-a-30")
      { id: "SA30", kind: "strike", auth: "agent", stamp: -60,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-a-30t")
      { id: "SA30T", kind: "strike", auth: "agent", stamp: -60,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-a-29")
      { id: "SA29", kind: "strike", auth: "agent", stamp: -58,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-a-half")
      { id: "SAH", kind: "strike", auth: "agent", stamp: 1,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-a-plus1")
      { id: "SAP1", kind: "strike", auth: "agent", stamp: 2,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-a-plus15")
      { id: "SAP15", kind: "strike", auth: "agent", stamp: 3,
        value: "strike", extra: "-", target: "agent-a" }
    else if (x == "strike-b-30")
      { id: "SB30", kind: "strike", auth: "agent", stamp: -60,
        value: "strike", extra: "-", target: "agent-b" }
    else if (x == "strike-b-30t")
      { id: "SB30T", kind: "strike", auth: "agent", stamp: -60,
        value: "strike", extra: "-", target: "agent-b" }
    else if (x == "feedback-plain")
      { id: "F", kind: "feedback", auth: "agent", stamp: now,
        value: "agent-a", extra: "none", target: "agent-a" }
    else if (x == "feedback-fabricated")
      { id: "FQ", kind: "feedback", auth: "agent", stamp: now,
        value: "agent-a", extra: "fabricated", target: "agent-a" }
    else if (x == "feedback-valid")
      { id: "FV", kind: "feedback", auth: "agent", stamp: now,
        value: "agent-a", extra: "valid", target: "agent-a" }
    else if (x == "feedback-supplied")
      { id: "FS", kind: "feedback", auth: "agent", stamp: now,
        value: "agent-a", extra: "none", target: "agent-b" }
    else if (x == "classification-new")
      { id: "CL", kind: "classification", auth: "agent", stamp: CLASS_NEW_STAMP,
        value: "person:style", extra: "-", target: "agent-a" }
    else if (x == "classification-project")
      { id: "CLP", kind: "classification", auth: "agent", stamp: CLASS_PROJECT_STAMP,
        value: "project:alpha", extra: "-", target: "agent-a" }
    else if (x == "classification-same")
      { id: "CLU", kind: "classification", auth: "agent", stamp: CLASS_SAME_STAMP,
        value: "person:tone", extra: "-", target: "agent-a" }
    else if (x == "owner-write")
      { id: "OW", kind: "owner-write", auth: "human", stamp: now,
        value: "person", extra: "-", target: "-" }
    else if (x == "owner-class")
      { id: "OC", kind: "owner-class", auth: "human", stamp: OWNER_CLASS_STAMP,
        value: "person:style", extra: "-", target: "-" }
    else NO_REC

  pure def initialRecords(choice: str): List[Stored] = {
    val subj: Stored = { id: "SUBJ", kind: "subject", auth: "agent", stamp: 0,
      value: "person:tone", extra: "-", target: "K" }
    [subj]
  }

  // A classification is about the person only for a person class; an agent's
  // classification of a rule whose subject the owner holds answers owner-holds
  // before any gate.
  pure def classAboutPerson(c: str): bool = c == "person:tone" or c == "person:style"

  pure def countWindow(stamps: List[int], writeAt: int): int =
    stamps.foldl(0, (n, s) =>
      if (s >= writeAt - 60 and s <= writeAt + 2) n + 1 else n)

  pure def stepFold(acc: Scene, rr: Stored, rule: str, at: int): Scene =
    if (rr.kind == "strike")
      { ...acc, strikes: acc.strikes.append({ agent: rr.target, stamp: rr.stamp }) }
    else if (rr.kind == "subject")
      { ...acc, subject: setReg(acc.subject, rr.value, rr.auth, rr.stamp, rr.id, rr.kind) }
    else if (rr.kind == "feedback" or rr.kind == "classification"
      or rr.kind == "owner-write" or rr.kind == "owner-class") {
      val isFeedback = rr.kind == "feedback"
      val isClass = rr.kind == "classification"
      val ownerWrite = rr.kind == "owner-write"
      val ownerClass = rr.kind == "owner-class"
      val aboutPerson = isFeedback or (isClass and classAboutPerson(rr.value))
      val ownerHolds = isClass and acc.subject.auth == "human"
      val writerIdentity =
        if (isFeedback) rr.value else if (isClass) rr.target else "-"
      val suppliedName = if (isFeedback) rr.target else writerIdentity
      val foldedClass = acc.subject.value
      val requestedClass = if (isClass) rr.value else "-"
      val sentence = if (isFeedback) rr.extra else "-"
      val validOwner = isFeedback and sentence == "valid"
      val equalClass = isClass and requestedClass == foldedClass
      val stamps = if (aboutPerson)
        acc.strikes.foldl([], (out, st) =>
          if (st.agent == writerIdentity) out.append(st.stamp) else out)
        else []
      val selected =
        if (rule == NO_STRIKE_WINDOW) stamps.length()
        else countWindow(stamps, at)
      val shouldRefuse = aboutPerson and not(validOwner) and not(equalClass)
        and not(ownerWrite) and not(ownerClass) and not(ownerHolds) and selected >= 2
      val outcome =
        if (ownerHolds) "owner-holds"
        else if (equalClass) "unchanged"
        else if (ownerWrite) "accepted"
        else if (ownerClass) "accepted"
        else if (shouldRefuse) "refused" else "accepted"
      val reason = if (shouldRefuse) "person_rule_gated" else "-"
      val rawGiven = isFeedback
        and (sentence == "valid" or sentence == "fabricated" or sentence == "raw-no-quote")
      val quotePresent = isFeedback and (sentence == "valid" or sentence == "fabricated")
      val remedy =
        if (shouldRefuse)
          (if (isFeedback and rawGiven and quotePresent)
            "gate-remedy+owner-quote" else "gate-remedy")
        else "-"
      val res: Result = {
        kind: rr.kind,
        writerIdentity: writerIdentity,
        suppliedName: suppliedName,
        writeAt: at,
        visibleStrikes: acc.strikes,
        requestedClass: requestedClass,
        foldedClass: foldedClass,
        foldedAuth: acc.subject.auth,
        sentence: sentence,
        outcome: outcome,
        reason: reason,
        remedy: remedy,
      }
      val subj2 =
        if (ownerClass) setReg(acc.subject, rr.value, rr.auth, rr.stamp, rr.id, rr.kind)
        else if (isClass and outcome == "accepted")
          setReg(acc.subject, requestedClass, rr.auth, rr.stamp, rr.id, rr.kind)
        else acc.subject
      { ...acc, subject: subj2, results: acc.results.append(res) }
    } else acc

  pure def initState(choice: str, rule: str): State = {
    val recs = initialRecords(choice)
    val sc = recs.foldl(START, (acc, rr) => stepFold(acc, rr, rule, 0))
    { facts: READERS.mapBy(_ => sc), seen: READERS.mapBy(_ => idsOf(recs)) }
  }

  pure def applyDeliver(
    choice: str, st: State, r: int, x: str, now: int, rule: str,
  ): Next = {
    if (not(RECORDS.contains(x)) or not(READERS.contains(r))) { enabled: false, st: st }
    else {
      val at = startTime(choice)
      val rr = recFor(x, at)
      if (st.seen.get(r).contains(rr.id)) { enabled: true, st: st }
      else {
        val sc = stepFold(st.facts.get(r), rr, rule, at)
        { enabled: true,
          st: { facts: st.facts.set(r, sc),
                seen: st.seen.set(r, st.seen.get(r).union(Set(rr.id))) } }
      }
    }
  }

  pure def resultSpecCount(r: Result): int = {
    val stamps = r.visibleStrikes.foldl([], (out, st) =>
      if (st.agent == r.writerIdentity) out.append(st.stamp) else out)
    countWindow(stamps, r.writeAt)
  }

  pure def resultOk(r: Result): bool = {
    val isFeedback = r.kind == "feedback"
    val isClass = r.kind == "classification"
    val ownerWrite = r.kind == "owner-write"
    val ownerClass = r.kind == "owner-class"
    val aboutPerson = isFeedback or (isClass and classAboutPerson(r.requestedClass))
    val ownerHolds = isClass and r.foldedAuth == "human"
    val validOwner = isFeedback and r.sentence == "valid"
    val equalClass = isClass and r.requestedClass == r.foldedClass
    val shouldRefuse = aboutPerson and not(validOwner) and not(equalClass)
      and not(ownerWrite) and not(ownerClass) and not(ownerHolds) and resultSpecCount(r) >= 2
    val expectedOutcome =
      if (ownerHolds) "owner-holds"
      else if (equalClass) "unchanged"
      else if (ownerWrite) "accepted"
      else if (ownerClass) "accepted"
      else if (shouldRefuse) "refused" else "accepted"
    val expectedReason = if (shouldRefuse) "person_rule_gated" else "-"
    val rawGiven = isFeedback
      and (r.sentence == "valid" or r.sentence == "fabricated" or r.sentence == "raw-no-quote")
    val quotePresent = isFeedback and (r.sentence == "valid" or r.sentence == "fabricated")
    val expectedRemedy =
      if (shouldRefuse)
        (if (isFeedback and rawGiven and quotePresent) "gate-remedy+owner-quote" else "gate-remedy")
      else "-"
    r.outcome == expectedOutcome and r.reason == expectedReason
      and r.remedy == expectedRemedy
  }

  pure def resultReached(r: Result): bool = {
    val isFeedback = r.kind == "feedback"
    val isClass = r.kind == "classification"
    val aboutPerson = isFeedback or (isClass and classAboutPerson(r.requestedClass))
    val ownerHolds = isClass and r.foldedAuth == "human"
    val validOwner = isFeedback and r.sentence == "valid"
    val equalClass = isClass and r.requestedClass == r.foldedClass
    aboutPerson and resultSpecCount(r) >= 2 and not(validOwner) and not(equalClass)
      and not(ownerHolds)
  }

  pure def holds(s: State): bool =
    READERS.forall(r => {
      val sc = s.facts.get(r)
      sc.results.foldl(true, (ok, res) => ok and resultOk(res))
    })

  pure def reached(s: State): bool =
    READERS.exists(r => {
      val sc = s.facts.get(r)
      sc.results.foldl(false, (found, res) => found or resultReached(res))
    })

  pure def createReached(s: State): bool = false
  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool = false
  pure def limitDReached(s: State): bool = false
}

module strikeGateMachine {
  import records.* from "../records"
  import strikeGateRow.* from "./strikeGate"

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

module strikeGateModel {
  import records.* from "../records"
  import strikeGateRow.* from "./strikeGate"
  import strikeGateMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val strikeGate = holds(st)
  val strikeGateUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module strikeGateControl {
  import records.* from "../records"
  import strikeGateRow.* from "./strikeGate"
  import strikeGateMachine(rule = NO_STRIKE_WINDOW, guided = false, INITIAL = "", SCHEDULE = []).*
  val strikeGate = holds(st)
}
