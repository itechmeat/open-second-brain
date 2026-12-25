module invocationControl {
  import custody.* from "./model"
  import machine(rule = SKIP_INVOCATION_GUARD, guided = false, INITIAL = "", SCHEDULE = []).*
}

module protectionControl {
  import custody.* from "./model"
  import machine(rule = DROP_LITERAL_REDACTION, guided = false, INITIAL = "", SCHEDULE = []).*
}

module credentialControl {
  import custody.* from "./model"
  import machine(rule = INCLUSIVE_GRACE, guided = false, INITIAL = "", SCHEDULE = []).*
}

module scopeControl {
  import custody.* from "./model"
  import machine(rule = ACCESS_FROM_CLAIM, guided = false, INITIAL = "", SCHEDULE = []).*
}
