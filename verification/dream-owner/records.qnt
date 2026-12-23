// Shared definitions and the one owner fold of the dream owner rows. The
// record names are the store symbols of the owner protocol; a row's fold
// processes the records a device holds in the store order (or in the
// order a weakened rule names), and keeps the owner, pending request,
// request outcomes and the ownership period each outcome belongs to.
module dream_records {
  pure val DEVICES = Set(0, 1, 2)
  pure val NULL_DEV = -1
  pure val NO_WINDOW = -1
  pure val NULL_AGENT = "-"
  pure val NULL_STR = "null"
  pure val MAX_STEPS = 10

  pure val NO_RULE = "none"
  pure val GRANT_IMMEDIATE = "grantImmediate"
  pure val DEVICE_ORDER = "deviceOrder"
  pure val NO_CLAIM_SETTLE = "noClaimSettle"
  pure val SKIP_WAIT_FOR_SYNC = "skipWaitForSync"
  pure val ARRIVAL_ORDER = "arrivalOrder"
  pure val START_UNCHECKED = "startUnchecked"
  pure val SKIP_SECOND_READ = "skipSecondRead"

  type Step = { act: str, who: int, a: int, b: int, c: int }

  pure val C0 = "C0"
  pure val C1 = "C1"
  pure val C2 = "C2"
  pure val F0 = "F0"
  pure val F1 = "F1"
  pure val F2 = "F2"
  pure val R1 = "R1"
  pure val R2 = "R2"
  pure val L0 = "L0"
  pure val L1 = "L1"
  pure val L2 = "L2"

  /** Outcome codes of a request: none seen, pending, granted, lost. */
  pure val OUT_NONE = 0
  pure val OUT_PENDING = 1
  pure val OUT_GRANTED = 2
  pure val OUT_LOST = 3
  pure val PEND_1 = 1
  pure val PEND_2 = 2

  /** Record codes in the protocol vocabulary. */
  pure val K_C0 = 0
  pure val K_C1 = 1
  pure val K_C2 = 2
  pure val K_F0 = 3
  pure val K_F1 = 4
  pure val K_F2 = 5
  pure val K_R1 = 6
  pure val K_R2 = 7
  pure val K_L0 = 8
  pure val K_L1 = 9
  pure val K_L2 = 10
  /** The second request and its release when device 2 made it. */
  pure val K_R2_OF_2 = 11
  pure val K_L2_TO_2 = 12

  type OwnerFold = {
    owner: int,
    pend: int,
    out1: int,
    out2: int,
    p1: int,
    p2: int,
    period: int,
  }

  pure val INIT_FOLD: OwnerFold = {
    owner: NULL_DEV, pend: 0, out1: OUT_NONE, out2: OUT_NONE,
    p1: 0, p2: 0, period: 0,
  }

  pure def losePending(f: OwnerFold): OwnerFold = {
    val o1 = if (f.pend == PEND_1) OUT_LOST else f.out1
    val o2 = if (f.pend == PEND_2) OUT_LOST else f.out2
    { ...f, pend: 0, out1: o1, out2: o2 }
  }

  pure def claim(f: OwnerFold, dev: int): OwnerFold =
    if (f.owner == NULL_DEV)
      { ...f, owner: dev, period: f.period + 1 }
    else f

  pure def forceTake(f: OwnerFold, dev: int): OwnerFold =
    if (f.owner != dev) {
      val cleared = losePending(f)
      { ...cleared, owner: dev, period: cleared.period + 1 }
    } else f

  pure def requestOne(f: OwnerFold, dev: int, req: int, rule: str): OwnerFold =
    if (f.owner == NULL_DEV) {
      val cleared = losePending(f)
      val p = cleared.period + 1
      val taken = { ...cleared, owner: dev, period: p }
      if (req == 1) { ...taken, out1: OUT_GRANTED, p1: p }
      else { ...taken, out2: OUT_GRANTED, p2: p }
    } else if (f.owner != dev) {
      if (rule == GRANT_IMMEDIATE)
        (if (req == 1) { ...f, out1: OUT_GRANTED, p1: f.period }
         else { ...f, out2: OUT_GRANTED, p2: f.period })
      else {
        val cleared = losePending(f)
        if (req == 1) { ...cleared, pend: PEND_1, out1: OUT_PENDING, p1: cleared.period }
        else { ...cleared, pend: PEND_2, out2: OUT_PENDING, p2: cleared.period }
      }
    } else f

  pure def relinquishOne(f: OwnerFold): OwnerFold =
    if (f.owner != 0) f
    else {
      val cleared = losePending(f)
      { ...cleared, owner: NULL_DEV, period: cleared.period + 1 }
    }

  pure def releaseOne(f: OwnerFold, req: int, heir: int): OwnerFold =
    if (f.owner != 0) f
    else if (f.pend == req) {
      if (req == 1) { ...f, owner: heir, pend: 0, out1: OUT_GRANTED, p1: f.p1,
        period: f.period + 1 }
      else { ...f, owner: heir, pend: 0, out2: OUT_GRANTED, p2: f.p2,
        period: f.period + 1 }
    } else f

  pure def stepFold(f: OwnerFold, code: int, rule: str): OwnerFold =
    if (code == K_C0) claim(f, 0)
    else if (code == K_C1) claim(f, 1)
    else if (code == K_C2) claim(f, 2)
    else if (code == K_F0) forceTake(f, 0)
    else if (code == K_F1) forceTake(f, 1)
    else if (code == K_F2) forceTake(f, 2)
    else if (code == K_R1) requestOne(f, 1, 1, rule)
    else if (code == K_R2) requestOne(f, 1, 2, rule)
    else if (code == K_L0) relinquishOne(f)
    else if (code == K_L1) releaseOne(f, 1, 1)
    else if (code == K_L2) releaseOne(f, 2, 1)
    else if (code == K_R2_OF_2) requestOne(f, 2, 2, rule)
    else if (code == K_L2_TO_2) releaseOne(f, 2, 2)
    else f

  pure def sameOwner(a: OwnerFold, b: OwnerFold): bool =
    a.owner == b.owner

  pure def samePending(a: OwnerFold, b: OwnerFold): bool =
    a.pend == b.pend

  pure def sameOutcomes(a: OwnerFold, b: OwnerFold): bool =
    a.out1 == b.out1 and a.out2 == b.out2
}
