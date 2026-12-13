# Proposal

## Why

In the initial Open Second Brain measurements, about one eighth of test files started a process and accounted for nearly half the recorded test time on both Linux and Windows. The existing `runCli` helper already runs most commands in the test process, but a command can still end the suite or leave signal handlers behind. About 180 test files construct their own MCP server. Shared helpers and a dated measurement will make it easier to reduce process starts while preserving coverage.

## What Changes

1. Preserve the `runCli` interface and child path. Guard the in-process path against exits, leaked exit codes and command listeners. Preserve process-lifetime hooks, including those installed on first use.
2. Provide a temporary vault and server for in-process MCP requests. Refuse overlaps with command runs that change the process environment.
3. Add `bun run outer-tests:measure` and record `.github/outer-test-baseline.json`. Report process starts by text rule, time shares on both platforms and an estimate of outer tests that repeat core coverage.
4. Convert selected runs in `tests/cli/mcp-scope-arg.test.ts`, `tests/cli/discipline-report.test.ts`, `tests/cli/store-partition.test.ts`, `tests/cli/mcp-writer-probe.test.ts` and `tests/cli/mcp-harness-flag.test.ts`. Preserve cases and expectation counts and measure each file before and after. Keep framed requests and both launch flag forwarding checks on CLI children. Leave `tests/cli/store-only-feedback.test.ts` unchanged so a fresh process still verifies the persisted switch.

## Capabilities

### New Capabilities

- `in-process-harness` covers command isolation, MCP tool calls and reproducible measurement of the outer tests.

## Impact

Design Decision 1 lists the test helpers, test files, measurement script, baseline and single package script. Decision 8 covers conditional CI timing refreshes. Product sources, published files, release metadata, workflows, hooks and `CLAUDE.md` stay unchanged. The baseline is a dated record with a consistency check. Adding a test later requires no baseline update.
