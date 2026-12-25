module removalControl {
  import outbox.* from "./model"
  import machine(rule = REMOVE_FIRST, guided = false, INITIAL = "", SCHEDULE = []).*
}

module refusedFactControl {
  import outbox.* from "./model"
  import machine(rule = LINE_AFTER_REFUSAL, guided = false, INITIAL = "", SCHEDULE = []).*
}

module parkedStartControl {
  import outbox.* from "./model"
  import machine(rule = LOG_ALONE, guided = false, INITIAL = "", SCHEDULE = []).*
}

module noLookControl {
  import outbox.* from "./model"
  import machine(rule = NO_LOOK, guided = false, INITIAL = "", SCHEDULE = []).*
}

module secondAttemptControl {
  import outbox.* from "./model"
  import machine(rule = LOOK_FROM_SECOND_ATTEMPT, guided = false, INITIAL = "", SCHEDULE = []).*
}

module workerLockControl {
  import outbox.* from "./model"
  import machine(rule = WORKER_HOLDS_LOCK, guided = false, INITIAL = "", SCHEDULE = []).*
}

module eventLockControl {
  import outbox.* from "./model"
  import machine(rule = LOCK_PER_EVENT, guided = false, INITIAL = "", SCHEDULE = []).*
}

module lateEndControl {
  import outbox.* from "./model"
  import machine(rule = EARLIER_LINE_ONLY, guided = false, INITIAL = "", SCHEDULE = []).*
}

module refusalControl {
  import outbox.* from "./model"
  import machine(rule = REFUSAL_COUNTS, guided = false, INITIAL = "", SCHEDULE = []).*
}

module foundLineControl {
  import outbox.* from "./model"
  import machine(rule = FOUND_ENDS_ALL, guided = false, INITIAL = "", SCHEDULE = []).*
}

module laterFiringControl {
  import outbox.* from "./model"
  import machine(rule = ANY_LATER_EVENT, guided = false, INITIAL = "", SCHEDULE = []).*
}

module resumeControl {
  import outbox.* from "./model"
  import machine(rule = WAITING_ALONE, guided = false, INITIAL = "", SCHEDULE = []).*
}

module sizeControl {
  import outbox.* from "./model"
  import machine(rule = NO_SIZE, guided = false, INITIAL = "", SCHEDULE = []).*
}

module earlyResumeControl {
  import outbox.* from "./model"
  import machine(rule = RESUMED_AT_LOOK, guided = false, INITIAL = "", SCHEDULE = []).*
}
