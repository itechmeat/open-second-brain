/**
 * Write-session artifact validation and target policy
 * (Agent Write Contract Suite, t_bc36a8a2).
 *
 * Fail-closed by construction: every check returns machine-readable
 * `{code, path, message}` errors, and the engine commits ONLY a clean
 * artifact. The correction prompt is derived from the error list so
 * the calling agent receives exactly what to fix - the session keeps
 * the target and schema, the agent resubmits the full artifact.
 *
 * Target policy is an allow-list, not a deny-list: under `Brain/` a
 * session writes only the lanes that hold agent-authored pages
 * ({@link WRITE_SESSION_LANES_REL}). Everything else there - config,
 * standing rules, the active context, preferences, logs, session and
 * payload stores - is owned by the Brain's own writers. The lane test
 * reads the path the way the filesystem does (case-folded, trailing
 * dots dropped), so `Brain/Preferences/` or `Brain/log./` is not a way
 * around it.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize, posix, sep } from "node:path";

import { ORIGIN_CHANNEL_FIELD } from "../../../origin-channel.ts";
import { parseFrontmatterText } from "../../../vault.ts";
import {
  BRAIN_DECISIONS_REL,
  BRAIN_PAGE_LANES_REL,
  isInBrainLane,
  isUnderBrainRoot,
} from "../../path-constants.ts";
import { BRAIN_ROOT_REL } from "../../../fs/index.ts";
import {
  isKnownSchemaToken,
  type BrainSchemaVocabulary,
  ARTIFACT_MAX_BYTES,
} from "../../../paths/index.ts";
import {
  brainRelOf,
  heldInStore,
  laneTargetRefusal,
  leftFileAt,
  leftFileWithheld,
} from "../../../store/lane-entry-store.ts";
import { readLaneText } from "../../../store/lane-pages.ts";
import { lanePlaceOf } from "../../../store/lane-paths.ts";
import { LaneEntryWithheldError, textAtReach } from "../../../store/lane-reach-guard.ts";
import type { ExistingTargetInfo, WriteSessionError } from "./types.ts";

export { ARTIFACT_MAX_BYTES } from "../../../paths/index.ts";

/**
 * The `Brain/` lanes a write session may commit into:
 *
 * - the page lanes ({@link BRAIN_PAGE_LANES_REL}: sources, reports,
 *   distillations) every caller-named writer may reach;
 * - `Brain/decisions/panels/`, where a decision-panel session commits
 *   its synthesis note by default;
 * - `Brain/notes/`, the free-form agent note lane the artifact kind is
 *   documented and tested against (handoffs, ADR drafts). No Brain
 *   writer owns it and nothing reads it as machinery.
 */
export const WRITE_SESSION_LANES_REL: ReadonlyArray<string> = Object.freeze([
  ...BRAIN_PAGE_LANES_REL,
  posix.join(BRAIN_DECISIONS_REL, "panels"),
  posix.join(BRAIN_ROOT_REL, "notes"),
]);

/**
 * The refusal for a `Brain/`-relative landing path outside
 * {@link WRITE_SESSION_LANES_REL}, or `null` when a session may write
 * there. Shared by the open-time check and the commit-time re-check of
 * where the bytes actually land.
 */
export function writeSessionLaneRefusal(relPath: string): WriteSessionError | null {
  if (!isUnderBrainRoot(relPath)) {
    return err("target-outside-brain", "target", `${relPath} is not under ${BRAIN_ROOT_REL}/`);
  }
  if (isInBrainLane(relPath, WRITE_SESSION_LANES_REL)) return null;
  return err(
    "target-reserved",
    "target",
    `${relPath} is Brain machinery; a write session commits only under ` +
      WRITE_SESSION_LANES_REL.map((lane) => `${lane}/`).join(", "),
  );
}

function err(code: string, path: string, message: string): WriteSessionError {
  return Object.freeze({ code, path, message });
}

/**
 * C0 controls except \t (0x09), \n (0x0A), \r (0x0D). A char-code walk
 * instead of a regex keeps the no-control-regex lint baseline intact.
 */
function hasForbiddenControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return true;
  }
  return false;
}

/**
 * Validate a vault-relative commit target. Returns `[]` when the path
 * is acceptable; every violation is a coded error.
 */
export function validateTargetPath(targetPath: string): ReadonlyArray<WriteSessionError> {
  const errors: WriteSessionError[] = [];
  if (typeof targetPath !== "string" || !targetPath.startsWith("Brain/")) {
    return Object.freeze([
      err("target-outside-brain", "target", "target must be a vault-relative path under Brain/"),
    ]);
  }
  if (targetPath.includes("..") || targetPath.includes("\\") || targetPath.includes("\x00")) {
    return Object.freeze([
      err("target-traversal", "target", "target must not contain '..', backslashes, or NUL"),
    ]);
  }
  // normalize() collapses any remaining oddities; a path that changes
  // under normalization is suspicious enough to reject outright.
  if (normalize(targetPath).split(sep).join("/") !== targetPath) {
    return Object.freeze([
      err("target-traversal", "target", "target must be a normalized relative path"),
    ]);
  }
  const laneRefusal = writeSessionLaneRefusal(targetPath);
  if (laneRefusal !== null) errors.push(laneRefusal);
  if (errors.length === 0 && !targetPath.endsWith(".md")) {
    errors.push(err("target-extension", "target", "target must be a .md note"));
  }
  return Object.freeze(errors);
}

export interface ValidateArtifactOptions {
  /** Schema-pack page type the artifact must declare, if any. */
  readonly schemaType?: string | null;
  /** Resolved vocabulary; required when `schemaType` is set. */
  readonly vocabulary?: BrainSchemaVocabulary;
}

/**
 * Frontmatter keys the AUTHOR of a document put there — every key except
 * the server-derived stamps no caller supplies and no caller can remove.
 */
function authoredFrontmatterKeyCount(meta: Readonly<Record<string, unknown>>): number {
  return Object.keys(meta).filter((key) => key !== ORIGIN_CHANNEL_FIELD).length;
}

/**
 * Validate a submitted artifact body. Order matters: cheap structural
 * checks first so the error list reads top-down like a fix list.
 */
export function validateArtifact(
  artifact: string,
  options: ValidateArtifactOptions,
): ReadonlyArray<WriteSessionError> {
  const errors: WriteSessionError[] = [];
  if (typeof artifact !== "string" || artifact.trim() === "") {
    return Object.freeze([err("artifact-empty", "body", "artifact is empty")]);
  }
  if (Buffer.byteLength(artifact, "utf8") > ARTIFACT_MAX_BYTES) {
    errors.push(err("artifact-too-large", "body", `artifact exceeds ${ARTIFACT_MAX_BYTES} bytes`));
  }
  if (hasForbiddenControlChar(artifact)) {
    errors.push(err("artifact-control-chars", "body", "artifact carries raw control characters"));
  }

  if (!artifact.startsWith("---\n")) {
    errors.push(err("frontmatter-missing", "frontmatter", "artifact has no frontmatter block"));
    return Object.freeze(errors);
  }
  let meta: Readonly<Record<string, unknown>>;
  try {
    [meta] = parseFrontmatterText(artifact);
  } catch (exc) {
    errors.push(err("frontmatter-malformed", "frontmatter", (exc as Error).message));
    return Object.freeze(errors);
  }
  // "No keys" means no AUTHORED keys. The origin channel is stamped by
  // `createNote` on every note it writes (Unit C), so counting it here
  // would make this violation unreachable from the surface that produces
  // most of the documents it judges - a check that cannot fire is worse
  // than no check, because the receipt still says the lint ran.
  if (authoredFrontmatterKeyCount(meta) === 0) {
    errors.push(err("frontmatter-missing", "frontmatter", "frontmatter block has no keys"));
    return Object.freeze(errors);
  }

  const schemaType = options.schemaType?.trim();
  if (schemaType) {
    const vocab = options.vocabulary;
    if (vocab === undefined || !isKnownSchemaToken(vocab, "page_types", schemaType)) {
      errors.push(
        err(
          "schema-type-unknown",
          "type",
          `schema type '${schemaType}' is not declared in page_types`,
        ),
      );
    } else {
      const declared = typeof meta["type"] === "string" ? meta["type"].trim().toLowerCase() : "";
      if (declared !== schemaType.toLowerCase()) {
        errors.push(
          err("schema-type-mismatch", "type", `frontmatter must declare type: ${schemaType}`),
        );
      }
    }
  }
  if (
    meta["tags"] !== undefined &&
    (!Array.isArray(meta["tags"]) || !meta["tags"].every((t) => typeof t === "string"))
  ) {
    errors.push(err("tags-malformed", "tags", "tags must be an array of strings"));
  }
  return Object.freeze(errors);
}

/**
 * Compact correction prompt for the `needs-correction` envelope. One
 * line per error; the closing instruction asks for the FULL artifact
 * so a partial patch never half-lands.
 */
export function buildCorrectionPrompt(errors: ReadonlyArray<WriteSessionError>): string {
  const lines = errors.map((e) => `- [${e.code}] ${e.path}: ${e.message}`);
  return [
    "The previous submission failed validation. Fix every issue below and resubmit the full corrected artifact:",
    ...lines,
  ].join("\n");
}

/**
 * The refusal of a target whose pages live in the store on this machine
 * and whose path no entry of the store can have (`laneTargetRefusal`: a
 * lane folder in another letter case, a name with a line break, a sync
 * tool's conflict copy), or `null`. A page written there would be a file that no
 * list and no search reads. A machine whose pages are files refuses none.
 */
export function storeTargetRefusal(vault: string, targetPath: string): WriteSessionError | null {
  const absolute = join(vault, targetPath);
  if (!heldInStore(vault, absolute)) return null;
  const refusal = laneTargetRefusal(brainRelOf(vault, absolute));
  if (refusal === null) return null;
  return err(
    "target-unnamed",
    "target",
    `${JSON.stringify(targetPath)} is no page of the brain store: ${refusal}; nothing was written`,
  );
}

/** What stands at a write-session target; {@link sessionTargetAt} decides it. */
export interface SessionTarget {
  /**
   * - `free`: nothing. A file left there is history the store decides
   *   without (design R3 of `lane-reach-residuals`).
   * - `entry`: the store entry, as the caller's reach shows it.
   * - `file`: the file, on a machine whose pages are files.
   * - `waiting`: a file the store has not taken in, the only copy of its
   *   page. A commit goes into it, so the import brings the page along.
   * - `unknown`: a file, and either it or a part of the store that could
   *   tell which of the others it is cannot be read. Nothing may be committed.
   */
  readonly kind: "free" | "entry" | "file" | "waiting" | "unknown";
  /**
   * Whether a page is there: a `create` is refused, a `merge` takes its text
   * in. A waiting file older than the removal of its page is none.
   */
  readonly occupied: boolean;
  /** When the page of a waiting file was removed from the store, in milliseconds. */
  readonly removedAt: number | null;
  /** The text there, a waiting file's also when it holds no page; `null` when free or unknown. */
  readonly read: () => string | null;
  /** Whether the page would stay removed after the import of a file with this text (`WaitingFile`). */
  readonly staysRemoved?: (text: string) => boolean;
}

const FREE_TARGET: SessionTarget = Object.freeze({
  kind: "free",
  occupied: false,
  removedAt: null,
  read: () => null,
});

/** The one answer to what a session would create, merge onto or replace at `absolute`. */
export function sessionTargetAt(vault: string, absolute: string): SessionTarget {
  if (!heldInStore(vault, absolute) || lanePlaceOf(brainRelOf(vault, absolute)) === null) {
    return existsSync(absolute)
      ? {
          kind: "file",
          occupied: true,
          removedAt: null,
          read: () => readFileSync(absolute, "utf8"),
        }
      : FREE_TARGET;
  }
  const text = readLaneText(vault, absolute);
  if (text !== null) return { kind: "entry", occupied: true, removedAt: null, read: () => text };
  const left = leftFileAt(vault, absolute);
  if (left === null || left.state === "history") return FREE_TARGET;
  if (left.state === "unknown") return { ...FREE_TARGET, kind: "unknown" };
  const { text: waiting, isPage, removedAt, staysRemoved } = left;
  return { kind: "waiting", occupied: isPage, removedAt, read: () => waiting, staysRemoved };
}

/**
 * Below local reach, refuse with the fixed answer a target where a file the
 * caller may not see waits for the import, before anything is said of it.
 */
export function assertWaitingFileAtReach(
  vault: string,
  absolute: string,
  { kind }: Pick<SessionTarget, "kind"> = sessionTargetAt(vault, absolute),
): void {
  if ((kind === "waiting" || kind === "unknown") && leftFileWithheld(absolute)) {
    throw new LaneEntryWithheldError();
  }
}

/**
 * Collision metadata for an occupied target. Returns null when the
 * path is free; the engine attaches the result to envelopes so the
 * caller can decide on overwrite/merge intent with evidence in hand.
 * A target the store holds is described from its store entry at the
 * caller's reach ({@link sessionTargetAt}). Below local reach the text is
 * described without its private regions.
 */
export function inspectExistingTarget(
  vault: string,
  targetPath: string,
): ExistingTargetInfo | null {
  const absolute = join(vault, targetPath);
  let content: string;
  try {
    const target = sessionTargetAt(vault, absolute);
    if (!target.occupied) return null;
    if (target.kind !== "entry" && !statSync(absolute).isFile()) return null;
    content = target.read() ?? "";
  } catch {
    return null;
  }
  content = textAtReach(content);
  const heading = /^#{1,6}\s+(.+)$/m.exec(content);
  return Object.freeze({
    bytes: Buffer.byteLength(content, "utf8"),
    content_hash: createHash("sha256").update(content, "utf8").digest("hex"),
    first_heading: heading?.[1]?.trim() ?? null,
  });
}
