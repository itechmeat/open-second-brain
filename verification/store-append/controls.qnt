// The negative controls of the append model: each module instantiates the
// machine of `append.qnt` with the projection of its property and exactly
// one rule weakened, and checks the property's own invariant, which must
// fail at the property's bound (`invariants.md`). `concurrentStampsStale`
// is the out-of-assumption example of `decisions.md`, "Clock-lock
// assumption": a live clock holder taken over as if its lock were stale.

module unheldBatchControl {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = LATE_CHECK, WRITERS = UNHELD_WRITERS, EPOCH_OF = UNHELD_EPOCHS, CRASHES = 1,
    BATCH = UNHELD_BATCH, HELD_CHOICES = UNHELD_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = NO_REMOTE,
  ).* from "./append"
}

module restartStampsControl {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = FORGET_CLOCK, WRITERS = RESTART_WRITERS, EPOCH_OF = RESTART_EPOCHS, CRASHES = 1,
    BATCH = RESTART_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = NO_REMOTE,
  ).* from "./append"
}

module concurrentStampsControl {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = EARLY_READ, WRITERS = CONCURRENT_WRITERS, EPOCH_OF = CONCURRENT_EPOCHS, CRASHES = 0,
    BATCH = CONCURRENT_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = NO_REMOTE,
  ).* from "./append"
}

module concurrentStampsStale {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = STALE_CLOCK, WRITERS = CONCURRENT_WRITERS, EPOCH_OF = CONCURRENT_EPOCHS, CRASHES = 0,
    BATCH = CONCURRENT_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = NO_REMOTE,
  ).* from "./append"
}

module replyOrderControl {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = DROP_FLOOR, WRITERS = REPLY_WRITERS, EPOCH_OF = REPLY_EPOCHS, CRASHES = 1,
    BATCH = REPLY_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = REPLY_WALLS, DRIFT = DRIFT_UNITS,
    REMOTE = REPLY_REMOTE,
  ).* from "./append"
}

module pendingBodyControl {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = PENDING_COMPLETE, WRITERS = PENDING_WRITERS, EPOCH_OF = PENDING_EPOCHS, CRASHES = 0,
    BATCH = PENDING_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = PENDING_REMOTE,
  ).* from "./append"
}
