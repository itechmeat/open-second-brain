// The custody protocol model of Open Second Brain: two callers, two vaults,
// one stored name in each vault, two token generations, an access and an end
// of each token, time before and at the end of the rotation grace and of the
// token, non-atomic key and token writes and eight steps. The model separates
// durable state (key form and publication phase, entries, stored argument
// vectors, token status, generations and limits), process-
// held authority, decisions and observations (`decisions.md`). Atomic file
// replacement and authenticated encryption are primitives; the keyfile
// replacement and the token rotation are modelled as two steps so a crash
// can fall between them.

module custody {
  pure val CALLERS = Set("c1", "c2")
  pure val VAULTS = Set("v1", "v2")
  pure val ARGV = Set("echo", "cat")
  pure val RAW = Set("clean", "literal", "transformed")
  pure val TOKEN_KINDS = Set("current", "previous")
  pure val TIME_CHOICES = Set(-1, 0, 1)
  pure val ACCESS = Set("read", "write")
  pure val NO_END = 999
  pure val ENDS = Set(0, 1, NO_END)
  pure val NULL = "null"

  pure val INITIAL_STATES = Set("fresh", "wrapped", "missing-name")

  pure val NO_RULE = "none"
  pure val SKIP_INVOCATION_GUARD = "skipInvocationGuard"
  pure val DROP_LITERAL_REDACTION = "dropLiteralRedaction"
  pure val INCLUSIVE_GRACE = "inclusiveGrace"
  pure val ACCESS_FROM_CLAIM = "accessFromClaim"

  pure val MAX_STEPS = 8
  pure val GRACE_UNITS = 1

  type Step = { act: str, who: str, vault: str, key: str, n: int }

  type Obs = {
    id: int,
    op: str,
    caller: str,
    vault: str,
    executed: bool,
    keyForm: str,
    keyHeld: bool,
    argv: str,
    storedArgv: str,
    entryPresent: bool,
    rawKind: str,
    rawSecret: bool,
    protectedKind: str,
    authorized: bool,
    tokenKind: str,
    tokenGen: int,
    tokenStatus: str,
    tokenCurrent: int,
    tokenPrev: int,
    tokenHasPrev: bool,
    tokenDeadline: int,
    tokenAccess: str,
    tokenEnd: int,
    wantedAccess: str,
    claimedAccess: str,
    acted: bool,
    at: int,
  }

  pure val EMPTY_OBS: Obs = {
    id: 0, op: "none", caller: "c1", vault: "v1",
    executed: false, keyForm: "raw", keyHeld: false, argv: "echo", storedArgv: "echo",
    entryPresent: false, rawKind: "clean", rawSecret: false, protectedKind: "clean",
    authorized: false, tokenKind: "current", tokenGen: 0, tokenStatus: "none",
    tokenCurrent: 0, tokenPrev: 0, tokenHasPrev: false, tokenDeadline: -999,
    tokenAccess: "write", tokenEnd: NO_END, wantedAccess: "read", claimedAccess: "read",
    acted: false, at: 0,
  }

  pure def rawOf(n: int): str =
    if (n == 0) "clean" else if (n == 1) "literal" else "transformed"

  /** The access a scheduled request wants: its act reads for 0 and 1, writes for 2 and 3. */
  pure def wantOf(n: int): str = if (n < 2) "read" else "write"

  /** The access a scheduled request claims: reading for the even numbers, writing for the odd. */
  pure def claimOf(n: int): str = if (n == 0 or n == 2) "read" else "write"

  /** Whether a caller holds a usable key for a vault: a raw keyfile or a held wrapped key. */
  pure def usedKey(held: str -> Set[str], keyForm: str -> str, c: str, v: str): bool =
    held.get(c).contains(v) or keyForm.get(v) == "raw"
}

module machine {
  import custody.* from "./model"

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var clock: int
  var keyForm: str -> str
  var entries: str -> bool
  var allowArgv: str -> str
  var held: str -> Set[str]
  var tokenStatus: str -> str
  var tokenCurrent: str -> int
  var tokenPrev: str -> int
  var hasPrev: str -> bool
  var prevDeadline: str -> int
  var tokenAccess: str -> str
  var tokenEnd: str -> int
  var pending: str -> str
  var rotateAt: str -> int
  var lockHolder: str -> str
  var observations: List[Obs]
  var seq: int
  var idx: int
  var act: str
  var reader: int
  var record: str

  /** The facts an observation must show for an invocation to have been authorized. */
  def invocationFactsOk(o: Obs): bool =
    (o.keyHeld or o.keyForm == "raw") and o.argv == o.storedArgv and o.entryPresent

  /** The facts an observation must show for an authorization decision to be valid. */
  def credentialFactsOk(o: Obs): bool =
    o.tokenStatus == "active"
      and o.at < o.tokenEnd
      and ((o.tokenKind == "current" and o.tokenGen == o.tokenCurrent)
        or (o.tokenKind == "previous" and o.tokenHasPrev
          and o.tokenPrev == o.tokenCurrent - 1 and o.at < o.tokenDeadline))

  /** The facts an observation must show for the act of a request to lie inside its token's access. */
  def scopeFactsOk(o: Obs): bool =
    o.wantedAccess == "read" or o.tokenAccess == "write"

  val invocationAuthority =
    observations.foldl(true, (ok, o) =>
      ok and (if (o.op == "invoke" and o.executed) invocationFactsOk(o) else true))

  val protectionClean =
    observations.foldl(true, (ok, o) =>
      ok and o.protectedKind != "leaked" and (if (o.rawSecret) o.protectedKind == "redacted" else true))

  val credentialAuthority =
    observations.foldl(true, (ok, o) =>
      ok and (if (o.op == "auth" and (o.authorized or o.acted)) credentialFactsOk(o) else true))

  val credentialScope =
    observations.foldl(true, (ok, o) =>
      ok and (if (o.op == "auth" and o.acted) scopeFactsOk(o) else true))

  val invocationGuardReached =
    observations.foldl(false, (found, o) =>
      found or (o.op == "invoke" and not(invocationFactsOk(o))))

  val invocationGuardUnreached = not(invocationGuardReached)

  val protectionReached =
    observations.foldl(false, (found, o) => found or (o.op == "invoke" and o.rawSecret))

  val protectionUnreached = not(protectionReached)

  // A request that presents a revoked credential, or a previous generation at
  // or after its grace deadline.
  val credentialReached =
    observations.foldl(false, (found, o) =>
      found or (o.op == "auth" and (o.tokenStatus == "revoked"
        or (o.tokenKind == "previous" and o.tokenHasPrev and o.at >= o.tokenDeadline))))

  val credentialUnreached = not(credentialReached)

  // A request that presents an active, current credential at or after the end
  // of its token, so nothing but the end refuses it.
  val tokenEndReached =
    observations.foldl(false, (found, o) =>
      found or (o.op == "auth" and o.tokenStatus == "active" and o.tokenKind == "current"
        and o.at >= o.tokenEnd))

  val tokenEndUnreached = not(tokenEndReached)

  // A request with a valid credential of a read token that wants to write and
  // claims that it may.
  val scopeReached =
    observations.foldl(false, (found, o) =>
      found or (o.op == "auth" and o.authorized and o.tokenAccess == "read"
        and o.wantedAccess == "write" and o.claimedAccess == "write"))

  val scopeUnreached = not(scopeReached)

  action init = {
    nondet picked = INITIAL_STATES.filter(c => not(guided) or c == INITIAL).oneOf()
    val wrapped = picked == "wrapped"
    val missing = picked == "missing-name"
    all {
      clock' = -1,
      keyForm' = Map("v1" -> if (wrapped) "wrapped" else "raw", "v2" -> "raw"),
      entries' = Map("v1" -> not(missing), "v2" -> true),
      allowArgv' = Map("v1" -> "echo", "v2" -> "echo"),
      held' = Map("c1" -> Set(), "c2" -> Set()),
      tokenStatus' = Map("v1" -> "active", "v2" -> "active"),
      tokenCurrent' = Map("v1" -> 1, "v2" -> 1),
      tokenPrev' = Map("v1" -> 0, "v2" -> 0),
      hasPrev' = Map("v1" -> false, "v2" -> false),
      prevDeadline' = Map("v1" -> -999, "v2" -> -999),
      tokenAccess' = Map("v1" -> "write", "v2" -> "write"),
      tokenEnd' = Map("v1" -> NO_END, "v2" -> NO_END),
      pending' = Map("v1" -> "none", "v2" -> "none"),
      rotateAt' = Map("v1" -> -999, "v2" -> -999),
      lockHolder' = Map("v1" -> "c1", "v2" -> "c1"),
      observations' = [],
      seq' = 0,
      idx' = 0,
      act' = "init",
      reader' = 0,
      record' = NULL,
    }
  }

  action saveSecret = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "saveSecret",
      lockHolder.get(v) == c,
      usedKey(held, keyForm, c, v) or keyForm.get(v) == "missing",
      clock' = clock,
      keyForm' = if (keyForm.get(v) == "missing") keyForm.set(v, "raw") else keyForm,
      entries' = entries.set(v, true),
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "saveSecret",
      reader' = 0,
      record' = v,
    }
  }

  /** First step of replacing the keyfile: the wrapped keyfile is published, the held key is not cleared yet. */
  action wrap = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "wrap",
      lockHolder.get(v) == c,
      pending.get(v) == "none",
      keyForm.get(v) != "wrapped",
      usedKey(held, keyForm, c, v),
      clock' = clock,
      keyForm' = keyForm.set(v, "wrapped"),
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending.set(v, "wrap"),
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "wrap",
      reader' = 0,
      record' = v,
    }
  }

  /** Second step of wrapping: the process clears every held key of the vault. */
  action commitWrap = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "commitWrap",
      lockHolder.get(v) == c,
      pending.get(v) == "wrap",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held.keys().mapBy(k => held.get(k).exclude(Set(v))),
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending.set(v, "none"),
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "commitWrap",
      reader' = 0,
      record' = v,
    }
  }

  action unlock = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "unlock",
      keyForm.get(v) == "wrapped",
      pending.get(v) != "rotate",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held.set(c, held.get(c).union(Set(v))),
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "unlock",
      reader' = 0,
      record' = v,
    }
  }

  /** Lock: the caller's process forgets its held key of the vault; the wrapped keyfile stays. */
  action lock = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "lock",
      keyForm.get(v) == "wrapped",
      pending.get(v) == "none",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held.set(c, held.get(c).exclude(Set(v))),
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "lock",
      reader' = 0,
      record' = v,
    }
  }

  /** First step of a token rotation: the new current generation is published alone. */
  action rotate = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "rotate",
      lockHolder.get(v) == c,
      pending.get(v) == "none",
      tokenStatus.get(v) == "active",
      usedKey(held, keyForm, c, v),
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent.set(v, tokenCurrent.get(v) + 1),
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending.set(v, "rotate"),
      rotateAt' = rotateAt.set(v, clock),
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "rotate",
      reader' = 0,
      record' = v,
    }
  }

  /** Second step of a rotation: the previous generation and its grace deadline are published. */
  action commitRotate = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "commitRotate",
      lockHolder.get(v) == c,
      pending.get(v) == "rotate",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev.set(v, tokenCurrent.get(v) - 1),
      hasPrev' = hasPrev.set(v, true),
      prevDeadline' = prevDeadline.set(v, rotateAt.get(v) + GRACE_UNITS),
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending.set(v, "none"),
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "commitRotate",
      reader' = 0,
      record' = v,
    }
  }

  action revoke = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "revoke",
      lockHolder.get(v) == c,
      pending.get(v) == "none",
      usedKey(held, keyForm, c, v),
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus.set(v, "revoked"),
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "revoke",
      reader' = 0,
      record' = v,
    }
  }

  /** The owner sets the access and the end of a token that is not revoked, in one atomic write. */
  action limit = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    nondet a = ACCESS.filter(c => not(guided) or c == SCHEDULE[idx].key).oneOf()
    nondet e = ENDS.filter(c => not(guided) or c == SCHEDULE[idx].n).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "limit",
      lockHolder.get(v) == c,
      pending.get(v) == "none",
      tokenStatus.get(v) == "active",
      usedKey(held, keyForm, c, v),
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess.set(v, a),
      tokenEnd' = tokenEnd.set(v, e),
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "limit",
      reader' = 0,
      record' = v,
    }
  }

  action requestInvoke = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    nondet a = ARGV.filter(c => not(guided) or c == SCHEDULE[idx].key).oneOf()
    nondet r = RAW.filter(c => not(guided) or c == rawOf(SCHEDULE[idx].n)).oneOf()
    val usable = usedKey(held, keyForm, c, v)
    val stored = allowArgv.get(v)
    val matched = a == stored
    val present = entries.get(v)
    val executes =
      if (rule == SKIP_INVOCATION_GUARD) present else usable and matched and present
    val rawSecret = executes and r != "clean"
    val redacts =
      if (not(executes)) true
      else if (r == "clean") true
      else if (r == "literal") rule != DROP_LITERAL_REDACTION
      else true
    val protectedKind =
      if (not(executes)) "clean"
      else if (not(rawSecret)) "clean"
      else if (redacts) "redacted" else "leaked"
    val obs: Obs = {
      ...EMPTY_OBS,
      id: seq,
      op: "invoke",
      caller: c,
      vault: v,
      executed: executes,
      keyForm: keyForm.get(v),
      keyHeld: held.get(c).contains(v),
      argv: a,
      storedArgv: stored,
      entryPresent: present,
      rawKind: r,
      rawSecret: rawSecret,
      protectedKind: protectedKind,
      at: clock,
    }
    all {
      not(guided) or SCHEDULE[idx].act == "requestInvoke",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations.append(obs),
      seq' = seq + 1,
      idx' = if (guided) idx + 1 else idx,
      act' = "requestInvoke",
      reader' = 0,
      record' = v,
    }
  }

  action requestAuth = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    nondet k = TOKEN_KINDS.filter(c => not(guided) or c == SCHEDULE[idx].key).oneOf()
    nondet w = ACCESS.filter(c => not(guided) or c == wantOf(SCHEDULE[idx].n)).oneOf()
    nondet q = ACCESS.filter(c => not(guided) or c == claimOf(SCHEDULE[idx].n)).oneOf()
    val cur = tokenCurrent.get(v)
    val prev = tokenPrev.get(v)
    val has = hasPrev.get(v)
    val deadline = prevDeadline.get(v)
    val status = tokenStatus.get(v)
    val stored = tokenAccess.get(v)
    val end = tokenEnd.get(v)
    val live = status == "active" and clock < end
    val currentOk = k == "current"
    val inGrace =
      if (rule == INCLUSIVE_GRACE) clock <= deadline else clock < deadline
    val previousOk = k == "previous" and has and prev == cur - 1 and inGrace
    val authorize = live and (currentOk or previousOk)
    val mayWrite =
      if (rule == ACCESS_FROM_CLAIM) q == "write" else stored == "write"
    val acts = authorize and (w == "read" or mayWrite)
    val gen = if (k == "current") cur else prev
    val obs: Obs = {
      ...EMPTY_OBS,
      id: seq,
      op: "auth",
      caller: c,
      vault: v,
      authorized: authorize,
      tokenKind: k,
      tokenGen: gen,
      tokenStatus: status,
      tokenCurrent: cur,
      tokenPrev: prev,
      tokenHasPrev: has,
      tokenDeadline: deadline,
      tokenAccess: stored,
      tokenEnd: end,
      wantedAccess: w,
      claimedAccess: q,
      acted: acts,
      at: clock,
    }
    all {
      not(guided) or SCHEDULE[idx].act == "requestAuth",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations.append(obs),
      seq' = seq + 1,
      idx' = if (guided) idx + 1 else idx,
      act' = "requestAuth",
      reader' = 0,
      record' = v,
    }
  }

  action advance = {
    all {
      not(guided) or SCHEDULE[idx].act == "advance",
      clock < 1,
      clock' = clock + 1,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "advance",
      reader' = 0,
      record' = NULL,
    }
  }

  action crash = {
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held.keys().mapBy(k => Set()),
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending.keys().mapBy(_ => "none"),
      rotateAt' = rotateAt,
      lockHolder' = lockHolder,
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      reader' = 0,
      record' = NULL,
    }
  }

  action takeover = {
    nondet c = CALLERS.filter(c => not(guided) or c == SCHEDULE[idx].who).oneOf()
    nondet v = VAULTS.filter(c => not(guided) or c == SCHEDULE[idx].vault).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "takeover",
      clock' = clock,
      keyForm' = keyForm,
      entries' = entries,
      allowArgv' = allowArgv,
      held' = held,
      tokenStatus' = tokenStatus,
      tokenCurrent' = tokenCurrent,
      tokenPrev' = tokenPrev,
      hasPrev' = hasPrev,
      prevDeadline' = prevDeadline,
      tokenAccess' = tokenAccess,
      tokenEnd' = tokenEnd,
      pending' = pending,
      rotateAt' = rotateAt,
      lockHolder' = lockHolder.set(v, c),
      observations' = observations,
      seq' = seq,
      idx' = if (guided) idx + 1 else idx,
      act' = "takeover",
      reader' = 0,
      record' = v,
    }
  }

  action step = any {
    saveSecret, wrap, commitWrap, unlock, lock, rotate, commitRotate, revoke, limit,
    requestInvoke, requestAuth, advance, crash, takeover,
  }
}

module model {
  import custody.* from "./model"
  import machine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
}

