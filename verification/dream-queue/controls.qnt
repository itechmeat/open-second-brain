module recheckControl {
  import lateAnswer.* from "./model"
  import machine(rule = SKIP_RECHECK, guided = false, SCHEDULE = []).*
}

module orderControl {
  import lateAnswer.* from "./model"
  import machine(rule = RECORD_BEFORE_NOTE, guided = false, SCHEDULE = []).*
}

module privacyControl {
  import lateAnswer.* from "./model"
  import machine(rule = KEEP_WRITTEN_NOTE, guided = false, SCHEDULE = []).*
}
