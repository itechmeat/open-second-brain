// The negative controls: each module is the ordinary model with one rule
// weakened and must break the invariant it guards (`invariants.md`).

// A process that got the lock does not ask whether somebody still answers.
module noQuestion { import start(rule = "no-question", DISTURBANCES = 1).* from "./model" }

// It takes the lock of a file that no longer lies in the folder.
module anyFile { import start(rule = "any-file", DISTURBANCES = 1).* from "./model" }

// A process removes what lies at the address when it ends, whosever it is.
module endClears { import start(rule = "end-clears", DISTURBANCES = 1).* from "./model" }

// A forwarder starts one process and no second.
module oneStart { import start(rule = "one-start", DISTURBANCES = 1).* from "./model" }

// A process that drains keeps the lock until its calls have ended.
module drainHoldsLock { import start(rule = "drain-holds-lock", DISTURBANCES = 1).* from "./model" }

// A start that finds the lock held leaves, whoever answers.
module startLeaves { import start(rule = "start-leaves", DISTURBANCES = 1).* from "./model" }

// The start of the watch service asks one process to hand over and no second.
module asksOnce { import start(rule = "asks-once", DISTURBANCES = 1).* from "./model" }
