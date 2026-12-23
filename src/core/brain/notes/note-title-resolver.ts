/**
 * Exact-title note resolver (today-operator-surface, Task 5).
 *
 * Maps a marker `note=<target>` field to exactly one vault-relative
 * note path, fail-closed. Two resolution branches:
 *
 *   - A target that contains a `/` is treated as a vault-relative
 *     path: a missing `.md` suffix is appended, containment and
 *     existence are checked via {@link resolveVaultNotePath} - a
 *     nonexistent or out-of-vault path is a typed error, never a
 *     guess.
 *   - Otherwise the target is resolved Obsidian-style: normalized via
 *     the existing wikilink helpers and matched against note
 *     basenames (filename minus `.md`) across the configured note
 *     paths (`notes.read_paths`, filtered by `vault.ignore_paths`).
 *     Zero matches or more than one match is a typed error; more than
 *     one lists every candidate path so the caller can disambiguate
 *     rather than the resolver guessing.
 *
 * The basename walk uses the shared note walker
 * ({@link walkMarkdownFiles}): `notes.read_paths` roots,
 * the shared vault scope via `matchScope`, and a hard skip of
 * the `Brain/` machinery root. The per-file size cap `scanInline`
 * applies before reading marker content does not apply here - this
 * resolver only reads directory entries and filenames, never file
 * bytes, so it passes no cap.
 */

import {
  requirePolicyOperations,
  resolveNotePathIn,
  type ResolveNotePathOptions,
  type PlatformDirsEnv,
  NoteTitleResolutionError,
} from "../../paths/index.ts";
import { sep, win32 } from "node:path";

import { ANCHORED_WIKILINK_RE, normaliseWikilinkTarget } from "../wikilink.ts";
import {
  NOTE_WALK_POLICY_MEMBERS,
  buildNoteWalkRules,
  resolveNoteRoots,
  walkMarkdownFiles,
  type NoteWalkPolicy,
} from "./note-walk.ts";

export { NoteTitleResolutionError } from "../../paths/index.ts";

/**
 * Resolve a marker target (bare text or `[[wikilink]]`-wrapped) to
 * exactly one vault-relative note path. Throws
 * {@link NoteTitleResolutionError} on every refusal - a missing or
 * ambiguous target never falls back to a guess.
 */
export function resolveNoteTarget(
  vault: string,
  rawTarget: string,
  platformDirsEnv: PlatformDirsEnv,
  configPath: string,
  policy: NoteWalkPolicy,
): string {
  requirePolicyOperations(policy, NOTE_WALK_POLICY_MEMBERS, "resolveNoteTarget");
  const raw = rawTarget ?? "";
  const body = extractTargetBody(raw);
  if (body.length === 0) {
    throw new NoteTitleResolutionError("empty_target", "note target must not be empty");
  }

  // A root the paths door refuses is the caller's fault, never a missing
  // note: judged once, before either branch reads a folder. An absolute
  // root that does not exist holds no note, which each branch reports.
  resolveVaultNotePath(vault, ".", { mustExist: false });
  if (body.includes("/")) {
    return resolveByPath(vault, body);
  }

  const title = normaliseWikilinkTarget(raw);
  if (title.length === 0) {
    throw new NoteTitleResolutionError("empty_target", "note target must not be empty");
  }
  return resolveByTitle(vault, title, platformDirsEnv, configPath, policy);
}

/**
 * Unwrap `[[...]]` brackets (if present) and drop the `|alias` and
 * `#anchor` suffixes, WITHOUT collapsing folder segments via
 * `basename()` - this local mirror of `wikilink.ts`'s private
 * `stripBasenameDecoration` is needed so the "does this target
 * contain a folder path" check below sees the un-collapsed target.
 * `normaliseWikilinkTarget` cannot be reused for this check because it
 * always collapses to a basename.
 */
function extractTargetBody(raw: string): string {
  let s = raw.trim();
  const wm = ANCHORED_WIKILINK_RE.exec(s);
  if (wm) s = wm[1]!.trim();
  const pipe = s.indexOf("|");
  if (pipe >= 0) s = s.slice(0, pipe).trim();
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(0, hash).trim();
  return s;
}

/** A Windows path that depends on the current directory of a drive, such as `C:note.md`. */
const DRIVE_RELATIVE_RE = /^([A-Za-z]:)(?![\\/])/;

/** The platform whose paths may carry a drive prefix. */
const WINDOWS_PLATFORM = "win32";

/** `relPath` with a same-drive Windows prefix removed; other platforms leave it as is. */
function vaultRelativePath(vault: string, relPath: string): string {
  return process.platform === WINDOWS_PLATFORM ? withoutVaultDrive(vault, relPath) : relPath;
}

/**
 * `relPath` without a drive prefix that names the drive of `vaultRoot`:
 * such a path resolves inside the vault, as a path without the prefix. A
 * prefix that names another drive leaves the vault and is refused.
 */
export function withoutVaultDrive(vaultRoot: string, relPath: string): string {
  const drive = DRIVE_RELATIVE_RE.exec(relPath)?.[1];
  if (drive === undefined) return relPath;
  if (win32.parse(vaultRoot).root.slice(0, 2).toLowerCase() !== drive.toLowerCase()) {
    throw new Error(`note path resolves outside the vault: ${relPath}`);
  }
  return relPath.slice(drive.length);
}

/**
 * The note path of a marker or a target under `vault`, through the
 * explicit-context form of the paths door. A path read from the text of a
 * note can be drive-relative on Windows, which that form refuses, so the
 * prefix is judged here first. The vault root is the caller's absolute one:
 * that form refuses a blank or relative root, which is never read against
 * the working folder of the process.
 */
export function resolveVaultNotePath(
  vault: string,
  relPath: string,
  options?: ResolveNotePathOptions,
): string {
  const inVault = vaultRelativePath(vault, relPath);
  return resolveNotePathIn({ vaultRoot: vault }, inVault, options);
}

function resolveByPath(vault: string, body: string): string {
  let relPath = body
    .split(sep)
    .join("/")
    .replace(/^\/+|\/+$/g, "");
  if (!relPath.toLowerCase().endsWith(".md")) {
    relPath = `${relPath}.md`;
  }
  let inVault: string;
  try {
    inVault = vaultRelativePath(vault, relPath);
    resolveNotePathIn({ vaultRoot: vault }, inVault, { mustExist: true });
  } catch {
    throw new NoteTitleResolutionError("path_not_found", `note not found at path: ${relPath}`);
  }
  return inVault;
}

function resolveByTitle(
  vault: string,
  title: string,
  platformDirsEnv: PlatformDirsEnv,
  configPath: string,
  policy: NoteWalkPolicy,
): string {
  const candidates = collectNoteBasenames(vault, platformDirsEnv, configPath, policy)
    .filter((entry) => entry.title === title)
    .map((entry) => entry.relPath)
    .toSorted((a, b) => a.localeCompare(b));

  if (candidates.length === 0) {
    throw new NoteTitleResolutionError(
      "not_found",
      `no note matched title "${title}" across the configured note paths`,
    );
  }
  if (candidates.length > 1) {
    throw new NoteTitleResolutionError(
      "ambiguous",
      `title "${title}" matches more than one note - candidates: ${candidates.join(", ")}`,
      candidates,
    );
  }
  return candidates[0]!;
}

interface NoteBasenameEntry {
  /** Vault-relative POSIX path of the note. */
  readonly relPath: string;
  /** Filename minus the trailing `.md` extension. */
  readonly title: string;
}

/**
 * Enumerate every `.md` file under the configured `notes.read_paths`
 * roots, honouring `vault.ignore_paths` exclusion plus a hard skip of
 * the `Brain/` machinery root - the same effective rule set
 * `scanInline` applies (see module doc for why this is a mirror, not
 * an import).
 */
function collectNoteBasenames(
  vault: string,
  platformDirsEnv: PlatformDirsEnv,
  configPath: string,
  policy: NoteWalkPolicy,
): ReadonlyArray<NoteBasenameEntry> {
  const roots = resolveNoteRoots(vault, configPath, platformDirsEnv, policy);
  if (roots.length === 0) return [];

  const rules = buildNoteWalkRules(vault, configPath, policy);

  const out: NoteBasenameEntry[] = [];
  for (const { relPath } of walkMarkdownFiles(vault, roots, rules, policy)) {
    const segments = relPath.split("/");
    const filename = segments[segments.length - 1]!;
    const title = filename.endsWith(".md") ? filename.slice(0, -".md".length) : filename;
    out.push({ relPath, title });
  }
  return out;
}
