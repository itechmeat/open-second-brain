# Independent review

## Findings

1. Fixed in design, spec and tasks. Retain the five inline definitions, use `tool:` references and check visibility during MCP assembly.
2. Fixed in design. Assign the vault move to `core/store-migration` and route metrics to `core/serving`.
3. Fixed in design, spec and tasks. Fold raw samples and filter tracked paths only after replay.
4. Fixed in design, spec and tasks. Fail staging on invalid bases or unexpected run entries and test each failure.
5. Fixed in design, spec and tasks. Reject invalid positions and register the hydrate factory once in `mcp.ts`.
6. Fixed in design and tasks. Skip Bash wrapper cases on Windows and apply a strict 5000 ms threshold independently per platform.

## Verdict

Ready for implementation: yes
