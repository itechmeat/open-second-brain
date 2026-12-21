/**
 * Materialise a note for an unresolved wikilink target (B3).
 *
 * Three places already KNOW a link target does not exist, and every one
 * of them stops at knowing. `link-graph/repair-lane.ts:236-239` decides
 * `skip-missing-target`. `deep-synthesis.ts:706` emits the advice "write
 * the missing note or fix the dangling link". `doctor/link-checks.ts`
 * emits `broken-backlinks` with a structured `target` and its `sources`.
 * Nothing materialises anything, so each of the three is a report an
 * operator has to act on by hand - in a project whose whole argument is
 * that a mechanism which must be invoked by hand will be missed.
 *
 * Nothing here is new machinery either. The bytes come from
 * {@link renderStub}, which the graph importer has used since it shipped.
 * The write is `createNote`, so the nine-step path envelope and the
 * `if_exists` disposition apply unchanged. The proof that a target is
 * really missing is `note-title-resolver.ts`, which is fail-closed and
 * lists candidates rather than guessing.
 *
 * ## The stub contains nothing invented
 *
 * Its title is the target the link spelled. Its body is a list of the
 * documents that referenced it, as wikilinks, which is the one fact the
 * index actually holds about a target that does not exist. There is no
 * prose, in any language, pretending to be the user's - a scaffolded note
 * that opened with a sentence nobody wrote would be worse than the
 * dangling link it replaced.
 *
 * The dangling-target scan that feeds this materialiser, and why it refuses
 * instead of returning nothing, live in `core/search/dangling-targets.ts`.
 */

import { statSync } from "node:fs";
import { join, posix } from "node:path";

import { ensureInsideVault, vaultRelative } from "../../path-safety.ts";
import { renderStub } from "./stub-render.ts";
import {
  NOTE_WRITE_POLICY_MEMBERS,
  createNote,
  requirePolicyOperations,
  type CreateNoteIfExists,
  type CreateNoteInput,
  type CreateNoteOutcome,
} from "./create-note.ts";
import {
  NoteTitleResolutionError,
  resolveNoteTarget as resolveNoteTitle,
} from "./note-title-resolver.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";

// ----- Materialising one target ---------------------------------------------

/** Machine-readable reason a {@link scaffoldStub} call was refused. */
export type ScaffoldStubErrorCode =
  /** The target was empty after unwrapping its brackets. */
  | "empty_target"
  /** The target already resolves to a note, so nothing is missing. */
  | "target_resolves"
  /** The target names more than one existing note. */
  | "target_ambiguous"
  /** A declared source is not an existing Markdown file inside the vault. */
  | "unknown_source";

export class ScaffoldStubError extends Error {
  readonly code: ScaffoldStubErrorCode;
  /** Vault-relative candidate paths, populated only for `target_ambiguous`. */
  readonly candidates: ReadonlyArray<string>;
  constructor(
    code: ScaffoldStubErrorCode,
    message: string,
    candidates: ReadonlyArray<string> = [],
  ) {
    super(message);
    this.name = "ScaffoldStubError";
    this.code = code;
    this.candidates = Object.freeze([...candidates]);
  }
}

export interface ScaffoldStubInput {
  /**
   * The policy operations the module reads from its caller: those of the
   * note creation and those of the title resolution.
   */
  readonly policy: CreateNoteInput["policy"] & Parameters<typeof resolveNoteTitle>[4];
  /** Platform directories of the host, forwarded to the note creation. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  /** The unresolved wikilink target, e.g. `Projects/Foo` or `Foo`. */
  readonly target: string;
  /**
   * Explicit destination. Absent derives `<target>.md`, which is the
   * path the link itself named - so a pathed target lands where the link
   * pointed and a bare basename lands at the vault root, predictably,
   * rather than at a location this module guessed from the sources.
   */
  readonly path?: string;
  /** Documents that referenced the target; they become the stub's body links. */
  readonly sources?: ReadonlyArray<string>;
  /** Occupied-target policy, forwarded to `createNote`. Absent means refuse. */
  readonly ifExists?: CreateNoteIfExists;
  /** False (the default) resolves and plans, writing nothing. */
  readonly apply?: boolean;
  /**
   * Config file that names the writing agent, forwarded to `createNote`
   * for the note-write record (who-wrote-what, Task A). A stub is a note
   * like any other and is attributed like one.
   */
  readonly configPath: string;
  /**
   * The vault-relative paths the caller may read at its reach. A source
   * it may not read is refused exactly as a missing one, and a refusal
   * about an occupied target names no note it may not read. Absent,
   * every note may be read.
   */
  readonly readable?: (rel: string) => boolean;
}

export interface ScaffoldStubResult {
  /** The target as the caller spelled it, minus decoration. */
  readonly target: string;
  /** Vault-relative path the stub would occupy, or does. */
  readonly path: string;
  /** False when this was a plan-only run. */
  readonly applied: boolean;
  /** What `createNote` did; `null` on a plan-only run. */
  readonly outcome: CreateNoteOutcome | null;
  /** The source documents whose wikilinks the stub's body carries, sorted. */
  readonly sources: ReadonlyArray<string>;
}

/** The `.md` suffix, matched case-insensitively by the path envelope. */
const MARKDOWN_SUFFIX = ".md";

/** `Projects/Foo.md` -> `Projects/Foo`; anything else unchanged. */
function withoutSuffix(path: string): string {
  return path.toLowerCase().endsWith(MARKDOWN_SUFFIX)
    ? path.slice(0, -MARKDOWN_SUFFIX.length)
    : path;
}

/** `Projects/Foo` -> `Foo`. */
function basenameOf(target: string): string {
  return target.split(posix.sep).at(-1) ?? target;
}

/**
 * Prove the target is really missing.
 *
 * Success from the title resolver is a REFUSAL here, and that inversion
 * is the whole check: it means a note already answers this link, so there
 * is nothing dangling and creating a second one would introduce the
 * ambiguity the resolver refuses. `ambiguous` is refused for the same
 * reason, one step further along - the link is not broken, it is
 * over-answered, and a third note makes it worse. Only `not_found` /
 * `path_not_found` is a target worth materialising.
 */
function assertMissing(
  vault: string,
  target: string,
  readable: ((rel: string) => boolean) | undefined,
  platformDirsEnv: PlatformDirsEnv,
  configPath: string,
  policy: Parameters<typeof resolveNoteTitle>[4],
): void {
  const shown = (rel: string): boolean => readable === undefined || readable(rel);
  let resolved: string | null = null;
  try {
    resolved = resolveNoteTitle(vault, target, platformDirsEnv, configPath, policy);
  } catch (err) {
    if (err instanceof NoteTitleResolutionError) {
      if (err.code === "ambiguous") {
        // Only the candidates the caller may read are named; with none, the
        // sentence ends without an empty list.
        const candidates = err.candidates.filter(shown);
        throw new ScaffoldStubError(
          "target_ambiguous",
          `target "${target}" already names more than one note; ` +
            "resolve the ambiguity rather than adding a third" +
            (candidates.length > 0 ? `: ${candidates.join(", ")}` : ""),
          candidates,
        );
      }
      if (err.code === "empty_target") {
        throw new ScaffoldStubError("empty_target", err.message);
      }
      return;
    }
    throw err;
  }
  throw new ScaffoldStubError(
    "target_resolves",
    `target "${target}" already resolves to ${shown(resolved) ? resolved : "a note"}; ` +
      "there is nothing to materialise",
  );
}

/**
 * Refuse a declared source that is not an existing Markdown file inside
 * the vault.
 *
 * The stub's whole claim is that nothing in it is invented: its title is
 * the target the link spelled and its body is the documents that
 * referenced it. `target` and `path` have always gone through the path
 * envelope, and `sources` went through nothing at all - so a caller
 * could hand this function three strings it made up and get a note whose
 * body cited three documents that do not exist, in a surface whose
 * documented selling point is that it cites rather than composes.
 *
 * Existence inside the vault is what can be checked here and it is
 * checked. Whether that document really carries the reference is the
 * INDEX's claim, and `action: "list"` is where a caller gets it from;
 * re-deriving it here would make a write depend on an index the write
 * path deliberately does not consult.
 */
function assertSourcesExist(
  vault: string,
  sources: ReadonlyArray<string>,
  readable: ((rel: string) => boolean) | undefined,
): void {
  for (const source of sources) {
    let abs: string;
    try {
      abs = ensureInsideVault(join(vault, source), vault);
    } catch {
      throw new ScaffoldStubError(
        "unknown_source",
        `source "${source}" is not a path inside the vault`,
      );
    }
    if (
      !source.toLowerCase().endsWith(MARKDOWN_SUFFIX) ||
      !statSync(abs, { throwIfNoEntry: false })?.isFile() ||
      // A note the caller may not read is answered as a missing one.
      (readable !== undefined && !readable(vaultRelative(abs, vault)))
    ) {
      throw new ScaffoldStubError(
        "unknown_source",
        `source "${source}" is not an existing Markdown note; a stub cites documents, it does not invent them`,
      );
    }
  }
}

/** The operations a stub scaffold reads: the note write's and those of the title lookup's walk. */
const SCAFFOLD_POLICY_MEMBERS = Object.freeze([
  ...NOTE_WRITE_POLICY_MEMBERS,
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "loadNotesConfigSafe",
  "matchScope",
  "mayDescend",
  "pathCovers",
] as const satisfies ReadonlyArray<keyof ScaffoldStubInput["policy"]>);

/**
 * Refuse a policy value that lacks an operation {@link scaffoldStub}
 * reads, naming the member and `consumer`. A caller that answers a
 * scaffold refusal with a skip checks this first, so a missing operation
 * never reads as one.
 */
export function requireScaffoldPolicy(policy: unknown, consumer: string): void {
  requirePolicyOperations(policy, SCAFFOLD_POLICY_MEMBERS, consumer);
}

/**
 * Materialise a stub note for one unresolved wikilink target.
 *
 * Dry run by default. Scaffolding is never a side effect of anything: the
 * repair lane's `skip-missing-target` stays its default decision, and
 * this function is reached only when a caller asked for it.
 */
export function scaffoldStub(vault: string, input: ScaffoldStubInput): ScaffoldStubResult {
  // The policy operations of the title lookup and the note write, checked
  // before any read.
  requireScaffoldPolicy(input?.policy, "scaffoldStub");
  const target = withoutSuffix(input.target.trim());
  if (target.length === 0) {
    throw new ScaffoldStubError("empty_target", "scaffold target must not be empty");
  }
  assertMissing(
    vault,
    target,
    input.readable,
    input.platformDirsEnv,
    input.configPath,
    input.policy,
  );

  const path = input.path ?? `${target}${MARKDOWN_SUFFIX}`;
  const sources = Object.freeze([...(input.sources ?? [])].toSorted());
  assertSourcesExist(vault, sources, input.readable);
  // Body links are the SOURCES, spelled the way a wikilink spells a note:
  // the vault-relative path without its extension. Nothing else about a
  // target that does not exist is known, so nothing else is written.
  const [frontmatter, body] = renderStub(
    basenameOf(target),
    sources.map((source) => withoutSuffix(source)),
    {},
  );

  if (input.apply !== true) {
    // The path is still resolved by the caller's next call, not guessed
    // here: a plan that reported a destination the envelope would refuse
    // is the misleading success this release removes. `createNote` is the
    // only thing that decides, so a plan reports the path it WOULD pass
    // and writes nothing.
    return Object.freeze({ target, path, applied: false, outcome: null, sources });
  }

  const created = createNote(vault, {
    policy: input.policy,
    configPath: input.configPath,
    path,
    frontmatter,
    content: body,
    platformDirsEnv: input.platformDirsEnv,
    warn: input.warn,
    ...(input.ifExists !== undefined ? { ifExists: input.ifExists } : {}),
  });
  return Object.freeze({
    target,
    path: created.path,
    applied: true,
    outcome: created.outcome,
    sources,
  });
}
