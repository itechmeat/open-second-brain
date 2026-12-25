// The negative controls: each module is the ordinary model with one rule
// weakened and must break the invariant it guards (`invariants.md`).

// A start reports an entry without asking for its verdict.
module skipVerdict { import report(rule = "skip-verdict", CRASHES = 1, MISJUDGED = 1).* from "./model" }

// No claim: a start marks the report as given after it was written.
module markAfter { import report(rule = "mark-after", CRASHES = 1, MISJUDGED = 1).* from "./model" }

// The interest is deleted before the report is written.
module dropFirst { import report(rule = "drop-first", CRASHES = 1, MISJUDGED = 1).* from "./model" }

// The interest is written whether or not the owner switched the report on.
module askNobody { import report(rule = "ask-nobody", CRASHES = 1, MISJUDGED = 1).* from "./model" }
