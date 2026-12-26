/**
 * Inbox-drain classify-and-route pass (Knowledge intake suite, I2,
 * t_b0bba8cb).
 *
 * Walks the staged captures via the seam-1 capture-note contract and, for
 * each, decides a route from STRUCTURAL signals only - never a
 * natural-language word list:
 *
 *   - source-reference: a URL-shaped body (the trimmed body is a single
 *     `http(s)://` token). Routed through {@link ingestSource}.
 *   - obligation: the body's first line begins with the explicit
 *     {@link CAPTURE_OBLIGATION_MARKER} token, optionally carrying a cadence
 *     from the obligation vocabulary. Routed through {@link addObligation}.
 *   - idea: everything else is an atomic idea. Routed to a create-or-merge
 *     note under `captured/`.
 *
 * Dry-run is the default and writes nothing. `apply` executes the route and
 * archives the capture through the contract, so a rerun after apply finds no
 * staged captures and is a no-op (the processed marker is the idempotency
 * key). Unroutable items are reported with a reason and left in place.
 *
 * A capture marked private is one of them: no route carries its mark over, so
 * every route would publish its text on an open page.
 *
 * The source-reference route sits behind the same storage-capacity
 * admission wall `brain_ingest_source` keeps: a vault measured at its
 * critical tier refuses the ingest route in BOTH modes (a dry run
 * previews the refusal faithfully), leaves the capture staged, and
 * still drains its non-ingest routes.
 *
 * ## The hub hook (t_23bd347d)
 *
 * An apply-mode idea route that succeeds stages its routed page's area-hub
 * candidate through `hub-candidates.ts` - a record in the repair lane's
 * staged store, never an edge: the edge lands exclusively through the lane's
 * apply + confirm + holdout gate. Obligation and source-reference routes
 * stage nothing. A store failure aborts the drain loudly before the archive:
 * a hub proposal nobody saw is the silence this hook exists to prevent, and
 * the still-staged capture makes a rerun recover it.
 */

import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import type { FrontmatterMap } from "../../text/index.ts";
import type { DestructiveSnapshotGate } from "../../brain/types.ts";
import { atomicWriteFileSync, isFileDrift } from "../../fs-atomic.ts";
import { ensureInsideVault, realVaultRelative } from "../../path-safety.ts";
import { privateRegionSpans } from "../../redactor.ts";
import { isUnderBrainRoot } from "../../brain/path-constants.ts";
import { laneEntryInPrivate, readLanePageToReplace } from "../../store/lane-pages.ts";
import { withNoteLock } from "../../store/local-lock.ts";
import { isPrivateFrontmatter } from "../../store/private-page.ts";
import {
  editFrontmatterText,
  formatFrontmatter,
  FrontmatterEditError,
  parseFrontmatter,
  parseFrontmatterText,
  readPageForEdit,
  resolveTitleSlug,
  writeEditedPage,
} from "../../vault.ts";
import { ingestSource } from "../ingest/ingest.ts";
import { isPathInsideResolved, inCoreFolder } from "../../fs/index.ts";
import { configuredViewTargetDirWith, type PlatformDirsEnv } from "../../paths/index.ts";
import type { MarkdownNeutralizeMode } from "../../brain/text/neutralize-markdown.ts";
import { CAPACITY_GATE_DECISION, type CapacityGateDecisionKind } from "./capacity-remedy.ts";
import { MAINTENANCE_CAPACITY_REMEDY } from "./capacity-remedy.ts";
import { isoSecond } from "../../paths/index.ts";
import {
  archiveCapture,
  CaptureContractError,
  listStagedCaptures,
  requireDeclaredCaptureKind,
  type CaptureNote,
} from "./capture-note.ts";
import { requireIntakeReview, type IntakeReviewPort } from "../intake/intake-reach.ts";
import { assertVaultIdentityForWrite } from "../../brain/vault-identity.ts";

/** Explicit leading token that classifies a capture as an obligation. */
export const CAPTURE_OBLIGATION_MARKER = "@obligation";

/** Cadence used when an obligation marker carries no explicit cadence. */
export const DEFAULT_CAPTURE_OBLIGATION_CADENCE = "weekly";

/** Vault-relative directory that holds create-or-merge idea notes. */
export const CAPTURED_NOTES_DIR_REL = "captured";

/** Frontmatter `kind:` marker of a drained idea note. */
export const CAPTURED_IDEA_KIND = "captured-idea";

/** A captured idea is open to its owner alone until they open it. */
const IDEA_NOTE_MODE = 0o600;

/** A single line-delimited URL with no interior whitespace. */
const URL_SHAPED_RE = /^https?:\/\/\S+$/u;

export type CaptureClass = "source-reference" | "obligation" | "idea";
export type DrainAction = "ingest-source" | "open-obligation" | "note" | "skip";

export interface DrainItem {
  readonly id: string;
  /** Vault-relative path of the staged capture. */
  readonly capturePath: string;
  readonly classification: CaptureClass | "unroutable" | "archive-failed";
  readonly action: DrainAction;
  readonly reason: string;
  /** Resolved route target (summary page, obligation slug, note path). */
  readonly target: string | null;
  /** `true` when the capture was routed and archived (apply mode only). */
  readonly routed: boolean;
}

export interface DrainReport {
  readonly mode: "dry-run" | "apply";
  readonly items: readonly DrainItem[];
  readonly routed: number;
  readonly unroutable: number;
  /**
   * Count of captures whose route executed but whose archive then failed
   * (route done, still staged). Reported apart from `unroutable` because the
   * route already ran, so a blind retry would re-execute it; the idea-note
   * write is idempotent so a re-run converges instead of duplicating.
   */
  readonly archiveFailed: number;
  /** Corrupt staged hub-store lines this drain dropped, counted rather than thrown. */
  readonly skippedCorrupt: number;
}

export interface DrainOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: import("../../brain/policy/index.ts").RulePolicyPort & IntakeReviewPort;
  /** Platform directories of the host, forwarded to every source ingest. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  readonly apply: boolean;
  readonly agent: string;
  readonly now: Date;
  /** The explicit machine-config file the admission census resolves the store from. */
  readonly configPath: string;
  /**
   * Reads the mode of the write-time markdown neutralization gate,
   * supplied by the entry code (`runtime/markdown-neutralize-mode.ts`) and
   * forwarded to every source ingest the drain runs, which asks it.
   */
  readonly readMarkdownNeutralizeMode: () => MarkdownNeutralizeMode;
  /**
   * Stages the hub outcome of an idea the drain routed, supplied by the
   * entry code for this one drain (`createIdeaHubStager` in
   * `link-graph/hub-candidates.ts`, whose hub page pool is loaded once,
   * on the first idea), and returns the corrupt store lines it dropped.
   */
  readonly stageIdeaHub: (vault: string, target: string) => number;
  /**
   * The obligation register an obligation marker opens its obligation in,
   * supplied by the entry code (`CAPTURE_DRAIN_OBLIGATIONS` in
   * `obligations.ts`).
   */
  readonly obligations: DrainObligations;
  /**
   * The storage wall's admission of an ingest, evaluated once per drain,
   * supplied by the entry code (`evaluateIngestAdmission` in
   * `storage/gate.ts`).
   */
  readonly admitIngest: (
    vault: string,
    configPath: string,
    opts: { readonly now: Date },
  ) => DrainIngestAdmission;
}

/** The obligation register as the drain uses it. */
export interface DrainObligations {
  /** The canonical cadence of `raw`; throws on a cadence the register does not know. */
  parseCadence(raw: string): string;
  /** The slug of an obligation already titled `title`, or null. */
  existingSlug(vault: string, title: string): string | null;
  /** Open the obligation and return its slug; a refusal throws. */
  open(
    vault: string,
    input: {
      readonly title: string;
      readonly cadence: string;
      readonly agent: string;
      readonly now: Date;
    },
  ): string;
  /** Whether `err` is the register's own refusal, whose message is the reason. */
  isRefusal(err: unknown): err is Error;
}

/** The storage wall's admission of an ingest, as the drain reads it. */
export interface DrainIngestAdmission {
  /** The gate decision, when a configured cap was measured. */
  readonly decision: { readonly decision: CapacityGateDecisionKind; readonly tier: string } | null;
  /** Present when the storage block cannot be read, parsed or validated. */
  readonly configRefusal?: string;
}

/** One item's route decided structurally, before any write. */
interface RoutePlan {
  readonly classification: CaptureClass;
  readonly action: DrainAction;
  readonly reason: string;
  /** Executes the route and returns the resolved target. */
  readonly execute: () => string;
}

/** A structural refusal that leaves the capture in place. */
class UnroutableCapture {
  constructor(readonly reason: string) {}
}

function classify(
  vault: string,
  note: CaptureNote,
  opts: DrainOptions,
  admission: DrainIngestAdmission,
  snapshotGate: DestructiveSnapshotGate,
): RoutePlan | UnroutableCapture {
  if (captureIsPrivate(vault, note)) {
    return new UnroutableCapture(
      "the capture is private and every route writes an open page, so it stays staged",
    );
  }
  const body = note.body.trim();
  const firstLine = body.split("\n", 1)[0]!.trim();

  if (firstLine.startsWith(CAPTURE_OBLIGATION_MARKER)) {
    return planObligation(vault, firstLine, opts);
  }
  if (URL_SHAPED_RE.test(body)) {
    return planSource(vault, body, opts, admission, snapshotGate);
  }
  return planIdea(vault, body, opts);
}

/**
 * Whether the staged capture is private: its page says so, its text holds a
 * private region, or the store holds it in the private partition. Read through the lane, because on a store-only
 * machine no capture is a file.
 */
function captureIsPrivate(vault: string, note: CaptureNote): boolean {
  const path = join(vault, note.path);
  if (laneEntryInPrivate(vault, path)) return true;
  const [meta, body] = readLanePageToReplace(vault, path);
  return isPrivateFrontmatter(meta) || privateRegionSpans(body).length > 0;
}

function planObligation(
  vault: string,
  firstLine: string,
  opts: DrainOptions,
): RoutePlan | UnroutableCapture {
  const afterMarker = firstLine.slice(CAPTURE_OBLIGATION_MARKER.length);
  let cadenceRaw = DEFAULT_CAPTURE_OBLIGATION_CADENCE;
  let rest = afterMarker;
  if (afterMarker.startsWith(":")) {
    const [token, ...tail] = afterMarker.slice(1).trim().split(/\s+/u);
    cadenceRaw = token ?? "";
    rest = tail.join(" ");
  }
  let cadence: string;
  try {
    cadence = opts.obligations.parseCadence(cadenceRaw);
  } catch {
    return new UnroutableCapture(`obligation marker has an unknown cadence: ${cadenceRaw}`);
  }
  const title = rest.trim();
  if (title.length === 0) {
    return new UnroutableCapture("obligation marker without a title");
  }
  const existing = opts.obligations.existingSlug(vault, title);
  if (existing !== null) {
    return new UnroutableCapture(`obligation already exists: ${existing}`);
  }
  return {
    classification: "obligation",
    action: "open-obligation",
    reason: `obligation marker (cadence ${cadence})`,
    execute: () =>
      opts.obligations.open(vault, { title, cadence, agent: opts.agent, now: opts.now }),
  };
}

/**
 * The source-reference route, behind the same admission wall
 * `brain_ingest_source` keeps: only a MEASURED critical tier refuses, so
 * a capture an agent could not ingest by hand is not sneaked in by a
 * drain, and a capture the wall would admit is not refused by one. The
 * refusal is decided at PLAN time (one admission evaluation per drain,
 * never per capture - the census is a full vault walk) so a dry run is a
 * faithful preview of it, the same posture as the declared-vocabulary
 * gate below. The remedy is the lane's own sentence, quoted rather than
 * restated, so every surface that refuses on capacity says the same
 * thing.
 */
function planSource(
  vault: string,
  url: string,
  opts: DrainOptions,
  admission: DrainIngestAdmission,
  snapshotGate: DestructiveSnapshotGate,
): RoutePlan | UnroutableCapture {
  // A storage block the wall cannot see through refuses, the same rule
  // brain_ingest_source applies: reading it as "no cap" would ingest past
  // the operator's bound. The capture stays staged for a rerun once the
  // block is fixed.
  if (admission.configRefusal !== undefined) {
    return new UnroutableCapture(`ingest refused (config_invalid): ${admission.configRefusal}`);
  }
  const decision = admission.decision;
  if (decision?.decision === CAPACITY_GATE_DECISION.skip) {
    return new UnroutableCapture(
      `ingest refused (capacity_exhausted): the vault measured at the ${decision.tier} ` +
        `storage tier. ${MAINTENANCE_CAPACITY_REMEDY}.`,
    );
  }
  return {
    classification: "source-reference",
    action: "ingest-source",
    reason: "url-shaped body",
    execute: () =>
      ingestSource(
        vault,
        {
          sourcePath: url,
          summary: `Captured source reference: ${url}`,
          extraction: { entities: [] },
        },
        snapshotGate,
        {
          agent: opts.agent,
          now: opts.now,
          readMarkdownNeutralizeMode: opts.readMarkdownNeutralizeMode,
          platformDirsEnv: opts.platformDirsEnv,
          warn: opts.warn,
          policy: opts.policy,
        },
      ).summaryPath,
  };
}

/**
 * Why no idea note is written at `relPath`, or `null`: the human view may
 * stand in the folder of the idea notes, and a note there would be read
 * back as the owner's edit. A view at the vault root, or above it, has no
 * page in that folder.
 */
function capturedViewRefusal(vault: string, relPath: string, opts: DrainOptions): string | null {
  const { platform } = opts.platformDirsEnv;
  let view: string | null;
  try {
    view = configuredViewTargetDirWith(opts.platformDirsEnv, opts.configPath);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return (
      "the machine config cannot be read, so the inbox drain cannot check the path against the " +
      `human view folder: ${relPath} (${reason})`
    );
  }
  if (view === null || isPathInsideResolved(vault, view, platform)) return null;
  return isPathInsideResolved(join(vault, CAPTURED_NOTES_DIR_REL), view, platform)
    ? `the human view folder is written by the view writer only, not via the inbox drain: ${relPath}`
    : null;
}

/**
 * Why no idea note is written at `relPath`, or `null`: the folder of the
 * idea notes may be a link into `Brain/`, or into a version control or key
 * folder, where no note belongs.
 */
function capturedPlaceRefusal(vault: string, relPath: string): string | null {
  let landsAt: string | null;
  try {
    landsAt = realVaultRelative(vault, relPath);
  } catch (err) {
    return `${relPath} cannot be resolved: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (landsAt !== null && !isUnderBrainRoot(landsAt) && !inCoreFolder(landsAt)) return null;
  const place = landsAt ?? "no place in the vault";
  return `no note is written where the path leads: ${relPath} resolves to ${place}`;
}

function planIdea(vault: string, body: string, opts: DrainOptions): RoutePlan | UnroutableCapture {
  // Pack vocabulary gate (t_151a564c), consulted at PLAN time so a dry run is
  // a faithful preview: the idea route stamps `captured-idea`, so a vault
  // that declares page_types without it is unroutable in BOTH modes with the
  // same named refusal - the capture stays staged and a rerun after the
  // operator declares the kind converges. Same gate, same refusal text, as
  // the staging contract's own writer.
  try {
    requireDeclaredCaptureKind(vault, CAPTURED_IDEA_KIND);
  } catch (err) {
    if (!(err instanceof CaptureContractError)) throw err;
    return new UnroutableCapture(err.message);
  }
  // An idea note an older release named by the Latin words of the idea
  // alone takes the same idea again; its "titles" are the ideas it holds:
  // each paragraph block, and this idea itself when the note already holds
  // it as a run of blocks, so a replayed multiline idea finds the note it
  // was written to and the retry guard in `writeIdeaNote` applies there.
  // Unlike a decision or an obligation, an idea note is not one record
  // named by an exact title: it collects every idea whose slug keys alike
  // (the `merge` below appends to whatever note sits at the slug), so the
  // old note is taken for an idea that keys like one it holds, not only
  // for the same words.
  const slug = resolveTitleSlug(body, (candidate) => {
    const path = ensureInsideVault(join(vault, CAPTURED_NOTES_DIR_REL, `${candidate}.md`), vault);
    if (!existsSync(path)) return null;
    const stored = parseFrontmatter(path)[1];
    const blocks = stored.split(/\n{2,}/u);
    return bodyContainsBlock(stored.trim(), body.trim()) ? [...blocks, body] : blocks;
  });
  const relPath = `${CAPTURED_NOTES_DIR_REL}/${slug}.md`;
  const abs = ensureInsideVault(join(vault, relPath), vault);
  const refusal = capturedPlaceRefusal(vault, relPath) ?? capturedViewRefusal(vault, relPath, opts);
  if (refusal !== null) return new UnroutableCapture(refusal);
  const merge = existsSync(abs);
  return {
    classification: "idea",
    action: "note",
    reason: merge ? "atomic idea (merge into existing note)" : "atomic idea (create note)",
    execute: () => {
      try {
        writeIdeaNote(vault, abs, body, opts, merge);
      } catch (err) {
        if (!(err instanceof FrontmatterEditError)) throw err;
        throw new Error(`${relPath} was left as it is: ${err.message}`, { cause: err });
      }
      return relPath;
    },
  };
}

function writeIdeaNote(
  vault: string,
  abs: string,
  body: string,
  opts: DrainOptions,
  merge: boolean,
): void {
  // The declared-vocabulary gate lives in `planIdea`, the classifier, so the
  // dry-run plan and the apply see the same refusal (t_151a564c); by execute
  // time the route is known declared, and nothing here writes before it.
  const stamp = isoSecond(opts.now);
  // `ensureInsideVault` hands back a native path, so the parent comes from
  // `dirname`: a hand-rolled split on "/" found no separator in a Windows
  // path and created the NOTE ITSELF as a directory, after which every
  // idea route failed on the rename into it.
  mkdirSync(dirname(abs), { recursive: true });
  if (!merge) {
    const meta: FrontmatterMap = {
      kind: CAPTURED_IDEA_KIND,
      created_at: stamp,
      updated_at: stamp,
      tags: ["brain/captured-idea"],
    };
    // Another drain may have made the note since the plan: its idea stays,
    // and this one is added to it below.
    const text = formatFrontmatter(meta, body);
    try {
      withNoteLock(abs, () =>
        atomicWriteFileSync(abs, text, { expectBefore: null, mode: IDEA_NOTE_MODE }),
      );
      return;
    } catch (err) {
      if (!isFileDrift(err)) throw err;
    }
  }
  const raw = readPageForEdit(abs);
  const [, existing] = parseFrontmatterText(raw);
  const existingTrimmed = existing.trim();
  const incoming = body.trim();
  // Idempotent merge: if this exact block is already present, do not append
  // it again. This makes a re-run safe when a prior route succeeded but its
  // archive failed and left the capture staged (finding: split route/archive
  // handling), so the idea note is never duplicated.
  if (bodyContainsBlock(existingTrimmed, incoming)) return;
  const mergedBody = `${existingTrimmed}\n\n${incoming}`;
  const next = editFrontmatterText(raw, { updated_at: stamp }, mergedBody);
  writeEditedPage(abs, raw, next, withNoteLock);
}

/**
 * True when `block` is already present in `body` as a run of whole paragraph
 * blocks. A multiline idea is several blocks, so it is matched block by
 * block: comparing it as one block never matched and a retry appended it
 * again.
 */
function bodyContainsBlock(body: string, block: string): boolean {
  const have = paragraphBlocks(body);
  const want = paragraphBlocks(block);
  if (want.length === 0) return false;
  for (let start = 0; start + want.length <= have.length; start += 1) {
    if (want.every((b, i) => have[start + i] === b)) return true;
  }
  return false;
}

function paragraphBlocks(text: string): string[] {
  return text
    .split(/\n{2,}/u)
    .map((b) => b.trim())
    .filter((b) => b !== "");
}

/**
 * Refuse a drain whose entry did not hand over its operations, naming each
 * one missing, before any capture is classified or routed. Checked here
 * rather than at the point of use: the stager runs after the idea page is
 * written, the neutralize mode is read inside a source route, and a missing
 * register would otherwise read as an unknown cadence.
 */
function requireDrainOperations(opts: DrainOptions): void {
  const obligations = opts?.obligations;
  const missing: string[] = [];
  if (typeof opts?.stageIdeaHub !== "function") missing.push("stageIdeaHub");
  if (
    typeof obligations?.parseCadence !== "function" ||
    typeof obligations.existingSlug !== "function" ||
    typeof obligations.open !== "function" ||
    typeof obligations.isRefusal !== "function"
  ) {
    missing.push("obligations");
  }
  if (typeof opts?.admitIngest !== "function") missing.push("admitIngest");
  if (typeof opts?.readMarkdownNeutralizeMode !== "function") {
    missing.push("readMarkdownNeutralizeMode");
  }
  if (missing.length > 0) {
    throw new TypeError(`drainInbox requires ${missing.join(", ")} from the entry`);
  }
}

/** Classify and (in apply mode) route every staged capture. */
export function drainInbox(
  vault: string,
  snapshotGate: DestructiveSnapshotGate,
  opts: DrainOptions,
): DrainReport {
  requireDrainOperations(opts);
  requireIntakeReview(opts.policy, "drainInbox");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertVaultIdentityForWrite(vault);
  const items: DrainItem[] = [];
  let routed = 0;
  let unroutable = 0;
  let archiveFailed = 0;
  let skippedCorrupt = 0;
  // One admission evaluation per drain, not per capture: the census is a
  // full vault walk, and the answer cannot change between captures of
  // the same run. A null decision with no config refusal means no wall
  // stands this pass (no configured cap); a storage block the wall cannot
  // see through refuses the ingest route by name, like brain_ingest_source.
  const admission = opts.admitIngest(vault, opts.configPath, {
    now: opts.now,
  });

  for (const note of listStagedCaptures(vault)) {
    const plan = classify(vault, note, opts, admission, snapshotGate);
    if (plan instanceof UnroutableCapture) {
      unroutable += 1;
      items.push({
        id: note.id,
        capturePath: note.path,
        classification: "unroutable",
        action: "skip",
        reason: plan.reason,
        target: null,
        routed: false,
      });
      continue;
    }

    if (!opts.apply) {
      items.push({
        id: note.id,
        capturePath: note.path,
        classification: plan.classification,
        action: plan.action,
        reason: plan.reason,
        target: null,
        routed: false,
      });
      continue;
    }

    // The route and the archive are handled apart: a route that succeeds but
    // whose archive then fails is NOT unroutable - the route already ran and
    // the capture is still staged. Folding it into `unroutable` would both
    // misreport it and invite a blind retry of an already-executed route.
    let target: string;
    try {
      target = plan.execute();
    } catch (err) {
      unroutable += 1;
      const reason = opts.obligations.isRefusal(err)
        ? err.message
        : `routing failed: ${err instanceof Error ? err.message : String(err)}`;
      items.push({
        id: note.id,
        capturePath: note.path,
        classification: "unroutable",
        action: "skip",
        reason,
        target: null,
        routed: false,
      });
      continue;
    }

    // Hub hook (t_23bd347d): the moment the idea became a corpus page, stage
    // its hub outcome - a candidate or a named refusal - for the repair lane.
    // Only the idea route lands a page; the other routes stage nothing.
    if (plan.classification === "idea") {
      skippedCorrupt += opts.stageIdeaHub(vault, target);
    }

    try {
      archiveCapture(vault, note.id, snapshotGate);
    } catch (err) {
      archiveFailed += 1;
      items.push({
        id: note.id,
        capturePath: note.path,
        classification: "archive-failed",
        action: plan.action,
        reason: `route succeeded but archive failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
        target,
        routed: false,
      });
      continue;
    }

    routed += 1;
    items.push({
      id: note.id,
      capturePath: note.path,
      classification: plan.classification,
      action: plan.action,
      reason: plan.reason,
      target,
      routed: true,
    });
  }

  return {
    mode: opts.apply ? "apply" : "dry-run",
    items,
    routed,
    unroutable,
    archiveFailed,
    skippedCorrupt,
  };
}
