// The negative controls: each module is the ordinary model with one rule
// weakened and must break the invariant it guards (`invariants.md`).

// A call that was in flight is sent to the next process.
module sentAgain { import session(rule = "sent-again", CRASHES = 1).* from "./model" }

// A call that was told "not carried out" still gets its turn.
module lateTurn { import session(rule = "late-turn", CRASHES = 1).* from "./model" }

// The timer looks at open sessions only and not at a hello being answered.
module blindIdle { import session(rule = "blind-idle", CRASHES = 1).* from "./model" }

// A process ends with its hand-over.
module handOverEnds { import session(rule = "hand-over-ends", CRASHES = 1).* from "./model" }
