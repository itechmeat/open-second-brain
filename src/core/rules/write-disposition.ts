/**
 * The write disposition resolver (write-side trust, Tasks 9 and 12).
 *
 * One leaf module owns the answer to "how does this write proceed": with
 * no permissions document the `write_approval.*` lane keys decide (on =
 * stage, off = publish); with one, the document is the only gate - its
 * rules decide through the permissions substrate, a deny refuses as a
 * typed {@link WriteRefusedError}, an ask stages, and every stage or
 * refuse lands exactly one decision-ledger row naming the rule.
 *
 * A LEAF below the pending queue on purpose. The queue's engine
 * (`pending/pending-lanes.ts`) re-exports everything here so the
 * historical import surface holds, and the signals chokepoint
 * (`signal.ts`) imports this module directly: the queue reads the signal
 * parser back when it lists its lane, so a disposition that lived in the
 * queue could not be consulted from the parser without closing an import
 * cycle. The disposition layer reads no queue state, so it sits below
 * both.
 *
 * LEAF MODULE: imports the config reader, the lane registry, and the
 * permissions substrate - and nothing that reaches back into the gates
 * or the queue.
 */

import {
  pluginConfigData,
  resolveAgentNameWith,
  resolveDefaultConfigPath,
  type PlatformDirsEnv,
} from "../paths/index.ts";
import type {
  PermissionAction,
  PermissionDecision,
  ReviewLane,
  RulePolicyPort,
} from "../brain/policy/index.ts";
import { resolvePermission } from "../paths/index.ts";

/** The policy operations the disposition resolver reads from its caller. */
export type WriteDispositionPolicy = Pick<
  RulePolicyPort,
  "loadPermissionsDocumentFor" | "resolveWriteApprovalLane" | "appendDecisionLedger"
>;
import { substrateSubject, type WriteSubject } from "../audit/receipts/types.ts";

export { substrateSubject, type WriteSubject } from "../audit/receipts/types.ts";
import { WRITE_REFUSAL_NEXT_COMMAND } from "../text/index.ts";
import {
  REVIEW_LANE,
  WRITE_APPROVAL_ENABLED_CONFIG_KEY,
  WRITE_APPROVAL_ENABLED_ENV_KEY,
  WRITE_APPROVAL_INGEST_CONFIG_KEY,
  WRITE_APPROVAL_INGEST_ENV_KEY,
  WRITE_APPROVAL_NOTES_CONFIG_KEY,
  WRITE_APPROVAL_NOTES_ENV_KEY,
} from "../paths/index.ts";

// ----- Typed refusals -------------------------------------------------------

/**
 * The closed vocabulary of write-side trust refusals (Task 12). Both are
 * registered in `./diagnostics.ts`, so every surface that carries one
 * resolves the same next command; the census pins the trio.
 */
export const WRITE_REFUSAL_CODES = Object.freeze({
  /** A permissions document rule denied the write itself. */
  documentDeny: "write-refused",
  /** `force_confirmed` requires an allow verdict; the document said ask or deny. */
  forceConfirmedRequiresAllow: "force-confirmed-requires-allow",
} as const);

/** Closed union over {@link WRITE_REFUSAL_CODES}. */
export type WriteRefusalCode = (typeof WRITE_REFUSAL_CODES)[keyof typeof WRITE_REFUSAL_CODES];

/** Membership list, in the order the checks are made. */
export const WRITE_REFUSAL_CODE_LIST: ReadonlyArray<WriteRefusalCode> = Object.freeze([
  WRITE_REFUSAL_CODES.documentDeny,
  WRITE_REFUSAL_CODES.forceConfirmedRequiresAllow,
]);

/** Narrow a refusal token read back off a wire or out of an error payload. */
export function isWriteRefusalCode(value: unknown): value is WriteRefusalCode {
  return (
    typeof value === "string" && (WRITE_REFUSAL_CODE_LIST as ReadonlyArray<string>).includes(value)
  );
}

/**
 * The registered exit a document-deny refusal names, read straight from
 * the leaf the diagnostics registry builds its own entries from: this
 * module sits inside the diagnostics import cycle (`next-step.ts` reads
 * `diagnostics.ts`, which reaches the doctor checks that reach the
 * signals parser and this module back), so resolving through
 * `requireNextStep` - at module scope OR on first refusal - would either
 * crash on the registry's initialization order or paper over the cycle
 * the graph ratchet refuses. The leaf keeps the string at one
 * definition; the census pins the codes against it.
 */
const WRITE_REFUSED_EXIT = WRITE_REFUSAL_NEXT_COMMAND;

/** The fields a document-deny refusal carries beside its message. */
export interface WriteRefusedFields {
  readonly agent: string;
  readonly via: WriteSubject["via"];
  readonly action: PermissionAction;
  /** The deciding rule: `entry:<id>` | `agent:<name>` | `role:<name>` | `default`. */
  readonly rule: string;
  readonly target: string;
}

/**
 * A permissions document rule DENIED one write (write-side trust,
 * Task 12). Names the principal, the action, the rule that decided and
 * the registered exit, so a refused agent can tell its operator exactly
 * what to review instead of guessing at a policy it cannot read.
 */
export class WriteRefusedError extends Error {
  /** Always {@link WRITE_REFUSAL_CODES.documentDeny}. */
  readonly code: WriteRefusalCode;
  readonly agent: string;
  readonly via: WriteSubject["via"];
  readonly action: PermissionAction;
  readonly rule: string;
  readonly target: string;
  /** The registered exit: the operator command that inspects the policy. */
  readonly nextCommand: string;

  constructor(fields: WriteRefusedFields) {
    super(
      `write refused (${WRITE_REFUSAL_CODES.documentDeny}): agent ` +
        `${JSON.stringify(fields.agent)} (via ${fields.via}) may not ${fields.action} ` +
        `${JSON.stringify(fields.target)} - rule ${fields.rule} denied it. ` +
        `The operator can review the policy: ${WRITE_REFUSED_EXIT}`,
    );
    this.name = "WriteRefusedError";
    this.code = WRITE_REFUSAL_CODES.documentDeny;
    this.agent = fields.agent;
    this.via = fields.via;
    this.action = fields.action;
    this.rule = fields.rule;
    this.target = fields.target;
    this.nextCommand = WRITE_REFUSED_EXIT;
  }
}

// ----- Dispositions ---------------------------------------------------------

/** How one write should proceed, with the rule that decided it. */
export interface WriteDisposition {
  readonly verdict: "publish" | "stage" | "refuse";
  /** The config key, env twin, or document rule that decided. */
  readonly source: string;
  /** Why, when the disposition is not the plain publish path. */
  readonly reason?: string;
  /** The pending id a stage would use, when deterministic. */
  readonly pendingId?: string;
}

/** Optional context a caller hands the disposition resolver. */
export interface ResolveWriteDispositionOptions {
  /**
   * Vault-relative path the write would publish at, when known. Target
   * entries in the permissions document match on it exactly, and the
   * decision-ledger row records it.
   */
  readonly target?: string;
  /**
   * Path of the config file the caller resolved its identity against, when
   * it has one. The no-subject fallback resolves the ambient agent through
   * it, so a document consult on an explicit-configPath run answers the
   * SAME principal the owner gate does - a document rule naming that
   * agent refuses, and the ledger row names it - instead of answering for
   * whatever the ambient discovery finds.
   */
  readonly configPath?: string;
  /** Injected clock for the ledger row's `ts`. Defaults to now. */
  readonly now?: Date;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
}

/** The disposition source names, kept next to the resolvers that read them. */
export const WRITE_APPROVAL_SOURCES = Object.freeze({
  masterConfig: WRITE_APPROVAL_ENABLED_CONFIG_KEY,
  masterEnv: WRITE_APPROVAL_ENABLED_ENV_KEY,
  notesConfig: WRITE_APPROVAL_NOTES_CONFIG_KEY,
  notesEnv: WRITE_APPROVAL_NOTES_ENV_KEY,
  ingestConfig: WRITE_APPROVAL_INGEST_CONFIG_KEY,
  ingestEnv: WRITE_APPROVAL_INGEST_ENV_KEY,
});

/**
 * The config key or env twin that decided a lane's toggle, for the
 * disposition's `source`. Resolution is the gate's own (lane key, then
 * master, then off), re-read here so the source names the SAME link in
 * the chain the verdict came from.
 */
function decidingSource(
  lane: ReviewLane,
  env: Readonly<Record<string, string | undefined>>,
  configData: Readonly<Record<string, string>>,
): string {
  const laneEnv =
    lane === REVIEW_LANE.notes
      ? WRITE_APPROVAL_NOTES_ENV_KEY
      : lane === REVIEW_LANE.ingest
        ? WRITE_APPROVAL_INGEST_ENV_KEY
        : undefined;
  const laneKey =
    lane === REVIEW_LANE.notes
      ? WRITE_APPROVAL_NOTES_CONFIG_KEY
      : lane === REVIEW_LANE.ingest
        ? WRITE_APPROVAL_INGEST_CONFIG_KEY
        : undefined;
  if (laneEnv !== undefined && env[laneEnv] !== undefined && env[laneEnv] !== "") {
    return laneEnv;
  }
  if (laneKey !== undefined) {
    const raw = configData[laneKey];
    if (typeof raw === "string" && raw.trim() !== "") return laneKey;
  }
  const masterEnv = env[WRITE_APPROVAL_ENABLED_ENV_KEY];
  if (masterEnv !== undefined && masterEnv !== "") return WRITE_APPROVAL_ENABLED_ENV_KEY;
  return WRITE_APPROVAL_ENABLED_CONFIG_KEY;
}

/** The document action a review lane's writes answer under. */
/**
 * Refuse a writer call that names no policy operations, before any read
 * or write: a caller reached through an untyped path would otherwise fail
 * later with a message about the settings file it never read.
 */
export function requireRulePolicy(policy: unknown, entry: string): void {
  if (policy === null || typeof policy !== "object") {
    throw new TypeError(
      `${entry} requires its policy operations from the caller; missing the policy option`,
    );
  }
}

/**
 * Refuse a writer call whose policy operations lack a member the writer
 * reads, before any read or write. Each named member must be a function;
 * the refusal names the first one that is not, so a partial or untyped
 * policy can never reach a writer's fallback path that would treat the
 * missing operation as an empty answer.
 */
export function requireRulePolicyMembers(
  policy: unknown,
  entry: string,
  members: ReadonlyArray<string>,
): void {
  requireRulePolicy(policy, entry);
  const operations = policy as Readonly<Record<string, unknown>>;
  for (const member of members) {
    if (typeof operations[member] !== "function") {
      throw new TypeError(
        `${entry} requires the policy operation ${member} from the caller; it is missing or not a function`,
      );
    }
  }
}

function documentActionFor(lane: ReviewLane): PermissionAction {
  return lane === REVIEW_LANE.ingest ? "ingest" : "write";
}

/**
 * Append the ONE decision-ledger row a stage or refuse disposition owes
 * (write-side trust, Task 12). Never throws: the append contract is the
 * substrate's, and a row that cannot be written comes back as an audit
 * reason rather than blocking the verdict it records.
 *
 * A failed append is never silent either: the reason is a named stderr
 * line, because a refusal whose accountability row was lost reads, in
 * every later audit, exactly like a write nobody ruled on.
 */
function recordDispositionRow(
  vault: string | null,
  subject: WriteSubject,
  action: PermissionAction,
  opts: ResolveWriteDispositionOptions,
  policy: WriteDispositionPolicy,
  decision: PermissionDecision,
): void {
  const appended = policy.appendDecisionLedger(vault, {
    ts: (opts.now ?? new Date()).toISOString(),
    actor: subject.agent,
    via: subject.via,
    action,
    target: opts.target ?? "",
    verdict: decision.verdict,
    source: decision.source,
    reason: decision.reason,
  });
  if (!appended.logged) {
    process.stderr.write(
      `warning: decision-ledger append failed for the ${decision.verdict} ` +
        `${action} row on ${JSON.stringify(opts.target ?? "")}: ` +
        `${appended.audit_reason ?? "unknown reason"}\n`,
    );
  }
}

/**
 * A disposition decided and not yet recorded (change `lane-reach-residuals`,
 * design R7): the verdict, and the one step that appends the ledger row it
 * owes. A caller that has reach checks to run decides first, runs them,
 * and records last, so a call those checks refuse leaves no row behind.
 */
export interface DecidedWriteDisposition {
  /** The verdict; `refuse` is a deny, which {@link record} throws. */
  readonly verdict: WriteDisposition["verdict"];
  /**
   * Append the decision-ledger row the verdict owes (none for a publish
   * that records no allows, none with no document) and answer the
   * disposition. A deny throws {@link WriteRefusedError} after its row.
   * Called once.
   */
  readonly record: () => WriteDisposition;
}

/**
 * Decide the write disposition for one lane without recording it: the
 * verdict {@link resolveWriteDisposition} answers, and the step that
 * records its row. An unreadable document fails closed here, through the
 * loader's own error, before anything is recorded.
 */
export function decideWriteDisposition(
  vault: string | null,
  lane: ReviewLane,
  platformDirsEnv: PlatformDirsEnv,
  policy: WriteDispositionPolicy,
  subject?: WriteSubject,
  opts: ResolveWriteDispositionOptions = {},
): DecidedWriteDisposition {
  // The permissions document is the operator's shared setting (or the
  // legacy file on an unswitched machine); with none, the lane's toggle
  // decides. A machine with no vault still reads the setting.
  const { document } = policy.loadPermissionsDocumentFor(
    vault,
    opts.configPath,
    opts.warn ?? (() => {}),
  );
  if (document === null) {
    const env = platformDirsEnv.env;
    const on = policy.resolveWriteApprovalLane(
      lane,
      resolveDefaultConfigPath(platformDirsEnv),
      env,
    );
    const disposition: WriteDisposition = Object.freeze({
      verdict: on ? "stage" : "publish",
      source: decidingSource(lane, env, pluginConfigData(platformDirsEnv)),
    });
    return { verdict: disposition.verdict, record: () => disposition };
  }
  const effectiveSubject: WriteSubject = subject ?? {
    agent: resolveAgentNameWith(platformDirsEnv, opts.configPath),
    via: "config",
  };
  const action = documentActionFor(lane);
  const decision = resolvePermission(
    document,
    substrateSubject(effectiveSubject),
    action,
    opts.target,
  );
  const recordRow = () =>
    recordDispositionRow(vault, effectiveSubject, action, opts, policy, decision);
  if (decision.verdict === "deny") {
    return {
      verdict: "refuse",
      record: () => {
        recordRow();
        throw new WriteRefusedError({
          agent: effectiveSubject.agent,
          via: effectiveSubject.via,
          action,
          rule: decision.source,
          target: opts.target ?? "",
        });
      },
    };
  }
  if (decision.verdict === "ask") {
    return {
      verdict: "stage",
      record: () => {
        recordRow();
        return Object.freeze({
          verdict: "stage",
          source: decision.source,
          reason: decision.reason,
        });
      },
    };
  }
  return {
    verdict: "publish",
    record: () => {
      if (document.ledger?.record_allows === true) recordRow();
      return Object.freeze({
        verdict: "publish",
        source: decision.source,
        reason: decision.reason,
      });
    },
  };
}

/**
 * Resolve the write disposition for one lane.
 *
 * ABSENT document (write-side trust, Task 9): the `write_approval.*`
 * lane keys decide - on = stage, off = publish. No ledger row is written.
 *
 * PRESENT document (Task 12): the document is the ONLY gate - the lane
 * keys cannot bypass it in either direction. Exactly one substrate rule
 * decides (target entry > agent override > role > default, deny > ask >
 * allow at equal specificity): `deny` records one ledger row and throws
 * {@link WriteRefusedError} naming the principal, action, rule and next
 * command; `ask` records one row and stages; `allow` publishes, with a
 * row only when the document's `ledger.record_allows` asks for it. An
 * unreadable document fails closed through the loader's own error.
 *
 * Decided and recorded in one step ({@link decideWriteDisposition}).
 */
export function resolveWriteDisposition(
  vault: string | null,
  lane: ReviewLane,
  platformDirsEnv: PlatformDirsEnv,
  policy: WriteDispositionPolicy,
  subject?: WriteSubject,
  opts: ResolveWriteDispositionOptions = {},
): WriteDisposition {
  return decideWriteDisposition(vault, lane, platformDirsEnv, policy, subject, opts).record();
}

/**
 * The deny-only consult for a lane with no entry boundary.
 *
 * The review gate stages at ENTRY: a first publish can be parked in the
 * queue, which is what an `ask` verdict means. Mutation of an already
 * published note has no such boundary - an update or an append cannot be
 * staged, and the disposition it owes is only ever "may this caller
 * rewrite what the operator already admitted". This consult answers
 * exactly that: a deny refuses with the SAME typed error and the SAME
 * one ledger row {@link resolveWriteDisposition} produces, while an ask
 * and an allow change nothing at all - no row, no stage, the mutation
 * proceeds exactly as it did before this consult existed.
 *
 * With no permissions document it is a no-op, so the document-absent
 * behavior is byte-identical.
 */
export function refuseDocumentDeny(
  vault: string,
  lane: ReviewLane,
  platformDirsEnv: PlatformDirsEnv,
  policy: WriteDispositionPolicy,
  subject?: WriteSubject,
  opts: ResolveWriteDispositionOptions = {},
): void {
  const { document } = policy.loadPermissionsDocumentFor(
    vault,
    opts.configPath,
    opts.warn ?? (() => {}),
  );
  if (document === null) return;
  const effectiveSubject: WriteSubject = subject ?? {
    agent: resolveAgentNameWith(platformDirsEnv, opts.configPath),
    via: "config",
  };
  const action = documentActionFor(lane);
  const decision = resolvePermission(
    document,
    substrateSubject(effectiveSubject),
    action,
    opts.target,
  );
  if (decision.verdict !== "deny") return;
  recordDispositionRow(vault, effectiveSubject, action, opts, policy, decision);
  throw new WriteRefusedError({
    agent: effectiveSubject.agent,
    via: effectiveSubject.via,
    action,
    rule: decision.source,
    target: opts.target ?? "",
  });
}
