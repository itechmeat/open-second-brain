/**
 * Shared note-space walker.
 *
 * The single home for the "walk the configured note folders" logic that
 * `scanInline` (src/core/brain/notes/inline-scan.ts) and the open-loop /
 * note-title scanners all need. Before this module the rules were
 * duplicated: `inline-scan.ts` owned the canonical copy and
 * `note-title-resolver.ts` carried a private mirror because the walker
 * was not exported. Both now delegate here.
 *
 * Walker rule set (identical to the historical `scanInline` behaviour):
 *
 *   - Roots come from explicit caller paths when given, else from
 *     `notes.read_paths` in `Brain/_brain.yaml`; both are `{{role}}`
 *     token-resolved via the optional vault-map.
 *   - The shared vault scope via {@link resolveVaultScope} /
 *     {@link matchScope} — `vault.ignore_paths` exclusion AND the
 *     `vault.include_paths` allowlist when the operator declared one.
 *   - A hard skip of the top-level `Brain/` machinery root (the derived
 *     layer must never be walked as note content), added as a `path`
 *     rule so a nested `projects/Brain/` folder keeps being walked.
 *   - Optional extra `exclude` prefixes, classified as `path` rules.
 *   - `.md` files only; `.git` / `node_modules` and friends fall out of
 *     the shared `vault.ignore_paths` defaults.
 *   - Include-narrowing: a file is yielded only when its vault-relative
 *     path sits under one of the resolved roots, segment-wise via the
 *     shared {@link pathCovers} — a root of `Notes` must not reach
 *     `Notes-archive/`.
 *
 * Size cap is an option, not a fixed rule: `scanInline` reads file bytes
 * and passes a 1 MiB cap so oversize files are reported and skipped; the
 * title/loop scanners that only read directory entries pass no cap and
 * never stat.
 */

import { readdirSync, statSync, type Dirent } from "node:fs";
import { join, sep } from "node:path";

import { BRAIN_ROOT_REL } from "../paths.ts";
import type {
  ClaimsAttributesGroup,
  ClaimsDerivedFactsGroup,
  TensionNoteWalk,
} from "../../claims/index.ts";
import { inCoreFolder } from "../../fs/index.ts";
import { requirePolicyOperations, type PlatformDirsEnv } from "../../paths/index.ts";
import type {
  PolicyBindingGroup,
  PolicyScopeGroup,
  RulePolicyPort,
  VaultScopeRules,
} from "../policy/index.ts";
import type {
  RuleCallerPort,
  RulesEvidenceGroup,
  RulesGatesGroup,
  RulesPageRecordsGroup,
  RulesPagesGroup,
  RulesPreferencePagesGroup,
  RulesPreferencesGroup,
  RulesSignalsGroup,
  RulesVaultMapGroup,
  WriteDispositionPolicy,
} from "../../rules/index.ts";

/** Where a notes operation writes a warning line; a host caller supplies its own. */
export type NotesWarningSink = (line: string) => void;

/**
 * The vault scope operations the notes walks and note targets read from
 * their caller. Each function names only the members it reads.
 */
export type NotesScopePort = Pick<
  PolicyScopeGroup,
  "resolveVaultScopeAt" | "inspectPathAt" | "matchScope" | "mayDescend" | "pathCovers"
>;

/** The write binding operations the notes writers read from their caller. */
export type NotesBindingPort = Pick<
  PolicyBindingGroup,
  "checkWriteBinding" | "governCallerNamedWritePath" | "GovernedPathWriteRefusedError"
>;

/** The view folder guard a note target resolution reads from its caller. */
export type NoteViewGuardPolicy = Pick<RulesGatesGroup, "viewFolderRefusalWith">;

/** The operations a note target resolution reads from its caller. */
export type NoteTargetPolicy = Pick<NotesScopePort, "resolveVaultScopeAt" | "inspectPathAt"> &
  Pick<NotesBindingPort, "checkWriteBinding"> &
  NoteViewGuardPolicy;

/** The operations the note owner gate reads from its caller. */
export type NoteOwnerGatePolicy = Pick<
  RulePolicyPort,
  "loadIntegrityConfigSafe" | "loadPermissionsDocumentFor" | "appendDecisionLedger"
> &
  Pick<RulesGatesGroup, "refuseCrossOwnerWrite">;

/**
 * The operations a note write reads from its caller: its target, its
 * owner gate, its review disposition and the vocabulary of a strict
 * document.
 */
export type NoteWritePolicy = NoteTargetPolicy &
  NoteOwnerGatePolicy &
  WriteDispositionPolicy &
  Pick<RulesGatesGroup, "decideWriteDisposition"> &
  Pick<RuleCallerPort, "loadSchemaPack">;

/** The evidence privacy judge a write batch reads from its caller. */
export type NoteEvidencePrivacyPolicy = Pick<RulesEvidenceGroup, "applyEvidencePrivacy">;

/** The operations a write batch reads from its caller. */
export type NoteBatchPolicy = NoteWritePolicy &
  NoteEvidencePrivacyPolicy &
  Pick<RulesEvidenceGroup, "appendApplyEvidence" | "isApplyEvidenceTargetPresent"> &
  Pick<RulesGatesGroup, "refuseDocumentDeny">;

/** The record readers the feedback advisories read from their caller. */
export type NoteAdvisoryPolicy = Pick<RulesPagesGroup, "signalPageRaw" | "storePagesIn"> &
  Pick<RulesPreferencesGroup, "parsePreference" | "parsePreferenceMeta"> &
  Pick<RulesSignalsGroup, "parseSignal" | "parseStoreSignal">;

/** The scope operations a wikilink walk reads from its caller. */
export type WikilinkWalkPolicy = Pick<
  NotesScopePort,
  "resolveVaultScopeAt" | "matchScope" | "mayDescend"
>;

/** The operations a wikilink retarget reads from its caller. */
export type WikilinkRetargetPolicy = WikilinkWalkPolicy &
  Pick<NotesScopePort, "pathCovers"> &
  Pick<RulesPreferencePagesGroup, "rewriteStorePreference" | "storePreferencePages">;

/** The signal readers a listing of the staged signals reads from its caller. */
export type PendingSignalReads = Pick<RulesSignalsGroup, "parseSignal" | "parseStoreSignal">;

/** The operation an applied or rejected page of the queue reads from its caller. */
export type PendingPageResolutionPolicy = Pick<RulePolicyPort, "appendDecisionLedger">;

/** The operations an applied or rejected signal of the queue reads from its caller. */
export type PendingResolutionPolicy = PendingPageResolutionPolicy &
  Pick<RulesSignalsGroup, "routeSignalState">;

/** The attribute operations of the claims door a marker write-back reads from its caller. */
export type NoteAttributePolicy = Pick<
  ClaimsAttributesGroup,
  | "assignNoteAttribute"
  | "AttributeVocabularyError"
  | "readAttributes"
  | "validateAttributeAssignment"
>;

/** The derived-fact operations and the rule writers a routed fact marker reads from its caller. */
export type FactMarkerPolicy = Pick<
  ClaimsDerivedFactsGroup,
  "deriveFact" | "DeriveFactError" | "parseDeriveFactInput"
> &
  Pick<RulesPreferencesGroup, "resolvePreferenceSlug" | "writePreference"> &
  Pick<RulesPagesGroup, "memoryPageExists">;

/** The operations an inline scan writes through: the routes of a fact marker and the signal writer. */
export type MarkerScanPolicy = FactMarkerPolicy & Pick<RulesSignalsGroup, "writeSignal">;

/** The page view of the store's records a basename universe reads from its caller. */
export type BasenameReadPolicy = Pick<RulesPagesGroup, "storeRecordPages" | "UNSTAGED_STATES">;

/** The readers of the retired records a caller supplies. */
export type RetiredReadPolicy = Pick<RulesPageRecordsGroup, "storeRetiredRecords"> &
  Pick<RulesPreferencesGroup, "parseRetired">;

/** The operations {@link resolveNoteRoots} reads from its caller. */
export type NoteRootsPolicy = Pick<
  RulePolicyPort,
  "getBrainSettingAt" | "carryOverBrainSetting" | "loadNotesConfigSafe"
> &
  Pick<RulesVaultMapGroup, "loadVaultMap" | "resolveTokens">;

/** The operation {@link buildNoteWalkRules} reads from its caller. */
export type NoteWalkRulesPolicy = Pick<NotesScopePort, "resolveVaultScopeAt">;

/** The operations {@link walkMarkdownFiles} reads from its caller. */
export type NoteWalkFilesPolicy = Pick<NotesScopePort, "matchScope" | "mayDescend" | "pathCovers">;

/** The operations a whole note walk reads: its roots, its rules and its files. */
export type NoteWalkPolicy = NoteRootsPolicy & NoteWalkRulesPolicy & NoteWalkFilesPolicy;

/** The operations {@link resolveNoteRoots} reads from its policy value. */
const NOTE_ROOTS_POLICY_MEMBERS = Object.freeze([
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "loadNotesConfigSafe",
  "loadVaultMap",
  "resolveTokens",
] as const satisfies ReadonlyArray<keyof NoteRootsPolicy>);

/** The operation {@link buildNoteWalkRules} reads from its policy value. */
const NOTE_WALK_RULES_MEMBERS = Object.freeze([
  "resolveVaultScopeAt",
] as const satisfies ReadonlyArray<keyof NoteWalkRulesPolicy>);

/** The operations {@link walkMarkdownFiles} reads from its policy value. */
const NOTE_WALK_FILES_MEMBERS = Object.freeze([
  "matchScope",
  "mayDescend",
  "pathCovers",
] as const satisfies ReadonlyArray<keyof NoteWalkFilesPolicy>);

/** The operations a whole note walk reads from its policy value. */
export const NOTE_WALK_POLICY_MEMBERS = Object.freeze([
  ...NOTE_ROOTS_POLICY_MEMBERS,
  ...NOTE_WALK_RULES_MEMBERS,
  ...NOTE_WALK_FILES_MEMBERS,
] as const satisfies ReadonlyArray<keyof NoteWalkPolicy>);

/** One markdown file discovered by {@link walkMarkdownFiles}. */
export interface NoteWalkFile {
  /** Absolute filesystem path. */
  readonly absPath: string;
  /** Vault-relative POSIX path (forward slashes, no leading slash). */
  readonly relPath: string;
}

/** Options for {@link walkMarkdownFiles}. */
export interface WalkMarkdownOptions {
  /**
   * When set, a file whose byte size exceeds this cap is skipped and
   * reported through {@link WalkMarkdownOptions.onOversize} instead of
   * being yielded. When absent, files are never stat-ed for size.
   */
  readonly maxFileSizeBytes?: number;
  /** Invoked for each file skipped because it exceeded the size cap. */
  readonly onOversize?: (file: NoteWalkFile, sizeBytes: number) => void;
}

/**
 * POSIX-normalise a vault-relative prefix: convert the OS-native
 * separator to `/` FIRST, then strip leading / trailing slashes. On
 * Windows `notes\\` must become `notes` (not `notes/`), so the
 * separator conversion has to happen before the slash trim.
 * {@link matchScope} expects POSIX rel-paths.
 */
export function normalisePrefix(rel: string): string {
  return rel
    .split(sep)
    .join("/")
    .replace(/^\/+|\/+$/g, "");
}

/**
 * Resolve the note roots to walk, as normalised POSIX prefixes.
 *
 * Explicit caller paths always win; when absent or all-blank the roots
 * come from `notes.read_paths`. Both sources are `{{role}}` token-
 * resolved through the optional vault-map (absent map -> unchanged).
 * Empty results after normalisation are dropped, so an empty return
 * means "no folders to walk" and the caller should not walk the vault.
 */
export function resolveNoteRoots(
  vault: string,
  configPath: string,
  platformDirsEnv: PlatformDirsEnv,
  policy: NoteRootsPolicy,
  explicitPaths?: ReadonlyArray<string>,
): string[] {
  requirePolicyOperations(policy, NOTE_ROOTS_POLICY_MEMBERS, "resolveNoteRoots");
  const explicit = (explicitPaths ?? []).filter((p) => p.trim().length > 0);
  const vaultMap = policy.loadVaultMap(vault, platformDirsEnv, configPath, policy);
  const base =
    explicit.length > 0 ? explicit : [...policy.loadNotesConfigSafe(vault, configPath).read_paths];
  return base
    .map((p) => policy.resolveTokens(vaultMap, p))
    .map(normalisePrefix)
    .filter((p) => p.length > 0);
}

/**
 * Build the effective rule set for a note walk: the shared vault scope,
 * plus the hard `Brain/` root skip, plus any caller `exclude` prefixes
 * (classified as `path` rules).
 *
 * The exclusions are the note walk's own, so they extend the scope's
 * exclude side. The allowlist is carried through UNCHANGED: it is the
 * operator's vault-wide declaration, and this walk has no business
 * widening or narrowing it — the note roots are a second, independent
 * narrowing applied per file in {@link walkMarkdownFiles}.
 */
export function buildNoteWalkRules(
  vault: string,
  configPath: string,
  policy: NoteWalkRulesPolicy,
  excludePrefixes?: ReadonlyArray<string>,
): VaultScopeRules {
  requirePolicyOperations(policy, NOTE_WALK_RULES_MEMBERS, "buildNoteWalkRules");
  const scope = policy.resolveVaultScopeAt(vault, configPath);
  return {
    ignore: [
      ...scope.rules.ignore,
      // `path` (not `name`) so the hard-skip targets only the top-level
      // `<vault>/Brain/` directory; a project file like
      // `projects/Brain/notes.md` keeps being walked.
      { raw: BRAIN_ROOT_REL, kind: "path" },
      ...(excludePrefixes ?? []).map(
        (raw) => ({ raw: normalisePrefix(raw), kind: "path" }) as const,
      ),
    ],
    include: scope.rules.include,
  };
}

/**
 * Walk `<vault>/` and yield every `.md` file under one of `roots` that
 * is not excluded by `rules`, in document (stack) order.
 *
 * When `opts.maxFileSizeBytes` is set each candidate is stat-ed: a file
 * that cannot be stat-ed (races a delete) is skipped silently, and a
 * file over the cap is reported via `opts.onOversize` and skipped.
 * Without the cap no `stat` is performed.
 */
export function* walkMarkdownFiles(
  vault: string,
  roots: ReadonlyArray<string>,
  rules: VaultScopeRules,
  policy: NoteWalkFilesPolicy,
  opts?: WalkMarkdownOptions,
): Generator<NoteWalkFile> {
  requirePolicyOperations(policy, NOTE_WALK_FILES_MEMBERS, "walkMarkdownFiles");
  const cap = opts?.maxFileSizeBytes;
  const stack: Array<{ abs: string; rel: string }> = [{ abs: vault, rel: "" }];
  while (stack.length > 0) {
    const { abs: dir, rel: relDir } = stack.pop()!;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const relPosix = relDir === "" ? entry.name : `${relDir}/${entry.name}`;

      if (entry.isDirectory()) {
        // Include-narrowing applies only to files: descend so subtree
        // files under a root are still reached. `mayDescend` is the
        // predicate that says so for the vault-wide allowlist, and the
        // note roots below are narrowed per file for the same reason.
        // The rules read a name exactly; the fixed core is one in any case.
        if (policy.mayDescend(relPosix, rules) && !inCoreFolder(entry.name)) {
          stack.push({ abs: full, rel: relPosix });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith(".md")) continue;

      if (!policy.matchScope(relPosix, rules).inScope) continue;

      // Roots arrive through `normalisePrefix`, which is what satisfies
      // the canonical-prefix precondition of `pathCovers`.
      const underRoot = roots.some((root) => policy.pathCovers(root, relPosix));
      if (!underRoot) continue;

      const file: NoteWalkFile = { absPath: full, relPath: relPosix };

      if (cap !== undefined) {
        let size: number;
        try {
          size = statSync(full).size;
        } catch {
          continue;
        }
        if (size > cap) {
          opts?.onOversize?.(file, size);
          continue;
        }
      }

      yield file;
    }
  }
}

/**
 * The note walk the tension scans read (`TensionNoteWalk` of the claims
 * door): the roots of {@link resolveNoteRoots} and the files
 * {@link walkMarkdownFiles} yields under the rules of
 * {@link buildNoteWalkRules}, built when the walk is asked for. The scan
 * hands over its policy operations; the vault map readers, which the
 * claims module never reads, come from the walk's own caller.
 */
export function tensionNoteWalk(
  vaultMap: Pick<NoteRootsPolicy, "loadVaultMap" | "resolveTokens">,
): TensionNoteWalk {
  requirePolicyOperations(vaultMap, ["loadVaultMap", "resolveTokens"], "tensionNoteWalk");
  const { loadVaultMap, resolveTokens } = vaultMap;
  return Object.freeze({
    roots: (
      vault: string,
      configPath: string,
      platformDirsEnv: PlatformDirsEnv,
      policy: Omit<NoteRootsPolicy, "loadVaultMap" | "resolveTokens">,
      paths?: ReadonlyArray<string>,
    ) =>
      resolveNoteRoots(
        vault,
        configPath,
        platformDirsEnv,
        {
          getBrainSettingAt: policy.getBrainSettingAt,
          carryOverBrainSetting: policy.carryOverBrainSetting,
          loadNotesConfigSafe: policy.loadNotesConfigSafe,
          loadVaultMap,
          resolveTokens,
        },
        paths,
      ),
    files: (
      vault: string,
      configPath: string,
      roots: ReadonlyArray<string>,
      policy: NoteWalkRulesPolicy & NoteWalkFilesPolicy,
      opts?: { readonly maxFileSizeBytes?: number },
    ) =>
      walkMarkdownFiles(vault, roots, buildNoteWalkRules(vault, configPath, policy), policy, opts),
  });
}
