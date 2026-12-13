// The negative control of the sample: the claim without its guard.
module unguardedClaim { import claim(guarded = false).* from "./model" }
