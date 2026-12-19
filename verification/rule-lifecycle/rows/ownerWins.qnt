// One row of the rule lifecycle model: ownerWinsRow declares durable
// records, their fold and the predicates; ownerWinsMachine is the same
// bounded machine in every row.
module ownerWinsRow {
  import records.* from "../records"

  pure val PASS_AT_HUMAN = "passAtHuman"
  pure val VARIANTS = Set("base", "owner-rejected")
  pure val READERS = Set(1, 2)
  pure val RECORDS = Set(
    "owner-status", "owner-words", "owner-words-2", "owner-subject",
    "pass-retire-agent", "pass-retire-model",
    "agent-words", "model-words", "agent-subject", "model-subject",
    "create",
  )

  type Reg = { value: str, auth: str, stamp: int, rec: str, kind: str }
  type Scene = {
    status: Reg,
    words: Reg,
    subject: Reg,
    ownerStatus: Reg,
    ownerWords: Reg,
    ownerSubject: Reg,
    sawOwnerStatus: bool,
    sawOwnerWords: bool,
    sawOwnerSubject: bool,
    sawAutoStatus: bool,
    sawAutoWords: bool,
    sawAutoSubject: bool,
  }
  type Obs = {
    status: str,
    statusRec: str,
    statusKind: str,
    statusAuth: str,
    words: str,
    wordsRec: str,
    wordsKind: str,
    wordsAuth: str,
    subject: str,
    subjectRec: str,
    subjectKind: str,
    subjectAuth: str,
    ownerStatusPresent: bool,
    ownerStatusValue: str,
    ownerStatusRec: str,
    ownerWordsPresent: bool,
    ownerWordsValue: str,
    ownerWordsRec: str,
    ownerSubjectPresent: bool,
    ownerSubjectValue: str,
    ownerSubjectRec: str,
    sawOwnerStatus: bool,
    sawOwnerWords: bool,
    sawOwnerSubject: bool,
    sawAutoStatus: bool,
    sawAutoWords: bool,
    sawAutoSubject: bool,
  }
  type State = { facts: int -> Scene, seen: int -> Set[str] }
  type Next = { enabled: bool, st: State }

  pure val EMPTY_REG: Reg = { value: "-", auth: "none", stamp: -999, rec: "-", kind: "-" }

  pure def setReg(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (better(auth, stamp, cur.auth, cur.stamp))
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure def setOwner(cur: Reg, value: str, auth: str, stamp: int, rec: str, kind: str): Reg =
    if (cur.rec == "-" or stamp > cur.stamp)
      { value: value, auth: auth, stamp: stamp, rec: rec, kind: kind }
    else cur

  pure val BASE_FACT: Reg = { value: "confirmed", auth: "none", stamp: 0, rec: "K", kind: "base" }
  pure val BASE_WORD: Reg = { value: "P1", auth: "none", stamp: 0, rec: "K", kind: "base" }
  pure val BASE_SUBJECT: Reg = { value: "unclassified", auth: "none", stamp: 0, rec: "K", kind: "base" }

  pure val START: Scene = {
    status: BASE_FACT,
    words: BASE_WORD,
    subject: BASE_SUBJECT,
    ownerStatus: EMPTY_REG,
    ownerWords: EMPTY_REG,
    ownerSubject: EMPTY_REG,
    sawOwnerStatus: false,
    sawOwnerWords: false,
    sawOwnerSubject: false,
    sawAutoStatus: false,
    sawAutoWords: false,
    sawAutoSubject: false,
  }

  pure def recFor(x: str, now: int): Stored =
    if (x == "owner-status")
      { id: "H", kind: "owner", auth: "human", stamp: now,
        value: "retired", extra: "user-rejected", target: "status" }
    else if (x == "owner-words")
      { id: "P", kind: "owner", auth: "human", stamp: now,
        value: "OwnerWords", extra: "-", target: "words" }
    else if (x == "owner-words-2")
      { id: "P2", kind: "owner", auth: "human", stamp: now,
        value: "OwnerWords2", extra: "-", target: "words" }
    else if (x == "owner-subject")
      { id: "S", kind: "owner", auth: "human", stamp: now,
        value: "person:tone", extra: "-", target: "subject" }
    else if (x == "pass-retire-agent")
      { id: "R", kind: "pass", auth: "agent", stamp: now,
        value: "retired", extra: "stale-no-evidence", target: "status" }
    else if (x == "pass-retire-model")
      { id: "RM", kind: "pass", auth: "model", stamp: now,
        value: "retired", extra: "stale-no-evidence", target: "status" }
    else if (x == "agent-words")
      { id: "W", kind: "auto", auth: "agent", stamp: now,
        value: "AgentWords", extra: "-", target: "words" }
    else if (x == "model-words")
      { id: "MW", kind: "auto", auth: "model", stamp: now,
        value: "ModelWords", extra: "-", target: "words" }
    else if (x == "agent-subject")
      { id: "C", kind: "auto", auth: "agent", stamp: now,
        value: "project:alpha", extra: "-", target: "subject" }
    else if (x == "model-subject")
      { id: "MC", kind: "auto", auth: "model", stamp: now,
        value: "project:beta", extra: "-", target: "subject" }
    else if (x == "create")
      { id: "N", kind: "create", auth: "agent", stamp: now,
        value: "-", extra: "-", target: "K" }
    else NO_REC

  pure def initialRecords(choice: str): List[Stored] = {
    val k: Stored = { id: "K", kind: "base", auth: "none", stamp: 0,
      value: "confirmed", extra: "-", target: "K" }
    val h: Stored = { id: "H", kind: "owner", auth: "human", stamp: 1,
      value: "retired", extra: "user-rejected", target: "status" }
    if (choice == "owner-rejected") [k, h] else [k]
  }

  pure def stepFold(acc: Scene, rr: Stored, rule: str): Scene =
    if (rr.kind == "base") {
      { ...START, status: { ...BASE_FACT, stamp: rr.stamp, rec: rr.id },
        words: { ...BASE_WORD, stamp: rr.stamp, rec: rr.id },
        subject: { ...BASE_SUBJECT, stamp: rr.stamp, rec: rr.id } }
    } else if (rr.kind == "create") {
      if (acc.ownerStatus.value == "retired")
        { ...acc,
          words: setReg(acc.words, "P1", "none", rr.stamp, rr.id, rr.kind),
          subject: setReg(acc.subject, "unclassified", "none", rr.stamp, rr.id, rr.kind) }
      else
        { ...START,
          status: { value: "confirmed", auth: "none", stamp: rr.stamp, rec: rr.id, kind: "create" },
          words: { value: "P1", auth: "none", stamp: rr.stamp, rec: rr.id, kind: "create" },
          subject: { value: "unclassified", auth: "none", stamp: rr.stamp, rec: rr.id, kind: "create" } }
    } else if (rr.kind == "owner") {
      val effAuth = rr.auth
      if (rr.target == "status")
        { ...acc,
          status: setReg(acc.status, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          ownerStatus: setOwner(acc.ownerStatus, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          sawOwnerStatus: true }
      else if (rr.target == "words")
        { ...acc,
          words: setReg(acc.words, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          ownerWords: setOwner(acc.ownerWords, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          sawOwnerWords: true }
      else
        { ...acc,
          subject: setReg(acc.subject, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          ownerSubject: setOwner(acc.ownerSubject, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          sawOwnerSubject: true }
    } else if (rr.kind == "auto" or rr.kind == "pass") {
      val effAuth = if (rr.kind == "pass" and rule == PASS_AT_HUMAN) "human" else rr.auth
      if (rr.kind == "pass")
        { ...acc,
          status: setReg(acc.status, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          sawAutoStatus: true }
      else if (rr.target == "words")
        { ...acc,
          words: setReg(acc.words, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          sawAutoWords: true }
      else if (rr.target == "subject")
        { ...acc,
          subject: setReg(acc.subject, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          sawAutoSubject: true }
      else
        { ...acc,
          status: setReg(acc.status, rr.value, effAuth, rr.stamp, rr.id, rr.kind),
          sawAutoStatus: true }
    } else acc

  pure def view(sc: Scene): Obs =
    {
      status: sc.status.value,
      statusRec: sc.status.rec,
      statusKind: sc.status.kind,
      statusAuth: sc.status.auth,
      words: sc.words.value,
      wordsRec: sc.words.rec,
      wordsKind: sc.words.kind,
      wordsAuth: sc.words.auth,
      subject: sc.subject.value,
      subjectRec: sc.subject.rec,
      subjectKind: sc.subject.kind,
      subjectAuth: sc.subject.auth,
      ownerStatusPresent: sc.ownerStatus.rec != "-",
      ownerStatusValue: sc.ownerStatus.value,
      ownerStatusRec: sc.ownerStatus.rec,
      ownerWordsPresent: sc.ownerWords.rec != "-",
      ownerWordsValue: sc.ownerWords.value,
      ownerWordsRec: sc.ownerWords.rec,
      ownerSubjectPresent: sc.ownerSubject.rec != "-",
      ownerSubjectValue: sc.ownerSubject.value,
      ownerSubjectRec: sc.ownerSubject.rec,
      sawOwnerStatus: sc.sawOwnerStatus,
      sawOwnerWords: sc.sawOwnerWords,
      sawOwnerSubject: sc.sawOwnerSubject,
      sawAutoStatus: sc.sawAutoStatus,
      sawAutoWords: sc.sawAutoWords,
      sawAutoSubject: sc.sawAutoSubject,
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
      val id0 = recFor(x, now).id
      if (st.seen.get(r).contains(id0)) { enabled: true, st: st }
      else {
        val rr = recFor(x, now + st.seen.get(r).size())
        val sc = stepFold(st.facts.get(r), rr, rule)
        { enabled: true,
          st: { facts: st.facts.set(r, sc),
                seen: st.seen.set(r, st.seen.get(r).union(Set(rr.id))) } }
      }
    }
  }

  pure def holdsOne(o: Obs): bool = {
    val statusOk =
      if (o.ownerStatusPresent)
        o.status == o.ownerStatusValue and o.statusRec == o.ownerStatusRec
          and o.statusKind == "owner" and o.statusAuth == "human"
      else true
    val wordsOk =
      if (o.ownerWordsPresent)
        o.words == o.ownerWordsValue and o.wordsRec == o.ownerWordsRec
          and o.wordsKind == "owner" and o.wordsAuth == "human"
      else true
    val subjectOk =
      if (o.ownerSubjectPresent)
        o.subject == o.ownerSubjectValue and o.subjectRec == o.ownerSubjectRec
          and o.subjectKind == "owner" and o.subjectAuth == "human"
      else true
    statusOk and wordsOk and subjectOk
  }

  pure def holds(s: State): bool =
    READERS.forall(r => holdsOne(view(s.facts.get(r))))

  pure def reached(s: State): bool =
    READERS.exists(r => {
      val o = view(s.facts.get(r))
      (o.sawOwnerStatus and o.sawAutoStatus)
        or (o.sawOwnerWords and o.sawAutoWords)
        or (o.sawOwnerSubject and o.sawAutoSubject)
    })

  pure def createReached(s: State): bool = false
  pure def limitAReached(s: State): bool = false
  pure def limitBReached(s: State): bool = false
  pure def limitCReached(s: State): bool = false
  pure def limitDReached(s: State): bool = false
}

module ownerWinsMachine {
  import records.* from "../records"
  import ownerWinsRow.* from "./ownerWins"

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

module ownerWinsModel {
  import records.* from "../records"
  import ownerWinsRow.* from "./ownerWins"
  import ownerWinsMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val ownerWins = holds(st)
  val ownerWinsUnreached = not(reached(st))
  val createUnreached = not(createReached(st))
  val limitAUnreached = not(limitAReached(st))
  val limitBUnreached = not(limitBReached(st))
  val limitCUnreached = not(limitCReached(st))
  val limitDUnreached = not(limitDReached(st))
}

module ownerWinsControl {
  import records.* from "../records"
  import ownerWinsRow.* from "./ownerWins"
  import ownerWinsMachine(rule = PASS_AT_HUMAN, guided = false, INITIAL = "", SCHEDULE = []).*
  val ownerWins = holds(st)
}
