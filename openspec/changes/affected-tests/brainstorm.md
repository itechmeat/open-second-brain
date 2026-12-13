# Selecting tests safely

## Problem

A pure document edit should wait only for static checks. A narrower run for code needs evidence that all possible consumers of every changed path are covered. A daily complete run can expose some mistakes but cannot justify a guess.

## Related work

- The boundary extractor exposes raw imports. Its filtered graph loses edges between test helpers. The module catalogue records plans for source modules and cannot establish test reach.
- The startup smoke test discovers modules in a child process. The common Bun preload reaches both process helpers and the MCP server. Neither case is described by imports from individual test files alone.
- The current scope script skips some Windows and macOS runs. Linux checks timing uploads against tracked tests, while Windows can pass an empty shard. Python discovery and the live schema assertion also run in the static job.
- Release verification currently accepts check names and otherwise reruns on Linux. A green subset would make that evidence insufficient.

## Decision

Use the existing document rule only for a whole verified change. For ordinary tests and helpers, use complete runtime reach and require proof of independence for every omission. Default to the complete suite whenever proof is absent. Verify what ran against one plan, retain the historical decision and check surviving daily failures against push boundaries.

## Alternatives

- Runner change filtering, directory maps and literal path searches cannot account for dynamic discovery.
- A preload edge for every test captures common dependencies. Using it to classify each test as a process starter confuses common setup with explicit imports.
- Recomputing historical selections loses the actual push range, rules and recovery decisions. Replaying every commit spends time without providing finer evidence about the run that made the decision.
- An external notification would publish information beyond the scheduled run.
