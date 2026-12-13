# Proposal

## Why

Two devices can receive the same pulse records in different orders. A board can converge and still lose an answer, close the wrong round or assign the same token twice. The module catalogue assigns this merge to the planned tier 2 domain module `core/pulse`. The verification sample proves that the checker runs. The missing evidence is whether the fold in Open Second Brain agrees with a design model, including while records are still arriving.

## What Changes

1. Add a bounded Quint model of the pulse board merge with evidence for each property under the rules of `docs/verification.md`.
2. Export reproducible model runs and replay their prefixes against the existing TypeScript fold. Exercise each rule with generated histories and a deliberate defect in an isolated copy.
3. Include the protocol in automatic model discovery, preserve the sample proof and check trace freshness in CI.

## Capabilities

### New Capabilities

- `pulse-verification-pilot` establishes the evidence required for a bounded claim about pulse merge behavior.

## Impact

One verification and test change in place. The phase table in `tasks.md` lists the permitted paths. The pilot leaves the product, its dependencies, published files, module declarations, baseline and existing board examples unchanged. It neither moves code nor completes the future module declaration.

No version bump, release heading or line under `## [Unreleased]` in `CHANGELOG.md` is due. Users see no change in behavior.
