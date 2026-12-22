# Proposal

## Why

Three faults of a dream pass could mix brains, repeat an unreported failure or lose a signal:

1. A pass that was given a config read and wrote partly by the config the environment names. On a machine with two brains, `o2b dream run --config <A>` learned from the signals of brain B and wrote what it learned into the wrong brain.
2. A retirement whose page was already in `Brain/retired/` failed on every pass, and every pass logged and reported it as done.
3. Moving a consumed signal into `Brain/inbox/processed/` replaced a different signal of the same name, for example the first signal of a topic when the topic was written again on the same day after a pass.

## What Changes

1. The config an operation is given holds for everything below it: the `o2b dream` verbs, a pass, the staged routes, the tools of an MCP server started with `--config`, and the environment of a launched agent.
2. A retirement keeps another text at its name and takes a free one (`ret-<slug>-2`), and completes the same retirement a stopped pass left half done. A retirement that still fails is a `retire-failed` warning with the reason, never a retirement in the summary or the log.
3. A signal whose name is taken in `processed/` gets a free name, id and file alike, before a rule cites it.

## Capabilities

### New Capabilities

- `dream-one-brain`: a dream pass works on one brain and keeps every text it finds there.

## Impact

`src/core/paths/config-file.ts` (the scope of a given config), the entries that open it (`src/cli/dream/`, `src/core/dream/dream.ts`, `dream-stage.ts`, `src/mcp/server.ts`), `src/core/dream/dream-scan.ts` and `dream-apply.ts`, `src/core/rules/preference.ts` and `docs/dream.md`. No setting, command or stored format changes. Rules an earlier release already mixed between two brains cannot be told from others and are not repaired.
