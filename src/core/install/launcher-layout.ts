/**
 * Where the launcher lives and what its scripts say (design D2.1 to D2.3).
 *
 * The launcher of a plugin-cache install is a folder of four scripts,
 * `o2b`, `o2b-hook`, `o2b-mcp` and `vault-log` (`.cmd` on Windows), under
 * `open-second-brain/launcher` of the user data folder: outside every
 * plugin cache and in no folder named `scripts`, so no version of the
 * product ever replaces it and no heal of an earlier release re-points
 * it. Each script runs `scripts/<name>` of the root its `pointer` file
 * names and nothing else: it reads no record, compares no times and
 * scans no folder. The pointer is moved by `keepLauncher`
 * (`launcher.ts`), the product's TypeScript, never by the scripts.
 *
 * The bodies here are the format-2 bodies of the design, pinned by their
 * SHA-256 in `tests/cli/launcher.test.ts`: a body cannot change without
 * a format bump, and a writer of a lower format leaves a folder of a
 * higher one whole. The pointer's text is hostile text as far as the
 * scripts are concerned: each checks it against {@link pointerProblem}'s
 * rule before it names a target, and never builds a command from it.
 *
 * This is the part of the layout every reader shares: the command line
 * writes the folder, and the installation check of `o2b doctor` inspects
 * it, without loading the command line. The list of bin folders the
 * publication step keeps stays with that step in `src/cli/launcher-layout.ts`.
 */

import { existsSync, lstatSync, realpathSync, type Stats } from "node:fs";
import { join, relative, resolve } from "node:path";

import { APP_DIR_NAME, type PlatformDirsEnv, dataBaseDir, isWindows } from "../paths/index.ts";
import { readOwnRegularFile } from "../fs/index.ts";
import { readSeenFile } from "./installed-version.ts";
import { underPluginCache } from "./origin.ts";

/** The names of the commands the launcher puts on PATH. */
export const CLI_NAMES = ["o2b", "o2b-hook", "o2b-mcp", "vault-log"] as const;

/**
 * The names an install before them did not link. The session start never
 * creates an entry, so one of these that is absent is no fault.
 */
export const LATER_CLI_NAMES: ReadonlySet<string> = new Set(["o2b-mcp"]);

/**
 * The format of the launcher scripts this version writes. Format 2 checks
 * the pointer's text before any target is named (design D2.7) and, on
 * POSIX, that the folder and the pointer cannot be changed by another
 * user (D2.8); a machine gets the new scripts at its next session start
 * because the format differs from the 1 its folder holds.
 */
export const LAUNCHER_FORMAT = 2;

/** The folder of the launcher scripts, under this product's data folder. */
export const LAUNCHER_DIR_NAME = "launcher";

/** The file the scripts read the root from. */
export const POINTER_NAME = "pointer";

/** The most bytes a pointer may hold, its line end included. */
export const POINTER_MAX_BYTES = 4096;

/**
 * The largest file of the launcher folder a reader opens: its scripts and
 * its list are a few hundred bytes. A larger file, a link, a FIFO or any
 * other file that is not regular reads as missing, so a hook that reads
 * the folder never waits or reads without end.
 */
export const LAUNCHER_FILE_MAX_BYTES = 64 * 1024;

const FORMAT_LINE_RE = /^(?:#|rem) open-second-brain launcher format (\d+)\./;

/** Whether `path` is `ancestor` or lies under it. */
export function within(ancestor: string, path: string): boolean {
  const rel = relative(ancestor, path);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith("/") && !/^[A-Za-z]:/.test(rel));
}

/** Compares two paths the way the platform's file system does. */
export function samePath(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** The real path of `path`, or its resolved form when it does not resolve. */
export function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** Whether a path holds a `plugins/cache` segment pair, as the install origin sees one. */
function holdsCachePair(path: string): boolean {
  return underPluginCache(path);
}

/**
 * The launcher folder of a machine: `<data folder>/open-second-brain/launcher`
 * (the XDG data folder on Linux and macOS, `%LOCALAPPDATA%` on Windows), or
 * `null` when the data folder setting would place it under a plugin cache,
 * where the host replaces folders: the launcher is refused there.
 */
export function launcherDir(dirs: PlatformDirsEnv): string | null {
  const dir = join(dataBaseDir(dirs), APP_DIR_NAME, LAUNCHER_DIR_NAME);
  return holdsCachePair(dir) ? null : dir;
}

/** The script of `name` that a root's `scripts` folder holds, as a path: the launcher's target. */
export function scriptOf(root: string, name: string, platform: string): string {
  return join(root, "scripts", launcherFileName(name, platform));
}

/** The file name of the launcher script of `name` on the platform. */
export function launcherFileName(name: string, platform: string): string {
  return isWindows({ platform }) ? `${name}.cmd` : name;
}

/** The line end the platform's pointer and scripts use. */
export function launcherLineEnd(platform: string): string {
  return isWindows({ platform }) ? "\r\n" : "\n";
}

const POSIX_LINE =
  "Open Second Brain: the version this launcher names is not installed (%s); " +
  "start a session of the installed version or run its scripts/o2b install-cli";
const WINDOWS_LINE =
  "Open Second Brain: the version this launcher names is not installed; " +
  "start a session of the installed version or run its scripts\\o2b.cmd install-cli";
const POSIX_UNSAFE_LINE =
  "Open Second Brain: this launcher's folder or pointer could be changed by another user, " +
  "so it runs nothing; run the installed version's scripts/o2b install-cli to repair it";

/** What a POSIX launcher prints for a pointer that is missing or unusable. */
export const NO_POINTER_TEXT = "no pointer";
/** What a POSIX launcher prints for a pointer whose text the rule below refuses. */
export const UNUSABLE_POINTER_TEXT = "an unusable pointer";

/** The line a POSIX launcher prints when the pointer names nothing it can run. */
export function launcherMissingLine(root: string | null): string {
  return POSIX_LINE.replace("%s", root ?? NO_POINTER_TEXT);
}

/** The line a POSIX launcher prints when another user could change its folder or pointer. */
export function launcherUnsafeLine(): string {
  return POSIX_UNSAFE_LINE;
}

/**
 * The one rule of a pointer's text (design D2.7), for both launchers and
 * for the writer: exactly one line, at most {@link POINTER_MAX_BYTES}
 * bytes, an absolute path (a POSIX root, or a Windows drive or UNC path;
 * each script asks for its own form again), with no control character and
 * no quote of either kind; on Windows also none of `% ! ^ & | < >`, which
 * cmd.exe would act on. A POSIX pointer ends with its line end, since
 * `read` needs it. Gives why the text fails, or `null` when it holds.
 */
export function pointerProblem(text: string, platform: string): string | null {
  if (Buffer.byteLength(text) > POINTER_MAX_BYTES)
    return `is longer than ${POINTER_MAX_BYTES} bytes`;
  const windows = isWindows({ platform });
  let line: string;
  if (windows) {
    const end = /\r\n|\n/.exec(text);
    line = end === null ? text : text.slice(0, end.index);
    if (end !== null && text.slice(end.index + end[0].length) !== "") {
      return "does not hold exactly one line";
    }
  } else {
    const end = text.indexOf("\n");
    if (end !== text.length - 1) return "does not hold exactly one line";
    line = text.slice(0, end);
  }
  // Either platform's absolute form: a POSIX root or a Windows drive or
  // UNC path. Each script then asks for its own form again before it
  // names a target, so a path of the other form runs nothing there.
  const absolute = line.startsWith("/") || /^[A-Za-z]:[\\/]/.test(line) || /^\\\\[^\\]/.test(line);
  if (!absolute) return "is not an absolute path";
  // oxlint-disable-next-line no-control-regex -- the control characters are what this looks for
  if (/[\x00-\x1f\x7f]/.test(line)) return "holds a control character";
  if (/["']/.test(line)) return "holds a quote";
  if (windows && /[%!^&|<>]/.test(line)) return "holds a character cmd.exe would act on";
  return null;
}

/** The path a pointer's text names, or `null` when {@link pointerProblem} refuses it. */
export function pointerPath(text: string, platform: string): string | null {
  return pointerProblem(text, platform) === null ? text.replace(/\r?\n$/, "") : null;
}

/** The one line both forms carry after the shebang or `@echo off`. */
function header(platform: string): string {
  const lead = isWindows({ platform }) ? "rem" : "#";
  return `${lead} open-second-brain launcher format ${LAUNCHER_FORMAT}. Written by o2b install-cli and the session start; edits are overwritten.`;
}

/** The only way a POSIX launcher prints: `text` as one line on standard error, never parsed. */
const POSIX_SAY = `say() { printf '%s\\n' "$1" >&2; }`;

function posixBody(name: string): string {
  const last = name === "o2b-hook" ? "exit 0" : "exit 127";
  return [
    "#!/usr/bin/env bash",
    header("linux"),
    "set -u",
    'self=$(realpath -- "${BASH_SOURCE[0]}") || exit 127',
    "dir=${self%/*}",
    "pointer=$dir/pointer",
    'root=""',
    'note="no pointer"',
    'unsafe=""',
    POSIX_SAY,
    // The permission bits of a file, as three or four octal digits: GNU stat, else BSD stat.
    'mode_of() { stat -c %a -- "$1" 2>/dev/null || stat -f %Lp -- "$1" 2>/dev/null; }',
    // Root is let past the owner test only (D2.8): a folder or a pointer
    // that another user could change runs nothing, for root least of all.
    "if [[ -L $pointer ]]; then",
    "  unsafe=1",
    "elif [[ -f $pointer && ( $EUID -eq 0 || ( -O $dir && -O $pointer ) ) ]]; then",
    '  dir_mode=$(mode_of "$dir")',
    '  pointer_mode=$(mode_of "$pointer")',
    "  if [[ $dir_mode =~ ^[0-7]{3,4}$ && $pointer_mode =~ ^[0-7]{3,4}$ ]] && (( (8#$dir_mode & 8#022) == 0 && (8#$pointer_mode & 8#022) == 0 )); then",
    '    IFS= read -r root < "$pointer" || root=""',
    '    bytes=$(printf "%s" "$root" | wc -c)',
    '    if [[ $root != /* ]] || (( bytes > 4096 || $(wc -c < "$pointer") != bytes + 1 )); then',
    '      root=""',
    '      note="an unusable pointer"',
    "    fi",
    "    case $root in",
    '      *[[:cntrl:]]*|*\'"\'*|*"\'"*) root=""; note="an unusable pointer" ;;',
    "    esac",
    "  else",
    "    unsafe=1",
    "  fi",
    "fi",
    "if [[ -n $unsafe ]]; then",
    `  say "${POSIX_UNSAFE_LINE}"`,
    `  ${last}`,
    "fi",
    `if [[ -n $root && -x $root/scripts/${name} ]]; then exec "$root/scripts/${name}" "$@"; fi`,
    `say "$(printf '${POSIX_LINE}' "\${root:-$note}")"`,
    last,
    "",
  ].join("\n");
}

function windowsBody(name: string): string {
  const last = name === "o2b-hook" ? "exit /b 0" : "exit /b 9009";
  const deny = ["QUOTE", "BANG", "PCT", "CARET", "AMP", "PIPE", "LT", "GT", "APOS"];
  return [
    "@echo off",
    header("win32"),
    "setlocal DisableDelayedExpansion",
    'set "NoDefaultCurrentDirectoryInExePath=1"',
    // The characters cmd.exe would act on, each held in a variable so that
    // no line of this script has to spell it inside a comparison.
    'set "QUOTE=""',
    'set "BANG=!',
    'set "PCT=%%',
    'set "CARET=^"',
    'set "AMP=&"',
    'set "PIPE=|"',
    'set "LT=<"',
    'set "GT=>"',
    'set "APOS=\'"',
    'set "P=%~dp0pointer"',
    'set "R="',
    'if not exist "%P%" goto none',
    'set /p R=<"%P%"',
    "if not defined R goto none",
    'for %%Z in ("%P%") do if %%~zZ GTR 4096 goto none',
    // Every line is counted, blank ones and ones that start with `;`
    // included, which `for /f` over the file would skip: the system's own
    // findstr.exe, named by its full path, numbers every line of the pointer
    // given by name, and the number before the colon of its last output
    // line is the count. `find /c /v ""` over redirected input is not used:
    // it leaves out blank lines at the end of the file. The command starts
    // with a redirection, not a quote, so the cmd.exe that `for /f` starts
    // keeps every quote of it. No count, or any count but one, is no
    // pointer.
    'set "N="',
    'for /f "delims=:" %%C in (\'^<nul "%SystemRoot%\\System32\\findstr.exe" /r /n "^" "%P%"\') do set "N=%%C"',
    'if not "%N%"=="1" goto none',
    // The text is read one character at a time through delayed expansion,
    // which cmd.exe never parses again, so nothing in it can run here. Only
    // exact comparisons are used: cmd.exe orders strings for LSS and GTR by
    // its own collation, not by character code. A control character needs
    // no test of its own: Windows allows none in a file name, so such a
    // path names no root and ends at the missing script below, and inside
    // the quotes it starts nothing.
    "setlocal EnableDelayedExpansion",
    'set "I=0"',
    ":scan",
    'set "C=!R:~%I%,1!"',
    "if not defined C goto scanned",
    'set T=!C:"=!',
    "if not defined T goto none",
    ...deny.map((variable) => `if "!C!"=="!${variable}!" goto none`),
    "set /a I+=1",
    "goto scan",
    // An absolute path only: a drive letter, a colon and a separator, or
    // a UNC path. `C:name` and `.` would be read against the working folder.
    ":scanned",
    'set "D=!R:~0,2!"',
    'if "!D!"=="\\\\" goto unc',
    'set "D=!R:~1,2!"',
    'if not "!D!"==":\\" if not "!D!"==":/" goto none',
    'set "D=!R:~0,1!"',
    'for %%A in (a b c d e f g h i j k l m n o p q r s t u v w x y z) do if /i "!D!"=="%%A" goto ok',
    "goto none",
    ":unc",
    'set "D=!R:~2,1!"',
    "if not defined D goto none",
    'if "!D!"=="\\" goto none',
    ":ok",
    "endlocal",
    `if not exist "%R%\\scripts\\${name}.cmd" goto none`,
    `endlocal & "%R%\\scripts\\${name}.cmd" %*`,
    "exit /b",
    ":none",
    `>&2 echo ${WINDOWS_LINE}`,
    last,
    "",
  ].join("\r\n");
}

/**
 * The body of the launcher script of `name` on `platform`: the format-2
 * body of the design, whose second line carries the format.
 */
export function launcherScriptBody(name: string, platform: string): string {
  return isWindows({ platform }) ? windowsBody(name) : posixBody(name);
}

/**
 * The format of the launcher folder's scripts, from the second line of its
 * `o2b` script (`o2b.cmd` on Windows); `null` when the script is missing,
 * which means no launcher folder, and `0` for a script of no known format.
 */
export function readLauncherFormat(dir: string, platform: string): number | null {
  // Only a regular file under the cap (a link, a FIFO or a flood is no script).
  const text = readOwnRegularFile(
    join(dir, launcherFileName("o2b", platform)),
    LAUNCHER_FILE_MAX_BYTES,
    { whole: true },
  );
  if (text === null) return null;
  const second = text.split(/\r?\n/)[1] ?? "";
  const match = FORMAT_LINE_RE.exec(second);
  return match === null ? 0 : Number(match[1]);
}

/**
 * The root the pointer names, or `null` when there is no pointer, when it
 * is not a regular file (a symbolic link included) or its text fails the
 * rule of `pointerProblem`: what the launcher would not run, the writer
 * treats as missing, so the next step that may set it replaces it.
 */
export function readPointer(dir: string, platform: string): string | null {
  const file = join(dir, POINTER_NAME);
  let seen: Stats;
  try {
    seen = lstatSync(file);
  } catch {
    return null;
  }
  if (!seen.isFile() || seen.size > POINTER_MAX_BYTES) return null;
  const text = readSeenFile(file, seen);
  return text === null ? null : pointerPath(text, platform);
}

/** Whether `root` holds the launcher's own target, the `o2b` script of its `scripts` folder. */
export function pointerWorks(root: string | null, platform: string): boolean {
  return root !== null && root.length > 0 && existsSync(scriptOf(root, "o2b", platform));
}
