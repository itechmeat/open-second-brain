/**
 * Remove a test's scratch folder, and when the operating system keeps a
 * handle in it, say which entry and which process.
 *
 * On the Windows runner the update end-to-end tests' `afterEach` failed with
 * `EBUSY` on the removal of the scratch folder, twice, while the same tests
 * pass elsewhere and no process is left by then on Linux. The removal's own
 * retries (a few of 100 ms) say nothing about what stayed open. This module
 * retries for longer and, once, prints a diagnostic block to standard error:
 * the entries still under the folder, the result of removing each one by
 * itself (so the busy entry is named), and the processes whose command line
 * names the folder. The block never throws: a diagnostic that fails says so
 * in its line and the removal goes on.
 */
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

/** The error codes of a removal that a process still holding a handle causes. */
const BUSY_CODES: ReadonlySet<string> = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EACCES"]);

/** How long the removal is retried after the first busy answer. */
export const REMOVAL_RETRY_MS = 15_000;

/** How often it is retried. */
const RETRY_EVERY_MS = 250;

/** At most this many entries are listed. */
const MAX_ENTRY_LINES = 200;

/** The longest the process listing may take. */
const PROCESS_LIST_LIMIT_MS = 20_000;

/** The removal options without any retry of their own: the loop below retries. */
const REMOVE_ONCE = { recursive: true, force: true, maxRetries: 0 } as const;

function errorCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

/** One entry still under `folder`, by its relative path. */
interface LeftEntry {
  readonly path: string;
  readonly directory: boolean;
}

/** Every entry under `folder`, relative paths, each with its kind letter. */
function entriesLeft(folder: string): LeftEntry[] {
  const out: LeftEntry[] = [];
  // A directory that cannot be read is listed itself, with nothing below it
  // known: one such entry must not hide the rest.
  const walk = (dir: string, prefix: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const rel = prefix === "" ? name : `${prefix}/${name}`;
      let directory = false;
      try {
        directory = lstatSync(join(dir, name)).isDirectory();
      } catch {
        // gone in between, or unreadable: listed as a file
      }
      out.push({ path: rel, directory });
      if (directory) walk(join(dir, name), rel);
    }
  };
  walk(folder, "");
  // By path, so two runs of one failure read the same.
  return out.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Try to remove one entry, with no retry: `ok` or the error's code. */
function removeOne(folder: string, rel: string): string {
  try {
    rmSync(join(folder, rel), REMOVE_ONCE);
    return "ok";
  } catch (err) {
    return errorCode(err) ?? String(err);
  }
}

/** Run a command and return its output, or a line saying why there is none. */
async function listing(
  command: string[],
  filter: (line: string) => boolean,
  limitMs: number,
): Promise<string[]> {
  const startedAt = Date.now();
  let child: ReturnType<typeof Bun.spawn<"ignore", "pipe", "pipe">> | null = null;
  let read: Promise<[string, string]> | null = null;
  try {
    child = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    read = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  } catch (err) {
    return [
      `${command[0]} could not be started: ${err instanceof Error ? err.message : String(err)}`,
    ];
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = await Promise.race([
    read,
    new Promise<null>((done) => {
      timer = setTimeout(() => done(null), limitMs);
    }),
  ]);
  clearTimeout(timer);
  if (text === null) {
    child.kill();
    return [`${command[0]} gave no answer within ${limitMs} ms`];
  }
  const lines = text[0]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && filter(l));
  if (lines.length === 0) {
    const why = text[1].trim();
    return [
      why === ""
        ? `none found (${command[0]}, ${Date.now() - startedAt} ms)`
        : `none found (${command[0]}, ${Date.now() - startedAt} ms; ${why})`,
    ];
  }
  return lines;
}

/** The processes whose command line names the folder, one line each. */
async function processesNaming(folder: string): Promise<string[]> {
  if (process.platform === "win32") {
    // The folder's name, as the process's command line spells it (a single
    // quote doubled is the literal quote of a PowerShell string).
    const name = basename(folder).replaceAll("'", "''");
    const script =
      `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${name}*' } | ` +
      `ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }`;
    return await listing(
      ["powershell", "-NoProfile", "-Command", script],
      () => true,
      PROCESS_LIST_LIMIT_MS,
    );
  }
  return await listing(
    ["ps", "-eo", "pid,args"],
    (line) => line.includes(folder),
    PROCESS_LIST_LIMIT_MS,
  );
}

/**
 * The diagnostic block for a removal of `folder` that failed with `code`:
 * the header, the entries still under the folder (at most 200), the result
 * of removing each one by itself from the deepest up, and the processes
 * whose command line names the folder. The single removals are real: the
 * folder is being removed anyway, and an entry that goes was not the one
 * that blocked.
 */
export async function removalDiagnostic(folder: string, code: string): Promise<string[]> {
  const lines = [`removeScratch: ${code} on ${folder}, entries left:`];
  const entries = entriesLeft(folder);
  if (entries.length === 0) {
    lines.push("nothing left under it");
  } else {
    const shown = entries.slice(0, MAX_ENTRY_LINES);
    for (const entry of shown) lines.push(`${entry.directory ? "d" : "f"} ${entry.path}`);
    if (entries.length > shown.length) lines.push(`and ${entries.length - shown.length} more`);
  }
  lines.push("single removals, deepest first:");
  const deepestFirst = entries.toSorted(
    (a, b) => b.path.length - a.path.length || (a.path < b.path ? 1 : -1),
  );
  for (const entry of deepestFirst) {
    lines.push(`${removeOne(folder, entry.path)} ${entry.path}`);
  }
  lines.push(`processes naming ${folder}:`);
  lines.push(...(await processesNaming(folder)));
  return lines;
}

/** The line that closes the diagnostic: how long the removal took, or that it failed. */
export function removalOutcomeLine(
  folder: string,
  removed: boolean,
  elapsedMs: number,
  lastCode: string | null = null,
): string {
  return removed
    ? `removeScratch: ${folder} removed after ${elapsedMs} ms`
    : `removeScratch: ${folder} still there after ${elapsedMs} ms, last error ${lastCode ?? "unknown"}`;
}

function exists(folder: string): boolean {
  try {
    lstatSync(folder);
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove `folder` for good. A removal the operating system refuses with a
 * busy code gets one diagnostic block on standard error and is retried for
 * up to {@link REMOVAL_RETRY_MS}; the attempt right after the diagnostic
 * is made without a sleep. A folder still there then throws the error of
 * the last attempt. Any other error is thrown at once.
 */
export async function removeScratchFolder(folder: string): Promise<void> {
  const startedAt = Date.now();
  for (let attempt = 0; ; attempt++) {
    let lastErr: unknown;
    try {
      rmSync(folder, REMOVE_ONCE);
      lastErr = null;
    } catch (err) {
      lastErr = err;
    }
    if (!exists(folder)) {
      if (attempt > 0)
        process.stderr.write(`${removalOutcomeLine(folder, true, Date.now() - startedAt)}\n`);
      return;
    }
    const code = errorCode(lastErr);
    // Another error is not a handle held open: it is thrown at once.
    if (code === null || !BUSY_CODES.has(code)) {
      throw lastErr ?? new Error(`removeScratch: ${folder} is still there after its removal`);
    }
    if (attempt === 0) {
      // oxlint-disable-next-line no-await-in-loop -- the removal is retried until it holds
      const block = await removalDiagnostic(folder, code);
      process.stderr.write(`${block.join("\n")}\n`);
      // The diagnostic removed what it could of the folder: the outcome is
      // decided by a removal attempt made now, never by the error caught
      // before it, and not after a retry sleep.
      continue;
    }
    if (Date.now() - startedAt >= REMOVAL_RETRY_MS) {
      process.stderr.write(`${removalOutcomeLine(folder, false, Date.now() - startedAt, code)}\n`);
      throw lastErr;
    }
    // oxlint-disable-next-line no-await-in-loop -- each retry waits for the one before
    await Bun.sleep(RETRY_EVERY_MS);
  }
}
