// The negative controls: each module is the ordinary machine with one rule
// weakened and must break the invariant it guards (`invariants.md`).

// A worker does not look for the card of its working turn before it makes one.
module noIdentityControl {
  import observed.* from "./model"
  import machine(rule = NO_IDENTITY, guided = false, SCHEDULE = [], MISJUDGED = 1).*
}

// A card is done at the first commit, whatever else of the work is not committed.
module firstCommitControl {
  import observed.* from "./model"
  import machine(rule = FIRST_COMMIT, guided = false, SCHEDULE = [], MISJUDGED = 1).*
}

// A worker judges the work before it read the transcript to its end.
module judgeUnreadControl {
  import observed.* from "./model"
  import machine(rule = JUDGE_UNREAD, guided = false, SCHEDULE = [], MISJUDGED = 1).*
}

// The rule does not ask whose move of the card was the last.
module anyHandControl {
  import observed.* from "./model"
  import machine(rule = ANY_HAND, guided = false, SCHEDULE = [], MISJUDGED = 1).*
}
