// The card of observed work (design of the change `board-observed-work`):
// one session of three turns, two files, one device record, two workers of
// which one may be wrongly judged dead, the cards of that session and
// another hand on them. `rule` names the one rule a control weakens; the
// ordinary model weakens none (`decisions.md`).
module observed {
  pure val TURNS = Set(1, 2, 3)
  pure val FILES = Set("f1", "f2")
  pure val PARTS = Set("f1", "f2", "both")
  pure val WORKERS = Set(1, 2)
  pure val SLOTS = Set(1, 2, 3, 4)
  pure val READS = Set(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)
  pure val HAND_COLUMNS = Set("doing", "todo", "done", "gone")
  pure val BOOLS = Set(true, false)

  pure val NO_RULE = "none"
  pure val NO_IDENTITY = "noIdentity"
  pure val FIRST_COMMIT = "firstCommit"
  pure val JUDGE_UNREAD = "judgeUnread"
  pure val ANY_HAND = "anyHand"

  type Step = { act: str, a: int, n: int, s: str, b: bool }
  type Mark = { at: int, end: bool }
  // One card: the working turn that is its identity (0 for none), its column, whose
  // move was the last, whether another hand opened it again, and the last work
  // the rule had read when it moved the card to To do.
  type Card = { turn: int, col: str, last: str, reopened: bool, parked: int }
  // The device record: the first and the last working turn of the piece of work,
  // and how far the transcript was read.
  type Piece = { first: int, last: int, read: int }
  // What one worker read of the transcript, and what was there to read.
  type Held = {
    on: bool, piece: Piece, work: Set[str], over: bool, ended: bool, worked: int,
    truth: Set[str], reallyOver: bool,
  }
  // The facts at the moment the rule closed a card, and those of its last move.
  type Close = { made: bool, work: Set[str], dirty: Set[str], landed: Set[str], over: bool }
  type Move = { made: bool, last: str }

  pure val NO_CARD: Card = { turn: 0, col: "none", last: "none", reopened: false, parked: 0 }
  pure val NO_PIECE: Piece = { first: 0, last: 0, read: 0 }
  pure val NOTHING_HELD: Held = {
    on: false, piece: NO_PIECE, work: Set(), over: false, ended: false, worked: 0,
    truth: Set(), reallyOver: false,
  }

  pure def isOpen(col: str): bool = col == "doing" or col == "todo"
  pure def partOf(part: str): Set[str] = if (part == "both") FILES else Set(part)
  // The turn of `turns` nearest the start or the end, 0 for none.
  pure def least(turns: Set[int]): int =
    if (turns.contains(1)) 1 else if (turns.contains(2)) 2 else if (turns.contains(3)) 3 else 0
  pure def greatest(turns: Set[int]): int =
    if (turns.contains(3)) 3 else if (turns.contains(2)) 2 else if (turns.contains(1)) 1 else 0
}

module machine {
  import observed.* from "./model"

  const rule: str
  const guided: bool
  const SCHEDULE: List[Step]
  // How many looks may begin while another worker still runs.
  const MISJUDGED: int

  // The transcript: its length, the turns with their beginnings, which of them
  // a person typed, where each turn first changed a file and where the last change stands.
  var len: int
  var turn: int
  var startAt: int -> int
  var typed: int -> bool
  var editAt: int -> (str -> int)
  var workedAt: int
  // The last end of a turn or of the session the host reported, and how long the transcript was then.
  var mark: Mark
  // Git: the files with uncommitted changes, and for each file the turn its last commit was made in.
  var dirty: Set[str]
  var landed: str -> int
  // The board, the device record, the workers.
  var cards: int -> Card
  var piece: Piece
  var held: int -> Held
  var misjudged: int
  // What the invariants read: the last close and the last move of the rule, and moves held back.
  var close: Close
  var move: Move
  var heldBack: bool
  var idx: int

  action init = all {
    len' = 0,
    turn' = 0,
    startAt' = TURNS.mapBy(_ => 0),
    typed' = TURNS.mapBy(_ => false),
    editAt' = TURNS.mapBy(_ => FILES.mapBy(_ => 0)),
    workedAt' = 0,
    mark' = { at: 0, end: false },
    dirty' = Set(),
    landed' = FILES.mapBy(_ => 0),
    cards' = SLOTS.mapBy(_ => NO_CARD),
    piece' = NO_PIECE,
    held' = WORKERS.mapBy(_ => NOTHING_HELD),
    misjudged' = 0,
    close' = { made: false, work: Set(), dirty: Set(), landed: Set(), over: false },
    move' = { made: false, last: "none" },
    heldBack' = false,
    idx' = 0,
  }

  action transcriptStays = all {
    len' = len, turn' = turn, startAt' = startAt, typed' = typed, editAt' = editAt,
    workedAt' = workedAt, mark' = mark,
  }
  action gitStays = all { dirty' = dirty, landed' = landed }
  action boardStays = all { cards' = cards, close' = close, move' = move, heldBack' = heldBack }
  action workersStay = all { piece' = piece, held' = held, misjudged' = misjudged }

  action begin(byPerson: bool): bool = all {
    turn < 3,
    len' = len + 1,
    turn' = turn + 1,
    startAt' = startAt.set(turn + 1, len + 1),
    typed' = typed.set(turn + 1, byPerson),
    editAt' = editAt,
    workedAt' = workedAt,
    mark' = mark,
    gitStays, boardStays, workersStay,
  }

  // The person types a request, in a running session, after its turn or after its end.
  action ask = all {
    not(guided) or SCHEDULE[idx].act == "ask",
    begin(true),
    idx' = if (guided) idx + 1 else idx,
  }

  // A turn nobody typed: a notification, or a session that resumes by itself.
  action resume = all {
    not(guided) or SCHEDULE[idx].act == "resume",
    turn > 0,
    begin(false),
    idx' = if (guided) idx + 1 else idx,
  }

  // An edit tool changes a file inside the running turn.
  action edit = {
    nondet f = FILES.filter(c => not(guided) or c == SCHEDULE[idx].s).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "edit",
      turn > 0,
      mark.at != len,
      len' = len + 1,
      editAt' =
        if (editAt.get(turn).get(f) != 0) editAt
        else editAt.set(turn, editAt.get(turn).set(f, len + 1)),
      workedAt' = len + 1,
      turn' = turn, startAt' = startAt, typed' = typed, mark' = mark,
      dirty' = dirty.union(Set(f)),
      landed' = landed,
      boardStays, workersStay,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  // A commit of changed files, by the session, by hand or by another session.
  action commit = {
    nondet part = PARTS.filter(c => not(guided) or c == SCHEDULE[idx].s).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "commit",
      partOf(part).subseteq(dirty),
      dirty' = dirty.exclude(partOf(part)),
      landed' = FILES.mapBy(f => if (partOf(part).contains(f)) turn else landed.get(f)),
      transcriptStays, boardStays, workersStay,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  // A change outside the session: a file edited by hand, or its change taken back.
  action byHand = {
    nondet f = FILES.filter(c => not(guided) or c == SCHEDULE[idx].s).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "byHand",
      dirty' = if (dirty.contains(f)) dirty.exclude(Set(f)) else dirty.union(Set(f)),
      landed' = landed,
      transcriptStays, boardStays, workersStay,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  // The host reports the end of the turn, or of the session.
  action end = {
    nondet whole = BOOLS.filter(c => not(guided) or c == SCHEDULE[idx].b).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "end",
      turn > 0,
      mark != { at: len, end: whole },
      mark' = { at: len, end: whole },
      len' = len, turn' = turn, startAt' = startAt, typed' = typed, editAt' = editAt,
      workedAt' = workedAt,
      gitStays, boardStays, workersStay,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  // The files a turn changed, as far as the transcript is read to `upTo`.
  def filesOf(t: int, upTo: int): Set[str] =
    FILES.filter(f => editAt.get(t).get(f) != 0 and editAt.get(t).get(f) <= upTo)
  def working(upTo: int): Set[int] = TURNS.filter(t => filesOf(t, upTo) != Set())
  // Whether a person typed a request after turn `t` and no later than turn `last`.
  def typedAfter(t: int, last: int, upTo: int): bool =
    TURNS.exists(n => n > t and n <= last and typed.get(n) and startAt.get(n) <= upTo)
  def workOf(first: int, last: int, upTo: int): Set[str] =
    FILES.filter(f => TURNS.exists(t => t >= first and t <= last and filesOf(t, upTo).contains(f)))

  // The card of a working turn; without its identity none is found.
  def slotOf(t: int): int =
    if (t == 0 or rule == NO_IDENTITY) 0
    else if (cards.get(1).turn == t) 1
    else if (cards.get(2).turn == t) 2
    else if (cards.get(3).turn == t) 3
    else if (cards.get(4).turn == t) 4
    else 0
  def freeSlot: int =
    if (cards.get(1).turn == 0) 1 else if (cards.get(2).turn == 0) 2
    else if (cards.get(3).turn == 0) 3 else if (cards.get(4).turn == 0) 4 else 0

  // The piece of work after a look: the open one takes every later working
  // turn; after a close by the rule the next working turn begins one, after a
  // close by another hand the next one that follows a newly typed request.
  def pieceAfter(upTo: int): Piece = {
    val slot = slotOf(piece.first)
    val card = if (slot == 0) NO_CARD else cards.get(slot)
    val begun = piece.first != 0
    val goesOn = begun and (slot == 0 or isOpen(card.col))
    val later = working(upTo).filter(t =>
      t > piece.last and (not(begun) or card.last == "rule" or typedAfter(piece.last, t, upTo)))
    val first = if (goesOn) piece.first else least(later)
    if (first == 0) { ...piece, read: upTo }
    else { first: first, last: greatest(working(upTo).filter(t => t >= first)), read: upTo }
  }

  // A worker reads the transcript on to `upTo`, as far as one look goes, and keeps the
  // piece of work in the device record before it writes anything to the board.
  action look = {
    nondet w = WORKERS.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    nondet upTo = READS.filter(c => not(guided) or c == SCHEDULE[idx].n).oneOf()
    val taken = pieceAfter(upTo)
    val whole = upTo == len or rule == JUDGE_UNREAD
    val rival = WORKERS.exists(o => o != w and held.get(o).on)
    val reallyLast = greatest(working(len))
    all {
      not(guided) or SCHEDULE[idx].act == "look",
      not(held.get(w).on),
      turn > 0,
      upTo >= piece.read,
      upTo <= len,
      rival implies misjudged < MISJUDGED,
      piece' = taken,
      held' = held.set(w, {
        on: true,
        piece: taken,
        work: workOf(taken.first, taken.last, upTo),
        over: whole and taken.first != 0
          and (mark.at == len or typedAfter(taken.last, 3, upTo)),
        ended: whole and mark.end and mark.at == len,
        worked: if (workedAt <= upTo) workedAt else 0,
        truth: workOf(taken.first, 3, len),
        reallyOver: mark.at == len or typedAfter(reallyLast, 3, len),
      }),
      misjudged' = if (rival) misjudged + 1 else misjudged,
      transcriptStays, gitStays, boardStays,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  // The worker asks git and brings the board in line with what it read. A
  // card it did not find is made in Doing; `cut` stops it after that write.
  action settle = {
    nondet w = WORKERS.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    nondet cut = BOOLS.filter(c => not(guided) or c == SCHEDULE[idx].b).oneOf()
    val h = held.get(w)
    val slot = slotOf(h.piece.first)
    val at = if (slot == 0) freeSlot else slot
    val card =
      if (slot == 0) { turn: h.piece.first, col: "doing", last: "rule", reopened: false, parked: 0 }
      else cards.get(slot)
    val since = FILES.filter(f => landed.get(f) != 0 and landed.get(f) >= h.piece.first)
    val done = h.over
      and h.work.intersect(since) != Set()
      and (rule == FIRST_COMMIT or h.work.intersect(dirty) == Set())
    val target =
      if (not(isOpen(card.col))) card.col
      else if (done) "done"
      else if (h.ended) "todo"
      else if (card.col == "todo" and h.worked > card.parked) "doing"
      else card.col
    val wants = target != card.col and not(cut)
    val moves = wants and (card.last == "rule" or rule == ANY_HAND)
    all {
      not(guided) or SCHEDULE[idx].act == "settle",
      h.on,
      if (h.piece.first == 0 or at == 0) boardStays
      else all {
        cards' = cards.set(at, if (moves) {
          ...card, col: target, last: "rule",
          parked: if (target == "todo") h.worked else card.parked,
        } else card),
        close' = if (moves and target == "done")
          { made: true, work: h.truth, dirty: dirty, landed: since, over: h.reallyOver } else close,
        move' = if (moves) { made: true, last: card.last } else move,
        heldBack' = (heldBack or (wants and card.last != "rule")),
      },
      held' = held.set(w, NOTHING_HELD),
      piece' = piece, misjudged' = misjudged,
      transcriptStays, gitStays,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  // A worker is stopped after its device record was written and before the board.
  action crash = {
    nondet w = WORKERS.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      held.get(w).on,
      held' = held.set(w, NOTHING_HELD),
      piece' = piece, misjudged' = misjudged,
      transcriptStays, gitStays, boardStays,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  // A person or an agent moves, closes, defers or undoes a card.
  action otherHand = {
    nondet at = SLOTS.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()
    nondet target = HAND_COLUMNS.filter(c => not(guided) or c == SCHEDULE[idx].s).oneOf()
    val card = cards.get(at)
    all {
      not(guided) or SCHEDULE[idx].act == "otherHand",
      card.turn != 0,
      card.col != target,
      cards' = cards.set(at, {
        ...card, col: target, last: "hand",
        reopened: isOpen(target) and (card.reopened or not(isOpen(card.col))),
      }),
      close' = close, move' = move, heldBack' = heldBack,
      transcriptStays, gitStays, workersStay,
      idx' = if (guided) idx + 1 else idx,
    }
  }

  action step = any {
    ask, resume, edit, commit, byHand, end, look, settle, crash, otherHand,
  }

  // A session has at most one open card from observed work, those another hand opened again aside.
  val oneOpenCard = SLOTS.forall(a => SLOTS.forall(b =>
    (a < b) implies not(
      isOpen(cards.get(a).col) and not(cards.get(a).reopened)
      and isOpen(cards.get(b).col) and not(cards.get(b).reopened))))

  // When the rule closed a card, its turn was over, a commit since the work
  // began touched a file of the work, and no file of it had uncommitted changes.
  val doneIsCommitted = close.made implies and {
    close.over,
    close.work.intersect(close.landed) != Set(),
    close.work.intersect(close.dirty) == Set(),
  }

  // The rule moved no card whose last move was another hand's.
  val handsOff = move.made implies move.last == "rule"

  // Witnesses: each is false exactly when its situation is reached.
  // An open card takes in the work of a later turn.
  val neverJoined = not(piece.last > piece.first
    and SLOTS.exists(s => cards.get(s).turn == piece.first and isOpen(cards.get(s).col)))
  val neverClosed = not(close.made)
  val neverHeldBack = not(heldBack)
}

module model {
  import observed.* from "./model"
  import machine(rule = NO_RULE, guided = false, SCHEDULE = [], MISJUDGED = 1).*
}
