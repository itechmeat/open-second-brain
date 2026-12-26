/**
 * Health checks for vault, config, and plugin manifests.
 *
 * Mirrors `src/open_second_brain/doctor.py`. Each `check*` returns a
 * `CheckResult` so callers can aggregate them or surface them through MCP /
 * Hermes / OpenClaw without taking on doctor's logic themselves.
 */

import { callerCwd } from "./runtime/connection-context.ts";
import { checkLauncher, runningRoot } from "./install/launcher-check.ts";
import { isWindows, processDirsEnv } from "./runtime/platform-dirs.ts";
import type { PlatformDirsEnv } from "./paths/index.ts";
import {
  chmodSync,
  existsSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeSync,
  closeSync,
  type Stats,
} from "node:fs";
import { dirname, join } from "node:path";

import { resolvePartnerCodegraphDisabled } from "./config.ts";
import { statOrAbsent } from "./fs-utils.ts";
import { BRAIN_ROOT_REL } from "./fs/index.ts";
import { lookAtDirectory, unexaminablePath } from "./fs/index.ts";
import { checkCodegraph, type CodegraphCheckOptions } from "./project-history/partner/codegraph.ts";
import type { CheckResult } from "./types.ts";

/**
 * Shipped plugin manifests are generated artifacts, not hand-edited files, so
 * a missing / malformed / schema-invalid manifest is repaired by re-syncing
 * the plugin checkout rather than a bespoke per-file edit.
 */
const MANIFEST_FIX = "o2b update";

export function checkVaultWriteable(vault: string): CheckResult {
  // Not `existsSync`: a vault below a parent this process cannot traverse
  // is not a missing one, and `mkdir -p` is no remedy for it.
  const look = lookAtDirectory(vault);
  if (look === "absent") {
    return {
      name: "vault_writeable",
      ok: false,
      message: `vault directory missing: ${vault}`,
      fix: `mkdir -p "${vault}"`,
    };
  }
  if (look !== "present") {
    return {
      name: "vault_writeable",
      ok: false,
      message: unexaminablePath(vault, vault, look.failed).message,
      fix: `chmod u+rwx "${vault}"`,
    };
  }
  // The folder that decides the layout: a Brain/ at mode 000 stats fine and
  // refuses every look inside it, so every reader of it fails.
  const brain = join(vault, BRAIN_ROOT_REL);
  const brainLook = lookAtDirectory(brain);
  if (brainLook !== "present" && brainLook !== "absent") {
    return {
      name: "vault_writeable",
      ok: false,
      message: unexaminablePath(vault, brain, brainLook.failed).message,
      fix: `chmod u+rwx "${brain}"`,
    };
  }
  const probe = join(vault, ".open-second-brain-doctor-test");
  try {
    const fd = openSync(probe, "w");
    closeSync(fd);
    rmSync(probe);
  } catch (exc) {
    return {
      name: "vault_writeable",
      ok: false,
      message: `cannot write to vault: ${(exc as Error).message ?? exc}`,
      fix: `chmod u+rwx "${vault}"`,
    };
  }
  return { name: "vault_writeable", ok: true, message: `vault exists and is writable: ${vault}` };
}

export function checkConfigWriteable(config: string): CheckResult {
  let createdForCheck = false;
  try {
    const dir = dirname(config);
    const dirExisted = existsSync(dir);
    mkdirSync(dir, { recursive: true, mode: process.platform === "win32" ? undefined : 0o700 });
    if (!dirExisted && process.platform !== "win32") chmodSync(dir, 0o700);
    if (!existsSync(config)) createdForCheck = true;
    const fd = openSync(config, "a", 0o600);
    if (createdForCheck && process.platform !== "win32") fchmodSync(fd, 0o600);
    writeSync(fd, "");
    closeSync(fd);
    if (createdForCheck) rmSync(config);
  } catch (exc) {
    return {
      name: "config_writeable",
      ok: false,
      message: `cannot write config ${config}: ${(exc as Error).message ?? exc}`,
      fix: `mkdir -p "${dirname(config)}" && chmod u+rwx "${dirname(config)}"`,
    };
  }
  return { name: "config_writeable", ok: true, message: `config writable: ${config}` };
}

/**
 * Report a config file that grants group or other users access. Only its
 * owner and the superuser can change that, so a command is named only for a
 * file of the user `euid`, and for another file its owner. To the superuser
 * it says too that `o2b update` narrows that file, which it does.
 */
export function checkConfigPermissions(
  config: string,
  euid: number | undefined = process.geteuid?.(),
): CheckResult {
  if (process.platform === "win32") {
    return {
      name: "config_permissions",
      ok: true,
      message: "config permissions are not applicable on Windows",
    };
  }
  try {
    const stat = statSync(config, { throwIfNoEntry: false });
    if (stat === undefined) {
      return {
        name: "config_permissions",
        ok: true,
        message: `config permissions not checked; file missing: ${config}`,
      };
    }
    if (!stat.isFile()) {
      return {
        name: "config_permissions",
        ok: true,
        message: `config permissions not checked; not a file: ${config}`,
      };
    }
    // `o2b update` narrows a regular file only and leaves a symbolic link
    // alone, so it is named only where it would repair the file.
    const updateRepairs = lstatSync(config).isFile();
    if ((stat.mode & 0o077) !== 0 && stat.uid !== euid) {
      return {
        name: "config_permissions",
        ok: false,
        message:
          `config is accessible by group or others: ${config}; it belongs to user ${stat.uid}` +
          `${stat.uid === 0 ? " (root)" : ""}` +
          (euid === 0 && updateRepairs
            ? "; `o2b update` run as the superuser narrows it too"
            : ", so it is theirs to narrow"),
      };
    }
    if ((stat.mode & 0o077) !== 0) {
      return {
        name: "config_permissions",
        ok: false,
        message:
          `config is accessible by group or others: ${config}` +
          (updateRepairs ? "; `o2b update` also narrows it" : ""),
        fix: `chmod 600 "${config}"`,
      };
    }
    return {
      name: "config_permissions",
      ok: true,
      message: `config permissions are private: ${config}`,
    };
  } catch (exc) {
    return {
      name: "config_permissions",
      ok: false,
      message: `cannot inspect config permissions ${config}: ${(exc as Error).message ?? exc}`,
    };
  }
}

interface ManifestFileProblem {
  /** True when the path was examined and holds no usable file. */
  readonly absent: boolean;
  readonly message: string;
  readonly fix: string;
}

/**
 * Why `path` does not hold a readable manifest file, or null when it does.
 *
 * Doctor's whole output is the difference between a file that is not there
 * and a file that is there and wrong, so it is the one caller that must
 * not ask `isFile`: that probe answers `false` for an absent file AND for
 * one this process cannot stat at all - a parent directory without the
 * execute bit, a symlink loop - so a manifest sitting behind a permission
 * problem was reported as one that had never been generated, under a
 * `o2b update` remedy that regenerates it and changes nothing. The two
 * conditions carry different messages and different fixes.
 */
function manifestFileProblem(path: string): ManifestFileProblem | null {
  let stat: Stats | undefined;
  try {
    stat = statOrAbsent(path);
  } catch (exc) {
    return {
      absent: false,
      message: `unreadable: ${path} (${(exc as Error).message ?? exc})`,
      fix: `chmod u+r "${path}"`,
    };
  }
  if (stat?.isFile() === true) return null;
  return { absent: true, message: `missing: ${path}`, fix: MANIFEST_FIX };
}

interface JsonLoadResult {
  readonly result: CheckResult;
  readonly data: Record<string, unknown> | null;
}

function loadJsonManifest(path: string, name: string): JsonLoadResult {
  const problem = manifestFileProblem(path);
  if (problem !== null) {
    return {
      result: { name, ok: false, message: problem.message, fix: problem.fix },
      data: null,
    };
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (exc) {
    return {
      result: {
        name,
        ok: false,
        message: `invalid JSON: ${path} (${(exc as Error).message})`,
        fix: MANIFEST_FIX,
      },
      data: null,
    };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      result: { name, ok: false, message: `invalid manifest object: ${path}`, fix: MANIFEST_FIX },
      data: null,
    };
  }
  return {
    result: { name, ok: true, message: `valid: ${path}` },
    data: data as Record<string, unknown>,
  };
}

export function checkJsonManifest(path: string, name: string): CheckResult {
  return loadJsonManifest(path, name).result;
}

type FieldType = "string" | "list" | ["string", "list"];

function validateRequired(
  data: Record<string, unknown>,
  required: ReadonlyArray<readonly [string, FieldType]>,
): string[] {
  const problems: string[] = [];
  for (const [field, expected] of required) {
    if (!(field in data)) {
      problems.push(`missing ${field}`);
      continue;
    }
    const v = data[field];
    const ok = isOfType(v, expected);
    if (!ok) {
      problems.push(`${field} must be ${typeName(expected)}`);
      continue;
    }
    if (typeof v === "string" && v.trim() === "") {
      problems.push(`${field} must not be empty`);
    } else if (Array.isArray(v) && v.length === 0) {
      problems.push(`${field} must not be empty`);
    }
  }
  return problems;
}

function isOfType(v: unknown, expected: FieldType): boolean {
  if (expected === "string") return typeof v === "string";
  if (expected === "list") return Array.isArray(v);
  return typeof v === "string" || Array.isArray(v);
}

function typeName(expected: FieldType): string {
  if (expected === "string") return "str";
  if (expected === "list") return "list";
  return expected.map((t) => (t === "string" ? "str" : "list")).join("/");
}

export function checkCodexManifest(path: string): CheckResult {
  const { result, data } = loadJsonManifest(path, "codex_manifest");
  if (!data) return result;
  const problems = validateRequired(data, [
    ["name", "string"],
    ["version", "string"],
    ["description", "string"],
    ["skills", "string"],
    ["keywords", "list"],
  ]);
  if (problems.length > 0) {
    return {
      name: "codex_manifest",
      ok: false,
      message: `schema invalid: ${path} (${problems.join("; ")})`,
      fix: MANIFEST_FIX,
    };
  }
  return { name: "codex_manifest", ok: true, message: `valid Codex manifest: ${path}` };
}

export function checkClaudeManifest(path: string): CheckResult {
  const { result, data } = loadJsonManifest(path, "claude_manifest");
  if (!data) return result;
  const problems = validateRequired(data, [
    ["name", "string"],
    ["version", "string"],
    ["description", "string"],
  ]);
  for (const field of ["license", "repository", "homepage"]) {
    if (field in data && typeof data[field] !== "string") {
      problems.push(`${field} must be string`);
    }
  }
  if ("keywords" in data) {
    const kw = data["keywords"];
    if (!Array.isArray(kw) || !kw.every((k) => typeof k === "string")) {
      problems.push("keywords must be list of strings");
    }
  }
  if ("author" in data) {
    const author = data["author"];
    const authorName =
      typeof author === "object" && author !== null
        ? (author as Record<string, unknown>)["name"]
        : null;
    if (
      typeof author !== "object" ||
      author === null ||
      typeof authorName !== "string" ||
      authorName.trim() === ""
    ) {
      problems.push(
        "author must be an object with a non-empty 'name' field " +
          "(legacy string form is rejected by Claude 2.x)",
      );
    }
  }
  if ("commands" in data) {
    problems.push(
      "embedded 'commands' array is deprecated — author slash commands " +
        "as Markdown files under commands/ at plugin root instead",
    );
  }
  if (problems.length > 0) {
    return {
      name: "claude_manifest",
      ok: false,
      message: `schema invalid: ${path} (${problems.join("; ")})`,
      fix: MANIFEST_FIX,
    };
  }
  return { name: "claude_manifest", ok: true, message: `valid Claude manifest: ${path}` };
}

export function checkHermesManifest(path: string): CheckResult {
  const problem = manifestFileProblem(path);
  if (problem !== null) {
    return { name: "hermes_manifest", ok: false, message: problem.message, fix: problem.fix };
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (exc) {
    return {
      name: "hermes_manifest",
      ok: false,
      message: `invalid text: ${path} (${(exc as Error).message ?? exc})`,
      fix: MANIFEST_FIX,
    };
  }
  const required = ["name", "version", "description"];
  const missing: string[] = [];
  for (const field of required) {
    if (!new RegExp(`^${field}\\s*:`, "m").test(text)) missing.push(field);
  }
  if (missing.length > 0) {
    return {
      name: "hermes_manifest",
      ok: false,
      message: `schema invalid: ${path} (missing ${missing.join(", ")})`,
      fix: MANIFEST_FIX,
    };
  }
  return { name: "hermes_manifest", ok: true, message: `readable Hermes manifest: ${path}` };
}

export function checkOpenclawManifest(path: string): CheckResult {
  const { result, data } = loadJsonManifest(path, "openclaw_manifest");
  if (!data) return result;
  const problems: string[] = [];
  if (typeof data["id"] !== "string" || (data["id"] as string).trim() === "") {
    problems.push("missing or empty field 'id'");
  }
  const schema = data["configSchema"];
  if (typeof schema !== "object" || schema === null || Object.keys(schema).length === 0) {
    problems.push("missing or empty field 'configSchema'");
  }
  if (problems.length > 0) {
    return {
      name: "openclaw_manifest",
      ok: false,
      message: `schema invalid: ${path} (${problems.join("; ")})`,
      fix: MANIFEST_FIX,
    };
  }
  return { name: "openclaw_manifest", ok: true, message: `valid OpenClaw manifest: ${path}` };
}

/**
 * Validate the OpenClaw native packaging: a `package.json` with an
 * `openclaw.extensions` array of files that exist on disk.
 */
export function checkOpenclawInstallability(repoRoot: string): CheckResult[] {
  const results: CheckResult[] = [];
  const pkgPath = join(repoRoot, "package.json");
  const { result, data } = loadJsonManifest(pkgPath, "openclaw_package_json");
  results.push(result);
  if (!data) return results;

  const oc = (data["openclaw"] as Record<string, unknown> | undefined) ?? {};
  const extensions = oc["extensions"];
  if (!Array.isArray(extensions) || extensions.length === 0) {
    results.push({
      name: "openclaw_package_json_extensions",
      ok: false,
      message: "package.json missing or empty openclaw.extensions array",
      fix: MANIFEST_FIX,
    });
    return results;
  }
  results.push({
    name: "openclaw_package_json_extensions",
    ok: true,
    message: `package.json declares ${extensions.length} extension(s)`,
  });

  for (const entry of extensions) {
    if (typeof entry !== "string") {
      results.push({
        name: `openclaw_entry_invalid_${typeof entry}`,
        ok: false,
        message: `extension entry must be a string, got: ${typeof entry}`,
        fix: MANIFEST_FIX,
      });
      continue;
    }
    const entryPath = join(repoRoot, entry);
    const problem = manifestFileProblem(entryPath);
    if (problem === null) {
      results.push({
        name: `openclaw_entry_${entry}`,
        ok: true,
        message: `extension entry exists: ${entry}`,
      });
    } else {
      results.push({
        name: `openclaw_entry_${entry}`,
        ok: false,
        message: problem.absent
          ? `missing extension entry: ${entry}`
          : `extension entry ${entry} ${problem.message}`,
        fix: problem.fix,
      });
    }
  }
  return results;
}
export interface DoctorOptions {
  readonly vault: string;
  readonly config?: string | null;
  readonly repoRoot?: string | null;
  readonly cwd?: string;
  /**
   * The running code's root, for the `cli_launcher` check; the running
   * package's root by default, and `null` when a caller has none.
   */
  readonly root?: string | null;
  /**
   * The machine's folders, for the `cli_launcher` check; by default the
   * process's, with the home as the environment names it.
   */
  readonly dirs?: PlatformDirsEnv;
  /** The bin folder of the CLI entries, for the `cli_launcher` check; `~/.local/bin` by default. */
  readonly bindir?: string;
  readonly partner?: {
    readonly codegraph?: {
      /**
       * Turn the partner check off for this call. Left undefined - which
       * is what every caller in the tree passes - the switch is resolved
       * from the operator's environment and config by
       * {@link resolvePartnerCodegraphDisabled}, so the option has a
       * producer for all three callers of {@link doctor} rather than
       * being settable only in principle.
       */
      readonly disabled?: boolean;
      readonly scanExtraPaths?: ReadonlyArray<string>;
    };
  };
}

/**
 * Whether the operator turned the codegraph partner check off.
 *
 * An explicit caller option wins; otherwise the env var / config key pair
 * decides. A config that is PRESENT but unreadable makes that pair
 * unknowable, and this caller absorbs the {@link ConfigReadError} rather
 * than propagating it - the same trade `appendLogEvent` documents for the
 * device id, and for the same reason. `doctor()` exists to REPORT what an
 * install looks like; raising here would destroy the whole report,
 * including the `config_writeable` check that names the unreadable file
 * and prints the chmod that fixes it. The condition is not swallowed
 * anywhere else: every other caller of the config propagates it, the CLI
 * reports it by name, and the doctor's own config check reports it as a
 * failure whenever a config path was given.
 *
 * The fallback is the value that changes nothing - the check runs, exactly
 * as it did before the switch existed - never an invented "disabled" that
 * would silently stop consulting the partner on the strength of a file
 * nobody could read.
 */
function codegraphCheckDisabled(opts: DoctorOptions): boolean {
  const explicit = opts.partner?.codegraph?.disabled;
  if (explicit !== undefined) return explicit;
  try {
    return resolvePartnerCodegraphDisabled(opts.config ?? undefined);
  } catch {
    return false;
  }
}

/**
 * The process's folders with the home as the environment names it (HOME,
 * USERPROFILE on Windows), as the board's verbs read it: Bun fixes
 * `os.homedir()` when the process starts, while the environment is the
 * one the process runs with now. With neither set, `os.homedir()`.
 */
function environmentDirs(): PlatformDirsEnv {
  const dirs = processDirsEnv();
  const named = dirs.env[isWindows(dirs) ? "USERPROFILE" : "HOME"];
  return named ? { ...dirs, home: named } : dirs;
}

export function doctor(opts: DoctorOptions): CheckResult[] {
  return [
    ...checksBeforePartner(opts),
    ...present(checkCodegraph(partnerQuestion(opts))),
    ...checksAfterPartner(opts),
  ];
}

/**
 * {@link doctor} for a process that answers others meanwhile: the partner
 * program is asked through `checkPartner`, which awaits it.
 */
export async function doctorAwaited(
  opts: DoctorOptions,
  checkPartner: (question: CodegraphCheckOptions) => Promise<CheckResult | null>,
): Promise<CheckResult[]> {
  return [
    ...checksBeforePartner(opts),
    ...present(await checkPartner(partnerQuestion(opts))),
    ...checksAfterPartner(opts),
  ];
}

function present(result: CheckResult | null): CheckResult[] {
  return result === null ? [] : [result];
}

/** What the codegraph check is asked for these options. */
function partnerQuestion(opts: DoctorOptions): CodegraphCheckOptions {
  return {
    cwd: opts.cwd ?? callerCwd(),
    vault: opts.vault,
    scanExtraPaths: opts.partner?.codegraph?.scanExtraPaths,
    disabled: codegraphCheckDisabled(opts),
  };
}

/** The vault, the config and the plugin manifests. */
function checksBeforePartner(opts: DoctorOptions): CheckResult[] {
  const results: CheckResult[] = [];
  results.push(checkVaultWriteable(opts.vault));
  if (opts.config) {
    results.push(checkConfigWriteable(opts.config));
    if (process.platform !== "win32") results.push(checkConfigPermissions(opts.config));
  }
  if (opts.repoRoot) {
    const root = opts.repoRoot;
    results.push(checkClaudeManifest(join(root, ".claude-plugin", "plugin.json")));
    results.push(checkCodexManifest(join(root, ".codex-plugin", "plugin.json")));
    results.push(checkHermesManifest(join(root, "plugins", "hermes", "plugin.yaml")));
    results.push(checkOpenclawManifest(join(root, "openclaw.plugin.json")));
    results.push(...checkOpenclawInstallability(root));
  }
  return results;
}

/**
 * The launcher of a plugin-cache install (design D2.16): the entries, the
 * pointer and the version the record installs for the user.
 */
function checksAfterPartner(opts: DoctorOptions): CheckResult[] {
  return [
    checkLauncher({
      root: opts.root === undefined ? runningRoot() : opts.root,
      dirs: opts.dirs ?? environmentDirs(),
      bindir: opts.bindir,
    }),
  ];
}
