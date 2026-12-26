/**
 * Vault-root instruction file reader.
 *
 * Reads a user-authored Markdown file at the vault root (default
 * `VAULT.md`) and returns its content plus a vault-relative path.
 * `brain_context` surfaces this alongside the auto-generated
 * `active.md` so agents see operator-curated session context.
 *
 * Distinct from `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` which the
 * v0.10.16 instruction-file-ceiling check tracks - those are
 * runtime-injected by tools; this one is Open Second Brain's own
 * surface.
 */

import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

import { PRIVATE_REGION_PLACEHOLDER } from "../redactor.ts";
import { parseFrontmatterText } from "../vault.ts";
import { loadBrainConfig, resolveLinkGraph } from "./policy/config-exports.ts";

/** The longest purpose a handshake shows, in UTF-16 units. */
export const PURPOSE_MAX = 110;

/** The mark that opens a block of several lines, which the front matter reader does not follow. */
const BLOCK_MARK_RE = /^[|>][-+\d]*$/;

/** Characters that are not seen: those of no width and the controls that are no white space. */
const UNSEEN_RE = /(?:[\p{Default_Ignorable_Code_Point}\uFFF9-\uFFFB]|(?![\s\u0085])\p{Cc})+/gu;

/** Frozen result of {@link readVaultInstructionFile}. */
export interface VaultInstructionEntry {
  /** Vault-relative path of the file that was read. */
  readonly path: string;
  /** Full file content. */
  readonly content: string;
  /** Newline-delimited line count. Empty file = 0; trailing newline does not double-count. */
  readonly lines: number;
}

/** What a caller on another machine may see of the file. */
export interface VaultInstructionReach {
  /** Whether the caller may read the page at this vault-relative path. */
  readonly readable: (rel: string) => boolean;
  /** The text without its private regions. */
  readonly shown: (text: string) => string;
}

/**
 * Read the vault-root instruction file. Name defaults to the
 * `link_graph.vault_instruction_file` config slot (or `VAULT.md`
 * when not configured). Caller may override by passing `name`.
 *
 * Returns `null` when the file is absent, or when it is present but
 * refused by one of the boundary guards below (a symlink, a path that
 * resolves outside the vault, something that is not a regular file) -
 * in each of those cases the operator named something this reader will
 * not treat as an instruction file.
 *
 * Throws on a relative path that escapes the vault, an absolute-path
 * name, an empty name, and on a file that EXISTS but cannot be read.
 * The last one used to return `null` as well, which made an unreadable
 * instruction file indistinguishable from a vault that has none: the
 * field vanished from `brain_context` and the operator was told nothing.
 *
 * With `reach`, a file the caller may not read answers `null`, one that
 * cannot be read included: the caller is not told that there is a file.
 */
export function readVaultInstructionFile(
  vault: string,
  configPath: string,
  name?: string,
  reach?: VaultInstructionReach,
): VaultInstructionEntry | null {
  const resolvedName = resolveName(vault, configPath, name);
  if (isAbsolute(resolvedName)) {
    throw new Error(
      `vault_instruction_file must be vault-relative, got absolute path: ${resolvedName}`,
    );
  }
  if (resolvedName.length === 0) {
    throw new Error("vault_instruction_file must not be empty");
  }
  if (resolvedName.split(/[\\/]/).includes("..")) {
    throw new Error(`vault_instruction_file must not contain '..' segments: ${resolvedName}`);
  }
  const full = join(vault, resolvedName);
  // A pipe or a device is refused before `readable` opens it: that read would never end.
  if (!existsSync(full) || !statSync(full).isFile()) return null;
  if (reach !== undefined && !reach.readable(resolvedName.replaceAll("\\", "/"))) return null;
  let content: string;
  try {
    // Resolve the vault root once so the boundary check is
    // immune to the vault path itself being a symlink.
    const vaultReal = realpathSync(vault);
    // Reject symlinks at the candidate path - a symlink at
    // `<vault>/VAULT.md` pointing outside the vault would
    // otherwise bypass the relative-path guards via the
    // symlink-following `statSync` + `readFileSync` below.
    if (lstatSync(full).isSymbolicLink()) return null;
    const fullReal = realpathSync(full);
    const rel = relative(vaultReal, fullReal);
    if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      return null;
    }
    const st = statSync(fullReal);
    if (!st.isFile()) return null;
    content = readFileSync(fullReal, "utf8");
  } catch (err) {
    // `existsSync` already said the file is there, so this is a failure
    // to read it rather than an absence. Reporting it as `null` would
    // put a permission error and an empty vault on the same wire.
    throw new Error(
      `vault instruction file ${full} could not be read: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  if (reach !== undefined) content = reach.shown(content);
  const lines = countLines(content);
  return Object.freeze({
    path: resolvedName,
    content,
    lines,
  });
}

/**
 * The `purpose` the front matter of the instruction file names, as it is
 * written there; `null` without a file or a field that is text. Throws as
 * {@link readVaultInstructionFile} does.
 */
export function readVaultPurpose(
  vault: string,
  configPath: string,
  reach?: VaultInstructionReach,
): string | null {
  const file = readVaultInstructionFile(vault, configPath, undefined, reach);
  if (file === null) return null;
  const purpose = parseFrontmatterText(file.content)[0]["purpose"];
  return typeof purpose === "string" ? purpose : null;
}

/** What `line` says besides the marks that stand for private regions. */
const saidIn = (line: string): string => line.replaceAll(PRIVATE_REGION_PLACEHOLDER, "").trim();

/**
 * `raw` as one line of at most {@link PURPOSE_MAX} characters that can stand
 * in double quotation marks, cut at a word unless that leaves nothing said;
 * `null` when nothing is said at all.
 * `shown` gives a text as the caller may see it. It gets the text as written,
 * where a folder with two spaces in its name still reads as that folder, and
 * the whole line, because a path that is cut is not recognised. Nor is one that
 * is joined to a word once an unseen character is gone: a text with such
 * characters in which `tells` finds a place of the host is no purpose.
 */
export function purposeLine(
  raw: string,
  shown: (text: string) => string = (text) => text,
  tells: (text: string) => boolean = () => false,
): string | null {
  const seen = raw.replace(UNSEEN_RE, "");
  if (seen !== raw && tells(seen)) return null;
  // Nothing unseen is left for `shown` to stumble over: with a path it was refused above.
  // `\s` does not hold U+0085, and a path beside it would not be recognised.
  const whole = shown(seen.replaceAll("\u0085", " "))
    .replace(/\s+/gu, " ")
    .replaceAll('"', "'")
    .trim();
  const line = shown(whole);
  const said = saidIn(line);
  if (said === "" || BLOCK_MARK_RE.test(said)) return null;
  if (line.length <= PURPOSE_MAX) return line;
  const words = line.slice(0, Math.max(line.lastIndexOf(" ", PURPOSE_MAX), 0));
  if (saidIn(words) !== "") return words;
  const splits = /[\uD800-\uDBFF]/.test(line.charAt(PURPOSE_MAX - 1));
  return line.slice(0, splits ? PURPOSE_MAX - 1 : PURPOSE_MAX);
}

function resolveName(vault: string, configPath: string, override?: string): string {
  if (override !== undefined) return override.trim();
  try {
    const cfg = loadBrainConfig(vault, configPath);
    return resolveLinkGraph(cfg).vault_instruction_file;
  } catch {
    return "VAULT.md";
  }
}

function countLines(content: string): number {
  if (content.length === 0) return 0;
  // `\n` count == line count for both trailing-newline and
  // no-trailing-newline files. "line\nline\n" → 2; "line\nline" → 2.
  let count = 0;
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 0x0a) count++;
  }
  // Trailing chunk without `\n` still counts as a line.
  if (content.charCodeAt(content.length - 1) !== 0x0a) count++;
  return count;
}
