# Names the callers take past a door

Forecast on the merged import graphs, read by text and not by the compiler. A name counts as missing when the door neither exports it nor has it as a member of a group. The type check on the merged base decides. The names marked with a star are needed by a hook. A name is added only when a caller that moves needs it.

| Module | Names |
| --- | --- |
| `core/brain/policy` | `ATTESTATIONS_ABSENT_CODE`, `ATTESTATION_STORE_DAMAGED_CODE`, `BrainSettingError`, `BrainSettingErrorCode`, `LOG_CATCHUP_MAX_CHARS` *, `LOG_CATCHUP_MAX_LINES` *, `REPAIR_HOLDOUT_UNRESOLVED_CODE`, `REVIEW_LANES`, `isReviewLane`, `SEARCH_INDEX_CORRUPT_CODE`, `SEARCH_INDEX_MISSING_CODE`, `SEARCH_INDEX_SCAN_INCOMPLETE_CODE`, `UNTRUSTED_SOURCE_TAG` *, `WRITE_BINDING_REFUSED_CODE`, `fenceUntrustedContent` *, `loadFeedbackDefaultScopeSafe`, `loadTemporalConfigSafe`, `neutralizeSingleLine` *, `neutralizeStoredText` *, `neutralizeUntrustedText` *, `resolveScopedRulesMaxChars` *, `resolveStandingRulesMaxChars` *, `untrustedBindingFramingHeader` *, `untrustedFramingHeader` * |
| `core/upkeep` | `HealthBaselineError`, `MAINTENANCE_COLLECT_POLICY_MEMBERS`, `boardDreamInputs`, `computeDeadWeight`, `dreamPassHostFor`, `openDreamPassGroups`, `passHealEnrichment`, `readHealthBaseline`, `runHealEnrichment`, `writeHealthBaseline` |
| `core/pulse` | `PULSE_ACTIONS`, `PULSE_BATCH_MAX`, `PULSE_CHILD_ROLE` *, `PULSE_ITEM_KINDS`, `PULSE_LINES_MAX`, `PULSE_PREVIEW_BUDGET`, `PULSE_REPLACES_MAX`, `PULSE_WAITING`, `SESSION_ROLE_ENV` * |
| `core/brain/secrets` | `listNamedSecretAvailabilityIn`, `listSecretReferences`, `namedSecretAvailableIn`, `resolvedSecretLiterals`, `sortedDistinctLiterals` |
| `core/search` | `MCP_LIMIT_MAX`, `MCP_QUERY_MAX_CHARS`, `renderGapAgenda` * |
| `core/dream` | `DREAM_DAY_NOTICE_CODE` *, `DreamBundleNotArchivedError` |
| `core/topics` | `pendingTarget`, `readTopicsOf` * |
| `core/view` | `DEVICE_HOOK_AUDIT_DIR` *, `LEGACY_VIEW_DEFAULT_DIR` |
| `core/rules` | `WriteRefusedError` |
| `core/serving` | `sharedOutdatedSessionNotice` * |
| `core/board` | `boardDeparture` |

Two modules are used as a whole file: `core/pulse` by `hooks/lib/pulse-ask-check.ts`, and `core/serving` by the four shims `drain.ts`, `http.ts`, `stdio.ts` and `token-source.ts` of `src/mcp`. The first names what it uses; the second ended with its shims in `forwarder-removal`.

## Names needed while a file is loaded

`src/mcp/tool-error-codes.ts` takes error classes of several modules into a table at load and compares without waiting. `src/mcp/search-tools.ts` builds a schema from `MCP_LIMIT_MAX` and `MCP_QUERY_MAX_CHARS` at load. A group cannot serve either. Their edges stay unless the declaring file is loaded with the door on every route already.

## Names with a condition

- `resolvedSecretLiterals`, `listSecretReferences` and `sortedDistinctLiterals` serve the redaction of answers. The first returns secret values. It is offered only in the form in which the server uses it today, inside the group for redaction, and the contract page says who may ask.
- `fenceUntrustedContent` and the names around it mark text as untrusted. They have to be the same function on every path. A second copy for the hooks is not allowed.
- `BrainSettingError`, `HealthBaselineError`, `DreamBundleNotArchivedError` and `WriteRefusedError` are caught by class. They move, if at all, without a second declaration.
