/**
 * The pinned-context tool family (task 3.19): `brain_pinned_context`
 * with its operation coercion, the serialization a read or a batch
 * answers through, and the append helper the active-digest tool reuses.
 * Split from `context-tools.ts`; registration happens through that
 * module's registry, which preserves the public CONTEXT_TOOLS surface.
 */

import {
  PinnedBatchError,
  applyPinnedOperations,
  appendPinnedContext,
  clearPinnedContext,
  readPinnedContext,
  writePinnedContext,
  type PinnedContext,
  type PinnedOperation,
} from "../../core/delivery/pinned-project.ts";
import { loadSessionRole } from "../../core/runtime/index.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { contextVault, type ServerContext } from "../tool-contract.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";
import { deliveryView } from "./reach-events.ts";
import { toolPath } from "./device-path.ts";

export type PinnedContextOperation = "read" | "write" | "append" | "clear";

export function coercePinnedContextOperation(
  args: Record<string, unknown>,
): PinnedContextOperation {
  const operation = coerceStr(args, "operation", false) ?? "read";
  if (
    operation !== "read" &&
    operation !== "write" &&
    operation !== "append" &&
    operation !== "clear"
  ) {
    throw unknownOperationError(
      "brain_pinned_context operation must be one of: read, write, append, clear",
    );
  }
  return operation;
}

/**
 * Whose note this call reads or writes: the one of the project of the folder
 * the caller works in. A transport that cannot tell the folder (`callerFolder`)
 * reads no note and writes none, since its server's own folder may be another
 * project's.
 */
const noteCaller = (ctx: ServerContext) => ({
  vault: contextVault(ctx),
  workspaceDir: ctx.callerFolder ?? null,
  configPath: ctx.configPath,
});

/** The caller of a write: a declared child session acts as an agent, in a shell too. */
const noteWriter = async (ctx: ServerContext) => ({
  ...noteCaller(ctx),
  agentOnly: (await loadSessionRole()).isChildSession(),
});

/** The note `brain_context` opens with: a declared child session is given none. */
export async function openingPinned(ctx: ServerContext): Promise<PinnedContext> {
  const pinned = readPinnedContext(noteCaller(ctx));
  const { isChildSession } = await loadSessionRole();
  return isChildSession()
    ? { path: pinned.path, present: false, content: "", delivered: "" }
    : pinned;
}

/** What is known of a note besides its text; an ended one says so. */
export const pinnedFacts = (
  ctx: ServerContext,
  pinned: PinnedContext,
): Record<string, unknown> => ({
  present: pinned.present,
  path: toolPath(ctx, pinned.path),
  absolute_path: pinned.path,
  ...(pinned.project === undefined ? {} : { project: pinned.project }),
  ...(pinned.expiresAt === undefined ? {} : { expires_at: pinned.expiresAt }),
  ...(pinned.ended === true ? { ended: true } : {}),
});

/**
 * Stored text of a note as THIS request may receive it (delivery-trust, lane
 * A): shaped through the request's delivery binding below local reach, the
 * stored bytes at it. An empty text has nothing to fence. A caller that
 * already holds the request's binding hands it in, so one request keeps one
 * frontmatter cache.
 */
export function shapedPinned(
  ctx: ServerContext,
  pinned: PinnedContext,
  text: string,
  delivery: ReturnType<typeof deliveryView> = deliveryView(ctx),
): string {
  return text.length === 0 ? text : delivery.shape(text, toolPath(ctx, pinned.path));
}

/** Said by a read while an earlier version's note is still there; nothing of its text is. */
const OLDER_NOTE_NOTICE =
  "A shared note of an earlier version is still kept. It is delivered to no session; " +
  "`o2b brain pinned-note show --shared` prints it.";

/** Said by a read that may have missed a newer text: none found is then no proof that there is none. */
const INCOMPLETE_NOTICE =
  "A record of the brain store that may belong to this note cannot be read on this machine now, so " +
  "a newer text may exist. An append or a replace is refused until it can: wait and try again. " +
  "A write or a clear goes through; a note the owner pinned in the part not read stays in force " +
  "over an agent's.";

/** Said by a write that is kept and does not take effect, with who can change that and how. */
const outrankedNotice = (until: string): string =>
  `Kept, but not in force: the note the owner pinned here holds until ${until.slice(0, 10)}, ` +
  "and sessions get that one; `brain_pinned_context` reads it. " +
  "This write follows it then, if it has not ended itself. " +
  "Only the owner changes it sooner, in a shell in the project's folder: `o2b tool-call " +
  "brain_pinned_context --tool-arg operation=write --tool-arg content=<text>`.";

/** Said by an append to a note that had ended. */
const leftOutNotice = (ended: string): string =>
  `The note before it ended on ${ended.slice(0, 10)}, so its text was not carried over.`;

/**
 * The answer to a call. A write or a batch echoes the bytes the caller just
 * authored, with the marker that says it committed and need not be repeated,
 * and with the owner's note that keeps it from taking effect.
 */
function committed(
  ctx: ServerContext,
  pinned: PinnedContext,
  operation?: PinnedContextOperation,
): Record<string, unknown> {
  const notices = [
    ...(pinned.outrankedUntil === undefined ? [] : [outrankedNotice(pinned.outrankedUntil)]),
    ...(pinned.leftOutEnded === undefined ? [] : [leftOutNotice(pinned.leftOutEnded)]),
  ];
  return {
    ...(operation ? { operation } : {}),
    ...pinnedFacts(ctx, pinned),
    content: pinned.content,
    done: true,
    ...(pinned.outrankedUntil === undefined ? {} : { in_force: false }),
    ...(notices.length > 0 ? { notice: notices.join(" ") } : {}),
  };
}

export async function toolBrainPinnedContext(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const options = { expiresInDays: args["expires_in_days"] };
  if (args["operations"] !== undefined) {
    return runPinnedContextBatch(ctx, args["operations"], options);
  }
  const operation = coercePinnedContextOperation(args);
  if (operation === "read") {
    const pinned = readPinnedContext(noteCaller(ctx));
    const notices = [
      ...(pinned.incomplete === true ? [INCOMPLETE_NOTICE] : []),
      ...(pinned.olderNote === true ? [OLDER_NOTE_NOTICE] : []),
    ];
    return {
      operation,
      ...pinnedFacts(ctx, pinned),
      content: shapedPinned(ctx, pinned, pinned.content),
      ...(notices.length > 0 ? { notice: notices.join(" ") } : {}),
    };
  }
  const caller = await noteWriter(ctx);
  try {
    if (operation === "clear") return committed(ctx, clearPinnedContext(caller), operation);
    const content = coerceStr(args, "content", true)!;
    const change = operation === "write" ? writePinnedContext : appendPinnedContext;
    return committed(ctx, change(caller, content, options), operation);
  } catch (err) {
    throw pinnedBatchErrorToMcp(err);
  }
}

/**
 * Map a core {@link PinnedBatchError} (budget-exceeded, malformed op,
 * absent replace target, no project, not on the store, not all of it read) onto a structured
 * INVALID_PARAMS so the agent
 * gets a machine-readable rejection — `code`, offending `index`, byte
 * sizes, and a consolidation hint — instead of an opaque message or, for
 * over-budget writes, a fake truncated success. Non-pinned errors pass
 * through unchanged.
 */
export function pinnedBatchErrorToMcp(err: unknown): unknown {
  if (err instanceof PinnedBatchError) {
    return new MCPError(INVALID_PARAMS, `brain_pinned_context: ${err.message}`, {
      code: err.code,
      index: err.index,
      ...err.details,
    });
  }
  return err;
}

/**
 * Atomic ordered-operations mode for `brain_pinned_context`. The whole
 * batch is validated and projected in memory by the core; a malformed op,
 * absent replace target, or over-budget final state aborts with zero
 * writes and surfaces as a structured INVALID_PARAMS error.
 */
export async function runPinnedContextBatch(
  ctx: ServerContext,
  operationsRaw: unknown,
  options: { readonly expiresInDays?: unknown } = {},
): Promise<Record<string, unknown>> {
  const caller = await noteWriter(ctx);
  try {
    const result = applyPinnedOperations(
      caller,
      operationsRaw as ReadonlyArray<PinnedOperation>,
      options,
    );
    return { ...committed(ctx, result), operations_applied: result.applied };
  } catch (err) {
    throw pinnedBatchErrorToMcp(err);
  }
}

export function appendPinnedToContextContent(activeContent: string, pinnedContent: string): string {
  if (pinnedContent.length === 0) return activeContent;
  const pinnedBlock = `## Pinned context\n\n${pinnedContent}`;
  const trimmedActive = activeContent.trimEnd();
  if (trimmedActive.length === 0) return `${pinnedBlock}\n`;
  return `${trimmedActive}\n\n${pinnedBlock}\n`;
}
