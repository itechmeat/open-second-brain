// The append protocol of the store engine of Open Second Brain
// (`decisions.md`, "Boundary"): admission of a batch, the clock
// reservation under the device's clock lock, blob publication, the shard
// append under the shard lock, the acknowledgement, and a later read or
// restart, with the deliveries of a peer device's records. `appendRules`
// holds the pure rules; `appendMachine` is the bounded machine around them,
// instantiated once per property in `model.qnt` and `controls.qnt` with
// that property's projection (`projections.qnt`). `rule` names the one
// rule a negative control weakens, or NO_RULE.

module appendRules {
  /** A hybrid logical clock stamp: physical part, then counter (FORMAT.md, "Clock rules"). */
  type Hlc = { p: int, c: int }
  /** One input of a batch: its partition, whether its line spills its body into a blob, its payload. */
  type Input = { part: str, spill: bool, payload: str }
  /** A record the peer device may write in its own shard. */
  type Remote = { occ: int, stamp: Hlc, spill: bool, payload: str }
  /** A line of a shard on disk: one record occurrence. */
  type Line = { occ: int, dev: str, part: str, stamp: Hlc, blob: bool, payload: str }
  /** A blob on disk: content addressed, so equal payloads share one name. */
  type Blob = { part: str, payload: str }
  /** An acknowledged result and what its writer read before its reservation. */
  type Ack = {
    occ: int, writer: int, part: str, stamp: Hlc, epoch: int, waited: bool, read: Set[Hlc], wallAt: int,
  }
  /** What one read handed on for one line: a complete body or a pending one, and whether its content was there. */
  type View = { occ: int, complete: bool, present: bool }

  /** Durable facts: what survives a crash of the device. */
  type Disk = {
    held: Set[str], lines: Set[Line], blobs: Set[Blob], durable: Hlc, visible: Hlc,
    clockHolder: int, shardHolder: str -> int,
    peerLines: Set[Line], peerBlobs: Set[Blob], gotLines: Set[Line], gotBlobs: Set[Blob],
  }
  /** Volatile facts of one writer process: lost on a crash. */
  type Writer = {
    phase: str, local: Hlc, peeked: bool, floor: Hlc, readBy: Set[Hlc], stamps: List[Hlc],
    wallAt: int, readAt: Set[Hlc], next: int, waited: bool, lostShard: bool,
  }
  /** The environment: the wall clock and the number of crashes so far. */
  type Env = { wall: int, epoch: int }
  /** The history a property reads: acknowledgements, refusals, blob writes, resumptions, reads. */
  type Hist = { acks: Set[Ack], rejected: Set[int], blobWrites: Set[int], resumed: Set[int], views: Set[View] }

  pure val NO_RULE = "none"
  /** The membership check runs after the first publication instead of before the reservation. */
  pure val LATE_CHECK = "lateCheck"
  /** A restart starts from zero instead of the durable clock. */
  pure val FORGET_CLOCK = "forgetClock"
  /** The clock is read before the clock lock is acquired. */
  pure val EARLY_READ = "earlyRead"
  /** The reservation ignores the receive floor of what the process read. */
  pure val DROP_FLOOR = "dropFloor"
  /** A reference whose blob has not arrived is handed on as a complete body. */
  pure val PENDING_COMPLETE = "pendingComplete"
  /** Outside the clock-lock assumption: a live clock holder is taken over as if stale. */
  pure val STALE_CLOCK = "staleClock"

  /** No writer: a free lock, and the placeholder key of the writer map. */
  pure val NONE = -1
  pure val LOCAL = "local"
  pure val PEER = "peer"
  pure val SHARED = "shared"
  pure val PRIVATE = "private"
  pure val ZERO: Hlc = { p: 0, c: 0 }

  pure def before(a: Hlc, b: Hlc): bool = a.p < b.p or (a.p == b.p and a.c < b.c)
  pure def later(a: Hlc, b: Hlc): Hlc = if (before(a, b)) b else a

  /** Send rule (FORMAT.md, "Clock rules"). */
  pure def send(local: Hlc, wall: int): Hlc =
    if (wall > local.p) { p: wall, c: 0 } else { p: local.p, c: local.c + 1 }

  /** Whether a remote stamp is adopted: ahead of the local clock and at most the drift ahead of the wall. */
  pure def raises(local: Hlc, remote: Hlc, wall: int, drift: int): bool =
    remote.p - wall <= drift and before(local, remote)

  /** Receive rule (FORMAT.md, "Clock rules"). */
  pure def receive(local: Hlc, remote: Hlc, wall: int, drift: int): Hlc = {
    val known = if (raises(local, remote, wall, drift)) remote else local
    if (wall > known.p) { p: wall, c: 0 } else known
  }

  /** The occurrence of input `i` of writer `w`: distinct for every request, equal payloads included. */
  pure def occOf(w: int, i: int): int = w * 10 + i
}

module appendMachine {
  import appendRules.*

  const rule: str
  /** The writer processes of the local device. */
  const WRITERS: Set[int]
  /** The crash count at which each writer starts; a writer dies with the next crash. */
  const EPOCH_OF: int -> int
  /** How many crashes the projection allows. */
  const CRASHES: int
  /** Each writer's batch, in input order. */
  const BATCH: int -> List[Input]
  /** The partition sets the device may hold. */
  const HELD_CHOICES: Set[Set[str]]
  /** The values the wall clock may take, in the units of `decisions.md`. */
  const WALLS: Set[int]
  /** The drift allowance of the receive rule, in the same units. */
  const DRIFT: int
  /** The records the peer device may write. */
  const REMOTE: Set[Remote]

  var disk: Disk
  var ws: int -> Writer
  var env: Env
  var hist: Hist
  /** The action of the last step and the writer it moved, or NONE. */
  var last: { act: str, who: int }

  def alive(w: int): bool =
    w != NONE and env.epoch == EPOCH_OF.get(w)
      and not(Set("dead", "done", "rejected", "absent").contains(ws.get(w).phase))

  /** A lock holder that no longer runs: its lock is stale and may be taken over. */
  def gone(h: int): bool = Set("dead", "absent").contains(ws.get(h).phase)

  def allHeld(w: int): bool = BATCH.get(w).indices().forall(i => disk.held.contains(BATCH.get(w)[i].part))
  def spills(w: int): bool = BATCH.get(w).indices().exists(i => BATCH.get(w)[i].spill)
  def needsPublish(w: int): bool = rule == LATE_CHECK or spills(w)

  def acksOf(w: int, me: Writer): Set[Ack] =
    BATCH.get(w).indices().map(i => {
      occ: occOf(w, i), writer: w, part: BATCH.get(w)[i].part, stamp: me.stamps[i],
      epoch: env.epoch, waited: me.waited, read: me.readAt, wallAt: me.wallAt,
    })

  def blobHere(l: Line): bool =
    if (l.dev == LOCAL) disk.blobs.contains({ part: l.part, payload: l.payload })
    else disk.gotBlobs.contains({ part: l.part, payload: l.payload })

  pure val FRESH: Writer = {
    phase: "new", local: ZERO, peeked: false, floor: ZERO, readBy: Set(), stamps: [],
    wallAt: 0, readAt: Set(), next: 0, waited: false, lostShard: false,
  }

  action init = {
    nondet h = HELD_CHOICES.oneOf()
    nondet t = WALLS.oneOf()
    all {
      disk' = {
        held: h, lines: Set(), blobs: Set(), durable: ZERO, visible: ZERO, clockHolder: NONE,
        shardHolder: Map(SHARED -> NONE, PRIVATE -> NONE),
        peerLines: Set(), peerBlobs: Set(), gotLines: Set(), gotBlobs: Set(),
      },
      ws' = WRITERS.union(Set(NONE)).mapBy(v => if (v == NONE) { ...FRESH, phase: "absent" } else FRESH),
      env' = { wall: t, epoch: 0 },
      hist' = { acks: Set(), rejected: Set(), blobWrites: Set(), resumed: Set(), views: Set() },
      last' = { act: "init", who: NONE },
    }
  }

  /** EARLY_READ only: the writer reads the clock file before it asks for the clock lock. */
  action peek = {
    nondet w = WRITERS.oneOf()
    val me = ws.get(w)
    all {
      rule == EARLY_READ, alive(w), me.phase == "new", not(me.peeked),
      disk' = disk,
      ws' = ws.set(w, { ...me, local: disk.visible, peeked: true }),
      env' = env,
      hist' = hist,
      last' = { act: "peek", who: w },
    }
  }

  /**
   * Admission, then the clock lock: a batch that names a partition the
   * device does not hold is refused before anything is reserved or
   * written; otherwise the writer takes the clock lock (a free one, one a
   * crashed holder left, or under STALE_CLOCK any) and reads the clock
   * file under it. Every other writer still waiting has now waited.
   */
  action acquire = {
    nondet w = WRITERS.oneOf()
    val me = ws.get(w)
    val refused = rule != LATE_CHECK and not(allHeld(w))
    val free = gone(disk.clockHolder) or rule == STALE_CLOCK
    all {
      alive(w), me.phase == "new",
      refused or all { free, disk.clockHolder != w, rule != EARLY_READ or me.peeked },
      disk' = if (refused) disk else { ...disk, clockHolder: w },
      ws' = if (refused) ws.set(w, { ...me, phase: "rejected" })
        else ws.keys().mapBy(v =>
          if (v == w) { ...me, phase: "holding", local: if (rule == EARLY_READ) me.local else disk.visible }
          else if (alive(v) and ws.get(v).phase == "new") { ...ws.get(v), waited: true }
          else ws.get(v)),
      env' = env,
      hist' = if (refused) { ...hist, rejected: hist.rejected.union(Set(w)) } else hist,
      last' = { act: "acquire", who: w },
    }
  }

  /**
   * Under the clock lock: the receive rule over the floor of what the
   * process read, one send per input, the new clock renamed into place,
   * then the release. The directory flush follows the release as the
   * first part of the writer's next step, `publish` or `enter`, so a crash
   * or another writer's whole reservation can fall between the two.
   */
  action replace = {
    nondet w = WRITERS.oneOf()
    val me = ws.get(w)
    val base = if (rule == DROP_FLOOR or me.readBy == Set()) me.local
      else receive(me.local, me.floor, env.wall, DRIFT)
    val s0 = send(base, env.wall)
    val s1 = send(s0, env.wall)
    val n = BATCH.get(w).length()
    val ss = if (n == 1) [s0] else [s0, s1]
    all {
      alive(w), me.phase == "holding",
      disk' = { ...disk, visible: ss[n - 1], clockHolder: if (disk.clockHolder == w) NONE else disk.clockHolder },
      ws' = ws.set(w, { ...me, phase: "reserved", stamps: ss, wallAt: env.wall, readAt: me.readBy }),
      env' = env,
      hist' = hist,
      last' = { act: "replace", who: w },
    }
  }

  /**
   * The directory flush of the reservation, then blob publication before
   * any reference; under LATE_CHECK the membership check follows it.
   */
  action publish = {
    nondet w = WRITERS.oneOf()
    val me = ws.get(w)
    val inputs = BATCH.get(w)
    val spilled = inputs.indices().filter(i => inputs[i].spill)
    val refused = rule == LATE_CHECK and not(allHeld(w))
    all {
      alive(w), me.phase == "reserved", needsPublish(w),
      disk' = {
        ...disk,
        durable: disk.visible,
        blobs: disk.blobs.union(spilled.map(i => { part: inputs[i].part, payload: inputs[i].payload })),
      },
      ws' = ws.set(w, { ...me, phase: if (refused) "rejected" else "enter" }),
      env' = env,
      hist' = {
        ...hist,
        blobWrites: hist.blobWrites.union(spilled.map(i => occOf(w, i))),
        rejected: if (refused) hist.rejected.union(Set(w)) else hist.rejected,
      },
      last' = { act: "publish", who: w },
    }
  }

  /**
   * The shard lock of the next input, after the directory flush when the
   * reservation was not flushed yet: a free or stale lock is taken; a live
   * holder's lock is taken only through a wrong suspicion, and that holder,
   * which cannot tell, resumes later.
   */
  action enter = {
    nondet w = WRITERS.oneOf()
    val me = ws.get(w)
    val p = BATCH.get(w)[me.next].part
    val h = disk.shardHolder.get(p)
    val live = not(gone(h)) and h != w
    all {
      alive(w), me.phase == "enter" or (me.phase == "reserved" and not(needsPublish(w))),
      disk' = {
        ...disk,
        durable: if (me.phase == "reserved") disk.visible else disk.durable,
        shardHolder: disk.shardHolder.set(p, w),
      },
      ws' = ws.keys().mapBy(v =>
        if (v == w) { ...me, phase: "append" }
        else if (live and v == h) { ...ws.get(v), lostShard: true }
        else ws.get(v)),
      env' = env,
      hist' = hist,
      last' = { act: "enter", who: w },
    }
  }

  /** One line appended and the shard lock released; after the last input the batch is acknowledged. */
  action appendLine = {
    nondet w = WRITERS.oneOf()
    val me = ws.get(w)
    val i = me.next
    val x = BATCH.get(w)[i]
    val line = { occ: occOf(w, i), dev: LOCAL, part: x.part, stamp: me.stamps[i], blob: x.spill, payload: x.payload }
    val finished = i + 1 == BATCH.get(w).length()
    all {
      alive(w), me.phase == "append",
      disk' = {
        ...disk,
        lines: disk.lines.union(Set(line)),
        shardHolder: if (disk.shardHolder.get(x.part) == w) disk.shardHolder.set(x.part, NONE) else disk.shardHolder,
      },
      ws' = ws.set(w, { ...me, phase: if (finished) "done" else "enter", next: i + 1 }),
      env' = env,
      hist' = {
        ...hist,
        acks: if (finished) hist.acks.union(acksOf(w, me)) else hist.acks,
        resumed: if (me.lostShard) hist.resumed.union(Set(w)) else hist.resumed,
      },
      last' = { act: "appendLine", who: w },
    }
  }

  /**
   * A crash of the device: every running writer dies, its locks stay on
   * disk as stale, the volatile floors are lost and the clock file falls
   * back to its durable entry (to zero under FORGET_CLOCK).
   */
  action crash = all {
    env.epoch < CRASHES,
    disk' = {
      ...disk,
      visible: if (rule == FORGET_CLOCK) ZERO else disk.durable,
      durable: if (rule == FORGET_CLOCK) ZERO else disk.durable,
    },
    ws' = ws.keys().mapBy(v => if (alive(v)) { ...ws.get(v), phase: "dead" } else ws.get(v)),
    env' = { ...env, epoch: env.epoch + 1 },
    hist' = hist,
    last' = { act: "crash", who: NONE },
  }

  /** The peer device writes a record in its own shard, its blob before the reference. */
  action peerWrite = {
    nondet r = REMOTE.oneOf()
    val line = { occ: r.occ, dev: PEER, part: SHARED, stamp: r.stamp, blob: r.spill, payload: r.payload }
    all {
      REMOTE.contains(r), not(disk.peerLines.contains(line)),
      disk' = {
        ...disk,
        peerLines: disk.peerLines.union(Set(line)),
        peerBlobs: if (r.spill) disk.peerBlobs.union(Set({ part: SHARED, payload: r.payload })) else disk.peerBlobs,
      },
      ws' = ws,
      env' = env,
      hist' = hist,
      last' = { act: "peerWrite", who: NONE },
    }
  }

  /** Sync delivers a peer line here: late, repeated or before its blob. */
  action deliverLine = {
    nondet l = disk.peerLines.oneOf()
    all {
      disk.peerLines.contains(l),
      disk' = { ...disk, gotLines: disk.gotLines.union(Set(l)) },
      ws' = ws,
      env' = env,
      hist' = hist,
      last' = { act: "deliverLine", who: NONE },
    }
  }

  /** Sync delivers a peer blob here, in any order with its line. */
  action deliverBlob = {
    nondet b = disk.peerBlobs.oneOf()
    all {
      disk.peerBlobs.contains(b),
      disk' = { ...disk, gotBlobs: disk.gotBlobs.union(Set(b)) },
      ws' = ws,
      env' = env,
      hist' = hist,
      last' = { act: "deliverBlob", who: NONE },
    }
  }

  /**
   * A writer's process reads a delivered peer line before its append
   * starts: the stamp raises its volatile floor only. An append is one
   * synchronous call, so no read of its process falls inside it.
   */
  action observe = {
    nondet w = WRITERS.oneOf()
    nondet l = disk.gotLines.oneOf()
    val me = ws.get(w)
    all {
      alive(w), me.phase == "new", disk.gotLines.contains(l),
      disk' = disk,
      ws' = ws.set(w, { ...me, floor: later(me.floor, l.stamp), readBy: me.readBy.union(Set(l.stamp)) }),
      env' = env,
      hist' = hist,
      last' = { act: "observe", who: w },
    }
  }

  /** A read of every line here: a reference whose blob is absent is pending, never complete. */
  action read = all {
    disk' = disk,
    ws' = ws,
    env' = env,
    hist' = {
      ...hist,
      views: hist.views.union(disk.lines.union(disk.gotLines).map(l => {
        occ: l.occ,
        present: not(l.blob) or blobHere(l),
        complete: not(l.blob) or blobHere(l) or rule == PENDING_COMPLETE,
      })),
    },
    last' = { act: "read", who: NONE },
  }

  /** The wall clock moves to another value, backwards included. */
  action moveWall = {
    nondet t = WALLS.oneOf()
    all {
      t != env.wall,
      disk' = disk,
      ws' = ws,
      env' = { ...env, wall: t },
      hist' = hist,
      last' = { act: "moveWall", who: NONE },
    }
  }

  action step = any {
    peek, acquire, replace, publish, enter, appendLine, crash,
    peerWrite, deliverLine, deliverBlob, observe, read, moveWall,
  }

  // ---- the five properties and their witnesses (`invariants.md`)

  /** A batch refused for membership published no line and no blob of any of its inputs. */
  val unheldBatch = hist.rejected.forall(w => BATCH.get(w).indices().forall(i =>
    not(disk.lines.exists(l => l.occ == occOf(w, i))) and not(hist.blobWrites.contains(occOf(w, i)))))
  /** Witness: a refused batch held a valid spill candidate for a held partition. */
  val unheldBatchUnreached = not(hist.rejected.exists(w => BATCH.get(w).indices().exists(i =>
    BATCH.get(w)[i].spill and disk.held.contains(BATCH.get(w)[i].part))))

  /** Every stamp acknowledged after a crash orders after every stamp acknowledged before it. */
  val restartStamps = hist.acks.forall(a => hist.acks.forall(b => a.epoch < b.epoch implies before(a.stamp, b.stamp)))
  /** Witness: an acknowledgement after a restart that follows an earlier acknowledgement. */
  val restartStampsUnreached = not(hist.acks.exists(a => hist.acks.exists(b => a.epoch < b.epoch)))

  /** Two acknowledged occurrences of one run of the device never carry the same stamp. */
  val concurrentStamps = hist.acks.forall(a => hist.acks.forall(b =>
    (a.occ != b.occ and a.epoch == b.epoch) implies a.stamp != b.stamp))
  /** Witness: a writer waited for the clock, then both appended to the same shard and were acknowledged. */
  val concurrentStampsUnreached = not(hist.acks.exists(a => hist.acks.exists(b =>
    a.writer != b.writer and a.epoch == b.epoch and a.part == b.part and b.waited)))
  /** Witness: a live shard holder was taken over, resumed and was acknowledged. */
  val shardTakeoverUnreached = not(hist.resumed.exists(w => hist.acks.exists(a => a.writer == w)))

  /** A reply orders after every peer stamp its writer read that the receive rule admits. */
  val replyOrder = hist.acks.forall(a => a.read.forall(r => r.p - a.wallAt <= DRIFT implies before(r, a.stamp)))
  /** Witness: a reply whose writer read an admitted peer stamp ahead of its own wall clock. */
  val replyOrderUnreached = not(hist.acks.exists(a => a.read.exists(r => r.p - a.wallAt <= DRIFT and r.p > a.wallAt)))

  /** A read hands on a complete body only when the content is there. */
  val pendingBody = hist.views.forall(v => v.complete implies v.present)
  /** Witness: a read reached a line whose content had not arrived. */
  val pendingBodyUnreached = not(hist.views.exists(v => not(v.present)))
}
