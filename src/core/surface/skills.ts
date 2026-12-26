/**
 * Skill discovery (Agent Surface Suite).
 *
 * Open Second Brain ships agent skills as `skills/<name>/SKILL.md`
 * inside the plugin checkout; an operator can add vault-local skills
 * under `<vault>/Brain/skills/`. Discovery is read-only and fail-soft:
 * a missing root or an unreadable skill directory yields nothing and
 * never crashes a session. File access inside a skill directory is
 * path-traversal-guarded - agents read skill content, not the host
 * filesystem.
 *
 * For a caller below local reach a skill marked private, or one whose mark
 * cannot be read, does not exist, and an open one is read without its
 * private regions ({@link fileForCaller}).
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";

import type { FrontmatterValue } from "../text/index.ts";
import {
  isRemotelyReadable,
  KEY_VALUE_RE,
  matchFrontmatterBlock,
  remoteDenyVisibilityTokens,
  TRANSPORT_REACH,
} from "../paths/index.ts";
import { privateWithheld, withPrivateShown } from "../store/caller-reach.ts";
import { textAtReach } from "../store/lane-reach-guard.ts";
import { SKILL_FILE_NAME } from "../brain/path-constants.ts";
import { insideWithheldSkill, parseFrontmatterText } from "../vault.ts";
import { firstLine } from "./descriptor.ts";
import { defaultSkillsDir } from "./skills-dir.ts";

export type SkillErrorCode = "NOT_FOUND" | "INVALID_PATH";

export class SkillError extends Error {
  readonly code: SkillErrorCode;
  constructor(code: SkillErrorCode, message: string) {
    super(message);
    this.name = "SkillError";
    this.code = code;
  }
}

export interface SkillEntry {
  /** Frontmatter `name`, falling back to the directory name. */
  readonly name: string;
  /** Frontmatter `description`, falling back to the first body line. */
  readonly description: string;
  /**
   * Flattened trigger keywords from frontmatter `triggers` field.
   * Empty string when no triggers are declared.
   */
  readonly triggers: string;
  /**
   * Present only on a retired skill: the reason its author gave in the
   * frontmatter `deprecated` field, or `true` without one. A retired skill
   * is listed and read, never offered.
   */
  readonly deprecated?: true | string;
  /** Absolute path to the skill directory. */
  readonly path: string;
  /** Absolute path to the SKILL.md file. */
  readonly skillFile: string;
  /**
   * Absolute paths of same-named skill directories this entry overrode, in
   * discovery order (earliest first). Empty means discovery checked and
   * found nothing shadowed; `undefined` means the entry did not come from
   * {@link discoverSkills} and therefore carries no shadow information at
   * all. Those are different answers and are not collapsed.
   */
  readonly shadowed?: ReadonlyArray<string>;
}

/**
 * A {@link SkillEntry} that came out of {@link discoverSkills}, where the
 * shadow list is always present. Narrowing it here means a caller reading
 * discovery output never needs a fallback for a field discovery always sets -
 * and a fallback there would be exactly the "absent read as empty" collapse
 * the optional field exists to prevent.
 */
export interface DiscoveredSkill extends SkillEntry {
  readonly shadowed: ReadonlyArray<string>;
}

export interface SkillRootsOptions {
  /** Plugin checkout root containing `skills/`. */
  readonly repoRoot?: string | null;
  /**
   * Vault root. With no `skillsDir`, the default skills root is
   * `defaultSkillsDir(vault)`: `Brain/skills/` on an unswitched machine,
   * `<vault>/skills/` on a store-only one (a vault with no `Brain/` tree
   * included), the device-local skills folder with no vault (that folder
   * is searched even when `vault` is omitted).
   */
  readonly vault?: string | null;
  /**
   * Explicit skills directory override. When set, takes precedence over
   * the default skills root above, letting operators point the skill
   * surface at an external directory (e.g. `~/.hermes/skills/`) without
   * symlinks. Supports ~ expansion via the caller.
   */
  readonly skillsDir?: string | null;
}

/** Existing skill roots in precedence order (repo first, vault last). */
export function skillRoots(opts: SkillRootsOptions): string[] {
  const candidates: string[] = [];
  if (opts.repoRoot) candidates.push(join(opts.repoRoot, "skills"));
  if (opts.skillsDir) {
    candidates.push(opts.skillsDir);
  } else {
    // The vault-local skills, or a no-vault machine's device-local ones.
    candidates.push(defaultSkillsDir(opts.vault ?? null));
  }
  return candidates.filter((root) => {
    try {
      return statSync(root).isDirectory();
    } catch {
      return false;
    }
  });
}

/**
 * Flatten the frontmatter `triggers` field into a space-separated
 * keyword string. The vault frontmatter parser yields only the two
 * shapes a SKILL.md author can write - a scalar string or an inline
 * array - so those are the cases handled:
 *
 *   triggers: "research lookup <word>"      → "research lookup <word>"
 *   triggers: [research, lookup, <word>]    → "research lookup <word>"
 *
 * where `<word>` is a keyword in any script, kept as written.
 *
 * A non-string scalar (number/boolean) is not a meaningful keyword
 * source and flattens to the empty string.
 */
function flattenTriggers(raw: FrontmatterValue): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) return raw.join(" ");
  return "";
}

/**
 * Read the frontmatter `deprecated` field: the reason, `true` for a mark
 * without one, or `undefined` when the skill is not retired (`false` or an
 * empty value, which YAML also writes as `null` and `~`).
 *
 * The parser yields strings and lists of strings only, so `True` and a
 * number arrive as text. It keeps one line per field: of a block scalar
 * only the sign (`>`, `|-`) is left, which retires the skill but is no
 * reason to show.
 */
function readDeprecated(raw: FrontmatterValue): true | string | undefined {
  const parts = Array.isArray(raw) ? raw : [String(raw)];
  const reason = parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(", ");
  if (/^(?:false|null|~)?$/i.test(reason)) return undefined;
  if (/^(?:true|[>|][-+\d]*)$/i.test(reason)) return true;
  return reason;
}

/** A one-line value without the comment behind it. Quotes and a list keep a `#`. */
function withoutComment(value: string): string {
  const text = value.trim();
  const whole =
    /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|\[(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\]"'])*\])(?=[ \t]+#|$)/.exec(
      text,
    );
  if (whole !== null) return whole[0];
  const comment = text.search(/(?<![^ \t])#/);
  return comment === -1 ? text : text.slice(0, comment).trimEnd();
}

/** An item of a list written one to a line, and its text. */
const LIST_ITEM_RE = /^\s*-(?:\s+(.*)|)$/;

/** The key and the value of a front matter line, as the parser reads them. */
const fieldOf = (line: string) => KEY_VALUE_RE.exec(line.trim());

const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * The `deprecated` value of a skill whose front matter holds one. The parser
 * keeps a comment in the value and drops a text that starts on the next
 * line, so both are settled here before it reads the field. The line is
 * found as the parser finds it: the last one, at any depth.
 */
function deprecatedValue(raw: string): FrontmatterValue {
  const text = raw.replace(/^\uFEFF/, "");
  const lines = (matchFrontmatterBlock(text)?.block ?? "").split(/\r?\n/);
  const at = lines.findLastIndex((line) => fieldOf(line)?.[1] === "deprecated");
  if (at !== -1) {
    let value = withoutComment(fieldOf(lines[at]!)![2]!);
    if (value === "") {
      const below = lines.slice(at + 1).filter((line) => !/^\s*(?:#.*)?$/.test(line));
      const end = below.findIndex((line) => indentOf(line) <= indentOf(lines[at]!));
      if (LIST_ITEM_RE.test(below[0] ?? "")) {
        const past = below.findIndex((line) => !LIST_ITEM_RE.test(line));
        const items = below.slice(0, past === -1 ? below.length : past);
        const texts = items.map((line) => withoutComment(LIST_ITEM_RE.exec(line)![1] ?? ""));
        lines.splice(at + 1, lines.length, ...texts.map((text) => `- ${text}`));
      } else {
        const wrapped = below.slice(0, end === -1 ? below.length : end);
        value = withoutComment(wrapped.map((line) => line.trim()).join(" "));
      }
    }
    lines[at] = `deprecated: ${value}`;
  }
  return parseFrontmatterText(`---\n${lines.join("\n")}\n---\n`)[0]["deprecated"] ?? "";
}

/**
 * The text of a file of a skill as the caller of the work running now may
 * read it, by the rule of every page: `null` when it is withheld.
 */
function fileForCaller(path: string): string | null {
  const text = readFileSync(path, "utf8");
  if (!privateWithheld()) return text;
  const tokens = remoteDenyVisibilityTokens(parseFrontmatterText(text)[0]);
  return isRemotelyReadable(tokens, TRANSPORT_REACH.remote) ? textAtReach(text) : null;
}

/** The text of a `SKILL.md`; one that cannot be read is an empty page on this machine alone. */
function skillPage(skillFile: string): string | null {
  try {
    return fileForCaller(skillFile);
  } catch {
    return privateWithheld() ? null : "";
  }
}

/**
 * Whether a link in the place of `file` leads out of the skill at `folder`, or
 * one in the place of either leads into a withheld skill: the text there says
 * nothing of itself. The folders are asked up to `root`, which holds the skills.
 */
function leadsAway(root: string, folder: string, file: string): boolean {
  try {
    const dir = realpathSync(folder);
    const real = realpathSync(file);
    return !real.startsWith(dir + sep) || insideWithheldSkill(root)(file);
  } catch {
    return true;
  }
}

function readSkillEntry(root: string, dir: string): DiscoveredSkill | null {
  const path = join(root, dir);
  const skillFile = join(path, SKILL_FILE_NAME);
  if (!existsSync(skillFile)) return null;
  if (privateWithheld() && leadsAway(root, path, skillFile)) return null;
  const text = skillPage(skillFile);
  if (text === null) return null;
  const [meta, body] = parseFrontmatterText(text);
  const metaName = typeof meta["name"] === "string" ? meta["name"].trim() : "";
  const metaDescription = typeof meta["description"] === "string" ? meta["description"].trim() : "";
  const rawTriggers = meta["triggers"];
  const triggers = rawTriggers !== undefined ? flattenTriggers(rawTriggers) : "";
  const deprecated =
    meta["deprecated"] === undefined ? undefined : readDeprecated(deprecatedValue(text));
  return Object.freeze({
    name: metaName.length > 0 ? metaName : dir,
    description: metaDescription.length > 0 ? metaDescription : firstBodyLine(body),
    triggers,
    ...(deprecated !== undefined ? { deprecated } : {}),
    path,
    skillFile,
    shadowed: Object.freeze([] as string[]),
  });
}

/** First non-empty, non-heading line of the SKILL.md body. */
function firstBodyLine(body: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    return firstLine(trimmed);
  }
  return "";
}

/**
 * Discover skills across roots. A later root overrides an earlier one
 * on name collision (vault-local skills shadow shipped ones). Output
 * is sorted by name. Fail-soft: unreadable roots/directories skip.
 *
 * The override RETAINS the loser: the winning entry lists every path it
 * shadowed in `shadowed`, so an operator reading a surprising skill body can
 * see that a second copy exists and where it lives. Dropping that path was
 * the whole of the defect - the collapse itself is correct and deliberate.
 *
 * Directory entries are sorted within each root so a collision between two
 * same-named skills in ONE root resolves the same way on every filesystem;
 * `readdirSync` order is not specified, and an unordered winner would make
 * both the surviving entry and the recorded shadow list arbitrary.
 */
export function discoverSkills(roots: ReadonlyArray<string>): DiscoveredSkill[] {
  const byName = new Map<string, DiscoveredSkill>();
  for (const root of roots) {
    let dirs: string[];
    try {
      dirs = readdirSync(root)
        .filter((d) => {
          try {
            return statSync(join(root, d)).isDirectory();
          } catch {
            return false;
          }
        })
        .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    } catch {
      continue;
    }
    for (const dir of dirs) {
      try {
        const entry = readSkillEntry(root, dir);
        if (entry === null) continue;
        const shadowedEntry = byName.get(entry.name);
        byName.set(
          entry.name,
          shadowedEntry === undefined
            ? entry
            : Object.freeze({
                ...entry,
                shadowed: Object.freeze([...shadowedEntry.shadowed, shadowedEntry.path]),
              }),
        );
      } catch {
        // One malformed skill never hides the rest.
      }
    }
  }
  return [...byName.values()].toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The names discovery leaves out for the caller of the work running now: of
 * skills it may not read, unless an open one goes by the same name. Empty on
 * this machine.
 */
export function withheldSkillNames(
  roots: ReadonlyArray<string>,
  shown: ReadonlyArray<SkillEntry>,
): ReadonlySet<string> {
  if (!privateWithheld()) return new Set();
  const names = new Set(withPrivateShown(() => discoverSkills(roots)).map(({ name }) => name));
  for (const { name } of shown) names.delete(name);
  return names;
}

/**
 * Read a file inside a skill directory. Default: SKILL.md. A relative
 * `filePath` may name an auxiliary file (reference docs, templates)
 * but can never escape the skill directory. A file the caller may not read
 * is not found: one that is withheld, one of a withheld skill inside this one,
 * and, below local reach, one that a link leads out of the skill.
 */
export function readSkillFile(entry: SkillEntry, filePath?: string): string {
  if (filePath === undefined) return shownFile(entry.skillFile, SKILL_FILE_NAME);
  if (isAbsolute(filePath)) {
    throw new SkillError("INVALID_PATH", "skill file path must be relative");
  }
  const abs = resolve(entry.path, filePath);
  if (abs !== entry.path && !abs.startsWith(entry.path + sep)) {
    throw new SkillError("INVALID_PATH", "skill file path must stay inside the skill directory");
  }
  if (!existsSync(abs)) {
    throw notFound(filePath);
  }
  // Re-check after symlink resolution: a link inside the skill
  // directory must not smuggle reads outside it.
  const realDir = realpathSync(entry.path);
  const realTarget = realpathSync(abs);
  if (realTarget !== realDir && !realTarget.startsWith(realDir + sep)) {
    if (privateWithheld()) throw notFound(filePath);
    throw new SkillError("INVALID_PATH", "skill file path must stay inside the skill directory");
  }
  // The file, or a folder asked for as one, may be of a skill inside this one.
  const inside = join(realTarget, SKILL_FILE_NAME);
  if (privateWithheld() && insideWithheldSkill(realDir)(inside)) throw notFound(filePath);
  return shownFile(realTarget, filePath);
}

const notFound = (named: string): SkillError =>
  new SkillError("NOT_FOUND", `skill file not found: ${named}`);

function shownFile(path: string, named: string): string {
  let text: string | null;
  try {
    text = fileForCaller(path);
  } catch (error) {
    // Why it cannot be read would say that it is there.
    if (!privateWithheld()) throw error;
    text = null;
  }
  if (text === null) throw notFound(named);
  return text;
}
