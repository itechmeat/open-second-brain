// The records every row of the pulse pilot draws from (decision 2 of the
// design; `mapping.md` gives each symbol its envelope), the domain a row
// declares and the reading helpers its predicates share.
module records {
  import merge.* from "./merge"

  import merge.* from "./merge"

  // ---- times, as offsets in milliseconds from T (2030-01-02T00:00:00Z)

  /** Slot j of an alphabet, counting from one: T minus 1000 plus j. */
  pure def slot(j: int): int = -1000 + j

  /** The ends of the retention days 2030-01-01, 2030-01-02 and 2030-01-03. */
  pure val JAN1_END = 0
  pure val JAN2_END = 86400000
  pure val JAN3_END = 172800000

  /** The usual reading time, T minus one. */
  pure val READ_AT = -1

  // ---- records

  pure val QUESTION: Fields = {
    kind: "question",
    summary: "Base",
    details: NULL,
    waiting: "continuing",
    meanwhile: "Work",
    deadline: NULL,
  }

  /** A raise of the item `name` claiming `claim`. */
  pure def raiseOf(name: str, at: int, claim: int): Input =
    { ...BLANK, name: name, at: at, offers: QUESTION, claim: claim }

  /** The raise of X every row but the two token rows starts with. */
  pure val X_INIT: Input = raiseOf("X", -10000, 1)

  pure val U: Input = { ...BLANK, name: "U", at: slot(1), offers: { ...NO_OFFER, summary: "Red", details: "Extra" } }
  pure def vAt(at: int): Input = { ...BLANK, name: "V", at: at, offers: { ...NO_OFFER, summary: "Blue" } }
  pure def vClearAt(at: int): Input = { ...vAt(at), offers: { ...NO_OFFER, summary: "Blue", details: NULL } }
  pure val N: Input =
    { ...BLANK, name: "N", at: slot(1), offers: { ...NO_OFFER, kind: NOTICE, waiting: NULL, meanwhile: NULL } }
  pure val M: Input = { ...BLANK, name: "M", at: slot(2), offers: { ...NO_OFFER, meanwhile: "Later" } }
  pure def answerOf(name: str, at: int): Input = { ...BLANK, name: name, at: at, auth: H, note: "Yes" }

  pure def dAt(at: int): Input =
    { ...BLANK, name: "D", at: at, auth: H, state: DONE, note: "Done", keepEnd: JAN3_END }
  pure def fOf(at: int, auth: int, sees: str): Input =
    { ...BLANK, name: "F", at: at, auth: auth, state: WITHDRAWN, note: "Stop", keepEnd: JAN2_END, sees: sees }
  pure val G: Input =
    { ...BLANK, name: "G", at: slot(3), state: DONE, note: "Seen", keepEnd: JAN2_END, sees: "Q" }
  pure def reopenOf(name: str, at: int, reason: str, closes: str): Input =
    { ...BLANK, name: name, at: at, closes: closes, reason: reason, offers: { ...NO_OFFER, waiting: NULL, meanwhile: NULL } }
  pure val E: Input = { ...BLANK, name: "E", at: slot(1), state: WITHDRAWN, keepEnd: JAN1_END }
  pure val Z: Input = { ...BLANK, name: "Z", at: 1, closes: "E" }
  pure val R: Input = { ...BLANK, name: "R", at: slot(3), claim: 2 }

  /** The records several rows share. */
  pure val P1: Input = answerOf("P", slot(1))
  pure val Q2: Input = answerOf("Q", slot(2))
  /** The authority a row variant names: W or H. */
  pure def authOf(choice: str): int = if (choice == "H") H else W

  pure val X_TIED: Input = raiseOf("X", slot(1), 1)

  /** The board of a token walk: X and Y as their raises left them. */
  pure def walkBoard(w: Walk, y: Input, now: int): Obs =
    { x: claimView(w.x, X_TIED, now), y: claimView(w.y, y, now), rejected: w.rejected, due: [] }

  // ---- the domain of a row

  /**
   * What the machine needs of a row: its readers, its delivery alphabet,
   * its initial variants and deliveries, the time it reads at and the
   * time steps it allows (a map from one reading time to the next).
   */
  type Spec = {
    readers: Set[int],
    alphabet: Set[str],
    variants: Set[str],
    initial: List[str],
    readAt: int,
    times: int -> int,
  }

  pure val START: List[str] = ["PRJ", "X"]
  pure val NO_TIMES: int -> int = Map()

  pure def spec(readers: Set[int], alphabet: Set[str], variants: Set[str]): Spec =
    { readers: readers, alphabet: alphabet, variants: variants, initial: START, readAt: READ_AT, times: NO_TIMES }

  /** The board of an item fold: item X, no item Y. */
  pure def boardOf(a: Acc, now: int, rule: str): Obs = {
    val f = finish(a, now, rule)
    { x: f.view, y: NO_VIEW, rejected: a.rejected, due: f.due }
  }

  /** One step of a scheduled run: the action and its choices. */
  type Step = { act: str, reader: int, record: str }

  /** A reader's state as a row's predicates read it. */
  type State = { choice: str, deliveries: int -> List[str], clock: int -> int, obs: int -> Obs }

  pure def held(s: State, reader: int): List[str] = s.deliveries.get(reader)
  pure def hasOn(s: State, name: str): bool = heldOf(held(s, 1)).contains(name)
  pure def xOf(s: State): View = s.obs.get(1).x
  pure def yOf(s: State): View = s.obs.get(1).y
  pure def rejectedOn(s: State, name: str): bool = s.obs.get(1).rejected.foldl(false, (f, r) => f or r == name)
  pure def answerCount(v: View, id: str): int = v.answers.foldl(0, (n, e) => if (e.id == id) n + 1 else n)
  pure def roundOfAnswer(v: View, id: str): int = v.answers.foldl(0, (n, e) => if (e.id == id) e.round else n)
}
