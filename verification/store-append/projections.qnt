// The bounded projections of the append machine (`decisions.md`,
// "Bounds"): one configuration per property, shared by its model in
// `model.qnt` and its controls in `controls.qnt`, so a control differs
// from its model in the weakened rule alone.

module projections {
  import appendRules.* from "./append"

  pure val ONE_SHARED: List[Input] = [{ part: SHARED, spill: false, payload: "x" }]

  // ---- unheldBatch: one writer, a spill input to `shared` then a small input to `private`,
  // which the device may or may not hold.
  pure val UNHELD_WRITERS = Set(1)
  pure val UNHELD_EPOCHS = Map(1 -> 0)
  pure val UNHELD_BATCH = Map(1 -> [
    { part: SHARED, spill: true, payload: "x" },
    { part: PRIVATE, spill: false, payload: "y" },
  ])
  pure val UNHELD_HELD = Set(Set(SHARED, PRIVATE), Set(SHARED))

  // ---- restartStamps: one writer before a crash and one after it, equal payloads, the wall fixed.
  pure val RESTART_WRITERS = Set(1, 2)
  pure val RESTART_EPOCHS = Map(1 -> 0, 2 -> 1)
  pure val RESTART_BATCH = Map(1 -> ONE_SHARED, 2 -> ONE_SHARED)

  // ---- concurrentStamps: two writers of one device in one run, equal payloads, the wall fixed.
  pure val CONCURRENT_WRITERS = Set(1, 2)
  pure val CONCURRENT_EPOCHS = Map(1 -> 0, 2 -> 0)
  pure val CONCURRENT_BATCH = Map(1 -> ONE_SHARED, 2 -> ONE_SHARED)

  // ---- replyOrder: a peer record stamped 8.0 and one local reply; the wall at 5 or 6, drift 2.
  pure val REPLY_WRITERS = Set(1)
  pure val REPLY_EPOCHS = Map(1 -> 0)
  pure val REPLY_BATCH = Map(1 -> [{ part: SHARED, spill: false, payload: "y" }])
  pure val REPLY_WALLS = Set(5, 6)
  pure val REPLY_REMOTE = Set({ occ: 100, stamp: { p: 8, c: 0 }, spill: false, payload: "z" })

  // ---- pendingBody: a peer record whose body spilled into a blob, and one local spill write.
  pure val PENDING_WRITERS = Set(1)
  pure val PENDING_EPOCHS = Map(1 -> 0)
  pure val PENDING_BATCH = Map(1 -> [{ part: SHARED, spill: true, payload: "x" }])
  pure val PENDING_REMOTE = Set({ occ: 100, stamp: { p: 3, c: 0 }, spill: true, payload: "z" })

  pure val BOTH_HELD = Set(Set(SHARED, PRIVATE))
  pure val FIXED_WALL = Set(5)
  pure val NO_REMOTE: Set[Remote] = Set()
  pure val DRIFT_UNITS = 2
}
