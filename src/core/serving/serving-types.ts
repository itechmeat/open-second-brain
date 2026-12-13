/**
 * Shapes the command line and the MCP transports exchange about a served
 * process, with no run-time import: the tool window a launch narrows the
 * surface to, and the fault counts the command line's guard reports to the
 * HTTP transport's `/health`.
 */

/** The tool window of one launch: allowed, disabled and the most tools. */
export interface RuntimeCapabilityWindow {
  readonly allowedTools?: ReadonlyArray<string>;
  readonly disabledTools?: ReadonlyArray<string>;
  readonly maxTools?: number;
}

/**
 * The process-level fault counts a served transport reports on `/health`.
 *
 * Filled by a getter the CLI injects (`ServeHttpOptions.faultCounts` of
 * `src/mcp/http.ts`): the guard that counts them is process-global and
 * lives in `src/cli/mcp-fault-guard.ts`.
 */
export interface McpFaultCounts {
  readonly unhandled_rejection: number;
  readonly uncaught_exception: number;
  /** ISO time of the latest fault of either kind, `null` before any. */
  readonly last_fault_at: string | null;
}
