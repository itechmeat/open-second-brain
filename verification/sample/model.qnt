// A claim that at most one of two workers may hold. `guarded` is the
// rule under test: the control module imports the same claim without it.
module claim {
  const guarded: bool
  val WORKERS = Set("a", "b")
  var holders: Set[str]
  action init = holders' = Set()
  action acquire = {
    nondet w = WORKERS.oneOf()
    all {
      not(holders.contains(w)),
      guarded implies holders.size() == 0,
      holders' = holders.union(Set(w)),
    }
  }
  action release = {
    nondet w = WORKERS.oneOf()
    all { holders.contains(w), holders' = holders.exclude(Set(w)) }
  }
  action step = any { acquire, release }
  val atMostOneHolder = holders.size() <= 1
  val neverHeld = holders.size() == 0
}

module model { import claim(guarded = true).* }
