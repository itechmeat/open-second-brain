# Findings and disposition

- The prepared transports must lose their imports of server assembly before the move. Move the shared wire protocol, descriptor channel and drain with their consumers.
- Keep settlement and its move primitives in storage. Relocate only the state migration command and the host ACL implementation from those call paths. Verify read-only peeks and protected publication separately.
- The old migration command name is occupied. The state command gets a distinct destination.
- The R3 exception ends when this pull request merges. Verify move and rewrite separately. Keep the old paths until all removal conditions hold separately.
- Retain the time, version and edit-history semantics. Preserve existing startup, package and platform evidence.
- The profiles cannot move: their windows come from the tool registrations. Resolve the choice below the entries and expand the windows where the surface is evaluated. Supplying the resolved surface through the server assembly would load the server at selection and extend a conditional pair.
- The profile cut needs checks that fail when the choice is routed through an existing conditional pair. Load traces of refused and probed profiles join `tests/cli/serving-load-trace.test.ts`, and the graph program also rejects extraction errors, unresolved dynamic imports, backslash specifiers, any `src/cli/` import of the profiles and resolver imports outside its unit or through its door. A `--tool-profile` launch keeps loading the dream executor, so only a refusal named by the configuration key must load no MCP file.
- A named window must fail closed outside `evaluateToolSurface`: `evaluateToolCapabilities` refuses it unexpanded. This adds `src/mcp/capabilities.ts`, 139 paths in all.
- The parity test writes its expectation out independently for every profile alone and with each override, and the probe comparison puts the window flags beside windowed profiles. The refusal test, the load trace and the parity test run in the comparison suites after each step.
- The cut is committed with its baseline, manifest, catalogue and bundle records, because the staged boundary check refuses a stale record.
- The plan check on the merged base matches the estimate. The prerequisite's change folder is not yet archived on `main`, and timing data now goes into one run file per fold.

## Verdict

Ready for implementation: the two outstanding items are settled. The preparation has merged, and the plan check on the merged base gives the estimated counts.
