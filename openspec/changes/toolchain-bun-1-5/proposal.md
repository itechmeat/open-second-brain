# Proposal

## Why

Bun 1.5.0 is public, so people already run Open Second Brain on it while the checks still ran on 1.4.4. The pinned toolchain moves to it. Reading the new release against the code showed three places where the product trusted the runtime too much: an empty body was taken for an answer, the live explorer showed the error page of the runtime, and a taken port was not recognised.

## What Changes

1. The workflows, the scripts, the type package and the OpenClaw bundle use Bun 1.5.0. `engines.bun` stays at `>=1.1.0`, and the product uses nothing that only 1.5 has.
2. The formatter, the linter, the property test library, npm and the vulnerability scanner action move to their current releases.
3. Types are checked with TypeScript 7. The scripts that read source files keep the compiler API of TypeScript 6 under the name `typescript-api`, because version 7 has none.
4. An empty answer of a research provider, an embedding provider or the message source of the capture command is an error. The runtime parses an empty body as `null`, and Bun 1.5 hands over a compressed body that was cut off without an error.
5. The live explorer names a taken port and advises `--port`, never shares a port, and answers a failed page without the error or its source.

## Capabilities

### New Capabilities

- `provider-answers`: what a reply of an external service must hold before it counts as an answer.
- `live-explorer`: how the live explorer takes its port and what it says when a page fails.

### Modified Capabilities

- `relocation-tool`: the build command its steps list names the pinned Bun version.

## Impact

1. Code: `src/cli/brain/verbs/explorer.ts`, `src/core/brain/temporal/explorer.ts`, the two embedding providers under `src/core/search/embeddings/`, `src/core/sources/research/external-fetch.ts`, `src/core/sources/capture/telegram-capture.ts`, and `openclaw/index.js` as rebuilt by the new bundler.
2. Tooling: `.github/workflows/`, `package.json`, `bun.lock`, the imports of the compiler API in scripts and tests.
3. Tests: four expectations follow the runtime. Two compare page headers without `connection`, which Bun 1.5 adds to a `HEAD` answer; the idle connection test expects timer wakeups only before 1.5; exit codes may be `null` in the types. Several test files set their time limit before their hooks are registered.
4. Not in this change: a higher minimum version of Bun, a version bump. A compressed page that is cut off after some text still arrives as that text on Bun 1.5; no command reads such pages today.
