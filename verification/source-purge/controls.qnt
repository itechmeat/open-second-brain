module compareControl {
  import folderPurge.* from "./model"
  import machine(rule = SKIP_COMPARE, guided = false, SCHEDULE = []).*
}
