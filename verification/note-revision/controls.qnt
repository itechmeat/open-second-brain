module namedControl {
  import noteRevision.* from "./model"
  import machine(rule = SKIP_NAMED, guided = false, SCHEDULE = []).*
}

module lastControl {
  import noteRevision.* from "./model"
  import machine(rule = SKIP_LAST, guided = false, SCHEDULE = []).*
}

module refusalControl {
  import noteRevision.* from "./model"
  import machine(rule = REFUSE_LATE, guided = false, SCHEDULE = []).*
}
