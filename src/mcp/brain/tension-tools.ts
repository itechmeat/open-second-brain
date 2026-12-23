import type { ClaimsTensionsGroup, TensionRecord } from "../../core/claims/index.ts";
import { decisionThresholdsPathFor } from "../../core/decision-model/config.ts";
import { resolveConfiguredSecret } from "../../core/config.ts";
import { callerEnv } from "../../core/runtime/connection-context.ts";
/**
 * Tension-object lifecycle MCP tool (Belief lifecycle suite, S2,
 * t_0e3f2bee).
 *
 * One tool, `brain_tension`, dispatching on `action`:
 *   - `detect`    scan the note corpus and persist detected contradictions
 *   - `list`      list persisted tensions (optionally unresolved only)
 *   - `show`      read one tension
 *   - `confirm`   open -> confirmed
 *   - `dismiss`   open|confirmed -> dismissed
 *   - `resolve`   open|confirmed -> resolved
 *   - `verify`    read-only: an advisory decision-model verdict per
 *                 tension (one slug, or every unresolved tension); needs
 *                 the optional `tension` decision-model use
 *
 * MCP mirror of the `o2b brain tension` CLI verb; both delegate to the
 * core tensions module so the on-disk shape cannot drift.
 */

import { join } from "node:path";

import { verdictFields } from "../../core/decision-model/pair-verdict.ts";
import { posixRel, vaultRelative } from "../../core/path-safety.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import { TRANSPORT_REACH } from "../../core/graph/transport-reach.ts";
import {
  contextReach,
  contextVault,
  type ServerContext,
  type ToolDefinition,
  openRulePolicy,
} from "../tool-contract.ts";
import { listVaultNotePaths, parseFrontmatter } from "../../core/vault.ts";
import { isBrainArtifactId } from "../../core/brain/wikilink.ts";
import { coerceBool, coerceStr, unknownOperationError } from "../coerce.ts";
import {
  readableAtContextReachOrUndefined,
  sourceShown,
  type ReadablePredicate,
} from "./reach-readable.ts";
import { wrapToolErrors } from "./shared.ts";
import { laneVault, vaultForNoteAction } from "./lane-vault.ts";
import { defaultConfigPath, resolveAgentName } from "../../core/config.ts";
import { processDirsEnv } from "../../core/runtime/platform-dirs.ts";

const TOOL = "brain_tension";

/** Project a tension record into the tool's snake_cased response shape. */
function renderRow(t: TensionRecord): Record<string, unknown> {
  return {
    id: t.id,
    slug: t.slug,
    status: t.status,
    subject_a: t.subjectA,
    subject_b: t.subjectB,
    stance_a: t.stanceA,
    stance_b: t.stanceB,
    detected_count: t.detectedCount,
    resolution_reason: t.resolutionReason,
  };
}

/** A tension the caller may see. */
type TensionShown = (t: TensionRecord) => boolean;

/** The walk over the notes tensions are detected in, and the policy it reads. */
async function tensionNotes() {
  const { tensionNoteWalk } = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .walk();
  const operations = await import("../rule-claims-operations.ts");
  return {
    noteWalk: tensionNoteWalk(await operations.vaultMapOperations()),
    policy: { ...(await openRulePolicy()), ...(await operations.policyGroups("scope")) },
  };
}

/**
 * May the caller read both notes a tension quotes? `undefined` when the
 * request withholds nothing. The page was stamped with the notes'
 * `visibility:` when it was detected; a note reserved since then takes its
 * quotes back. Below local reach a note that cannot be found does too
 * ({@link sourceShown}).
 *
 * A subject is named by its path, or by the `id:` its note declares,
 * whatever form that id has. The second kind is looked up in one walk over
 * the note folders, made only when a tension carries such an id: below
 * local reach it is shown when a note the caller may read declares it and
 * no other note does. An id those folders do not declare is looked up once
 * more over the whole vault, since the folders may have been changed after
 * the detection.
 */
async function tensionNotesShown(ctx: ServerContext): Promise<TensionShown | undefined> {
  const readable = readableAtContextReachOrUndefined(ctx);
  if (readable === undefined) return undefined;
  const vault = laneVault(ctx);
  const local = contextReach(ctx) === TRANSPORT_REACH.local;
  const vaultless = contextVault(ctx) === null;
  const ids = vaultless ? () => NO_NOTE_IDS : await declaredNoteIds(vault, readable, ctx);
  const everywhere = vaultless ? () => NO_NOTE_IDS : idsOfEveryNote(vault, readable);
  const pageShown = sourceShown(ctx, vault, readable);
  const shownLocally = (subject: string): boolean =>
    readable(subject) ||
    (pageShown(subject) && (isNotePath(subject) || !ids().withheld.has(subject)));
  const shownBelowLocal = (subject: string): boolean => {
    if (isNotePath(subject)) return pageShown(subject);
    const declared = declaredShown(ids(), subject);
    if (declared !== undefined) return declared;
    // A rule or a signal is judged as the record it names.
    if (isBrainArtifactId(subject) && pageShown(subject)) return true;
    const elsewhere = declaredShown(everywhere(), subject);
    // No note declares it: a note at the root of the vault, or one that is gone.
    return elsewhere ?? (subject.endsWith(".md") && pageShown(subject));
  };
  const shown = local ? shownLocally : shownBelowLocal;
  return (t) => shown(t.subjectA) && shown(t.subjectB);
}

/** A path in a folder; a bare name that ends in `.md` may be an id. */
const isNotePath = (subject: string): boolean => subject.includes("/") && subject.endsWith(".md");

/** The ids the notes declare, by whether the caller may read the note. */
interface DeclaredNoteIds {
  readonly shown: ReadonlySet<string>;
  readonly withheld: ReadonlySet<string>;
}

const NO_NOTE_IDS: DeclaredNoteIds = Object.freeze({
  shown: new Set<string>(),
  withheld: new Set<string>(),
});

/** Whether `ids` show `id`; `undefined` when no note they cover declares it. */
function declaredShown(ids: DeclaredNoteIds, id: string): boolean | undefined {
  if (ids.withheld.has(id)) return false;
  return ids.shown.has(id) ? true : undefined;
}

/** The ids the notes of the whole vault declare, read once when first asked. */
function idsOfEveryNote(vault: string, readable: ReadablePredicate): () => DeclaredNoteIds {
  let ids: DeclaredNoteIds | undefined;
  return () =>
    (ids ??= idsDeclaredIn(
      listVaultNotePaths(vault, { skipFiles: [] }).map((path) => ({
        relPath: posixRel(path),
        absPath: join(vault, path),
      })),
      readable,
    ));
}

/** The ids `files` declare, by whether the caller may read the note. */
function idsDeclaredIn(
  files: Iterable<{ readonly relPath: string; readonly absPath: string }>,
  readable: ReadablePredicate,
): DeclaredNoteIds {
  const shown = new Set<string>();
  const withheld = new Set<string>();
  for (const file of files) {
    try {
      const id = parseFrontmatter(file.absPath)[0]["id"];
      if (typeof id !== "string" || id.trim() === "") continue;
      (readable(file.relPath) ? shown : withheld).add(id.trim());
    } catch {
      // A note with no readable frontmatter declares no id.
    }
  }
  return { shown, withheld };
}

/** The ids the notes declare, walked once when first asked. */
async function declaredNoteIds(
  vault: string,
  readable: ReadablePredicate,
  ctx: ServerContext,
): Promise<() => DeclaredNoteIds> {
  const { noteWalk, policy } = await tensionNotes();
  const configPath = ctx.configPath ?? defaultConfigPath();
  let ids: DeclaredNoteIds | undefined;
  return () => {
    if (ids !== undefined) return ids;
    const roots = noteWalk.roots(vault, configPath, processDirsEnv(), policy);
    ids =
      roots.length === 0
        ? NO_NOTE_IDS
        : idsDeclaredIn(noteWalk.files(vault, configPath, roots, policy), readable);
    return ids;
  };
}

/**
 * The pages, vault-relative, of the tensions that quote a note the caller
 * may not read, for a reader that takes tensions as pages.
 */
export async function withheldTensionPages(ctx: ServerContext): Promise<ReadonlySet<string>> {
  const shown = await tensionNotesShown(ctx);
  if (shown === undefined) return new Set();
  const vault = laneVault(ctx);
  const { listTensions } = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("tensions");
  return new Set(
    listTensions(vault)
      .filter((t) => !shown(t))
      .map((t) => posixRel(vaultRelative(t.path, vault))),
  );
}

/** The operations {@link readableTension} reads from its caller. */
type TensionReads = Pick<ClaimsTensionsGroup, "showTension" | "TensionError">;

/**
 * One tension by slug, or a typed `no tension` error when it is absent
 * or withheld from the caller: the two answer alike, so the error does
 * not confirm the page exists.
 */
function readableTension(
  vault: string,
  shown: TensionShown,
  slug: string,
  reads: TensionReads,
): TensionRecord {
  const t = reads.showTension(vault, slug);
  if (t === null || !shown(t)) {
    throw new reads.TensionError(`no tension: ${slug}`);
  }
  return t;
}

async function toolBrainTension(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const {
    confirmTension,
    detectTensionsInVault,
    dismissTension,
    listTensions,
    listUnresolvedTensions,
    resolveTension,
    showTension,
    TensionError,
  } = await (await import("../../core/claims/index.ts")).openClaims().groups("tensions");
  const reads: TensionReads = { showTension: showTension, TensionError: TensionError };
  return wrapToolErrors(TOOL, [TensionError], async () => {
    const action = coerceStr(args, "action", true)!;
    const agent = coerceStr(args, "agent", false) ?? undefined;
    const reason = coerceStr(args, "reason", false) ?? undefined;
    // Every action answers at the caller's reach: detect reads only the
    // notes it may read, and a tension page it may not read is left out
    // of list and verify and answered as absent by show and the
    // transitions, before anything is written.
    const readable = readableAtContextReachOrUndefined(ctx);
    // A record-lane tool works with no vault: its pages are store records
    // then; detect alone reads the vault's notes and needs one.
    const vault = laneVault(ctx);
    // The page's own rule, then the rule of the two notes it quotes.
    const notesShown = action === "detect" ? undefined : await tensionNotesShown(ctx);
    const shown: TensionShown = (t) =>
      (readable === undefined || readable(vaultRelative(t.path, vault))) &&
      (notesShown === undefined || notesShown(t));
    const visible = (rows: ReadonlyArray<TensionRecord>): TensionRecord[] => rows.filter(shown);

    switch (action) {
      case "detect":
      case "scan": {
        const rawJaccard = args["jaccard"];
        let jaccard: number | undefined;
        if (rawJaccard !== undefined && rawJaccard !== null) {
          if (typeof rawJaccard !== "number" || !Number.isFinite(rawJaccard)) {
            throw new MCPError(INVALID_PARAMS, `${TOOL}: 'jaccard' must be a number`);
          }
          if (rawJaccard <= 0 || rawJaccard > 1) {
            throw new MCPError(INVALID_PARAMS, `${TOOL}: 'jaccard' must be in (0, 1]`);
          }
          jaccard = rawJaccard;
        }
        const { noteWalk, policy } = await tensionNotes();
        const res = detectTensionsInVault(vaultForNoteAction(ctx, "brain_tension action=detect"), {
          policy,
          configPath: ctx.configPath ?? defaultConfigPath(),
          platformDirsEnv: processDirsEnv(),
          noteWalk,
          resolveAgentName,
          ...(jaccard !== undefined ? { jaccard } : {}),
          ...(agent ? { agent } : {}),
          ...(readable !== undefined ? { readable } : {}),
        });
        return {
          action,
          created: res.created,
          updated: res.updated,
          scanned_files: res.scannedFiles,
          tensions: res.records.map(renderRow),
        };
      }
      case "list": {
        const unresolved = coerceBool(args, "unresolved");
        const rows = unresolved ? listUnresolvedTensions(vault) : listTensions(vault);
        return { action, tensions: visible(rows).map(renderRow) };
      }
      case "show": {
        const slug = coerceStr(args, "slug", true)!;
        const t = readableTension(vault, shown, slug, reads);
        return {
          action,
          ...renderRow(t),
          subject: t.subject,
          jaccard: t.jaccard,
          quote_a: t.quoteA,
          quote_b: t.quoteB,
          created_at: t.createdAt,
          detected_at: t.detectedAt,
          status_changed_at: t.statusChangedAt,
        };
      }
      case "confirm":
      case "dismiss":
      case "resolve": {
        const slug = coerceStr(args, "slug", true)!;
        const opts = {
          ...(reason ? { reason } : {}),
          ...(agent ? { agent } : {}),
        };
        const fn =
          action === "confirm"
            ? confirmTension
            : action === "dismiss"
              ? dismissTension
              : resolveTension;
        readableTension(vault, shown, slug, reads);
        const t = fn(vault, slug, { ...opts, resolveAgentName });
        return { action, ...renderRow(t) };
      }
      case "verify": {
        // The verdicts quote the subject notes, so they need the user's
        // vault: refused first, whatever the other arguments name.
        vaultForNoteAction(ctx, "brain_tension action=verify");
        const slug = coerceStr(args, "slug", false);
        let records: TensionRecord[];
        if (slug) {
          records = [readableTension(vault, shown, slug, reads)];
        } else {
          records = visible(listUnresolvedTensions(vault));
        }
        const { noteWalk, policy } = await tensionNotes();
        const { verifyTensions } = await (
          await import("../../core/claims/index.ts")
        )
          .openClaims()
          .groups("tensionVerdicts");
        const verified = await verifyTensions(vault, records, {
          policy,
          noteWalk,
          configPath: ctx.configPath ?? defaultConfigPath(),
          protectToOwner: ctx.protectToOwner,
          markSource: processDirsEnv(),
          env: callerEnv(),
          thresholdsPath: decisionThresholdsPathFor(callerEnv(), defaultConfigPath()),
          resolveSecret: resolveConfiguredSecret,
        });
        return {
          action,
          available: verified.available,
          ...(verified.available ? { mode: verified.mode } : { reason: verified.reason }),
          tensions: verified.rows.map((row) => ({ ...renderRow(row.item), ...verdictFields(row) })),
        };
      }
      default:
        throw unknownOperationError(
          `${TOOL}: 'action' must be one of detect, list, show, confirm, dismiss, resolve, verify`,
        );
    }
  });
}

export const TENSION_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: TOOL,
    kind: "write",
    description:
      "Persisted-contradiction (tension) lifecycle. detect persists contradictions from notes.read_paths as open tensions (idempotent); list/show read; confirm, dismiss, resolve transition. verify: read-only advisory verdict from the optional tension decision-model use; never changes a tension.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["detect", "list", "show", "confirm", "dismiss", "resolve", "verify"],
          description: "Which tension operation to run.",
        },
        slug: {
          type: "string",
          description:
            "show/confirm/dismiss/resolve: the tension slug. verify: optional; without it every unresolved tension is verified.",
        },
        jaccard: {
          type: "number",
          description:
            "detect: minimum prose token overlap (0, 1] for two notes to count as the same subject. Defaults to the shared health threshold.",
        },
        unresolved: {
          type: "boolean",
          description: "list: return only open/confirmed (unresolved) tensions.",
        },
        reason: {
          type: "string",
          description: "dismiss/resolve: operator reason recorded on the transition.",
        },
        agent: {
          type: "string",
          description: "Optional agent identity override; defaults to the server-resolved name.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    previewBudget: MCP_PREVIEW_BUDGET,
    handler: toolBrainTension,
  },
]);
