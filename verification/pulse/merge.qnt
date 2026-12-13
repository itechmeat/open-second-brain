// The pure merge rules of the pulse board that every bounded row shares
// (`decisions.md`, "Model layout"). Nothing here holds state. A row's fold
// (`rows/<row>.qnt`) calls these rules once per record it holds, in fold order,
// so every record is reconsidered on every fold and no rule dispatches on
// the kind of a record at run time.
//
// Symbols, not concrete values: a record is named by its symbol, an
// authority by W or H, a time by its offset in milliseconds from T and an
// explicit JSON null by NULL. `mapping.md` publishes the dictionary that
// turns them into store envelopes and back.
module merge {
  // ---- symbols

  /** An explicit JSON null. */
  pure val NULL = "null"
  /** A field an edit does not offer. */
  pure val ABSENT = "absent"
  /** The lower (agent) and the human authority, in rank order. */
  pure val W = 1
  pure val H = 2
  /** No number: a `was` mark that is not set. */
  pure val NO_NUMBER = 0
  /** No time: the end of a `was` mark that is not set. */
  pure val NO_TIME = -1000000000
  /** How long a renumbered item is marked "was" its former token: seven days. */
  pure val WAS_MS = 604800000

  /** The states of a round and of an item. */
  pure val OPEN = "open"
  pure val ANSWERED = "answered"
  pure val CLOSED = "closed"
  pure val DONE = "done"
  pure val WITHDRAWN = "withdrawn"
  pure val NOTICE = "notice"

  // ---- the rules a control weakens, one at a time (`<row>Control`)

  pure val NO_RULE = "none"
  /** `sameBoard`: process the delivered edits in arrival order. */
  pure val ARRIVAL_ORDER = "arrivalOrder"
  /** `oncePerId`: apply every delivery of a repeated id. */
  pure val REPEAT_IDS = "repeatIds"
  /** `fieldMerge`: skip an explicit clear. */
  pure val SKIP_CLEAR = "skipClear"
  /** `shownShape`: show the merged meanwhile of a notice. */
  pure val SHOW_MEANWHILE = "showMeanwhile"
  /** `closeRank`: a later close wins whatever its authority. */
  pure val LATER_WINS = "laterWins"
  /** `latestSeen`: accept an agent close naming any answer. */
  pure val ANY_SEES = "anySees"
  /** `afterAnswer`: keep the authority comparison across an answer. */
  pure val KEEP_RANK = "keepRank"
  /** `reopenOnce`: accept a reopen naming any close of the round. */
  pure val ANY_REOPEN = "anyReopen"
  /** `roundFence`: accept an agent close written for an earlier round. */
  pure val OLD_ROUND = "oldRound"
  /** `answerRound`: attribute every answer to the first round. */
  pure val FIRST_ROUND = "firstRound"
  /** `retentionDue`: archive only after the end of the retention day. */
  pure val STRICT_TIME = "strictTime"
  /** `archiveWinner`: admit an archive naming a close that does not win. */
  pure val ANY_ARCHIVE_REF = "anyArchiveRef"
  /** `archiveSuperseded`: count every admitted archive of the round. */
  pure val ANY_ARCHIVE = "anyArchive"
  /** `firstClaim`: every raise holds the number it claims. */
  pure val GRANT_ALL = "grantAll"
  /** `repairClaim`: ignore a renumber to a free number. */
  pure val IGNORE_RENUMBER = "ignoreRenumber"

  // ---- inputs

  /** The six fields of an item; an edit offers ABSENT for a field it does not name. */
  type Fields = {
    kind: str,
    summary: str,
    details: str,
    waiting: str,
    meanwhile: str,
    deadline: str,
  }

  pure val NO_OFFER: Fields = {
    kind: ABSENT,
    summary: ABSENT,
    details: ABSENT,
    waiting: ABSENT,
    meanwhile: ABSENT,
    deadline: ABSENT,
  }

  /**
   * One record as the rules read it. `name` is its symbol; the fields a
   * rule does not read hold NULL, NO_OFFER or 0.
   */
  type Input = {
    name: str,
    at: int,
    auth: int,
    offers: Fields,
    state: str,
    note: str,
    keepEnd: int,
    sees: str,
    round: int,
    closes: str,
    reason: str,
    claim: int,
  }

  pure val BLANK: Input = {
    name: NULL,
    at: 0,
    auth: W,
    offers: NO_OFFER,
    state: NULL,
    note: NULL,
    keepEnd: 0,
    sees: NULL,
    round: 1,
    closes: NULL,
    reason: NULL,
    claim: NO_NUMBER,
  }

  // ---- the item fold

  /** A register: the value of the latest offer at an authority at least the current one. */
  type Reg = { v: str, auth: int }
  type Regs = { kind: Reg, summary: Reg, details: Reg, waiting: Reg, meanwhile: Reg, deadline: Reg }
  /** An answer entry: the record it comes from, its round and its place in fold order. */
  type Entry = { id: str, round: int, seq: int }
  /** An admitted archive of the current round. */
  type Arc = { seq: int, closes: str }

  /**
   * One item as far as the fold has come: the number its raise claimed
   * (no other claim of the project exists in an item row), its registers, its current
   * round and the entries earlier rounds left. `winner` is the symbol of
   * the current round's winning close; a close is named by its symbol.
   */
  type Acc = {
    claim: int,
    regs: Regs,
    round: int,
    reason: str,
    winner: str,
    winAuth: int,
    winSeq: int,
    winState: str,
    winNote: str,
    winKeep: int,
    lastClose: int,
    lastAnswer: int,
    lastAnswerId: str,
    notes: List[Entry],
    answers: List[Entry],
    archives: List[Arc],
    rejected: List[str],
    seq: int,
  }

  pure def regOf(v: str, auth: int): Reg = { v: v, auth: auth }

  /** The item a raise starts: every field seeded at the raise's authority, round one open. */
  pure def raised(x: Input): Acc = {
    claim: x.claim,
    regs: {
      kind: regOf(x.offers.kind, x.auth),
      summary: regOf(x.offers.summary, x.auth),
      details: regOf(x.offers.details, x.auth),
      waiting: regOf(x.offers.waiting, x.auth),
      meanwhile: regOf(x.offers.meanwhile, x.auth),
      deadline: regOf(x.offers.deadline, x.auth),
    },
    round: 1,
    reason: NULL,
    winner: NULL,
    winAuth: W,
    winSeq: -1,
    winState: NULL,
    winNote: NULL,
    winKeep: 0,
    lastClose: -1,
    lastAnswer: -1,
    lastAnswerId: NULL,
    notes: [],
    answers: [],
    archives: [],
    rejected: [],
    seq: 1,
  }

  /** A rejected record: listed, and applied to nothing. */
  pure def reject(a: Acc, r: Input): Acc = { ...a, rejected: a.rejected.append(r.name), seq: a.seq + 1 }

  /** A register offer: a later offer at an authority at least the current one takes it. */
  pure def offer(reg: Reg, value: str, auth: int): Reg =
    if (value != ABSENT and auth >= reg.auth) regOf(value, auth) else reg

  /** `open`, `answered` or `closed` for the current round as far as the fold has come. */
  pure def statusOf(a: Acc): str =
    if (a.lastClose >= 0 and a.lastAnswer < a.lastClose) CLOSED
    else if (a.lastAnswer >= 0) ANSWERED
    else OPEN

  /** An edit: one register offer per field it names. */
  pure def edit(a: Acc, r: Input, rule: str): Acc = {
    val details = if (rule == SKIP_CLEAR and r.offers.details == NULL) ABSENT else r.offers.details
    {
      ...a,
      regs: {
        kind: offer(a.regs.kind, r.offers.kind, r.auth),
        summary: offer(a.regs.summary, r.offers.summary, r.auth),
        details: offer(a.regs.details, details, r.auth),
        waiting: offer(a.regs.waiting, r.offers.waiting, r.auth),
        meanwhile: offer(a.regs.meanwhile, r.offers.meanwhile, r.auth),
        deadline: offer(a.regs.deadline, r.offers.deadline, r.auth),
      },
      seq: a.seq + 1,
    }
  }

  /** An owner answer: it belongs to the round current at its place. */
  pure def answer(a: Acc, r: Input, rule: str): Acc =
    {
      ...a,
      lastAnswer: a.seq,
      lastAnswerId: r.name,
      answers: a.answers.append({ id: r.name, round: if (rule == FIRST_ROUND) 1 else a.round, seq: a.seq }),
      seq: a.seq + 1,
    }

  /**
   * A close at its place in the current round: an agent close written for
   * an earlier round, or one whose `sees` misses the round's latest owner
   * answer, is rejected; otherwise it wins by authority unless the winner
   * orders before the latest answer, and a losing close in a closed round
   * changes nothing.
   */
  pure def close(a: Acc, r: Input, rule: str): Acc = {
    val stale = r.auth == W and r.round < a.round and rule != OLD_ROUND
    val unseen =
      r.auth == W and a.lastAnswerId != NULL and r.sees != a.lastAnswerId
        and not(rule == ANY_SEES and r.sees != NULL)
    if (stale or unseen) reject(a, r)
    else {
      val wins =
        rule == LATER_WINS or a.winner == NULL or (rule != KEEP_RANK and a.winSeq < a.lastAnswer)
          or r.auth >= a.winAuth
      val counts = wins or statusOf(a) != CLOSED
      {
        ...a,
        lastClose: if (counts) a.seq else a.lastClose,
        winner: if (wins) r.name else a.winner,
        winAuth: if (wins) r.auth else a.winAuth,
        winSeq: if (wins) a.seq else a.winSeq,
        winState: if (wins) r.state else a.winState,
        winNote: if (wins) r.note else a.winNote,
        winKeep: if (wins) r.keepEnd else a.winKeep,
        seq: a.seq + 1,
      }
    }
  }

  /**
   * A reopen: accepted while the round is closed at its place and it
   * names the round's winning close; it starts the next round and leaves
   * the winner's note in the round it closed.
   */
  pure def reopen(a: Acc, r: Input, rule: str, names: Set[str]): Acc = {
    val named = if (rule == ANY_REOPEN) names.contains(r.closes) else a.winner == r.closes
    if (statusOf(a) != CLOSED or not(named)) reject(a, r)
    else
      {
        ...a,
        regs: {
          ...a.regs,
          waiting: if (r.offers.waiting == NULL) a.regs.waiting else offer(a.regs.waiting, r.offers.waiting, r.auth),
          meanwhile:
            if (r.offers.meanwhile == NULL) a.regs.meanwhile
            else offer(a.regs.meanwhile, r.offers.meanwhile, r.auth),
        },
        round: a.round + 1,
        reason: r.reason,
        winner: NULL,
        winAuth: W,
        winSeq: -1,
        winState: NULL,
        winNote: NULL,
        winKeep: 0,
        lastClose: -1,
        lastAnswer: -1,
        lastAnswerId: NULL,
        notes:
          if (a.winNote == NULL) a.notes
          else a.notes.append({ id: a.winner, round: a.round, seq: a.winSeq }),
        archives: [],
        seq: a.seq + 1,
      }
  }

  /**
   * An archive of the current round: admitted while the round is closed
   * at its place and it names the round's winning close or none.
   */
  pure def archive(a: Acc, r: Input, rule: str): Acc = {
    val mismatch = r.closes != NULL and a.winner != r.closes and rule != ANY_ARCHIVE_REF
    if (r.round != a.round or statusOf(a) != CLOSED or mismatch) reject(a, r)
    else { ...a, archives: a.archives.append({ seq: a.seq, closes: r.closes }), seq: a.seq + 1 }
  }

  // ---- the observation

  /** What the replay compares of an answer: the record it comes from and its round. */
  type AnswerView = { id: str, round: int }
  /** What the replay compares of an item. `close` is the symbol of its winning close or NULL. */
  type View = {
    present: bool,
    number: int,
    displaced: bool,
    was: int,
    wasUntil: int,
    round: int,
    state: str,
    reopenReason: str,
    archived: bool,
    archiveRecorded: bool,
    stored: Fields,
    fields: Fields,
    close: str,
    answers: List[AnswerView],
  }
  /** An archive record a board write owes: the close whose retention ran out. */
  type Due = { item: str, round: int, closes: str }
  /** One reader's board: the items X and Y, the rejected records and the owed archives. */
  type Obs = { x: View, y: View, rejected: List[str], due: List[Due] }

  pure val NO_FIELDS: Fields = {
    kind: NULL,
    summary: NULL,
    details: NULL,
    waiting: NULL,
    meanwhile: NULL,
    deadline: NULL,
  }

  pure val NO_VIEW: View = {
    present: false,
    number: NO_NUMBER,
    displaced: false,
    was: NO_NUMBER,
    wasUntil: NO_TIME,
    round: 0,
    state: NULL,
    reopenReason: NULL,
    archived: false,
    archiveRecorded: false,
    stored: NO_FIELDS,
    fields: NO_FIELDS,
    close: NULL,
    answers: [],
  }

  pure def valuesOf(regs: Regs): Fields = {
    kind: regs.kind.v,
    summary: regs.summary.v,
    details: regs.details.v,
    waiting: regs.waiting.v,
    meanwhile: regs.meanwhile.v,
    deadline: regs.deadline.v,
  }

  /**
   * The shown fields: a notice shows neither waiting nor meanwhile. The two
   * repairs of a non-notice shape are outside the domain (`decisions.md`).
   */
  pure def shown(stored: Fields, rule: str): Fields =
    if (stored.kind == NOTICE)
      { ...stored, waiting: NULL, meanwhile: if (rule == SHOW_MEANWHILE) stored.meanwhile else NULL }
    else stored

  /** `e` inserted into `list` by increasing place in fold order. */
  pure def insertBySeq(list: List[Entry], e: Entry): List[Entry] = {
    val s = list.foldl({ out: [], done: false }, (s, x) =>
      if (not(s.done) and x.seq > e.seq) { out: s.out.append(e).append(x), done: true }
      else { out: s.out.append(x), done: s.done }
    )
    if (s.done) s.out else s.out.append(e)
  }

  /** The admitted archives that take the current round off the board. */
  pure def recordedArchive(a: Acc, rule: str): bool =
    a.archives.foldl(false, (found, arc) =>
      found or rule == ANY_ARCHIVE
        or (arc.seq > a.lastClose and (arc.closes == NULL or arc.closes == a.winner))
    )

  /** The view of an item at `now`, its number shown as `number`, and the archive it owes. */
  pure def finish(a: Acc, now: int, rule: str): { view: View, due: List[Due] } = {
    val status = statusOf(a)
    val closed = status == CLOSED
    val byTime = closed and (if (rule == STRICT_TIME) now > a.winKeep else now >= a.winKeep)
    val recorded = closed and recordedArchive(a, rule)
    val stored = valuesOf(a.regs)
    val notes =
      if (a.winner != NULL and a.winNote != NULL) a.notes.append({ id: a.winner, round: a.round, seq: a.winSeq })
      else a.notes
    val entries = notes.foldl(a.answers, (list, e) => insertBySeq(list, e))
    {
      view: {
        ...NO_VIEW,
        present: true,
        number: a.claim,
        round: a.round,
        state: if (closed) a.winState else status,
        reopenReason: a.reason,
        archived: recorded or byTime,
        archiveRecorded: recorded,
        stored: stored,
        fields: shown(stored, rule),
        close: if (closed) a.winner else NULL,
        answers: entries.foldl([], (out, e) => out.append({ id: e.id, round: e.round })),
      },
      due: if (byTime and not(recorded)) [{ item: "X", round: a.round, closes: a.winner }] else [],
    }
  }

  // ---- the token walk

  /** One claim walked in record order: the item it numbers. */
  type Claim = { item: str, n: int, displaced: bool, was: int, wasUntil: int }

  pure val NO_CLAIM: Claim = { item: NULL, n: NO_NUMBER, displaced: false, was: NO_NUMBER, wasUntil: NO_TIME }

  /** The number claims of a project, walked in record order. */
  type Walk = { x: Claim, y: Claim, held: Set[int], rejected: List[str] }

  pure val NO_WALK: Walk = { x: NO_CLAIM, y: NO_CLAIM, held: Set(), rejected: [] }

  /** A raise holds the number it claims unless an earlier claim holds it, else it is displaced. */
  pure def claimRaise(w: Walk, r: Input, rule: str): Claim = {
    val displaced = rule != GRANT_ALL and w.held.contains(r.claim)
    { item: r.name, n: r.claim, displaced: displaced, was: NO_NUMBER, wasUntil: NO_TIME }
  }

  pure def raiseX(w: Walk, r: Input, rule: str): Walk =
    { ...w, x: claimRaise(w, r, rule), held: w.held.union(Set(r.claim)) }

  pure def raiseY(w: Walk, r: Input, rule: str): Walk =
    { ...w, y: claimRaise(w, r, rule), held: w.held.union(Set(r.claim)) }

  /**
   * A renumber of Y: rejected while Y is unknown; it gives a displaced Y a
   * free number and marks it "was" its claim for seven days; ignored
   * otherwise.
   */
  pure def renumberY(w: Walk, r: Input, rule: str): Walk =
    if (w.y.item == NULL) { ...w, rejected: w.rejected.append(r.name) }
    else if (rule == IGNORE_RENUMBER or not(w.y.displaced) or w.held.contains(r.claim)) w
    else {
      ...w,
      y: { ...w.y, n: r.claim, displaced: false, was: w.y.n, wasUntil: r.at + WAS_MS },
      held: w.held.union(Set(r.claim)),
    }

  /** The view of a raised item from its claim: its raise's fields, round one, open. */
  pure def claimView(c: Claim, raise: Input, now: int): View =
    if (c.item == NULL) NO_VIEW
    else {
      ...NO_VIEW,
      present: true,
      number: c.n,
      displaced: c.displaced,
      was: if (c.was != NO_NUMBER and now < c.wasUntil) c.was else NO_NUMBER,
      wasUntil: if (c.was != NO_NUMBER and now < c.wasUntil) c.wasUntil else NO_TIME,
      round: 1,
      state: OPEN,
      stored: raise.offers,
      fields: raise.offers,
    }

  // ---- deliveries

  /** The records `d` holds, each once. */
  pure def heldOf(d: List[str]): Set[str] = d.foldl(Set(), (s, x) => s.union(Set(x)))

  /** Whether `d` holds a delivery of `name`. */
  pure def has(d: List[str], name: str): bool = d.foldl(false, (found, x) => found or x == name)

  /** How many deliveries of `name` `d` holds. */
  pure def count(d: List[str], name: str): int = d.foldl(0, (n, x) => if (x == name) n + 1 else n)

  /** The position of the first delivery of `name` in `d`, or the length of `d`. */
  pure def firstAt(d: List[str], name: str): int =
    d.foldl({ i: 0, at: d.length() }, (s, x) => {
      i: s.i + 1,
      at: if (s.at == d.length() and x == name) s.i else s.at,
    }).at
}
