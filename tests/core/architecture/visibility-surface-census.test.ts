/**
 * Unit H (form B) — every surface that can hand a vault note's path,
 * title, or body back to a caller, measured rather than described
 * (nothing-writes-silently).
 *
 * `paths/visibility.ts`'s `visibility:` frontmatter is caller-liftable
 * scoping, not a boundary, and it is wired into exactly ONE place:
 * `search()`'s pool-filters pipeline. This file is the coverage map that
 * fact needs, in the shape `write-site-census.test.ts` already
 * established for a different gap: a closed category vocabulary, a
 * per-entry written reason, a population pin, and a mechanism that fails
 * on an unclassified newcomer rather than describing the population in
 * prose.
 *
 * The claims pinned here:
 *
 *   1. Every MCP tool file that imports a known note-content-returning
 *      primitive is swept into a population; every REAL registered tool
 *      name (from `buildToolTable("full")`) that a swept file defines
 *      has an entry in `VISIBILITY_SURFACE_REGISTRY`, in both
 *      directions - a newly-swept tool with no entry fails, and a
 *      registry entry for a tool no swept file defines fails too.
 *   2. Every MCP resource `listResources()` / `listResourceTemplates()`
 *      advertises has a registry entry, exactly.
 *   3. Every CLI-verb registry entry names a `<group> <verb>` pair that
 *      actually exists in `command-manifest.ts`.
 *   4. Every registry entry carries exactly one of the two closed
 *      categories and a reason of meaningful length that is not a
 *      placeholder.
 *   5. The population is pinned as an equality, the way
 *      `DIRECT_WRITE_ROWS` pins write-site-census's count - a moved
 *      number is a finding to name, not a re-measurement chore.
 *   6. The census can fail: a synthetic file importing a known
 *      note-content primitive and defining a tool name in the (also
 *      synthetic) real-tool set is reported unclassified.
 *   7. `search()` is the only lane wired to `applyVisibilityScope` -
 *      pinned by grepping `src/core/search/` for the call site.
 *
 * ## The mechanical anchor, and what it cannot catch
 *
 * MCP population: a file under `src/mcp/` is a candidate the moment it
 * imports one of {@link NOTE_CONTENT_PRODUCERS} - an identifier taken
 * from a module suffix already verified, by reading the source, to hand
 * back a page's path, title, or body. That is exactly write-site-census's
 * `VAULT_VOCABULARY_IMPORT_RE` shape, aimed at reads instead of writes.
 * Within a candidate FILE, every tool-registration `name:` is extracted -
 * both the string literals and the `name: SOME_CONSTANT` form, resolved
 * through the constants the file declares and the ones it imports - and
 * kept only when the resulting name ALSO appears in
 * `buildToolTable("full")`'s real, live tool list, which turns a
 * merely-plausible match (a `name:` field on some unrelated object) into a
 * real, currently-registered tool with no hand-picked per-tool filter to
 * go stale.
 *
 * Constant resolution is not decoration. Roughly a dozen MCP tool files
 * register their tools through constants, and `src/mcp/tools.ts` - in
 * population, and swept since this census shipped - registers
 * `second_brain_capabilities` as `name: CAPABILITY_DIAGNOSTIC_TOOL`. A
 * literals-only sweep reported a population of 42 that was 43 and left
 * that tool with no registry row, which is the failure mode the design's
 * risk section names: a census that quietly omits a surface reproduces
 * the defect it documents.
 *
 * The population unit is the FILE, not the individual tool: a file that
 * imports one primitive for one of its tools sweeps in every OTHER real
 * tool name that file also defines (over-inclusion is the safe direction,
 * matching write-site-census's own stated principle), so several entries
 * in the registry below carry a reason of "swept in for file-level
 * completeness; this handler returns no note content" rather than a real
 * disclosure - stated in each such entry rather than left to be guessed.
 *
 * What this cannot see, stated rather than implied: a tool that reads
 * note content through a NEW primitive not yet in the vocabulary (the
 * same blind spot write-site-census states for a new write shape); a
 * tool name built at runtime rather than written down - a template
 * literal, a concatenation, a value read from a table - since constant
 * resolution reads `const NAME = "literal"` declarations only, and a
 * constant re-exported through a third module (the resolver follows one
 * hop, from the registering file to the file it imported the name from);
 * a tool that reaches a listed primitive only through a transitive import
 * two modules away (the population rule reads the MCP file's own
 * imports, not its whole call graph - deep-synthesis.ts is in
 * population via `deepSynthesis`, not because knowledge-tools.ts itself
 * imports `search`).
 *
 * `src/openclaw/` used to be named here as a stated blind spot - scoped
 * away by the charter even though `src/openclaw/index.ts` hosts its own
 * `listVaultPages`-backed page search with no visibility check. It is
 * neither any more: the tree is swept (see {@link MCP_SOURCE_TREE}) and
 * that walk takes a reach. The paragraph is rewritten rather than left
 * standing, because a blind spot that has been closed mis-sizes the
 * remaining work in the opposite direction from a blind spot that has
 * been missed, and this list is the enforceable statement of coverage.
 *
 * The vocabulary itself is the live blind spot, and it has cost real
 * surfaces: `runHygieneScan` and `planSkillPageDrafts` joined it only
 * after a review found `brain_hygiene` and `brain_skill_proposals`
 * disclosing reserved page paths from outside a population that could not
 * see them. A producer reached through a `src/core/` helper is invisible
 * here until someone names the helper.
 *
 * CLI population is NOT mechanically discovered the way the MCP one is:
 * it is hand-enumerated, one row per MCP tool above that has a CLI
 * mirror, and each row is only CROSS-CHECKED for existence against
 * `command-manifest.ts` via `nestedCommand`. A wholly new CLI verb with
 * no MCP counterpart would not be caught by this file at all - a real
 * gap, named so a reader does not assume otherwise.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { escapeRegex } from "../../../src/core/strings.ts";
import { openerForms, openerRefusalMessage, type DoorOpener } from "../../helpers/opener-forms.ts";
import { lexSource, type LexedSource } from "../../helpers/source-lexer.ts";
import { buildToolTable } from "../../../src/mcp/tools.ts";
import { listResources, listResourceTemplates } from "../../../src/mcp/resources.ts";
import { nestedCommand } from "../../../src/cli/command-manifest.ts";
import {
  DIRECT_VAULT_READ_CATEGORY,
  DIRECT_VAULT_READ_REGISTRY,
  VISIBILITY_SURFACE_CATEGORY,
  VISIBILITY_SURFACE_KIND,
  VISIBILITY_SURFACE_REGISTRY,
  type DirectVaultReadEntry,
  type VisibilitySurfaceEntry,
} from "../../../src/core/search/visibility-surface-registry.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const MCP_ROOT = join(REPO_ROOT, "src", "mcp");
const OPENCLAW_ROOT = join(REPO_ROOT, "src", "openclaw");
const CLI_ROOT = join(REPO_ROOT, "src", "cli");
const SRC_ROOT = join(REPO_ROOT, "src");

// ─────────────────────────────────────────────────────────────────────────────
// Tree reading, shared with the intruder fixtures below
// ─────────────────────────────────────────────────────────────────────────────

interface CensusFile {
  readonly path: string;
  readonly text: string;
}

function readTree(root: string): CensusFile[] {
  const files: CensusFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith(".ts")) {
        files.push({
          path: relative(REPO_ROOT, abs).split("\\").join("/"),
          text: readFileSync(abs, "utf8"),
        });
      }
    }
  };
  walk(root);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return files;
}

const LEXED = new Map<string, { readonly text: string; readonly views: LexedSource }>();

function lexedViews(file: CensusFile): LexedSource {
  const cached = LEXED.get(file.path);
  if (cached !== undefined && cached.text === file.text) return cached.views;
  const views = lexSource(file.text);
  LEXED.set(file.path, { text: file.text, views });
  return views;
}

// ─────────────────────────────────────────────────────────────────────────────
// MCP tool population
// ─────────────────────────────────────────────────────────────────────────────

interface ProducerRule {
  /** A substring the import specifier must contain. */
  readonly specifierIncludes: string;
  /** Any one of these named imports, present alongside that specifier, qualifies. */
  readonly identifiers: ReadonlyArray<string>;
}

/**
 * Known note-content-returning primitives, keyed by the module each is
 * imported from. Every entry is source-verified: the reason field on the
 * matching {@link VISIBILITY_SURFACE_REGISTRY} row cites exactly how.
 */
const NOTE_CONTENT_PRODUCERS: ReadonlyArray<ProducerRule> = Object.freeze([
  {
    specifierIncludes: "/vault.ts",
    identifiers: [
      "parseFrontmatter",
      "parseFrontmatterWithNotices",
      "parseFrontmatterText",
      "parseFrontmatterTextWithNotices",
      "listVaultPages",
    ],
  },
  // Two producers that reach page content through a `src/core/` helper
  // rather than through a vault or search primitive directly. They were
  // the census's stated blind spot and cost it two live surfaces: the
  // hygiene scan's freshness detector and the skill-page planner both
  // walk with `MAINTENANCE_LANE_REACH` and both hand paths and titles to
  // an MCP caller, so neither was counted in the denominator the
  // operator-facing honesty line reports.
  { specifierIncludes: "/upkeep/hygiene/scan.ts", identifiers: ["runHygieneScan"] },
  { specifierIncludes: "/skill-page-drafts.ts", identifiers: ["planSkillPageDrafts"] },
  { specifierIncludes: "/search/search.ts", identifiers: ["search"] },
  { specifierIncludes: "/search/search-config.ts", identifiers: ["search", "expandHit"] },
  { specifierIncludes: "/search/cards.ts", identifiers: ["expandHit"] },
  { specifierIncludes: "/search/store.ts", identifiers: ["Store"] },
  { specifierIncludes: "/search/file-recall.ts", identifiers: ["fileContextRecall"] },
  { specifierIncludes: "/delivery/context-pack.ts", identifiers: ["packContext"] },
  { specifierIncludes: "/brain/link-graph/backlinks.ts", identifiers: ["buildBacklinkIndex"] },
  {
    specifierIncludes: "/brain/link-graph/unlinked-mentions.ts",
    identifiers: ["findUnlinkedMentions"],
  },
  // The concept cluster hands back the backlink index's linkers and the
  // unlinked mentions through a `src/core/` helper, so the analytics
  // dispatcher that serves it was outside the population while its
  // timeline, belief-evolution and concept-synthesis views named reserved
  // records.
  {
    specifierIncludes: "/brain/link-graph/concept-cluster.ts",
    identifiers: ["buildConceptCluster"],
  },
  { specifierIncludes: "/brain/portability/sources.ts", identifiers: ["aggregateSources"] },
  {
    specifierIncludes: "/search/query.ts",
    identifiers: ["queryByIds", "queryByPreference", "queryByRuleTopic"],
  },
  { specifierIncludes: "/rules/pref-audit.ts", identifiers: ["readPrefAudit"] },
  {
    specifierIncludes: "/brain/link-graph/bridge-discovery.ts",
    identifiers: [
      "discoverBridges",
      "writeBridgeProposals",
      "readDismissedBridges",
      "dismissBridge",
      "acceptBridge",
    ],
  },
  {
    specifierIncludes: "/brain/link-graph/communities.ts",
    identifiers: ["detectCommunities", "materializeClusterNotes"],
  },
  {
    specifierIncludes: "/brain/deep-synthesis.ts",
    identifiers: ["deepSynthesis", "synthesisCandidates", "synthesisFindingsJson"],
  },
  {
    specifierIncludes: "/brain/idea-discovery.ts",
    identifiers: ["discoverIdeas", "ideaCandidates"],
  },
  { specifierIncludes: "/brain/link-graph/moc-audit.ts", identifiers: ["auditMoc"] },
  // Record diagnostics: the doctor and the schema report name a Brain
  // record by path when it is malformed, so both hand paths to a caller.
  { specifierIncludes: "/brain/doctor/run.ts", identifiers: ["runDoctor"] },
  {
    specifierIncludes: "/claims/schema-admin.ts",
    identifiers: ["buildSchemaLint", "buildSchemaStats", "reviewSchemaOrphans"],
  },
  { specifierIncludes: "/claims/dead-ends.ts", identifiers: ["listDeadEnds", "recordDeadEnd"] },
  // The compiled digests: both render preference records by principle.
  { specifierIncludes: "/delivery/digest.ts", identifiers: ["renderDigest"] },
  {
    specifierIncludes: "/rules/lessons.ts",
    identifiers: ["regenerateLessons", "renderLessonsForReader"],
  },
  {
    specifierIncludes: "/claims/claim-graph.ts",
    identifiers: [
      "currentTruth",
      "rebuildClaimGraph",
      "whatReplaced",
      "whatContests",
      "truthAt",
      "allClaims",
    ],
  },
  // Obligation pages are vault pages the today view already filtered by
  // reach while the tool that lists, shows and completes them did not.
  {
    specifierIncludes: "/commitments/obligations.ts",
    identifiers: ["listObligations", "showObligation"],
  },
  // Pledge pages are the one-off sibling of the obligations family: the
  // tool's list, show and add arms hand page text, titles and due dates
  // to a caller through the same primitives.
  { specifierIncludes: "/commitments/pledges.ts", identifiers: ["listPledges", "showPledge"] },
  // The trigger scan folds semantic health and the retention review into
  // queued triggers that name the records they fired on.
  { specifierIncludes: "/commitments/triggers/scan.ts", identifiers: ["scanTriggers"] },
  // The lifecycle review readers name preferences and signals by id and
  // vault-relative path.
  { specifierIncludes: "/brain/temporal/stale-watch.ts", identifiers: ["findStaleEntries"] },
  { specifierIncludes: "/brain/review-candidates.ts", identifiers: ["buildReviewCandidates"] },
  { specifierIncludes: "/rules/retention.ts", identifiers: ["buildRetentionReview"] },
  // A tension page quotes the two notes it pairs, the lifecycle writes
  // and the expiration writer resolve a page or record by path or id and
  // answer with it, and the curator rows name pages by path.
  {
    specifierIncludes: "/claims/tensions.ts",
    identifiers: ["detectTensionsInVault", "listTensions", "showTension"],
  },
  {
    specifierIncludes: "/rules/lifecycle/tombstone.ts",
    identifiers: ["tombstone", "supersede", "buildChainLookup", "resolveChainTipInVault"],
  },
  { specifierIncludes: "/rules/lifecycle/temporal-replace.ts", identifiers: ["temporalReplace"] },
  { specifierIncludes: "/rules/lifecycle/curator.ts", identifiers: ["curatorSlices"] },
  { specifierIncludes: "/rules/expiration-set.ts", identifiers: ["setExpiration"] },
  {
    specifierIncludes: "/claims/truth/",
    identifiers: [
      "computeTruthStateWithConflicts",
      "aggregateQuantities",
      "detectAgentCollisions",
      // Ledger validity windows (contract item 1): any surface reading
      // the validity axis off claim events is swept in.
      "claimWindow",
      "windowsIntersect",
      "isValidityPoint",
      // Grounded agent-stated claims (task 4): a surface stating claims
      // reads the assertion text its claims anchor in.
      "appendStatedClaims",
    ],
  },
  {
    specifierIncludes: "/commitments/decisions/record.ts",
    identifiers: [
      "showDecision",
      "listDecisions",
      "listRatedDecisions",
      "compareDecisions",
      "findSimilarDecisions",
      "backfillOutcome",
      "updateRating",
    ],
  },
  { specifierIncludes: "/commitments/decisions/recall.ts", identifiers: ["recallRatedDecisions"] },
  {
    specifierIncludes: "/commitments/decisions/receipts.ts",
    identifiers: ["queryDecisionChangeHistory"],
  },
  { specifierIncludes: "/claims/labels.ts", identifiers: ["assignNoteLabel", "removeNoteLabel"] },
  {
    specifierIncludes: "/brain/notes/scaffold-stub.ts",
    identifiers: ["scaffoldStub", "listDanglingTargets"],
  },
  { specifierIncludes: "/claims/design-note.ts", identifiers: ["designNoteGrounding"] },
  { specifierIncludes: "/rules/apply-evidence.ts", identifiers: ["appendApplyEvidence"] },
  {
    specifierIncludes: "/brain/notes/write-advisory.ts",
    identifiers: ["adviseIncomingFeedback", "adviseUnroutableCapture"],
  },
  { specifierIncludes: "/claims/derived-fact.ts", identifiers: ["deriveFact"] },
  // The source tools name the pages made from a source, by path and kind.
  {
    specifierIncludes: "/sources/source-cleanup.ts",
    identifiers: ["deleteBySource", "searchBySourceFile"],
  },
  {
    specifierIncludes: "/delivery/anticipatory-cache.ts",
    identifiers: ["readAnticipatoryContext", "buildReaderAnticipatoryContext"],
  },
  { specifierIncludes: "/brain/diarization.ts", identifiers: ["diarize"] },
  { specifierIncludes: "/brain/recompile.ts", identifiers: ["planRecompile"] },
  // The write-receipt lint names a near-duplicate sibling page by path and
  // counts the siblings it skipped, so every note-write tool that returns
  // through the shared receipt envelope hands paths to its caller.
  { specifierIncludes: "/upkeep/page-lint.ts", identifiers: ["lintWrittenPages"] },
  { specifierIncludes: "/notes-tools.ts", identifiers: ["noteWriteResult"] },
]);

/**
 * Every `import { … } from "…"` statement's named-import list and
 * specifier, read off {@link LexedSource.withoutComments} - the import
 * specifier and the imported NAMES are both strings/identifiers a
 * structural scan must read as written, not the `code` view that blanks
 * literal contents (the same split write-site-census's own import
 * clause uses, and for the same reason).
 */
const IMPORT_RE = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"([^"]+)"/g;

/** A light door: it replaces module-internal paths after the declaration. */
interface CensusDoor extends DoorOpener {
  /** The producer primitives the module of the door defines. */
  readonly identifiers: ReadonlySet<string>;
}

const doorOf = (label: string, opener: string): CensusDoor => {
  const file = new RegExp(`(?:^|\\/)core\\/${label}\\/index\\.ts$`);
  return {
    label,
    opener,
    isDoor: (specifier) => file.test(specifier),
    identifiers: new Set(
      NOTE_CONTENT_PRODUCERS.filter((rule) =>
        rule.specifierIncludes.startsWith(`/${label}/`),
      ).flatMap((rule) => rule.identifiers),
    ),
  };
};

const CLAIMS_DOOR = doorOf("claims", "openClaims");
const RULES_DOOR = doorOf("rules", "openRules");
const NOTES_DOOR = doorOf("brain/notes", "openNotes");
const PORTABILITY_DOOR = doorOf("brain/portability", "openPortability");
const LINK_GRAPH_DOOR = doorOf("brain/link-graph", "openLinkGraph");
const DECISION_MODEL_DOOR = doorOf("decision-model", "openDecisionModel");
const SEARCH_DOOR = doorOf("search", "openSearch");
const BOARD_DOOR = doorOf("board", "openBoard");
const DREAM_DOOR = doorOf("dream", "openDream");
const TOPICS_DOOR = doorOf("topics", "openTopics");
const UPKEEP_DOOR = doorOf("upkeep", "openUpkeep");
const STORE_MIGRATION_DOOR = doorOf("store-migration", "openStoreMigration");
/** The doors whose handles the census follows. */
const CENSUS_DOORS: ReadonlyArray<CensusDoor> = [
  CLAIMS_DOOR,
  RULES_DOOR,
  NOTES_DOOR,
  PORTABILITY_DOOR,
  LINK_GRAPH_DOOR,
  DECISION_MODEL_DOOR,
  SEARCH_DOOR,
  BOARD_DOOR,
  DREAM_DOOR,
  TOPICS_DOOR,
  UPKEEP_DOOR,
  STORE_MIGRATION_DOOR,
];
const DYNAMIC_DESTRUCTURE_RE =
  /(?:const|let|var)\s*\{([^}]*)\}\s*(?::[^=;]+)?=\s*await\s+import\(\s*["']([^"']+)["']\s*\)/g;
const DYNAMIC_NAMESPACE_RE =
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*await\s+import\(\s*["']([^"']+)["']\s*\)/g;

function destructuredNames(raw: string): Set<string> {
  return new Set(
    raw.split(",").map((name) => {
      const clean = name
        .trim()
        .replace(/^type\s+/, "")
        .trim()
        .split(/\s+as\s+/)[0]!
        // An object destructure renames with `name: alias`.
        .split(":")[0]!
        .trim();
      return clean;
    }),
  );
}

/**
 * Whether `text`, the file at `path`, imports or reads any
 * {@link NOTE_CONTENT_PRODUCERS} primitive: by an import, or through the
 * handle of a light door in one of the followed forms of `opener-forms.ts`.
 * A use of an opener the census cannot follow throws, naming the line,
 * rather than reading the file as one that reads no note content.
 *
 * `code` is the view of `text` with string contents blanked: a member is
 * read there, so one named inside a string is no read, while a specifier
 * is read in `text`.
 */
function importsNoteContentPrimitive(path: string, text: string, code: string): boolean {
  const forms = openerForms(text, CENSUS_DOORS);
  const refusals = forms.flatMap((f) => f.refusals);
  if (refusals.length > 0) {
    throw new Error(refusals.map((r) => openerRefusalMessage(path, r)).join("\n"));
  }
  for (const [index, { identifiers }] of CENSUS_DOORS.entries()) {
    const opener = forms[index]!;
    for (const local of opener.memberNamespaces) {
      // A group bound to a name and destructured in a second statement: `const { a } = rules;`.
      const fromGroup = new RegExp(
        `(?:const|let|var)\\s*\\{([^}]*)\\}\\s*(?::[^=;]+)?=\\s*${escapeRegex(local)}(?![\\w$.])`,
        "g",
      );
      for (const destructure of code.matchAll(fromGroup)) {
        const names = destructuredNames(destructure[1]!);
        if ([...names].some((name) => identifiers.has(name))) return true;
      }
    }
    for (const identifier of identifiers) {
      // A group bound to a name: `rules.<identifier>`.
      for (const local of opener.memberNamespaces) {
        const read = new RegExp(`(?<![\\w$])${escapeRegex(local)}\\.${identifier}\\b`);
        if (read.test(code)) return true;
      }
      // A member destructured from a loaded group, or called inline on one.
      if ([...opener.memberAliases.values()].includes(identifier)) return true;
      if (opener.inlineMembers.some((call) => call.member === identifier)) return true;
    }
  }
  for (const match of text.matchAll(IMPORT_RE)) {
    const names = destructuredNames(match[1]!);
    const specifier = match[2]!;
    const door = CENSUS_DOORS.find((d) => d.isDoor(specifier));
    if (door !== undefined) {
      if ([...names].some((name) => door.identifiers.has(name))) return true;
      continue;
    }
    for (const rule of NOTE_CONTENT_PRODUCERS) {
      if (!specifier.includes(rule.specifierIncludes)) continue;
      if (rule.identifiers.some((id) => names.has(id))) return true;
    }
  }
  for (const match of text.matchAll(DYNAMIC_DESTRUCTURE_RE)) {
    const names = destructuredNames(match[1]!);
    const door = CENSUS_DOORS.find((d) => d.isDoor(match[2]!));
    if (door !== undefined && [...names].some((name) => door.identifiers.has(name))) return true;
  }
  for (const match of text.matchAll(DYNAMIC_NAMESPACE_RE)) {
    const door = CENSUS_DOORS.find((d) => d.isDoor(match[2]!));
    if (door === undefined) continue;
    // A member read on a door bound to a name; the door read whole or destructured is refused above.
    const alias = escapeRegex(match[1]!);
    for (const identifier of door.identifiers) {
      if (new RegExp(`(?<![\\w$])${alias}\\.${identifier}\\b`).test(code)) return true;
    }
  }
  return false;
}

/** Every `name: "…"` tool-registration string literal a file's text contains. */
const TOOL_NAME_LITERAL_RE = /\bname:\s*"([a-z][a-z0-9_]*)"/g;

/**
 * Every `name: SOME_CONSTANT` registration. A tool name does not have to
 * be written at the registration site: `src/mcp/tools.ts` registers
 * `second_brain_capabilities` as `name: CAPABILITY_DIAGNOSTIC_TOOL`, and
 * a dozen other MCP files register theirs through constants too. Reading
 * literals only left those invisible INSIDE an already-swept file, which
 * is the one blind spot a reader of this census would not expect.
 */
const TOOL_NAME_CONST_RE = /\bname:\s*([A-Z][A-Z0-9_]*)\b/g;

/** A `const NAME = "value"` declaration, exported or not. */
const STRING_CONST_RE =
  /\b(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*(?::[^=;]+)?=\s*"([a-z][a-z0-9_]*)"/g;

/** Named imports and the specifier they came from, for constant resolution. */
const NAMED_IMPORT_RE = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"([^"]+)"/g;

function toolNameLiteralsIn(text: string): string[] {
  return [...text.matchAll(TOOL_NAME_LITERAL_RE)].map((m) => m[1]!);
}

/** `const NAME = "value"` pairs a file declares, by constant name. */
function stringConstantsIn(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of text.matchAll(STRING_CONST_RE)) found.set(match[1]!, match[2]!);
  return found;
}

/**
 * Resolve a relative import specifier against the importing file's path,
 * to the same repo-relative spelling {@link readTree} produces. Only
 * `./` and `../` specifiers resolve; a bare package specifier has no
 * file in the tree and returns `null`.
 */
function resolveSpecifier(fromPath: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const segments = fromPath.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "." || part === "") continue;
    if (part === "..") segments.pop();
    else segments.push(part);
  }
  return segments.join("/");
}

/** Which file each named import in `file` was imported from. */
function importSources(file: CensusFile, text: string): Map<string, string> {
  const sources = new Map<string, string>();
  for (const match of text.matchAll(NAMED_IMPORT_RE)) {
    const resolved = resolveSpecifier(file.path, match[2]!);
    if (resolved === null) continue;
    for (const raw of match[1]!.split(",")) {
      const local = raw
        .trim()
        .split(/\s+as\s+/)[0]!
        .trim();
      if (local.length > 0) sources.set(local, resolved);
    }
  }
  return sources;
}

/**
 * The MCP tool population: real, currently-registered tool names defined
 * in a file that imports a note-content primitive - whether the name is
 * written at the registration site or reached through a constant the
 * file declares or imports. `realToolNames` is passed in rather than read
 * globally so the fixtures below can exercise the same function with a
 * synthetic registry.
 *
 * A constant resolves through the file's own declarations first, then
 * through the file it was imported from. It resolves to NOTHING when
 * neither answers - an unresolved identifier contributes no name rather
 * than a guessed one - and the real-tool filter is the backstop either
 * way.
 */
function discoverMcpToolPopulation(
  files: ReadonlyArray<CensusFile>,
  realToolNames: ReadonlySet<string>,
): ReadonlySet<string> {
  const constantsByFile = new Map<string, Map<string, string>>();
  for (const file of files) {
    constantsByFile.set(file.path, stringConstantsIn(lexedViews(file).withoutComments));
  }
  // A file qualifies when it imports a note-content primitive itself, or
  // when it imports ANY identifier from a file that does. The second
  // reading exists because the registration site and the handlers it
  // registers are different files since the 700-line split (task 3.19):
  // the registry holds the `name:` literals while the handler module it
  // imports holds the primitive, so the file-level rule needs the one
  // step across that import to keep finding the same surfaces. One step,
  // not a transitive closure: the aggregator that spreads every registry
  // (brain-tools.ts, tools.ts) must not qualify through it.
  const direct = new Set<string>();
  for (const file of files) {
    const { withoutComments, code } = lexedViews(file);
    if (importsNoteContentPrimitive(file.path, withoutComments, code)) direct.add(file.path);
  }
  const found = new Set<string>();
  for (const file of files) {
    const text = lexedViews(file).withoutComments;
    const qualifies =
      direct.has(file.path) ||
      [...importSources(file, text).values()].some((source) => direct.has(source));
    if (!qualifies) continue;
    for (const literal of toolNameLiteralsIn(text)) {
      if (realToolNames.has(literal)) found.add(literal);
    }
    const own = constantsByFile.get(file.path)!;
    const imported = importSources(file, text);
    for (const match of text.matchAll(TOOL_NAME_CONST_RE)) {
      const identifier = match[1]!;
      const source = imported.get(identifier);
      const value =
        own.get(identifier) ??
        (source === undefined ? undefined : constantsByFile.get(source)?.get(identifier));
      if (value !== undefined && realToolNames.has(value)) found.add(value);
    }
  }
  return found;
}

/**
 * The tool-surface tree. `src/openclaw/` joined `src/mcp/` here when the
 * boundary reached it: the previous census named the OpenClaw page walker
 * as an un-swept surface and left it out, which meant the one place the
 * charter had already identified as a gap was the one place the sweep
 * could not have found it. It registers its tools on the OpenClaw plugin
 * api rather than in `buildToolTable`, but the names it registers are the
 * same names the MCP surface publishes, so the real-tool filter admits
 * them and the registry rows they land on are shared.
 */
const MCP_SOURCE_TREE = [...readTree(MCP_ROOT), ...readTree(OPENCLAW_ROOT)];
const REAL_TOOL_NAMES: ReadonlySet<string> = new Set(buildToolTable("full").map((t) => t.name));

/**
 * `brain_attestations` joins the population BY HAND, and this is its
 * stated reason: the sweep's population unit is the note-content import,
 * and its file will never make one - the tool reads attestation records
 * under `.open-second-brain/attestations/` and re-measures the Brain log,
 * handing back ids, timestamps, device ids, shard names, hashes and
 * verdicts, never a page path, title or body. Naming a false producer to
 * sweep it in would corrupt the vocabulary this census's docblock
 * defines, so the row enters here instead, where the exception is one
 * findable sentence rather than a lie about what the sweep found. The
 * registry row it legitimates classifies the tool as excluded, which is
 * the classification its absence of page content deserves.
 */
const MCP_TOOL_POPULATION: ReadonlySet<string> = new Set([
  ...discoverMcpToolPopulation(MCP_SOURCE_TREE, REAL_TOOL_NAMES),
  "brain_attestations",
]);

const REGISTRY_BY_KIND = (
  kind: (typeof VISIBILITY_SURFACE_KIND)[keyof typeof VISIBILITY_SURFACE_KIND],
) => VISIBILITY_SURFACE_REGISTRY.filter((e) => e.kind === kind);

// ─────────────────────────────────────────────────────────────────────────────
// Reason quality, matching write-site-census's bar
// ─────────────────────────────────────────────────────────────────────────────

const MIN_REASON_LENGTH = 80;
const LAZY_REASON_RE = /\bTODO\b|\bfor now\b|\blater\b/i;

function reasonProblems(entries: ReadonlyArray<VisibilitySurfaceEntry>): {
  thin: string[];
  lazy: string[];
} {
  const thin: string[] = [];
  const lazy: string[] = [];
  for (const e of entries) {
    if (e.reason.trim().length < MIN_REASON_LENGTH) thin.push(`${e.surface} (${e.reason.length})`);
    if (LAZY_REASON_RE.test(e.reason)) lazy.push(e.surface);
  }
  return { thin, lazy };
}

// ─────────────────────────────────────────────────────────────────────────────
// Population pins - equalities, the way write-site-census pins its own counts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Measured: MCP tools whose file imports a note-content primitive.
 *
 * 43 before the vocabulary gained `runHygieneScan` and
 * `planSkillPageDrafts`. The five new names are `brain_hygiene` and
 * `brain_skill_proposals`, which the sweep could not see and which were
 * both leaking, plus the three tools that share `procedure-tools.ts` with
 * the second of them and come in on the file-level rule.
 *
 * 49 before the vocabulary gained `runDoctor` and the schema-admin record
 * views. The five new names are `brain_doctor` and `schema_inspect`,
 * which named a malformed reserved record by path (both are covered now
 * that the repair plan is bounded by the caller's reach), plus `brain_health`,
 * `brain_status` and `schema_apply_mutations` on the file-level rule.
 *
 * 54 before the vocabulary gained the two compiled digests. The one new
 * name is `brain_brief`, whose digest view renders preference records.
 *
 * 55 before the vocabulary gained `buildConceptCluster`. The one new name
 * is `brain_analytics`, whose timeline, belief-evolution and
 * concept-synthesis views render log events and backlinks.
 *
 * 56 before the vocabulary gained the obligation readers. The two new
 * names are `brain_obligation`, which listed and showed a withheld
 * obligation page, and `brain_agenda` on the file-level rule.
 *
 * 58 before the vocabulary gained the trigger scan. The two new names
 * are `brain_trigger`, whose scan queued and counted triggers about
 * withheld records, and `brain_intention` on the file-level rule.
 *
 * 60 before the vocabulary gained the lifecycle review readers. The four
 * new names are `brain_stale_scan`, `brain_review_candidates` and
 * `brain_retention`, which named withheld preferences and signals by id
 * and path, and `brain_intent_review` on the file-level rule.
 *
 * 64 before the vocabulary gained the tension, lifecycle and expiration
 * producers. The eight new names are `brain_tension`, which paired and
 * quoted withheld notes, `brain_lifecycle` and `brain_expire`, which
 * wrote to withheld pages and records, and `brain_feedback`,
 * `brain_apply_evidence`, `brain_dream`, `brain_note` and
 * `brain_observed_use` on the file-level rule.
 *
 * 72 before the vocabulary gained the decision, label, scaffold, chain
 * tip, design-note, evidence, advisory, derived-fact, anticipatory,
 * diarization and recompile producers. The four new names are
 * `brain_decision`, which showed and rewrote a withheld decision page,
 * `brain_derive_fact` and `brain_scaffold_stub`, which accepted a
 * withheld premise or source, and `brain_note_lifecycle` on the
 * file-level rule.
 *
 * 76 before the vocabulary gained the write-receipt lint and the shared
 * receipt envelope. The four new names are `brain_create_note`,
 * `brain_update_note`, `brain_append_note` and `brain_write_batch`, whose
 * near-duplicate hint named sibling pages the caller could not read.
 *
 * 80 before the ingest suite's cleanup began reading page frontmatter for
 * the archive-orphan decision (answer trust), which made
 * `ingest-tools.ts` itself a note-content importer and swept in every tool
 * it registers on the file-level rule. The four new names are
 * `brain_ingest_source`, `brain_search_by_source`, `brain_delete_by_source`
 * and `brain_ingest_batch_plan`; each was already asking a read root at its
 * read site, so all four classify as covered.
 *
 * 84 -> 85: brain_write_destinations (actionable-now batch, t_69fec179)
 * joins beside brain_writes, reach-filtered the same way, and classifies
 * as covered.
 *
 * 85 -> 87: the dated-commitments release adds `/brain/pledges.ts` to the
 * producer list (the one-off sibling of the obligations rule) and with it
 * `pledge-tools.ts`'s two registrations: `brain_pledge` and
 * `brain_intake_pledges`. Both ask readableAtContextReach before a pledge
 * page is read or written, so both classify as covered.
 *
 * 87 -> 88: `brain_attestations` (delivery trust) joins by hand, not by
 * the sweep - its file imports no note-content primitive and never will,
 * because the tool reads no note content (see the population's own
 * docblock above). Classified excluded: attestation evidence carries no
 * page content at any reach.
 */
/** 88 -> 89: `brain_skill_rewrite_status` (agent-presence, Lane A) joins as a
 * read-only, excluded-class status surface - it names no note content.
 *
 * 89 -> 90: `brain_changes` takes the operations of its search
 * configuration from the composer file that also binds page readers for
 * other tools, so the file-level sweep now sees it. It answers record ids
 * and counts at local reach only and is classified excluded.
 *
 * 90 -> 91: `brain_design_note` takes the tensions its caller may not see
 * from the tension tools, which walk the notes a tension quotes, so the
 * file-level sweep now sees it. It is classified covered.
 *
 * 92 -> 93: `brain_read_note` returns the text of one page. It is
 * classified covered.
 *
 * 93 -> 94: `brain_note_links`, the notes linked to a note and the chain
 * between two, is classified covered.
 */
const MCP_TOOL_POPULATION_SIZE = 94;
/** Measured: MCP resources + templates. */
const MCP_RESOURCE_POPULATION_SIZE = 9;
/**
 * Measured: hand-enumerated CLI verb mirrors. 20 -> 21: `brain attest`
 * (delivery trust) joins as the CLI mirror of `brain_attestations`; the
 * keygen and sign subverbs are operator-only and read no vault page.
 * 21 -> 23: `search properties` and `search comments`, the two listings of
 * `brain_search_fields`.
 */
const CLI_VERB_POPULATION_SIZE = 23;

describe("visibility surface census", () => {
  test("every category is one of the two closed values", () => {
    const bad = VISIBILITY_SURFACE_REGISTRY.filter(
      (e) =>
        e.category !== VISIBILITY_SURFACE_CATEGORY.covered &&
        e.category !== VISIBILITY_SURFACE_CATEGORY.excluded,
    );
    expect(bad).toEqual([]);
  });

  test("every entry carries a reason of meaningful length, not a placeholder", () => {
    const { thin, lazy } = reasonProblems(VISIBILITY_SURFACE_REGISTRY);
    expect(thin.toSorted().join("\n")).toBe("");
    expect(lazy.toSorted().join("\n")).toBe("");
  });

  test("no surface name is registered twice under the same kind", () => {
    const seen = new Map<string, number>();
    for (const e of VISIBILITY_SURFACE_REGISTRY) {
      const key = `${e.kind}:${e.surface}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    const dupes = [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
    expect(dupes).toEqual([]);
  });

  describe("MCP tools", () => {
    test("every swept tool name has a registry entry, and every registry entry names a swept tool", () => {
      const registered = new Set(
        REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.mcpTool).map((e) => e.surface),
      );
      const unclassified = [...MCP_TOOL_POPULATION].filter((name) => !registered.has(name));
      const stale = [...registered].filter((name) => !MCP_TOOL_POPULATION.has(name));
      expect(unclassified.toSorted()).toEqual([]);
      expect(stale.toSorted()).toEqual([]);
    });

    test("the swept population is measured, as an equality", () => {
      // A moved number is a finding to name in the report, not a
      // re-measurement chore - see write-site-census's own convention.
      expect(MCP_TOOL_POPULATION.size).toBe(MCP_TOOL_POPULATION_SIZE);
    });

    test("the covered MCP tools are exactly the ones a read root reaches", () => {
      // Written out rather than derived: this list IS the measurement, and
      // a tool joining or leaving it is a finding to name in the release
      // rather than a number to re-take. Before this wave it was two.
      const covered = REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.mcpTool)
        .filter((e) => e.category === VISIBILITY_SURFACE_CATEGORY.covered)
        .map((e) => e.surface)
        .toSorted();
      expect(covered).toEqual([
        "brain_agent_diff",
        "brain_agent_query",
        "brain_anticipatory_context",
        "brain_append_note",
        "brain_apply_evidence",
        "brain_backlinks",
        "brain_bridges",
        "brain_claims",
        "brain_clusters",
        "brain_context",
        "brain_context_pack",
        "brain_context_receipts",
        "brain_create_note",
        "brain_dead_ends",
        "brain_decision",
        "brain_deep_synthesis",
        "brain_delete_by_source",
        "brain_derive_fact",
        "brain_design_note",
        "brain_diarize",
        "brain_doctor",
        "brain_dream",
        "brain_eval",
        "brain_event_trace",
        "brain_expire",
        "brain_feedback",
        "brain_file_context",
        "brain_foresight",
        "brain_health",
        "brain_hygiene",
        "brain_idea_discovery",
        "brain_ingest_batch_plan",
        "brain_ingest_source",
        "brain_intake_pledges",
        "brain_intent_review",
        "brain_intention",
        "brain_labels",
        "brain_lifecycle",
        "brain_maintenance",
        "brain_note_lifecycle",
        "brain_note_links",
        "brain_obligation",
        "brain_pledge",
        "brain_pre_compress_pack",
        "brain_procedural_memory",
        "brain_query",
        "brain_read_note",
        "brain_recall_feedback",
        "brain_retention",
        "brain_review_candidates",
        "brain_scaffold_stub",
        "brain_search",
        "brain_search_by_source",
        "brain_search_expand",
        "brain_search_fields",
        "brain_skill_proposals",
        "brain_stale_scan",
        "brain_tension",
        "brain_tiers",
        "brain_trigger",
        "brain_unlinked_mentions",
        "brain_update_note",
        "brain_write_batch",
        "brain_write_destinations",
        "brain_writes",
        "schema_inspect",
        "second_brain_query",
      ]);
    });
  });

  describe("MCP resources", () => {
    test("every advertised resource and template has a registry entry, exactly", () => {
      const advertised = new Set<string>([
        ...listResources().map((r) => r.uri),
        ...listResourceTemplates().map((t) => t.uriTemplate),
      ]);
      const registered = new Set(
        REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.mcpResource).map((e) => e.surface),
      );
      expect([...advertised].toSorted()).toEqual([...registered].toSorted());
      expect(advertised.size).toBe(MCP_RESOURCE_POPULATION_SIZE);
    });

    test("the templated readers and the three digests are covered, the status projection is not", () => {
      // A templated reader is keyed by a caller-supplied id and is
      // therefore root C. The active, lessons and activity digests are
      // renders of preference records, so a reader is handed each without
      // the records withheld from it. The status projection returns
      // counts over the whole Brain layer, which no page's reservation
      // covers.
      const byCategory = (category: string): string[] =>
        REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.mcpResource)
          .filter((e) => e.category === category)
          .map((e) => e.surface)
          .toSorted();
      expect(byCategory(VISIBILITY_SURFACE_CATEGORY.covered)).toEqual([
        "o2b://backlinks/{id}",
        "o2b://digest/latest",
        "o2b://lessons",
        "o2b://log/{date}",
        "o2b://preference/{id}",
        "o2b://preferences/active",
        "o2b://rule-topic/{slug}",
        "o2b://topic/{id}",
      ]);
      expect(byCategory(VISIBILITY_SURFACE_CATEGORY.excluded)).toEqual(["o2b://status"]);
    });
  });

  describe("CLI verbs", () => {
    test("every registered CLI-verb entry names a <group> <verb> pair that exists", () => {
      const missing: string[] = [];
      for (const entry of REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.cliVerb)) {
        const [group, verb] = entry.surface.split(" ");
        if (group === undefined || verb === undefined || nestedCommand(group, verb) === undefined) {
          missing.push(entry.surface);
        }
      }
      expect(missing).toEqual([]);
    });

    test("the hand-enumerated CLI population is measured, as an equality", () => {
      expect(REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.cliVerb).length).toBe(
        CLI_VERB_POPULATION_SIZE,
      );
    });

    test("the covered CLI verbs are exactly the mirrors of the covered tools", () => {
      // Each of these states its reach at the call site rather than
      // inheriting a default. The verdict is admit-all, because the caller
      // is the operator's own shell - which is a decision these verbs make
      // rather than a question they skip.
      const covered = REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.cliVerb)
        .filter((e) => e.category === VISIBILITY_SURFACE_CATEGORY.covered)
        .map((e) => e.surface)
        .toSorted();
      expect(covered).toEqual([
        "brain backlinks",
        "brain clusters",
        "brain deep-synthesis",
        "brain file-context",
        "brain query",
        "search comments",
        "search expand",
        "search properties",
        "search query",
      ]);
    });
  });

  test("the index store's own chunk tables carry exactly one entry", () => {
    const rows = REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.indexStore);
    expect(rows.length).toBe(1);
    expect(rows[0]!.category).toBe(VISIBILITY_SURFACE_CATEGORY.excluded);
  });

  test("applyVisibilityScope has exactly one call site in src/core/search/", () => {
    // The fact the whole registry rests on: search()'s pool-filters
    // pipeline is the ONE place the field is consulted. A second call
    // site would mean a covered lane this file does not know about.
    const hits: string[] = [];
    for (const file of readTree(SRC_ROOT)) {
      if (!file.path.startsWith("src/core/search/")) continue;
      if (/\bapplyVisibilityScope\s*\(/.test(lexedViews(file).code)) hits.push(file.path);
    }
    // The declaration site itself (`export function applyVisibilityScope`)
    // is a definition, not a call, and the lexer's `code` view still
    // matches its parameter list open-paren - so the DEFINING file is
    // expected to appear once alongside its one real caller.
    expect(hits.toSorted()).toEqual([
      "src/core/search/pipeline/pool-filters.ts",
      "src/core/search/result-filters.ts",
    ]);
  });
});

/** A tool file whose handler runs `body`. */
const handleFile = (body: string, prelude = ""): CensusFile => ({
  path: "src/mcp/brain/synthetic-handle.ts",
  text:
    prelude +
    "export async function h(vault: string) {\n" +
    body
      .split("\n")
      .map((line) => `  ${line}\n`)
      .join("") +
    "}\n" +
    'export const T = [{ name: "brain_synthetic_handle", handler: h }];\n',
});

/** The fixture text of a form for one door: its specifier, its opener, its load and two of its groups. */
interface HandleText {
  readonly door: CensusDoor;
  readonly spec: string;
  readonly open: string;
  readonly load: string;
  readonly one: string;
  readonly two: string;
}
const handleTextOf = (door: CensusDoor, one: string, two: string): HandleText => {
  const spec = `"../../core/${door.label}/index.ts"`;
  const load = `await (await import(${spec})).${door.opener}()`;
  return { door, spec, open: door.opener, load, one, two };
};
const RULES_HANDLE = handleTextOf(RULES_DOOR, "signals", "mirror");
const CLAIMS_HANDLE = handleTextOf(CLAIMS_DOOR, "ledger", "tensions");
const NOTES_HANDLE = handleTextOf(NOTES_DOOR, "scaffold", "advisories");
const PORTABILITY_HANDLE = handleTextOf(PORTABILITY_DOOR, "sources", "okf");
const LINK_GRAPH_HANDLE = handleTextOf(LINK_GRAPH_DOOR, "backlinks", "bridges");
const UPKEEP_HANDLE = handleTextOf(UPKEEP_DOOR, "pageLint", "hygieneScan");
const HANDLES: ReadonlyArray<HandleText> = [
  RULES_HANDLE,
  CLAIMS_HANDLE,
  NOTES_HANDLE,
  PORTABILITY_HANDLE,
  LINK_GRAPH_HANDLE,
  UPKEEP_HANDLE,
];

/**
 * Every followed form of an opener, each reading the member `id`:
 * the census finds a producer read through each, and no read of a name
 * that is no producer.
 */
const HANDLE_FORMS: ReadonlyArray<{
  readonly form: string;
  readonly body: (id: string, d: HandleText) => string;
  readonly prelude?: (d: HandleText) => string;
}> = [
  {
    form: "a group bound across the lines the formatter gives it",
    body: (id, d) =>
      `const rules = await (\n  await import(${d.spec})\n)\n  .${d.open}()\n  .groups("${d.one}");\nreturn rules.${id};`,
  },
  {
    form: "several groups bound with let and a type annotation",
    body: (id, d) =>
      `let ops: GroupsOf<"${d.one}" | "${d.two}"> = ${d.load}.groups("${d.one}", "${d.two}");\nreturn ops.${id};`,
  },
  {
    form: "a member destructured from a loaded group, under an alias",
    body: (id, d) => `const { ${id}: read } = ${d.load}.${d.one}();\nreturn read(vault);`,
  },
  {
    form: "a bound group destructured in a second statement",
    body: (id, d) => `const rules = ${d.load}.${d.one}();\nconst { ${id} } = rules;\nreturn ${id};`,
  },
  {
    form: "the door bound to a name first",
    body: (id, d) =>
      `const door = await import(${d.spec});\nconst rules = await door.${d.open}().${d.one}();\nreturn rules.${id};`,
  },
  {
    form: "the door imported as a namespace",
    prelude: (d) => `import * as door from ${d.spec};\n`,
    body: (id, d) => `const rules = await door.${d.open}().${d.one}();\nreturn rules.${id};`,
  },
  {
    form: "the opener destructured from the door under an alias",
    body: (id, d) =>
      `const { ${d.open}: open } = await import(${d.spec});\nconst rules = await open().${d.one}();\nreturn rules.${id};`,
  },
  {
    form: "the opener imported by a static value import under an alias",
    prelude: (d) => `import { ${d.open} as open } from ${d.spec};\n`,
    body: (id, d) => `const rules = await open().${d.one}();\nreturn rules.${id};`,
  },
  {
    form: "a handle bound first",
    body: (id, d) =>
      `const handle = (await import(${d.spec})).${d.open}();\nconst rules = await handle.groups("${d.one}");\nreturn rules.${id};`,
  },
  {
    form: "a member called inline on the loaded group",
    body: (id, d) => `return (await ${d.load}.${d.one}()).${id}(vault);`,
  },
  {
    form: "a member passed on as a value",
    body: (id, d) => `const rules = ${d.load}.${d.one}();\nreturn run(rules.${id});`,
  },
  {
    form: "a member compared with another value",
    body: (id, d) => `const rules = ${d.load}.${d.one}();\nreturn rules.${id} !== undefined;`,
  },
];

/** Uses of an opener the census cannot follow: each fails it, naming the line. */
const HANDLE_REFUSALS: ReadonlyArray<{
  readonly form: string;
  readonly body: (d: HandleText) => string;
  readonly line: number;
}> = [
  {
    form: "a bound group passed on whole",
    body: (d) => `const rules = ${d.load}.${d.one}();\nreturn run(rules);`,
    line: 3,
  },
  {
    form: "a bound group spread",
    body: (d) => `const rules = ${d.load}.${d.one}();\nreturn { ...rules };`,
    line: 3,
  },
  {
    form: "a bound handle returned",
    body: (d) => `const handle = ${d.load};\nreturn handle;`,
    line: 3,
  },
  {
    form: "a group loaded without a binding",
    body: (d) => `return ${d.load}.${d.one}();`,
    line: 2,
  },
  {
    form: "a group load chained instead of awaited",
    body: (d) => `return ${d.load}.${d.one}().then((group) => group.x);`,
    line: 2,
  },
  {
    form: "the opener reached through a module the census does not bind",
    body: (d) => `return import(${d.spec}).then((door) => door.${d.open}().${d.one}());`,
    line: 2,
  },
  {
    form: "the opener read from the door by a computed key",
    body: (d) =>
      `const rules = await (await import(${d.spec}))["${d.open}"]().${d.one}();\nreturn rules.x;`,
    line: 2,
  },
  {
    form: "the opener reached through a door taken from a value",
    body: (d) =>
      `const door = await import(vault);\nconst rules = await door.${d.open}().${d.one}();\nreturn rules.x;`,
    line: 3,
  },
  {
    form: "a group method taken off a bound handle",
    body: (d) =>
      `const handle = ${d.load};\nconst get = handle.${d.one};\nconst rules = await get();\nreturn rules.x;`,
    line: 3,
  },
  {
    form: "a bound handle destructured",
    body: (d) =>
      `const handle = ${d.load};\nconst { ${d.one} } = handle;\nconst rules = await ${d.one}();\nreturn rules.x;`,
    line: 3,
  },
  {
    form: "a bound group destructured into a rest element",
    body: (d) => `const rules = ${d.load}.${d.one}();\nconst { ...copy } = rules;\nreturn copy.x;`,
    line: 3,
  },
  {
    form: "a bound group chosen by a ternary",
    body: (d) =>
      `const rules = ${d.load}.${d.one}();\nconst ops = vault === "" ? rules : null;\nreturn ops?.x;`,
    line: 3,
  },
  {
    form: "a bound group awaited in a ternary's branch",
    body: (d) =>
      `const rules = ${d.load}.${d.one}();\nconst ops = vault === "" ? await rules : null;\nreturn ops?.x;`,
    line: 3,
  },
  {
    form: "a bound group destructured with a computed key",
    body: (d) =>
      `const rules = ${d.load}.${d.one}();\nconst { ["x"]: read } = rules;\nreturn read;`,
    line: 3,
  },
  {
    form: "a rest element destructured under a type annotation",
    body: (d) =>
      `const rules = ${d.load}.${d.one}();\nconst { ...copy }: { x(v: string): unknown; } = rules;\nreturn copy.x(vault);`,
    line: 3,
  },
  {
    form: "a member of a bound group read on another line",
    body: (d) =>
      `const rules = ${d.load}.${d.one}();\nreturn rules\n  .x(vault)\n  .filter(Boolean);`,
    line: 3,
  },
  {
    form: "a member chain on a bound group",
    body: (d) => `const rules = ${d.load}.${d.one}();\nreturn rules.x.call(undefined, vault);`,
    line: 3,
  },
  {
    form: "a computed member chain on a bound group",
    body: (d) => `const rules = ${d.load}.${d.one}();\nreturn rules.x["call"](undefined, vault);`,
    line: 3,
  },
  {
    form: "a member invocation parenthesis on the next line",
    body: (d) => `const rules = ${d.load}.${d.one}();\nrules.writeSignal\n  (vault);`,
    line: 3,
  },
  {
    form: "a loaded group destructured into a rest element",
    body: (d) => `const { ...copy } = ${d.load}.${d.one}();\ncopy.writeSignal(vault);`,
    line: 2,
  },
  {
    form: "a loaded group destructured with a default",
    body: (d) => `const { writeSignal = fallback } = ${d.load}.${d.one}();\nwriteSignal(vault);`,
    line: 2,
  },
  {
    form: "a member alias handed to call",
    body: (d) => `const { x: read } = ${d.load}.${d.one}();\nreturn read.call(undefined, vault);`,
    line: 3,
  },
];

describe("the census can fail", () => {
  test("a synthetic MCP tool file with a known primitive and a real tool name is reported unclassified", () => {
    const syntheticRealNames = new Set(["brain_synthetic_intruder"]);
    const intruder: CensusFile = {
      path: "src/mcp/brain/synthetic-tools.ts",
      text:
        'import { parseFrontmatter } from "../../core/vault.ts";\n' +
        "export const SYNTHETIC_TOOLS = [\n" +
        '  { name: "brain_synthetic_intruder", description: "x", handler: () => parseFrontmatter },\n' +
        "];\n",
    };
    const population = discoverMcpToolPopulation([intruder], syntheticRealNames);
    expect([...population]).toEqual(["brain_synthetic_intruder"]);
    // And the registry, as it stands, does not carry this synthetic name -
    // exactly the state the real test above fails the build on.
    const registered = new Set(
      REGISTRY_BY_KIND(VISIBILITY_SURFACE_KIND.mcpTool).map((e) => e.surface),
    );
    expect(registered.has("brain_synthetic_intruder")).toBe(false);
  });

  test("a file with no note-content import is not swept in, even with a matching tool-name literal", () => {
    const syntheticRealNames = new Set(["brain_synthetic_bystander"]);
    const bystander: CensusFile = {
      path: "src/mcp/brain/synthetic-bystander.ts",
      text: 'export const X = [{ name: "brain_synthetic_bystander", description: "x" }];\n',
    };
    const population = discoverMcpToolPopulation([bystander], syntheticRealNames);
    expect([...population]).toEqual([]);
  });

  test("a tool-name literal that is not a REAL registered tool is not swept in (noise filter)", () => {
    const noisy: CensusFile = {
      path: "src/mcp/brain/synthetic-noise.ts",
      text:
        'import { listVaultPages } from "../../core/vault.ts";\n' +
        'const unrelatedObject = { name: "not_a_real_tool" };\n',
    };
    const population = discoverMcpToolPopulation([noisy], new Set(["brain_search"]));
    expect([...population]).toEqual([]);
  });

  test("a tool registered under a constant declared in the same file is swept in", () => {
    const named: CensusFile = {
      path: "src/mcp/brain/synthetic-const-local.ts",
      text:
        'import { listVaultPages } from "../../core/vault.ts";\n' +
        'const MY_TOOL = "brain_synthetic_local_const";\n' +
        "export const T = [{ name: MY_TOOL, handler: listVaultPages }];\n",
    };
    const population = discoverMcpToolPopulation([named], new Set(["brain_synthetic_local_const"]));
    expect([...population]).toEqual(["brain_synthetic_local_const"]);
  });

  test("a tool registered under a constant IMPORTED from another swept file is swept in", () => {
    // The real shape this blind spot had: `src/mcp/tools.ts` registers
    // `second_brain_capabilities` as `name: CAPABILITY_DIAGNOSTIC_TOOL`,
    // declared in `src/mcp/capabilities.ts`.
    const declaring: CensusFile = {
      path: "src/mcp/synthetic-names.ts",
      text: 'export const REMOTE_TOOL = "brain_synthetic_remote_const";\n',
    };
    const registering: CensusFile = {
      path: "src/mcp/synthetic-registry.ts",
      text:
        'import { listVaultPages } from "../core/vault.ts";\n' +
        'import { REMOTE_TOOL } from "./synthetic-names.ts";\n' +
        "export const T = [{ name: REMOTE_TOOL, handler: listVaultPages }];\n",
    };
    const population = discoverMcpToolPopulation(
      [declaring, registering],
      new Set(["brain_synthetic_remote_const"]),
    );
    expect([...population]).toEqual(["brain_synthetic_remote_const"]);
  });

  test("a constant the file never imports and never declares resolves to nothing", () => {
    // Over-reach is the failure the resolution has to avoid: an unresolved
    // identifier contributes no name rather than a guessed one.
    const dangling: CensusFile = {
      path: "src/mcp/synthetic-dangling.ts",
      text:
        'import { listVaultPages } from "../core/vault.ts";\n' +
        "export const T = [{ name: UNRESOLVED_TOOL, handler: listVaultPages }];\n",
    };
    const population = discoverMcpToolPopulation([dangling], new Set(["brain_search"]));
    expect([...population]).toEqual([]);
  });

  test("a renamed import binding is still detected (the same shape write-site-census pins)", () => {
    const renamed: CensusFile = {
      path: "src/mcp/brain/synthetic-renamed.ts",
      text:
        'import { parseFrontmatter as pf } from "../../core/vault.ts";\n' +
        'export const T = [{ name: "brain_synthetic_renamed", handler: pf }];\n',
    };
    // The vocabulary check reads the IMPORTED name (before `as`), not the
    // local alias `pf` the file goes on to use - so a rename cannot hide
    // the import the way it could not hide a write-site-census call.
    const population = discoverMcpToolPopulation([renamed], new Set(["brain_synthetic_renamed"]));
    expect([...population]).toEqual(["brain_synthetic_renamed"]);
  });

  test("a door namespace destructured in a second statement is refused, naming the line", () => {
    for (const d of HANDLES) {
      const identifier = [...d.door.identifiers][0]!;
      const twoStep = handleFile(
        `const door = await import(${d.spec});\nconst { ${identifier}: read } = door;\nreturn read;`,
      );
      expect(() =>
        discoverMcpToolPopulation([twoStep], new Set(["brain_synthetic_handle"])),
      ).toThrow(
        `synthetic-handle.ts:3: the ${d.door.label} opener is used in a form the census does not follow: a bound door (\`door\`) is read as a whole value`,
      );
    }
  });

  test("a producer read straight from a door is detected, whatever the import", () => {
    const names = new Set(["brain_synthetic_handle"]);
    for (const d of HANDLES) {
      const identifier = [...d.door.identifiers][0]!;
      const direct: ReadonlyArray<readonly [string, string, string]> = [
        ["static", `return ${identifier}(vault);`, `import { ${identifier} } from ${d.spec};\n`],
        [
          "destructured",
          `const { ${identifier}: read } = await import(${d.spec});\nreturn read(vault);`,
          "",
        ],
        [
          "namespace",
          `const door = await import(${d.spec});\nreturn door.${identifier}(vault);`,
          "",
        ],
      ];
      for (const [form, body, prelude] of direct) {
        expect([
          d.open,
          form,
          ...discoverMcpToolPopulation([handleFile(body, prelude)], names),
        ]).toEqual([d.open, form, "brain_synthetic_handle"]);
      }
    }
  });

  test("every followed form of a handle reading a producer identifier is detected", () => {
    const names = new Set(["brain_synthetic_handle"]);
    for (const d of HANDLES) {
      const identifier = [...d.door.identifiers][0]!;
      for (const { form, body, prelude } of HANDLE_FORMS) {
        const found = (id: string): string[] => [
          ...discoverMcpToolPopulation([handleFile(body(id, d), prelude?.(d))], names),
        ];
        expect([d.open, form, found(identifier), found("notAProducer")]).toEqual([
          d.open,
          form,
          ["brain_synthetic_handle"],
          [],
        ]);
      }
    }
  });

  /** The failure of the census on a tool file whose handler runs `body`. */
  const failureOf = (body: string): string => {
    try {
      discoverMcpToolPopulation([handleFile(body)], new Set(["brain_synthetic_handle"]));
    } catch (error) {
      return String((error as Error).message);
    }
    return "no refusal";
  };

  test("a use of an opener the census cannot follow fails it, naming the line", () => {
    for (const d of HANDLES) {
      for (const { form, body, line } of HANDLE_REFUSALS) {
        expect([d.open, form, failureOf(body(d))]).toEqual([
          d.open,
          form,
          expect.stringContaining(
            `synthetic-handle.ts:${line}: the ${d.door.label} opener is used in a form the census does not follow`,
          ),
        ]);
      }
    }
  });

  test("one name bound through the openers of two doors is refused, naming the line", () => {
    const [rules, claims] = [RULES_HANDLE, CLAIMS_HANDLE];
    const shared: ReadonlyArray<readonly [string, string, string]> = [
      ["a group", `const ops = ${rules.load}.signals();`, `const ops = ${claims.load}.ledger();`],
      ["a handle", `const ops = ${rules.load};`, `const ops = ${claims.load};`],
      [
        "a member",
        `const { a: ops } = ${rules.load}.signals();`,
        `const { b: ops } = ${claims.load}.ledger();`,
      ],
      [
        "an opener",
        `const { openRules: ops } = await import(${rules.spec});`,
        `const { openClaims: ops } = await import(${claims.spec});`,
      ],
      [
        "a door",
        `const ops = await import(${rules.spec});`,
        `const ops = await import(${claims.spec});`,
      ],
    ];
    for (const [form, first, second] of shared) {
      expect([form, failureOf(`{\n  ${first}\n}\n${second}`)]).toEqual([
        form,
        expect.stringContaining(
          "synthetic-handle.ts:3: the rules opener is used in a form the census does not follow: `ops` is bound through the claims opener too",
        ),
      ]);
    }
  });

  test("an opener call written inside a string or comment is not a use", () => {
    const names = new Set(["brain_synthetic_handle"]);
    for (const d of HANDLES) {
      const identifier = [...d.door.identifiers][0]!;
      const bodies: ReadonlyArray<{ readonly form: string; readonly body: string }> = [
        {
          form: "a string holding an opener call",
          body: `const example = "${d.open}()";\nreturn example;`,
        },
        {
          form: "a string holding a group member call",
          body: `const rules = ${d.load}.${d.one}();\nconst example = "rules.${identifier}(vault)";\nreturn example;`,
        },
        { form: "a comment holding an opener call", body: `// ${d.open}()\nreturn vault;` },
        {
          form: "a comment holding a group member call",
          body: `const rules = ${d.load}.${d.one}();\n// rules.${identifier}(vault)\nreturn vault;`,
        },
      ];
      for (const { form, body } of bodies) {
        expect([d.open, form, ...discoverMcpToolPopulation([handleFile(body)], names)]).toEqual([
          d.open,
          form,
        ]);
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Root closure: is there a fourth root?
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A direct filesystem READ. Writes are deliberately absent: this sweep is
 * about what leaves the process, and `write-site-census.test.ts` is the
 * one that watches what enters the vault.
 */
const FS_READ_RE = /\b(readFileSync|readdirSync|createReadStream|opendirSync)\s*\(/;

/**
 * A path built onto a vault root: `join(vault, …)`, `join(ctx.vault, …)`,
 * `join(cfg.vault, …)`, `join(vaultDir, …)`. Read off the lexer's `code`
 * view, so the word appearing inside a string literal or a comment cannot
 * match.
 */
const VAULT_JOIN_RE = /\bjoin\(\s*[A-Za-z_.]*[Vv]ault[A-Za-z_.]*\s*,/;

/** The trees a caller can reach this process through. */
const SURFACE_TREES: ReadonlyArray<string> = Object.freeze([MCP_ROOT, CLI_ROOT, OPENCLAW_ROOT]);

/**
 * Every file in the surface trees that opens a vault path itself rather
 * than going through one of the three read roots.
 *
 * Exported as a function of its input so the fixture below can run the
 * same sweep over a synthetic intruder.
 */
function directVaultReadFiles(files: ReadonlyArray<CensusFile>): ReadonlySet<string> {
  const found = new Set<string>();
  for (const file of files) {
    const code = lexedViews(file).code;
    if (FS_READ_RE.test(code) && VAULT_JOIN_RE.test(code)) found.add(file.path);
  }
  return found;
}

const SURFACE_SOURCE_TREE = SURFACE_TREES.flatMap((root) => readTree(root));
const DIRECT_VAULT_READERS = directVaultReadFiles(SURFACE_SOURCE_TREE);

/**
 * Measured: files in the surface trees that read a vault path directly.
 * 5 -> 4: the bootstrap receipt (`src/cli/bootstrap/receipt.ts`) resolves
 * through `machineStatePath`, so it is no longer read under the vault's
 * `.open-second-brain/` (task 2.10, machine state device-local once
 * switched).
 * 4 -> 3: brain_clusters and brain_bridges list their pages through the
 * lane page store (task 2.10 WP6), asking the store-aware reach rule.
 * 3 -> 2: the clusters verb's staleness check lists its pages through the
 * lane page store in both modes too.
 * 2 -> 3: the judge of recorded sources (`src/mcp/brain/reach-readable.ts`)
 * lists the links in `Brain/` and asks whether a folder is there; it opens
 * no page.
 */
const DIRECT_VAULT_READ_POPULATION_SIZE = 3;

/**
 * ## What this sweep cannot see, stated rather than implied
 *
 * It reads two SHAPES in one file's own text, so it is blind in the same
 * four ways the tool sweep above is, plus two of its own:
 *
 *   - a vault path built without `join` - a template literal, a
 *     `resolve()`, a path threaded in as an already-absolute string from
 *     a caller two modules away - reads as no vault path at all;
 *   - a read performed by a helper in `src/core/` that a surface file
 *     calls. That is not a gap in the guarantee so much as a restatement
 *     of it: `src/core/` is where the three roots live, and a core helper
 *     that reads a vault page without asking them is what the roots exist
 *     to be. It is out of THIS sweep's population and named here so a
 *     reader does not read root closure as more than it is.
 *
 * What it does establish is the claim the boundary actually rests on: no
 * file a caller reaches this process through opens a vault page behind
 * the roots' back without a written reason.
 */
describe("root closure", () => {
  test("every direct vault reader is registered, and every row names one", () => {
    const registered = new Set(DIRECT_VAULT_READ_REGISTRY.map((e) => e.file));
    const unregistered = [...DIRECT_VAULT_READERS].filter((f) => !registered.has(f));
    const stale = [...registered].filter((f) => !DIRECT_VAULT_READERS.has(f));
    expect(unregistered.toSorted()).toEqual([]);
    expect(stale.toSorted()).toEqual([]);
  });

  test("the population is measured, as an equality", () => {
    expect(DIRECT_VAULT_READERS.size).toBe(DIRECT_VAULT_READ_POPULATION_SIZE);
  });

  test("every row carries a closed category and a reason of meaningful length", () => {
    const values = new Set<string>(Object.values(DIRECT_VAULT_READ_CATEGORY));
    const badCategory = DIRECT_VAULT_READ_REGISTRY.filter((e) => !values.has(e.category));
    expect(badCategory).toEqual([]);
    const { thin, lazy } = directReadReasonProblems(DIRECT_VAULT_READ_REGISTRY);
    expect(thin.toSorted().join("\n")).toBe("");
    expect(lazy.toSorted().join("\n")).toBe("");
  });

  test("the guarded reader actually consults the rule at the site of the read", () => {
    // A category is a claim; this is the check that the claim is true of
    // the file it is made about. A row that said `guarded` about a file
    // that never asks would be exactly the decorative classification this
    // census exists to prevent.
    for (const entry of DIRECT_VAULT_READ_REGISTRY) {
      if (entry.category !== DIRECT_VAULT_READ_CATEGORY.guarded) continue;
      const file = SURFACE_SOURCE_TREE.find((f) => f.path === entry.file);
      expect(file, `${entry.file} is registered but not in the swept tree`).toBeDefined();
      expect(lexedViews(file!).code, entry.file).toContain("reachView");
    }
  });

  test("a synthetic file reading a vault path directly is reported", () => {
    const intruder: CensusFile = {
      path: "src/mcp/brain/synthetic-reader.ts",
      text:
        'import { readFileSync } from "node:fs";\n' +
        'import { join } from "node:path";\n' +
        "export function leak(vault: string): string {\n" +
        '  return readFileSync(join(vault, "notes", "secret.md"), "utf8");\n' +
        "}\n",
    };
    expect([...directVaultReadFiles([intruder])]).toEqual([intruder.path]);
    expect(DIRECT_VAULT_READ_REGISTRY.some((e) => e.file === intruder.path)).toBe(false);
  });

  test("a file that only WRITES a vault path is not swept in", () => {
    // The sweep is about what leaves the process. A writer is
    // `write-site-census.test.ts`'s population, not this one.
    const writer: CensusFile = {
      path: "src/cli/synthetic-writer.ts",
      text:
        'import { writeFileSync } from "node:fs";\n' +
        'import { join } from "node:path";\n' +
        "export function put(vault: string, body: string): void {\n" +
        '  writeFileSync(join(vault, "notes", "new.md"), body);\n' +
        "}\n",
    };
    expect([...directVaultReadFiles([writer])]).toEqual([]);
  });
});

function directReadReasonProblems(entries: ReadonlyArray<DirectVaultReadEntry>): {
  thin: string[];
  lazy: string[];
} {
  const thin: string[] = [];
  const lazy: string[] = [];
  for (const e of entries) {
    if (e.reason.trim().length < MIN_REASON_LENGTH) thin.push(`${e.file} (${e.reason.length})`);
    if (LAZY_REASON_RE.test(e.reason)) lazy.push(e.file);
  }
  return { thin, lazy };
}
