/**
 * Which skills of this package Claude Code offers in a vault: its own list of
 * plugins says whether ours is enabled and from which folder it is loaded,
 * and the skill folders there are compared with the shipped ones.
 *
 * The list holds every installation of the machine. For a vault count those
 * without a project (the user's and the organization's) and those whose
 * project is the vault itself: Claude Code reads the settings of a project
 * only in its own folder and installs a plugin for each project by itself.
 * `enabled` follows from the settings of the folder the program is started
 * in, so the caller asks it in the vault.
 *
 * What the program writes is untrusted: only paths of it reach a detail, on
 * one line and cut.
 */

import { readdirSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { realOrResolved, samePath } from "./launcher-layout.ts";

/** The command that lists the plugins; an array with one object per installation. */
export const PLUGIN_LIST_COMMAND: ReadonlyArray<string> = Object.freeze([
  "claude",
  "plugin",
  "list",
  "--json",
]);

/** The id of our plugin, from whichever marketplace: `name@marketplace`. */
const PLUGIN_ID_RE = /^open-second-brain@[\w.-]{1,64}$/;

/** The scopes Claude Code installs a plugin in; an update is told which one it is for. */
const PLUGIN_SCOPES: ReadonlySet<unknown> = new Set(["user", "project", "local", "managed"]);

const SKILLS_FOLDER = "skills";
const SKILL_FILE = "SKILL.md";

/** The codes with which the file system says that there is no such file. */
const NO_FILE_CODES: ReadonlySet<string | undefined> = new Set(["ENOENT", "ENOTDIR"]);

/** The length of a path or a reason in a detail. */
const MAX_TEXT_CHARS = 300;

export interface SkillVisibility {
  /**
   * `offered`: Claude Code loads a copy with every shipped skill. `hidden`: it
   * does not offer the named ones. `unknown`: it was asked, and the answer
   * does not tell.
   */
  readonly state: "offered" | "hidden" | "unknown";
  readonly detail: string;
}

export interface SkillVisibilityRequest {
  readonly vault: string;
  /** The folder of the running package, whose skills are the shipped ones. */
  readonly packageRoot: string;
  /** Run {@link PLUGIN_LIST_COMMAND} in the vault. A missing program rejects with `ENOENT`. */
  readonly ask: () => Promise<{ readonly exitCode: number; readonly stdout: string }>;
}

/** One installation of our plugin that counts for the vault. */
interface Installation {
  readonly id: string;
  /** Where it is installed; null when the list names no scope this check knows. */
  readonly scope: string | null;
  readonly enabled: boolean;
  /** Where the plugin is loaded from. */
  readonly folder: string;
  /** Whether that is the folder of its marketplace and no installed copy. */
  readonly inPlace: boolean;
  /** Whether Claude Code reports errors about it. */
  readonly failed: boolean;
}

/**
 * The skills Claude Code offers in the vault, or `null` when it is not
 * installed or holds no installation of ours that counts there.
 */
export async function claudeCodeSkills(
  request: SkillVisibilityRequest,
): Promise<SkillVisibility | null> {
  const command = PLUGIN_LIST_COMMAND.join(" ");
  let answer: { readonly exitCode: number; readonly stdout: string };
  try {
    answer = await request.ask();
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    const reason = err instanceof Error ? err.message : String(err);
    return unknown(`"${command}" gave no answer: ${skillTextLine(reason)}`);
  }
  if (answer.exitCode !== 0) return unknown(`"${command}" ended with ${answer.exitCode}`);
  const installations = installationsFor(request.vault, answer.stdout);
  if (installations === null) {
    return unknown(`the answer of "${command}" is not the list this check knows`);
  }
  if (installations.length === 0) return null;

  const shipped = shippedSkills(request.packageRoot);
  if (shipped.length === 0) {
    return unknown(`${skillTextLine(request.packageRoot)} holds no skills to compare with`);
  }
  const vault = skillTextLine(request.vault);
  const enabled = installations.filter((installation) => installation.enabled);
  if (enabled.length === 0) {
    const { id } = installations[0]!;
    return {
      state: "hidden",
      detail:
        `the plugin ${id} is disabled, so these skills are not offered: ${shipped.join(", ")}; ` +
        `fix: run "claude plugin enable ${id}" in ${vault}`,
    };
  }
  return comparedSkills(shipped, enabled, vault);
}

const unknown = (why: string): SkillVisibility => ({
  state: "unknown",
  detail: `unknown, because ${why}`,
});

/** The verdict on the folders the enabled plugin may be loaded from. */
function comparedSkills(
  shipped: ReadonlyArray<string>,
  enabled: ReadonlyArray<Installation>,
  vault: string,
): SkillVisibility {
  const folders = [...new Set(enabled.map(({ folder }) => folder))];
  const where = folders.map(skillTextLine).join(" and ");
  const missing: string[] = [];
  const open: string[] = [];
  for (const skill of shipped) {
    const held = folders.map((folder) => holdsSkill(folder, skill));
    if (held.every((there) => there === false)) missing.push(skill);
    else if (held.some((there) => there !== true)) open.push(skill);
  }
  if (missing.length > 0) {
    // Every folder lacks them, and Claude Code may load any of these.
    const steps = enabled.map(({ id, scope, inPlace, folder }) => {
      if (inPlace) return `bring the plugin in ${skillTextLine(folder)} up to date`;
      const update = `claude plugin update ${id}${scope === null ? "" : ` --scope ${scope}`}`;
      return `run "${update}" in ${vault}, or install the plugin again when it is current`;
    });
    const fix = [...new Set(steps)].join(", and ");
    return {
      state: "hidden",
      detail:
        `these skills are missing in ${where} and are not offered: ${missing.join(", ")}; ` +
        `fix: ${fix}, then start Claude Code again`,
    };
  }
  if (open.length > 0) {
    return unknown(
      `these skills could not be found in every folder the plugin may be loaded from ` +
        `(${where}): ${open.join(", ")}`,
    );
  }
  if (enabled.some(({ failed }) => failed)) {
    return unknown(`Claude Code reports errors about the plugin; "claude plugin list" shows them`);
  }
  return { state: "offered", detail: `${shipped.length} shipped skills are offered from ${where}` };
}

/**
 * The skills of the package at `root`: the folders of `skills` that hold a
 * `SKILL.md`. One that cannot be looked at counts, so that it is compared.
 */
function shippedSkills(root: string): ReadonlyArray<string> {
  let names: ReadonlyArray<string>;
  try {
    names = readdirSync(join(root, SKILLS_FOLDER));
  } catch {
    return [];
  }
  return names.filter((name) => holdsSkill(root, name) !== false).toSorted();
}

/** Whether the plugin folder `root` holds the skill; `null` when it cannot be looked at. */
function holdsSkill(root: string, name: string): boolean | null {
  try {
    return statSync(join(root, SKILLS_FOLDER, name, SKILL_FILE)).isFile();
  } catch (err) {
    return NO_FILE_CODES.has((err as NodeJS.ErrnoException).code) ? false : null;
  }
}

/**
 * The installations of ours in the answer that count for `vault`; `null` when
 * the answer is no list, or an entry of ours lacks what is documented for it.
 */
function installationsFor(vault: string, answer: string): ReadonlyArray<Installation> | null {
  let list: unknown;
  try {
    list = JSON.parse(answer);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const project = realOrResolved(vault);
  const found: Installation[] = [];
  for (const entry of list as ReadonlyArray<unknown>) {
    if (entry === null || typeof entry !== "object") return null;
    const { id, scope, enabled, installPath, readFromFolder, projectPath, errors } =
      entry as Readonly<Record<string, unknown>>;
    if (typeof id !== "string") return null;
    if (!PLUGIN_ID_RE.test(id)) continue;
    if (projectPath !== undefined) {
      if (typeof projectPath !== "string") return null;
      if (!samePath(realOrResolved(projectPath), project)) continue;
    }
    const folder = readFromFolder ?? installPath;
    if (typeof enabled !== "boolean" || typeof folder !== "string" || !isAbsolute(folder)) {
      return null;
    }
    found.push({
      id,
      scope: PLUGIN_SCOPES.has(scope) ? (scope as string) : null,
      enabled,
      folder,
      inPlace: typeof readFromFolder === "string",
      failed: Array.isArray(errors) && errors.length > 0,
    });
  }
  return found;
}

/** `text` on one line, without control characters and cut to {@link MAX_TEXT_CHARS}. */
export function skillTextLine(text: string): string {
  const line = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return line.length > MAX_TEXT_CHARS ? `${line.slice(0, MAX_TEXT_CHARS)}...` : line;
}
