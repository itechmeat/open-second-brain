/**
 * What the lifecycle writes (`tombstone`, `supersede`, `temporalReplace`,
 * `correct`) receive from the command or tool that runs them: the agent
 * resolver of the configuration, the decision-change receipt append and,
 * for the correction sweep, the wikilink retarget pass. Each is called at
 * the moment the write called its import before, with the same
 * arguments. The lifecycle command and the lifecycle tool bind them.
 */

/** The agent recorded when the caller names none (`resolveAgentName`). */
export type LifecycleAgentResolver = (configPath?: string) => string;

/** What a lifecycle write hands the decision-change receipt log. */
export interface LifecycleReceiptInput {
  readonly subject: string;
  readonly before: string;
  readonly after: string;
  readonly evidenceTriggers?: ReadonlyArray<string>;
  readonly alternatives?: ReadonlyArray<string>;
  readonly actor: string;
  readonly rationale?: string;
  readonly reasonCode: string;
  readonly ts?: string;
  readonly configPath?: string;
}

/** The part of the append's answer a lifecycle write reads. */
export interface LifecycleReceiptResult {
  readonly appended: boolean;
}

/** `appendDecisionChangeReceipt` of the decision-change receipt log. */
export type AppendLifecycleReceipt = (
  vault: string,
  input: LifecycleReceiptInput,
) => LifecycleReceiptResult;

/** The reads and effects a tombstone or a supersede needs. */
export interface TombstoneHost {
  readonly resolveAgentName: LifecycleAgentResolver;
  readonly appendDecisionChangeReceipt: AppendLifecycleReceipt;
}

/** The read a temporal replace needs. */
export interface TemporalReplaceHost {
  readonly resolveAgentName: LifecycleAgentResolver;
}

/** One spelling the retarget pass matches, and its replacement. */
export interface LifecycleRetarget {
  readonly from: string;
  readonly to?: string;
}

/** The options of the retarget pass the correction sweep sets. */
export interface LifecycleRetargetOptions {
  readonly apply?: boolean;
  readonly neverRewrite?: ReadonlyArray<string>;
  readonly readable?: (rel: string) => boolean;
}

/** The part of the retarget pass's report the correction sweep reads. */
export interface LifecycleRetargetReport {
  readonly matched: ReadonlyArray<string>;
  readonly rewritten: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<Readonly<{ path: string; reason: string }>>;
}

/** `retargetWikilinks` of the page merge. */
export type LifecycleRetargetWikilinks = (
  vault: string,
  configPath: string,
  retargets: ReadonlyArray<LifecycleRetarget>,
  opts: LifecycleRetargetOptions,
) => LifecycleRetargetReport;

/** Whether `host` carries the agent resolver and the receipt append. */
export function isTombstoneHost(host: unknown): host is TombstoneHost {
  const h = host as Partial<TombstoneHost> | null | undefined;
  return (
    typeof h?.resolveAgentName === "function" && typeof h.appendDecisionChangeReceipt === "function"
  );
}
