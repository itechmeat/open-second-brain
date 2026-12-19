// Shared pure definitions of the rule lifecycle rows: the record data type
// that each delivered store record carries, the generic authority-then-clock
// register comparison and helpers for lists of records. The record fields
// are data read by each row's fold; a record's kind, authority, stamp,
// fields and target are never encoded in its symbol name.
module records {
  pure val NO_RULE = "none"

  type Step = { act: str, reader: int, record: str }

  /** One delivered store record with its envelope identity and data fields. */
  type Stored = {
    id: str,
    kind: str,
    auth: str,
    stamp: int,
    value: str,
    extra: str,
    target: str,
  }

  pure val NO_REC: Stored = {
    id: "-", kind: "none", auth: "none", stamp: -999, value: "-", extra: "-", target: "-",
  }

  /** Authority order of the store format: human, then agent, then model. */
  pure def rank(auth: str): int =
    if (auth == "human") 3
    else if (auth == "agent") 2
    else if (auth == "model") 1
    else 0

  /** Whether a candidate authority and stamp wins a field register. */
  pure def better(auth: str, stamp: int, curAuth: str, curStamp: int): bool =
    rank(auth) > rank(curAuth) or (rank(auth) == rank(curAuth) and stamp > curStamp)

  pure def hasId(rs: List[Stored], id: str): bool =
    rs.foldl(false, (found, r) => found or r.id == id)

  /** The records in delivery order with each record identity applied once. */
  pure def dedupRecs(rs: List[Stored]): List[Stored] =
    rs.foldl([], (out, r) => if (hasId(out, r.id)) out else out.append(r))

  pure def countKind(rs: List[Stored], kind: str): int =
    rs.foldl(0, (n, r) => if (r.kind == kind) n + 1 else n)


  pure def hasText(xs: List[str], x: str): bool =
    xs.foldl(false, (found, y) => found or y == x)

  pure def countText(xs: List[str], x: str): int =
    xs.foldl(0, (n, y) => if (y == x) n + 1 else n)

  pure def appendRecord(rs: List[Stored], r: Stored): List[Stored] =
    if (hasId(rs, r.id)) rs else rs.append(r)

  pure def pushRecord(
    d: int -> List[Stored], reader: int, rec: Stored,
  ): int -> List[Stored] =
    d.set(reader, appendRecord(d.get(reader), rec))

  pure def pushRecords(
    d: int -> List[Stored], reader: int, recs: List[Stored],
  ): int -> List[Stored] =
    d.set(reader, recs.foldl(d.get(reader), (out, r) => appendRecord(out, r)))

  pure def idsOf(rs: List[Stored]): Set[str] =
    rs.foldl(Set(), (s, r) => s.union(Set(r.id)))
}
