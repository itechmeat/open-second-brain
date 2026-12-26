module removalControl {
  import outbox.* from "./model"
  import machine(rule = REMOVE_FIRST, STARTS = Set("fresh"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module refusedFactControl {
  import outbox.* from "./model"
  import machine(rule = LINE_AFTER_REFUSAL, STARTS = Set("worn"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module parkedStartControl {
  import outbox.* from "./model"
  import machine(rule = LOG_ALONE, STARTS = Set("behindParked"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module noLookControl {
  import outbox.* from "./model"
  import machine(rule = NO_LOOK, STARTS = Set("refused"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module secondAttemptControl {
  import outbox.* from "./model"
  import machine(rule = LOOK_FROM_SECOND_ATTEMPT, STARTS = Set("refused"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module workerLockControl {
  import outbox.* from "./model"
  import machine(rule = WORKER_HOLDS_LOCK, STARTS = Set("orphaned"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module eventLockControl {
  import outbox.* from "./model"
  import machine(rule = LOCK_PER_EVENT, STARTS = Set("orphaned"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module lateEndControl {
  import outbox.* from "./model"
  import machine(rule = EARLIER_LINE_ONLY, STARTS = Set("echoed"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module refusalControl {
  import outbox.* from "./model"
  import machine(rule = REFUSAL_COUNTS, STARTS = Set("worn"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module foundLineControl {
  import outbox.* from "./model"
  import machine(rule = FOUND_ENDS_ALL, STARTS = Set("refused"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module laterFiringControl {
  import outbox.* from "./model"
  import machine(rule = ANY_LATER_EVENT, STARTS = Set("refused"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module resumeControl {
  import outbox.* from "./model"
  import machine(rule = WAITING_ALONE, STARTS = Set("aside"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module sizeControl {
  import outbox.* from "./model"
  import machine(rule = NO_SIZE, STARTS = Set("behindLost"), guided = false, INITIAL = "", SCHEDULE = []).*
}

module earlyResumeControl {
  import outbox.* from "./model"
  import machine(rule = RESUMED_AT_LOOK, STARTS = Set("refused"), guided = false, INITIAL = "", SCHEDULE = []).*
}
