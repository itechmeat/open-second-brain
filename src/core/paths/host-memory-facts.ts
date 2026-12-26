/**
 * Host-memory promotion facts (cut-remaining-cycles group 2): the plan
 * vocabulary and planner, the render path, the evidence-preserving
 * merge and the promotions-manifest record shapes. Each body is pure -
 * no filesystem, clock or store read - and both readers (the audit
 * promote kernel and the sessions import lane) may import the kernel
 * paths module, so the facts live here; `import-claude-memory.ts`,
 * `host-memory-write.ts` and `host-memory-promotions.ts` import them
 * downward.
 */

import type { PlatformPath } from "node:path";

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

// The read side of the marker-fenced managed block (`install/managed-block.ts` holds the editor).

export interface BlockOpts {
  readonly beginMarker?: string;
  readonly endMarker?: string;
}

export interface ResolvedOpts {
  readonly begin: string;
  readonly end: string;
}

export function resolveBlockMarkers(opts: BlockOpts): ResolvedOpts {
  return {
    begin: opts.beginMarker ?? DEFAULT_BEGIN_MARKER,
    end: opts.endMarker ?? DEFAULT_END_MARKER,
  };
}

export interface LineMatches {
  readonly beginIdxs: number[];
  readonly endIdxs: number[];
}

export function findBlockMarkers(lines: ReadonlyArray<string>, opts: ResolvedOpts): LineMatches {
  const beginIdxs: number[] = [];
  const endIdxs: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === opts.begin) beginIdxs.push(i);
    if (lines[i] === opts.end) endIdxs.push(i);
  }
  return { beginIdxs, endIdxs };
}

export function splitBlockLines(text: string): string[] {
  if (text.length === 0) return [];
  // Normalise CRLF to LF for processing; we'll restore on join.
  const normalised = text.replace(/\r\n/g, "\n");
  const lines = normalised.split("\n");
  // If the source had a trailing newline, the final split entry is an empty
  // string. Drop it; we restore the trailing newline on output.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function hasManagedBlock(current: string, opts: BlockOpts = {}): boolean {
  const resolved = resolveBlockMarkers(opts);
  const lines = splitBlockLines(current);
  const { beginIdxs, endIdxs } = findBlockMarkers(lines, resolved);
  return beginIdxs.length === 1 && endIdxs.length === 1 && endIdxs[0]! > beginIdxs[0]!;
}

export function extractManagedBlock(current: string, opts: BlockOpts = {}): string | null {
  const resolved = resolveBlockMarkers(opts);
  const lines = splitBlockLines(current);
  const { beginIdxs, endIdxs } = findBlockMarkers(lines, resolved);
  if (beginIdxs.length !== 1 || endIdxs.length !== 1) return null;
  const begin = beginIdxs[0]!;
  const end = endIdxs[0]!;
  if (end <= begin) return null;
  return lines.slice(begin + 1, end).join("\n");
}

// The agent instruction files of a workspace and the block body the installer writes.

/**
 * The workspace agent-instruction files the write-back audit reads, in priority
 * order, AGENTS.md first. Deliberately the same fixed, short, explicit
 * list posture as the vault instruction-file ceiling: discovery is by
 * existence over THIS list, not by glob - a pattern-discovered file is a
 * second convention, and the contract must not drift per host.
 */
export const AGENT_INSTRUCTION_FILES: ReadonlyArray<string> = Object.freeze([
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
]);

/**
 * Host family to the ordered agent-instruction files the host reads at a
 * workspace root, first existing entry wins per host. This is
 * the PRECEDENCE table - which file an operative host actually reads - and
 * is deliberately a different shape from {@link AGENT_INSTRUCTION_FILES},
 * which is the existence-loop list the write-back audit walks. The
 * installer shares this definition, so each value is an ordered list even
 * where the repository names only one file per host.
 *
 * Evidence, entry by entry:
 *
 *   - `claude-code` reads `CLAUDE.md` - REPO-CITED,
 *     `docs/cross-project-pointer.md:15`. This is the file to write; every
 *     file that is only read is in {@link CLAUDE_CODE_MEMORY_FILES}.
 *   - `codex`, `cursor`, `aider` read `AGENTS.md` - REPO-CITED,
 *     `docs/cross-project-pointer.md:16-17` ("Codex, Cursor, Aider, and
 *     other tools that follow the `agents.md` convention").
 *   - `opencode` reads `AGENTS.md` - REPO-CITED,
 *     `docs/brainstorm/opencode-native-integration/variants.md` ("opencode
 *     reads AGENTS.md natively").
 *   - `gemini-cli` reads `GEMINI.md` - NAME-IMPLIED ONLY. No repo document
 *     states it (the cross-project pointer predates the Gemini entry), and
 *     upstream `context.fileName` can rename the surface. Recorded as the
 *     open question the instruction-file-ceiling and removed-tool-sweep
 *     docblocks carry; the finding vocabulary stays honest because a
 *     shadow is claimed only from files this tree actually audited.
 *
 * There is no claude-code INSTALL target (the adapters write MCP configs
 * only), so "which host is operative here" cannot be derived from an
 * install manifest - detection keys on which candidate files co-exist plus
 * this table, never on manifests.
 */
export const HOST_INSTRUCTION_PRECEDENCE = Object.freeze({
  "claude-code": Object.freeze(["CLAUDE.md"]),
  codex: Object.freeze(["AGENTS.md"]),
  cursor: Object.freeze(["AGENTS.md"]),
  opencode: Object.freeze(["AGENTS.md"]),
  aider: Object.freeze(["AGENTS.md"]),
  "gemini-cli": Object.freeze(["GEMINI.md"]),
} as const);

/** Closed union over {@link HOST_INSTRUCTION_PRECEDENCE} keys. */
export type HostInstructionName = keyof typeof HOST_INSTRUCTION_PRECEDENCE;

// What Claude Code documents about its instruction files:
// https://code.claude.com/docs/en/memory

/**
 * The files of one folder that make Claude Code read them instead of
 * `AGENTS.md`, in the folder it works in and in every folder above it. They
 * are only read here: what the installer writes stands in
 * {@link HOST_INSTRUCTION_PRECEDENCE}.
 */
export const CLAUDE_CODE_MEMORY_FILES: ReadonlyArray<string> = Object.freeze([
  "CLAUDE.md",
  ".claude/CLAUDE.md",
  "CLAUDE.local.md",
]);

/** The largest instruction file Claude Code loads, in bytes. */
export const CLAUDE_CODE_MEMORY_MAX_BYTES = 4 * 1024 * 1024;

/** How many files deep Claude Code follows an import. */
export const CLAUDE_CODE_IMPORT_MAX_HOPS = 4;

/** The first version of Claude Code that reads `AGENTS.md`. */
export const CLAUDE_CODE_AGENTS_MIN_VERSION = "2.1.277";

/** The entries of `pluginConfigs` that hold "Project instructions"; the second is the older name. */
export const CLAUDE_CODE_INSTRUCTION_PLUGINS: ReadonlyArray<string> = Object.freeze([
  "cc-plugin-agents-md@builtin",
  "agents-md@builtin",
]);

/** The values of the setting "Project instructions" of Claude Code. */
export const CLAUDE_CODE_INSTRUCTION_FILES = Object.freeze({
  /** The default: `AGENTS.md` only where no file of {@link CLAUDE_CODE_MEMORY_FILES} exists. */
  either: "claude-md-or-agents-md",
  both: "claude-md-and-agents-md",
  claudeOnly: "claude-md",
  managedOnly: "managed-only",
} as const);

/** Closed union over {@link CLAUDE_CODE_INSTRUCTION_FILES}. */
export type ClaudeCodeInstructionFiles =
  (typeof CLAUDE_CODE_INSTRUCTION_FILES)[keyof typeof CLAUDE_CODE_INSTRUCTION_FILES];

/** An `@` at the start of a word and the path after it, in which a backslash keeps a space. */
const CLAUDE_CODE_IMPORT_RE = /(?<!\S)@((?:[^\s\\]|\\ )+)/g;

/** Where the imports of a file lead: its folder, the home folder and the path rules of the system. */
export interface ClaudeCodeImportBase {
  readonly folder: string;
  readonly home: string;
  readonly paths: Pick<PlatformPath, "join" | "resolve">;
}

/**
 * The absolute paths the import lines of `prose` lead to, in order and once
 * each. `prose` is the text of a file without its code. A path that Claude
 * Code does not load names no file: one with a backslash between its folders,
 * the home of another user, and a network path, which is not even looked at.
 */
export function claudeCodeImportPaths(
  prose: string,
  base: ClaudeCodeImportBase,
): ReadonlyArray<string> {
  const found = new Set<string>();
  for (const match of prose.matchAll(CLAUDE_CODE_IMPORT_RE)) {
    const next = prose[match.index + match[0].length];
    if (next !== undefined && /\S/.test(next)) continue;
    const written = match[1]!.replaceAll("\\ ", " ");
    if (written.startsWith("//")) continue;
    if (written.startsWith("~/")) found.add(base.paths.join(base.home, written.slice(2)));
    else if (!written.startsWith("~")) found.add(base.paths.resolve(base.folder, written));
  }
  return [...found];
}

/**
 * The canonical managed-block body the installer writes between the
 * settled markers, and the body every audited file is graded against in
 * practice: a block installed by `src/core/install/
 * instruction-block.ts` carries exactly this text, so a drifted block is
 * one that diverged from it.
 *
 * Content, by contract: the same-turn atomic-fact write
 * gate - the `marker_writeback` guardrail token verbatim, the same-turn
 * rule, the atomic-fact rule - merged with the cross-project-pointer
 * usage content (read the active preferences at session start, `brain_feedback`,
 * `brain_apply_evidence`, the dream owner rule). One body, one block:
 * the editor holds exactly one pair per spelling, so the docs' pointer
 * block and the write gate must be the same block or they fight.
 *
 * Static by design. It names tools and commands, never a path (design
 * D12), so the body is byte-identical in every vault and a vault move or
 * a store-only switch never drifts an installed block. It quotes no vault memory
 * content, ever: it is instructions, not memory.
 */
export const CANONICAL_WRITEBACK_BLOCK_BODY: string = [
  "## Open Second Brain",
  "",
  "This project shares an Obsidian-compatible vault with an active",
  "observing-memory layer. At session start, read the current preferences",
  "with `brain_context` (MCP) or `o2b brain export --format llms-txt` (CLI).",
  "",
  "Record taste signals via `brain_feedback` (MCP) or `o2b brain feedback`",
  "(CLI). After producing a durable artifact, call `brain_apply_evidence`",
  "with `result: applied | violated | outdated` for any preference whose",
  "`scope` matches.",
  "",
  "When a dream owner is bound, live dream runs only on the owner's device:",
  "ask `o2b dream owner` (MCP `brain_dream_owner`) before a live",
  "`o2b brain dream`. Unbound and legacy brains retain live passes from",
  "any device. A dry run is always fine.",
  "",
  "Memory write gate: apply the marker_writeback guardrail. Record memory",
  "as atomic facts in the same turn each fact is learned, never batched.",
].join("\n");
