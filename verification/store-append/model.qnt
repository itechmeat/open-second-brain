// The ordinary model of each property: the append machine of `append.qnt`
// with no rule weakened, instantiated with the property's projection of
// `projections.qnt`. Each module checks its invariant and, as a witness,
// the definition that is false exactly when the property's situation is
// reached (`invariants.md`). `traceStep`, where a module has one, chooses
// among the actions of `step` that its kept witness trace needs, so a
// seeded search reaches the situation in few samples (`decisions.md`,
// "Kept traces"); every step it takes is a step of `step`.

module unheldBatchModel {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = NO_RULE, WRITERS = UNHELD_WRITERS, EPOCH_OF = UNHELD_EPOCHS, CRASHES = 1,
    BATCH = UNHELD_BATCH, HELD_CHOICES = UNHELD_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = NO_REMOTE,
  ).* from "./append"
}

module restartStampsModel {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = NO_RULE, WRITERS = RESTART_WRITERS, EPOCH_OF = RESTART_EPOCHS, CRASHES = 1,
    BATCH = RESTART_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = NO_REMOTE,
  ).* from "./append"
  action traceStep = any { acquire, replace, enter, appendLine, crash }
}

module concurrentStampsModel {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = NO_RULE, WRITERS = CONCURRENT_WRITERS, EPOCH_OF = CONCURRENT_EPOCHS, CRASHES = 0,
    BATCH = CONCURRENT_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = NO_REMOTE,
  ).* from "./append"
}

module replyOrderModel {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = NO_RULE, WRITERS = REPLY_WRITERS, EPOCH_OF = REPLY_EPOCHS, CRASHES = 1,
    BATCH = REPLY_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = REPLY_WALLS, DRIFT = DRIFT_UNITS,
    REMOTE = REPLY_REMOTE,
  ).* from "./append"
  action traceStep = any { peerWrite, deliverLine, observe, acquire, replace, enter, appendLine }
}

module pendingBodyModel {
  import appendRules.* from "./append"
  import projections.* from "./projections"
  import appendMachine(
    rule = NO_RULE, WRITERS = PENDING_WRITERS, EPOCH_OF = PENDING_EPOCHS, CRASHES = 0,
    BATCH = PENDING_BATCH, HELD_CHOICES = BOTH_HELD, WALLS = FIXED_WALL, DRIFT = DRIFT_UNITS,
    REMOTE = PENDING_REMOTE,
  ).* from "./append"
}
