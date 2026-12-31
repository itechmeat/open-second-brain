/**
 * Shapes the command line and the MCP transports exchange about a served
 * process, with no run-time import: the tool window a launch narrows the
 * surface to, and the fault counts the command line's guard reports to the
 * HTTP transport's `/health`.
 */

/** The tool window of one launch: allowed, disabled and the most tools. */
export interface RuntimeCapabilityWindow {
  readonly allowedTools?: ReadonlyArray<string>;
  /**
   * The name of a window the MCP tool registrations define, which a named
   * profile narrows to (`./tool-profiles.ts`). Read only when
   * `allowedTools` is absent: the tool surface replaces it with the
   * always-loaded writer set followed by the window's additions before the
   * window is evaluated, and capability evaluation refuses a window that
   * still carries it unexpanded.
   */
  readonly registeredWindow?: string;
  /**
   * Tools outside the allowed ones that the host's own plugin calls: they
   * answer a call, and the list and the report hold them as withheld.
   */
  readonly unlistedTools?: ReadonlyArray<string>;
  /** How an agent reaches a tool this window withholds; absent: nothing is said. */
  readonly withheldRemedy?: string;
  readonly disabledTools?: ReadonlyArray<string>;
  readonly maxTools?: number;
}

/**
 * The process-level fault counts a served transport reports on `/health`.
 *
 * Filled by a getter the CLI injects (`ServeHttpOptions.faultCounts` of
 * `src/core/serving/http.ts`): the guard that counts them is process-global and
 * lives in `src/cli/mcp-fault-guard.ts`.
 */
export interface McpFaultCounts {
  readonly unhandled_rejection: number;
  readonly uncaught_exception: number;
  /** ISO time of the latest fault of either kind, `null` before any. */
  readonly last_fault_at: string | null;
}
