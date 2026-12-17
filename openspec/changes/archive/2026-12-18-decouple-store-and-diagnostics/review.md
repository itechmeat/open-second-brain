# Findings and disposition

| Original finding | Resolution in this sequence |
| --- | --- |
| 1. MCP handoff | Preserve the existing process topology and prepare in-process operations here. PR 3 tests every route and enforces expiry. |
| 2 and 3. Repair and archives | Separate lower facts and preserve pass evidence here. PR 3 verifies the live driver and all three ordered registrations. |
| 4 and 6. Storage and host effects | Separate the inventory peek and directory names here. PR 2 preserves storage settlement and moves owner protection to host code. PR 3 owns write enforcement, domain cuts and the limits on ACL and process access. |
| 5. Status | Retain delivery ownership and both measurements. PR 2 moves time parsing. PR 3 verifies transitive isolation. |
| 7. Serving | Keep the host catalogue, same-owner exports and lazy operations. PR 2 moves only prepared files. |
| 8. Compatibility | Retain surface, live schema, shared mode, Hermes, registry and OpenClaw checks. Use the short socket root. |
| 9. Host checks and readiness | The registrations and readiness operation belong to PR 3. Physical moves of the six checks are separate. |
| 10. Catalogue and archive | Keep the archived measurement aid and untracked archive and timing workflow. |

## Verdict

Ready for implementation: no. The revised scope awaits verification. Existing ticks record completed work only.
