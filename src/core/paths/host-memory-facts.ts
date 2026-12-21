/**
 * Host-memory promotion facts (cut-remaining-cycles group 2): the plan
 * vocabulary and planner, the render path, the evidence-preserving
 * merge and the promotions-manifest record shapes. Each body is pure -
 * no filesystem, clock or store read - and both readers (the audit
 * promote kernel and the sessions import lane) may import the kernel
 * paths module, so the facts live here; `claude-memory-plan.ts`,
 * `claude-memory-render.ts`, `import-claude-memory.ts`,
 * `host-memory-write.ts` and `host-memory-promotions.ts` import them
 * downward and keep their exports.
 */

import { requireObsidianTagValue } from "../text/index.ts";
import { matchFrontmatterBlock } from "./frontmatter-block.ts";

export type PlanAction = "CREATE" | "UPDATE" | "RECREATE" | "SKIP_UNCHANGED" | "CONFLICT";

export interface PlanActionInput {
  readonly basename: string;
  readonly prefId: string;
  readonly sha256: string;
  readonly inManifest: { sha256: string } | null;
  readonly prefExists: boolean;
}

export interface PlannedFile {
  readonly basename: string;
  readonly prefId: string;
  readonly action: PlanAction;
}

export function planAction(input: PlanActionInput): PlannedFile {
  const { basename, prefId, sha256, inManifest, prefExists } = input;
  if (inManifest === null) {
    return { basename, prefId, action: prefExists ? "CONFLICT" : "CREATE" };
  }
  if (inManifest.sha256 === sha256) {
    return { basename, prefId, action: prefExists ? "SKIP_UNCHANGED" : "RECREATE" };
  }
  return { basename, prefId, action: prefExists ? "UPDATE" : "CREATE" };
}

export const HOST_MEMORY_WRITE_KIND = "host_memory_write" as const;

export interface RenderMemoryInput {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly memoryPath: string;
  readonly importedAt: string; // ISO Z
  /**
   * The trial deadline the imported rule lands under (ISO Z). The
   * orchestrator derives it from the vault's
   * `dream.unconfirmed_window_days`, so the renderer stays a pure
   * function of its input.
   */
  readonly unconfirmedUntil: string;
  readonly bodySha256: string;
  /** Owner token for the rendered page; omitted renders no `owner:`. */
  readonly owner?: string | undefined;
  /**
   * First line of the rendered Origin section. Defaults to the Claude
   * Code MEMORY label, byte-identical to the pre-field output; a caller
   * that renders from a different substrate (the continuity ledger's
   * host-memory promotion) passes its own so the page never claims a
   * source it did not come from.
   */
  readonly originLabel?: string;
  /**
   * The name the page's IDENTITY derives from (the `id:` frontmatter and
   * the `topic` tag, both slugified). Defaults to `name`, byte-identical
   * to the import, where the display name and the identity are the same
   * string. A caller whose target filename is keyed by something other
   * than the display name - the continuity ledger's host-memory
   * promotion, whose pages are named after the record id so the target
   * never moves - passes its stable identity here and keeps its display
   * text in `name`; a mismatched `id:` and basename would otherwise send
   * every id-keyed lookup (evidence appends, confirmation) to a page
   * that does not exist.
   */
  readonly identityName?: string;
}

/**
 * Slugify a Claude Memory `name` field for use as a Brain preference id.
 * Single source of truth: both the orchestrator and the renderer must
 * produce byte-identical slugs from the same input. Steps:
 *   - underscores → dashes
 *   - non-alphanumeric → dash
 *   - lowercase
 *   - collapse runs of dashes → single dash
 *   - trim leading/trailing dashes
 *
 * The collapse step keeps human-typable ids like `pref-no-em-dashes`
 * instead of `pref-no---em-dashes` when the source name contains
 * punctuation or whitespace.
 */
export function slugifyMemoryName(name: string): string {
  return name
    .replace(/_/g, "-")
    .replace(/[^a-z0-9-]/gi, "-")
    .toLowerCase()
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

const SCOPE_RE = /^scope:\s*([a-z][a-z0-9-]*)\s*$/m;

function extractScope(body: string): string {
  const m = body.match(SCOPE_RE);
  return m?.[1] ?? "writing";
}

function isoDay(iso: string): string {
  return iso.slice(0, 10);
}

export function renderPreferenceFromMemory(input: RenderMemoryInput): string {
  const slug = slugifyMemoryName(input.identityName ?? input.name);
  if (!slug) {
    // Punctuation-only / whitespace-only names produce an empty slug,
    // which would yield the bare `pref-` id and a blank `topic:` field.
    // Fail fast so the caller (orchestrator → CLI) surfaces a clear error
    // rather than writing an ambiguous preference file.
    throw new Error(
      `claude-memory: cannot derive a slug from name ${JSON.stringify(input.name)}; rename the memory entry to include at least one alphanumeric character`,
    );
  }
  // The derived topic/scope are validated against the one shared tag rule
  // (t_11ee559f). Both are slugified by construction, so this is a pin -
  // except a purely numeric name, whose slug still fails the rule and
  // refuses here with the field named rather than landing an unparseable
  // frontmatter tag. The import loop treats that refusal as a per-entry
  // disposition - a named skip row, import continues - so one legacy
  // MEMORY file cannot abort the whole run.
  const prefId = `pref-${slug}`;
  const topic = requireObsidianTagValue(slug, "topic");
  const scope = requireObsidianTagValue(extractScope(input.body), "scope");
  // The import lands UNDER TRIAL, not confirmed. MEMORY.md is
  // session-derived - agent-writable from conversation content - so a
  // poisoned entry must not become a live rule on landing; it gets the
  // same trial window every first-party write observes, and the dream
  // pass reviews it like any other candidate. Provenance is carried by
  // the `_imported_*` fields below; the old `_force_confirmed_via`
  // marker is gone because its claim would now be false.
  const fm = [
    "---",
    "kind: brain-preference",
    `id: ${prefId}`,
    `created_at: "${input.importedAt}"`,
    `unconfirmed_until: "${input.unconfirmedUntil}"`,
    `tags: [brain, brain/preference, brain/topic/${topic}, brain/scope/${scope}]`,
    `topic: ${topic}`,
    "_status: unconfirmed",
    `principle: ${JSON.stringify(input.description)}`,
    "_evidenced_by: []",
    "_applied_count: 0",
    "_violated_count: 0",
    "_last_evidence_at: null",
    "_confidence: low",
    "pinned: false",
    `scope: ${scope}`,
    // Ownership, on the same terms every other preference writer uses.
    // Absent when the gate is off, so a vault that never opted in keeps
    // byte-identical imports.
    ...(input.owner === undefined ? [] : [`owner: ${input.owner}`]),
    `_imported_from: ${JSON.stringify(input.memoryPath)}`,
    `_imported_sha256: ${input.bodySha256}`,
    `_imported_at: "${input.importedAt}"`,
    "---",
    "",
    input.body.trim(),
    "",
    "## Origin",
    "",
    input.originLabel ?? "Imported from Claude Code MEMORY:",
    `\`${input.memoryPath}\``,
    `on ${isoDay(input.importedAt)}.`,
    "",
  ].join("\n");
  return fm;
}

/**
 * Merge accumulated evidence fields from an existing preference file into a
 * freshly-rendered preference body. Preserves the 8 fields that track
 * evidence history so a re-import does not lose accumulated learning signals.
 *
 * Fields preserved: _applied_count, _violated_count, _evidenced_by,
 * _last_evidence_at, _confirmed_at, unconfirmed_until, pinned, scope.
 *
 * Exported rather than copied because the continuity host-memory promotion
 * renders through the same preference shape and must preserve the same
 * evidence fields on UPDATE; a second copy of this decision is how the
 * two UPDATE paths drift.
 */
export function mergePreservingEvidence(existingBody: string, freshBody: string): string {
  const PRESERVED = [
    "_applied_count",
    "_violated_count",
    "_evidenced_by",
    "_last_evidence_at",
    "_confirmed_at",
    "unconfirmed_until",
    "pinned",
    "scope",
  ] as const;

  // Extract key: value lines from the existing frontmatter block. The
  // block boundary is the shared parser's (`matchFrontmatterBlock`), so
  // the empty fence pair `formatFrontmatter({})` writes reads back as an
  // empty block here exactly as it does to the parser - a private regex
  // would lift `scope` and friends out of a body that merely sits under
  // such a pair and overwrite the fresh version's own values with them.
  const fmMatch = matchFrontmatterBlock(existingBody);
  if (!fmMatch) return freshBody;
  const existingFm = fmMatch.block;

  let result = freshBody;
  for (const key of PRESERVED) {
    // Match `key: <anything up to end-of-line>` (also handles array notation).
    // Arrays in YAML inline form: `_evidenced_by: ['[[a.md]]', '[[b.md]]']`
    const existingMatch = existingFm.match(new RegExp(`^${key}:(.*)$`, "m"));
    if (!existingMatch) continue;
    const existingLine = `${key}:${existingMatch[1]!}`;
    // Replace the corresponding line in the fresh body.
    result = result.replace(new RegExp(`^${key}:.*$`, "m"), existingLine);
  }
  return result;
}

export interface HostMemoryPromotionEntry {
  readonly pref_id: string;
  readonly sha256: string;
  readonly promoted_at: string;
}

export interface HostMemoryPromotionsManifest {
  readonly version: 1;
  readonly promotions: Readonly<Record<string, HostMemoryPromotionEntry>>;
}

/**
 * What a load observed about the sidecar. `corrupt` is true when the file
 * exists but could not be read as the manifest shape - truncated mid-run,
 * hand-edited to a non-object, an array where the map belongs. The load
 * still hands back the empty shape (the promotion planner needs SOMETHING
 * to plan against), but the flag rides along so a dry run can say the
 * plan was computed blind and an apply can refuse rather than save the
 * empty set over a file that was mostly recoverable.
 */
export interface LoadedPromotionsManifest extends HostMemoryPromotionsManifest {
  readonly corrupt: boolean;
}

// Rules block markers: the managed-block marker spellings and block ids.

export const DEFAULT_BEGIN_MARKER = "# >>> open-second-brain managed >>>";
export const DEFAULT_END_MARKER = "# <<< open-second-brain managed <<<";

/** The managed blocks this writer installs into agent rules files. */
export const RULES_BLOCK_ID = Object.freeze({
  /** The ambient write-back gate block, the write-back contract's subject. */
  usage: "usage",
  /** The operator-approved lessons block (t_1e952e43). */
  lessons: "lessons",
} as const);

/** Closed union over {@link RULES_BLOCK_ID}. */
export type RulesBlockId = (typeof RULES_BLOCK_ID)[keyof typeof RULES_BLOCK_ID];

/**
 * Each block id's marker spelling. The `usage` entry IS the settled
 * default managed-block pair - the write-back contract audits those exact
 * lines, so they are re-exported rather than re-spelled. The `lessons`
 * entry is a distinct HTML-comment pair so both blocks can live in one
 * file: the editor holds one pair per spelling, and spellings never share
 * a marker line.
 */
export const RULES_BLOCK_MARKERS: Readonly<
  Record<RulesBlockId, { readonly begin: string; readonly end: string }>
> = Object.freeze({
  usage: Object.freeze({ begin: DEFAULT_BEGIN_MARKER, end: DEFAULT_END_MARKER }),
  lessons: Object.freeze({
    begin: "<!-- >>> open-second-brain lessons >>> -->",
    end: "<!-- >>> open-second-brain lessons <<< -->",
  }),
});
