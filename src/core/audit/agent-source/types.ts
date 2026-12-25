/**
 * What a contribution IS, as the roster and the diff group them.
 *
 * `note` joined the three originals with the note-write record
 * (who-wrote-what, Task A / t_662f4e82). It is deliberately its own kind
 * rather than a `log` contribution that happens to carry a path: "which
 * notes did this agent touch" is the question the epic exists to answer,
 * and folding it into `log` would make that question a substring search
 * over event payloads.
 */
export type AgentSourceContributionKind = "signal" | "preference" | "log" | "note";

/** The kinds, in the order the surfaces list them. */
export const AGENT_SOURCE_CONTRIBUTION_KINDS: ReadonlyArray<AgentSourceContributionKind> =
  Object.freeze(["signal", "preference", "log", "note"]);

/** True when `value` is a member of {@link AGENT_SOURCE_CONTRIBUTION_KINDS}. */
export function isAgentSourceContributionKind(
  value: unknown,
): value is AgentSourceContributionKind {
  return (
    typeof value === "string" &&
    (AGENT_SOURCE_CONTRIBUTION_KINDS as ReadonlyArray<string>).includes(value)
  );
}

export interface AgentSourceContribution {
  readonly provider_id: string;
  readonly kind: AgentSourceContributionKind;
  readonly id: string;
  readonly agents: ReadonlyArray<string>;
  readonly timestamp: string;
  readonly topic?: string;
  readonly scope?: string;
  readonly title: string;
  readonly text: string;
  readonly path?: string;
  /**
   * Owner token the underlying page declares, when it can declare one
   * (context-integrity-gates, Unit A). Absent means shared: either the
   * page carries no `owner:`, or the contribution has no page behind it
   * at all (a log event), which is not owner-taggable by construction.
   */
  readonly owner?: string;
  /**
   * Vault this contribution was mirrored from, when the record carries the
   * shared-namespace mirror's `origin_vault` attribution
   * (a-label-is-not-a-boundary, U5). Absent on locally written records,
   * which is every record on a vault with no shared namespace pointing at
   * it. This is the field's first reader anywhere in the repository: it was
   * written twice over and read nowhere.
   */
  readonly origin_vault?: string;
  readonly data: Readonly<Record<string, unknown>>;
  /**
   * Set on a log contribution read from the store's `private` partition.
   * Internal: `queryAgentSources` withholds such a contribution below
   * local reach and strips the field from every contribution it returns.
   */
  readonly fromPrivatePartition?: true;
  /**
   * The vault-relative page a signal or preference was read from. Internal,
   * like the field above: the id a page writes about itself need not be its
   * file name, so the page that was read is what a reader's reach is asked of.
   */
  readonly readFrom?: string;
}

/**
 * One agent's row in the per-vault roster.
 *
 * The roster carries exactly TWO metrics, `contribution_count` and
 * `last_activity`, and the count of open units of work is deliberately not
 * a third: nothing in this product persists a unit of work with an
 * open/closed state - no task store, no todo, no assignment - so the number
 * could only be invented. A test asserts this type's key set rather than
 * the two metric names, so a third metric cannot appear without the
 * assertion changing with it.
 */
export interface AgentSourceSummary {
  readonly id: string;
  readonly provider_ids: ReadonlyArray<string>;
  readonly contribution_count: number;
  /**
   * ISO timestamp of this agent's most recent contribution. Always present:
   * a row exists because something was written, so there is always a most
   * recent one.
   */
  readonly last_activity: string;
  /**
   * Whether `id` is a chosen identity or the placeholder every unconfigured
   * install writes under. Without it the roster folds every unconfigured
   * install into one row that reads as a single very busy agent, which is a
   * misleading non-empty - the same defect class as a misleading empty.
   */
  readonly identity_configured: boolean;
  readonly kinds: ReadonlyArray<AgentSourceContributionKind>;
  readonly topics: ReadonlyArray<string>;
}

export interface AgentSourceProvider {
  readonly id: string;
  readonly label: string;
  collect(vault: string): ReadonlyArray<AgentSourceContribution>;
}
