/**
 * The product's short name, and the spellings released versions wrote.
 *
 * The short name is O2B (the CLI is `o2b`); releases up to 2.5.2 spelled
 * it OSB. Every spelling the code writes and documents is the O2B one but
 * the payload reference, which this release still writes in the released
 * scheme ({@link PAYLOAD_SCHEME_WRITTEN}). The tables below keep, beside
 * each current spelling, the one a released version wrote, and this is the
 * only source file that spells them: `tests/core/short-name.test.ts`
 * refuses the old short name anywhere else in the shipped source but that
 * one written scheme, with the few files that are copied out of the
 * package and cannot import this one named there.
 *
 * Nothing here rewrites a user's files, and `o2b update` has no step for
 * the rename: no family needs one. Each is kept working the smallest way:
 *
 * - an environment variable a user set in a shell or a host config: the
 *   current name wins, the released one is read when the current one is
 *   unset ({@link envValue});
 * - a marker or a reference inside a note, a record or a pack a released
 *   version wrote or a user typed (the inline marker and its fence, the
 *   consumed fence, the payload reference, a knowledge pack's kind, a
 *   resource URI another program kept): the one parser of each accepts
 *   both spellings, and the writer writes the current one when it writes
 *   anyway (a captured marker is rewritten to the current sigil);
 * - the job names of the printed cron and systemd recipes: the operator
 *   installs those, so a recipe names the released job it replaces and
 *   says to remove that one first, and the two never run side by side;
 * - the Hermes cron jobs of the discipline report, which no current
 *   release writes: their released id prefixes are what `o2b doctor` and
 *   `o2b uninstall` look for.
 *
 * Spellings no reader looks up by their exact text are simply written the
 * new way: the pending-lane frontmatter stamp, the Codex permission
 * profile inside the managed fence (replaced whole on the next apply),
 * the per-session hook-state keys (short-lived, written again by the next
 * hook run), the provenance names of neutralized markers, the token
 * material prefix (a token authenticates by the hash of its whole
 * material) and the explorer page's saved layout.
 */

/** One family: the spelling the code writes now and the one releases wrote. */
export interface ShortNameSpelling {
  readonly current: string;
  /** The released spelling, kept for migration only. */
  readonly released: string;
}

/**
 * The spellings parsers accept in both forms. Every `released` value is
 * what a version up to 2.5.2 wrote, kept for migration only: it is read so
 * what that version left behind keeps working, and nothing writes it but
 * the payload reference ({@link PAYLOAD_SCHEME_WRITTEN}).
 */
export const SHORT_NAME_SPELLINGS = Object.freeze({
  /** The inline note marker: `@o2b feedback ...`. */
  markerSigil: { current: "@o2b", released: "@osb" },
  /** The info string of a fenced marker block. */
  markerFence: { current: "o2b", released: "osb" },
  /** The info string a captured fenced block is flipped to. */
  checkedFence: { current: "o2b-checked", released: "osb-checked" },
  /**
   * A payload reference in a recalled turn. Both are read; this release
   * still writes the released one ({@link PAYLOAD_SCHEME_WRITTEN}).
   */
  payloadScheme: { current: "o2b-payload://", released: "osb-payload://" },
  /** The MCP resource scheme: `o2b://lessons`. */
  resourceScheme: { current: "o2b://", released: "osb://" },
  /**
   * The `kind` of a knowledge pack's manifest. The pack digest keeps
   * hashing the released kind, so a pack's stamp does not change with the
   * rename (`portability/knowledge-pack.ts`).
   */
  knowledgePackKind: { current: "o2b-knowledge-pack", released: "osb-knowledge-pack" },
  /** The frontmatter key a rejected pending entry is stamped with; nothing reads it back. */
  pendingLaneKey: { current: "o2b_pending_lane", released: "osb_pending_lane" },
} as const satisfies Record<string, ShortNameSpelling>);

/**
 * The scheme a payload reference is still written with: the released one.
 * A machine on an older release that shares the vault collects a stored
 * payload whose only referrer it cannot read, so a reference written in
 * the new scheme would lose the payload there. Both schemes are read here
 * and in every reader; the switch to writing the current scheme waits for
 * a later release, once no release in use collects by the old one alone.
 */
export const PAYLOAD_SCHEME_WRITTEN: string = SHORT_NAME_SPELLINGS.payloadScheme.released;

/** A family of {@link SHORT_NAME_SPELLINGS}. */
export type ShortNameFamily = keyof typeof SHORT_NAME_SPELLINGS;

/**
 * Environment variables by their current name, each with the name a
 * released version read, kept for migration only.
 */
export const SHORT_NAME_ENV = Object.freeze({
  O2B_PLUGIN_ROOT: "OSB_PLUGIN_ROOT",
  O2B_INGEST_NO_CHECKPOINT: "OSB_INGEST_NO_CHECKPOINT",
  O2B_OPENCODE_SPOOL_DIR: "OSB_OPENCODE_SPOOL_DIR",
  O2B_HOOK_BIN: "OSB_HOOK_BIN",
  O2B_HERMES_JOBS: "OSB_HERMES_JOBS",
} as const);

/** An environment variable the product reads under its current name. */
export type ShortNameEnv = keyof typeof SHORT_NAME_ENV;

/**
 * Job names of the printed recipes by their current name, each with the
 * name a released recipe gave it, kept for migration only.
 */
export const SHORT_NAME_JOBS = Object.freeze({
  "o2b-maintenance": "osb-maintenance",
  "o2b-reindex": "osb-reindex",
  "o2b-codegraph-resync": "osb-codegraph-resync",
} as const);

/** A recipe job name the product prints. */
export type ShortNameJob = keyof typeof SHORT_NAME_JOBS;

/**
 * Id prefixes of the Hermes cron jobs the discipline report installed in
 * released versions, kept for migration only: no current release writes
 * them, and `o2b doctor` and `o2b uninstall` look for them.
 */
export const RELEASED_HERMES_JOB_PREFIXES: ReadonlyArray<string> = Object.freeze([
  "osb-discipline-report-",
  "osb-weekly-brain-digest-",
]);

/** Both spellings of one family, the current first. */
export function spellingsOf(family: ShortNameFamily): readonly [string, string] {
  const spelling: ShortNameSpelling = SHORT_NAME_SPELLINGS[family];
  return [spelling.current, spelling.released];
}

/**
 * The value of an environment variable: the current name when it holds a
 * non-empty value, otherwise the released name's non-empty value.
 */
export function envValue(
  env: Readonly<Record<string, string | undefined>>,
  name: ShortNameEnv,
): string | undefined {
  for (const key of [name, SHORT_NAME_ENV[name]]) {
    const value = env[key];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

/**
 * The job a released recipe installed under the name `current` now has,
 * `o2b-maintenance-1a2b3c4d` giving `osb-maintenance-1a2b3c4d`; `null` for
 * a name no released recipe used.
 */
export function releasedJobName(current: string): string | null {
  for (const [job, released] of Object.entries(SHORT_NAME_JOBS)) {
    if (current === job || current.startsWith(`${job}-`)) {
      return released + current.slice(job.length);
    }
  }
  return null;
}
