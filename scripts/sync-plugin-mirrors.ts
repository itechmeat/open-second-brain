#!/usr/bin/env bun
/**
 * Mirror the shared plugin assets into the Codex plugin subtree.
 *
 * Codex's marketplace source is `./plugins/codex` (`.agents/plugins/
 * marketplace.json`), and `codex plugin add` copies only that subtree into
 * `~/.codex/plugins/cache/<marketplace>/<plugin>/<version>/`. The copy
 * DROPS symlinks. `plugins/codex/hooks` and `plugins/codex/skills` used to
 * be symlinks into the repo root, so every installed Codex plugin had no
 * hooks and no skills. Every Codex run also warned `failed to read plugin
 * hooks config .../hooks/hooks.json`. Symlinks are fragile on Windows too:
 * without Developer Mode or `core.symlinks`, git checks one out as a plain
 * text file that holds the target path.
 *
 * So the Codex plugin ships real files, and this script keeps them in step
 * with their source. It follows the shape of `scripts/sync-version.ts`: the
 * write form and the `--check` form are the same code path, so what CI
 * detects and what the write form produces cannot diverge.
 *
 * What is mirrored, and what is deliberately NOT:
 *   - `skills/**` -> `plugins/codex/skills/**`, every file, byte for byte.
 *   - `hooks/hooks.json` -> `plugins/codex/hooks/hooks.json`, with four
 *     Codex-specific changes. SessionEnd timeouts are capped at
 *     {@link CODEX_SESSION_END_TIMEOUT_CAP_SEC}: Codex clamps them there
 *     anyway, and warns on every run while the file asks for more. Every
 *     other timeout is raised to {@link CODEX_HOOK_TIMEOUT_FLOOR_SEC}, for
 *     a cold `o2b-hook` start on Windows. Every hook gets a `commandWindows`
 *     ({@link codexWindowsHookCommand}): on Windows Codex runs that instead
 *     of the POSIX `command`, through PowerShell as of codex-cli 0.172.0.
 *     And the hooks in {@link CODEX_SKIPPED_HOOKS} are left out.
 *   - `LICENSE` and `.codexignore` -> the same names under `plugins/codex/`,
 *     byte for byte, so the subtree Codex installs carries its own license
 *     and ignore list.
 *   - `README.md` and `SECURITY.md` -> the same names under `plugins/codex/`,
 *     with relative links made absolute ({@link withAbsoluteLinks}): the
 *     mirror sits two levels down, where the root's relative links resolve
 *     to nothing.
 *   - NOT `hooks/*.ts`. The hook commands run `o2b-hook <name>`, which
 *     resolves the checkout that holds `hooks/<name>.ts` (see
 *     `scripts/o2b-hook`). Codex exports `CLAUDE_PLUGIN_ROOT` as the cache
 *     dir, so a copied script there would win that resolution and then
 *     fail on its `../src` imports, which the cache does not have. Without
 *     the scripts, resolution falls through to the real checkout.
 *
 * Usage:
 *   bun run scripts/sync-plugin-mirrors.ts          # rewrite the mirrors
 *   bun run scripts/sync-plugin-mirrors.ts --check  # exit 1 on drift, no writes
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The longest SessionEnd hook timeout Codex honours, in seconds. Codex
 * 0.157.0 clamps a longer one and warns `clamping SessionEnd hook timeout
 * to 3s` on every run.
 */
export const CODEX_SESSION_END_TIMEOUT_CAP_SEC = 3;

/**
 * The shortest timeout, in seconds, any other Codex hook gets. A cold
 * `o2b-hook` run starts Bun and loads the CLI on every hook; on a Windows
 * machine it measured 5 to 12 s, and `active-inject` about 11.6 s with the
 * SessionStart hooks fired in parallel, past the shared 10 s (issue 406).
 * The hook's own ceiling (`hooks/lib/process-ceiling.ts`) still ends its
 * work 2 s before the shared 10 s, counted from the moment the hook arms
 * it once Bun has started and loaded it, so the floor leaves room for that
 * start and changes nothing else.
 */
export const CODEX_HOOK_TIMEOUT_FLOOR_SEC = 30;

/**
 * Hooks the Codex mirror leaves out. `stop-advisory-deliver` is the
 * background half of the Claude Code Stop advisories: on Codex the
 * synchronous Stop hooks print their own `decision: "block"` (the only Stop
 * form Codex hands to the model), nothing is handed over, and a background
 * Codex hook can neither continue a turn nor have its Stop
 * `additionalContext` read - so the entry would only cost a process per turn.
 */
export const CODEX_SKIPPED_HOOKS: ReadonlyArray<string> = ["stop-advisory-deliver"];

export interface MirrorSpec {
  /** Source, relative to the repo root: a directory or a single file. */
  readonly source: string;
  /** Destination, relative to the repo root. */
  readonly target: string;
  /** Derives the mirrored bytes from the source bytes. Absent: a byte copy. */
  readonly transform?: (source: string) => string;
}

interface HookGroup {
  hooks?: Array<{ command?: string; commandWindows?: string; timeout?: number }>;
}

/**
 * The POSIX hook command, which ends by running the PATH `o2b-hook` shim
 * with the hook's name. The name is the one thing the Windows form needs.
 */
const POSIX_HOOK_COMMAND =
  /command -v o2b-hook >\/dev\/null 2>&1 && exec o2b-hook ([a-z][a-z0-9-]*); exit 0$/;

/** A hook name as the POSIX command spells it: one plain word for every shell. */
const HOOK_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * The `commandWindows` form of a hook, which Codex runs through PowerShell.
 *
 * codex-cli 0.172.0 runs it through PowerShell (reported on Windows
 * PowerShell 5.1, issue 406); 0.169.0 ran it through cmd.exe. Windows
 * PowerShell 5.1 refuses cmd.exe's `&&` at parse time, and cmd.exe needs
 * one of `&&`, `||`, `if` or `for` to skip a missing shim silently, so no
 * single line serves both: this one is PowerShell only. Under cmd.exe it
 * fails closed (the last point below), so with a Codex that still uses
 * cmd.exe its hooks fail without blocking anything and run nothing.
 *
 * It calls the PATH `o2b-hook` shim only, the same fallback the POSIX command
 * reaches under Codex (`CLAUDE_PLUGIN_ROOT` is Codex's cache dir, which holds
 * no scripts): the `o2b-hook.exe` of a `bun add -g` install, or the
 * `o2b-hook.cmd` that `o2b install-cli` writes.
 *   - `Get-Command -CommandType Application` looks on PATH only. PowerShell
 *     never runs a command from the current directory by its bare name, and
 *     Codex runs hooks in the project it opened, so a repository's own
 *     `o2b-hook.cmd` is never found there. A folder on PATH is searched
 *     like any other, so a project folder the user put on PATH is too.
 *   - The application found is the one that runs (`. $o2b`, which runs a
 *     program exactly as `& $o2b` does), the first on PATH: a bare
 *     `o2b-hook` would prefer an `o2b-hook.ps1` in the same folder (npm
 *     writes one beside its `.cmd` shim), which then runs, or is refused,
 *     under the execution policy.
 *   - `-ErrorAction SilentlyContinue` and the empty loop keep a missing shim
 *     silent; `foreach`, `break` and `Get-Command` load no module, so a
 *     PSModulePath inherited from another PowerShell cannot break them.
 *   - `NoDefaultCurrentDirectoryInExePath` is set for the shim's own cmd.exe
 *     and the processes it starts; the shim sets it too.
 *   - `exit 0` keeps any outcome non-blocking, as `o2b-hook` itself does.
 *   - The hook is the last command of a statement whose output goes to the
 *     host, which PowerShell runs on its own standard handles rather than
 *     reading the output back. On the Windows CI runner Windows
 *     PowerShell 5.1 and PowerShell 7, with and without `-InputFormat
 *     None`, left standard input to the hook and passed its bytes through
 *     unchanged, with no CR added (`tests/scripts/codex-windows-hook.test.ts`
 *     runs all four). No
 *     console encoding is set: it would only matter if PowerShell read the
 *     output back, setting it can throw when no console is attached, and on a
 *     shared console it changes the code page for every process using it.
 *   - No double quote, `%` or backtick, so no layer that wraps or expands
 *     the line changes it; the hook name is one plain word.
 *   - No `&`, `|`, `<`, `>` or `^`, so cmd.exe reads the whole line as one
 *     command named `$env:NoDefaultCurrentDirectoryInExePath`, which no
 *     project file can be, and runs nothing. With `& $o2b` it would split
 *     the line there and look for a `$o2b` program in the project folder
 *     first.
 */
export function codexWindowsHookCommand(hook: string): string {
  if (!HOOK_NAME.test(hook)) {
    throw new Error(`not a hook name the Windows form can carry: ${JSON.stringify(hook)}`);
  }
  return (
    "$env:NoDefaultCurrentDirectoryInExePath='1'; " +
    "foreach ($o2b in Get-Command o2b-hook -CommandType Application -ErrorAction SilentlyContinue) " +
    `{ . $o2b ${hook}; break }; exit 0`
  );
}

/** `hooks/hooks.json` as Codex should read it. Formatting matches the source (oxfmt). */
export function codexHooksJson(source: string): string {
  const doc = JSON.parse(source) as { hooks?: Record<string, HookGroup[]> };
  for (const [event, groups] of Object.entries(doc.hooks ?? {})) {
    for (const group of groups) {
      group.hooks = (group.hooks ?? [])
        .filter((hook) => {
          const name =
            hook.command === undefined ? undefined : POSIX_HOOK_COMMAND.exec(hook.command)?.[1];
          return name === undefined || !CODEX_SKIPPED_HOOKS.includes(name);
        })
        .map((hook) => {
          if (typeof hook.timeout === "number") {
            hook.timeout =
              event === "SessionEnd"
                ? Math.min(hook.timeout, CODEX_SESSION_END_TIMEOUT_CAP_SEC)
                : Math.max(hook.timeout, CODEX_HOOK_TIMEOUT_FLOOR_SEC);
          }
          if (hook.command === undefined) return hook;
          const name = POSIX_HOOK_COMMAND.exec(hook.command)?.[1];
          if (name === undefined) {
            // Fail the sync rather than ship a hook with no Windows form.
            throw new Error(
              `${event} hook command does not end in the o2b-hook fallback; ` +
                `cannot derive its Windows form: ${hook.command}`,
            );
          }
          // Rebuilt key by key, so that commandWindows sits right after command.
          const out: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(hook)) {
            if (key === "commandWindows") continue;
            out[key] = value;
            if (key === "command") out["commandWindows"] = codexWindowsHookCommand(name);
          }
          return out;
        });
    }
  }
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Where a root document's relative links point once it is mirrored. */
export const REPO_BLOB_URL = "https://github.com/itechmeat/open-second-brain/blob/main";
/** Where its relative images point: `raw`, so GitHub serves the file rather than a page. */
export const REPO_RAW_URL = "https://github.com/itechmeat/open-second-brain/raw/main";

/** A Markdown link or image whose target is repo-relative: not a URL, an anchor or mail. */
const RELATIVE_MARKDOWN_LINK = /(!?)\[([^\]\n]*)\]\((?![a-z][a-z0-9+.-]*:|#|\/)([^)\s]+)\)/gi;

/** A root Markdown document as the Codex subtree carries it: every relative link made absolute. */
export function withAbsoluteLinks(source: string): string {
  return source.replace(
    RELATIVE_MARKDOWN_LINK,
    (_match, bang: string, text: string, target: string) =>
      `${bang}[${text}](${bang === "!" ? REPO_RAW_URL : REPO_BLOB_URL}/${target.replace(/^\.\//, "")})`,
  );
}

export const MIRRORS: ReadonlyArray<MirrorSpec> = [
  { source: "skills", target: "plugins/codex/skills" },
  {
    source: "hooks/hooks.json",
    target: "plugins/codex/hooks/hooks.json",
    transform: codexHooksJson,
  },
  { source: "LICENSE", target: "plugins/codex/LICENSE" },
  { source: ".codexignore", target: "plugins/codex/.codexignore" },
  { source: "README.md", target: "plugins/codex/README.md", transform: withAbsoluteLinks },
  { source: "SECURITY.md", target: "plugins/codex/SECURITY.md", transform: withAbsoluteLinks },
];

/** Directories the mirrors own outright: a file in them that no spec produces is drift. */
export const MIRROR_DIRS: ReadonlyArray<string> = ["plugins/codex/skills", "plugins/codex/hooks"];

export interface Drift {
  readonly path: string;
  readonly reason: "missing" | "differs" | "extra" | "symlink";
}

interface Pair {
  readonly source: string;
  readonly target: string;
  readonly transform?: (source: string) => string;
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Every regular file under `dir`, relative to it, sorted. Symlinks are collected, not followed. */
function listFiles(dir: string, symlinks: string[], base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).toSorted()) {
    const full = join(dir, name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) symlinks.push(full);
    else if (st.isDirectory()) out.push(...listFiles(full, symlinks, base));
    else if (st.isFile()) out.push(toPosix(relative(base, full)));
  }
  return out;
}

/** The (source, target) file pairs every mirror spec expands to. */
function expectedPairs(root: string): Pair[] {
  const pairs: Pair[] = [];
  for (const spec of MIRRORS) {
    const src = join(root, spec.source);
    if (!lstatSync(src).isDirectory()) {
      pairs.push(spec);
      continue;
    }
    const symlinks: string[] = [];
    for (const rel of listFiles(src, symlinks)) {
      pairs.push({ source: `${spec.source}/${rel}`, target: `${spec.target}/${rel}` });
    }
    if (symlinks.length > 0) {
      const names = symlinks.map((s) => toPosix(relative(root, s))).join(", ");
      throw new Error(
        `mirror source ${spec.source} contains symlinks (${names}); Codex drops them`,
      );
    }
  }
  return pairs;
}

/** The bytes a mirrored file must hold. */
function expectedBytes(root: string, pair: Pair): Buffer {
  const raw = readFileSync(join(root, pair.source));
  return pair.transform === undefined
    ? raw
    : Buffer.from(pair.transform(raw.toString("utf8")), "utf8");
}

/** Compare the mirrors against their sources without writing. */
export function findDrift(root: string = ROOT): Drift[] {
  const drift: Drift[] = [];
  const pairs = expectedPairs(root);
  const expectedTargets = new Set(pairs.map((p) => p.target));
  const linkedDirs: string[] = [];

  for (const dir of MIRROR_DIRS) {
    const full = join(root, dir);
    if (isSymlink(full)) {
      drift.push({ path: dir, reason: "symlink" });
      linkedDirs.push(dir);
      continue;
    }
    if (!existsSync(full)) continue;
    const symlinks: string[] = [];
    for (const rel of listFiles(full, symlinks)) {
      const path = `${dir}/${rel}`;
      if (!expectedTargets.has(path)) drift.push({ path, reason: "extra" });
    }
    for (const s of symlinks) drift.push({ path: toPosix(relative(root, s)), reason: "symlink" });
  }

  for (const pair of pairs) {
    if (linkedDirs.some((d) => pair.target.startsWith(`${d}/`))) continue;
    const dst = join(root, pair.target);
    // A symlinked single file reads as identical here, yet Codex drops it.
    if (isSymlink(dst)) drift.push({ path: pair.target, reason: "symlink" });
    else if (!existsSync(dst)) drift.push({ path: pair.target, reason: "missing" });
    else if (!expectedBytes(root, pair).equals(readFileSync(dst))) {
      drift.push({ path: pair.target, reason: "differs" });
    }
  }
  return drift;
}

/** Rebuild every mirror from its source. Returns the number of files written. */
export function writeMirrors(root: string = ROOT): number {
  const pairs = expectedPairs(root);
  const contents = pairs.map((pair) => expectedBytes(root, pair));
  for (const dir of MIRROR_DIRS) rmSync(join(root, dir), { recursive: true, force: true });
  pairs.forEach((pair, i) => {
    const dst = join(root, pair.target);
    mkdirSync(dirname(dst), { recursive: true });
    // Writing through a symlink would leave the link in place.
    if (isSymlink(dst)) rmSync(dst);
    writeFileSync(dst, contents[i]!);
  });
  return pairs.length;
}

function main(argv: ReadonlyArray<string>): number {
  if (!argv.includes("--check")) {
    const n = writeMirrors();
    process.stdout.write(`wrote ${n} mirrored file(s) into plugins/codex\n`);
    return 0;
  }
  const drift = findDrift();
  if (drift.length === 0) {
    process.stdout.write("plugin mirrors: ok\n");
    return 0;
  }
  for (const d of drift) process.stderr.write(`  DRIFT (${d.reason}): ${d.path}\n`);
  process.stderr.write(`\n${drift.length} drifted path(s); run: bun run sync-plugin-mirrors\n`);
  return 1;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
