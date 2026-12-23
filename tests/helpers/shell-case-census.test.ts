/**
 * Census: a test that hands a shell a script it did not write out as one
 * plain literal goes through `runShellCase` (`tests/helpers/shell-case.ts`),
 * or is listed below with the reason it may spawn the shell itself.
 *
 * `runShellCase` starts the shell in a process group of its own, under a
 * hard deadline, kills the whole group when the shell exits or the
 * deadline passes, and refuses a case marked string-only or of a shape
 * that never ends. A raw `spawn("sh", ["-c", command])` does none of that:
 * its timeout, when it has one, ends the shell and leaves the shell's
 * children running. A `tee /dev/stdin` left that way fed itself for nine
 * days. So a command that comes from a case table, a workflow file, a
 * hook manifest or the product's own output goes through the helper.
 *
 * What counts as a site: a call of `spawn`, `spawnSync`, `Bun.spawn`,
 * `Bun.spawnSync`, `execFile` or `execFileSync` whose argument list names
 * a shell (`sh`, `bash`, `zsh`, `dash`, `ksh`, optionally behind `env`),
 * then `-c` (alone or at the end of a flag group such as `-lc`), then a
 * script that is not a plain string literal: a variable, a call, or a
 * template with an interpolation. Comments are blanked first
 * (`tests/helpers/source-lexer.ts`), so a comment naming such a call is no
 * site. The listed sites are scripts the test writes itself, around fixed
 * commands, with only quoted paths or the test's own pids filled in.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { lexSource } from "./source-lexer.ts";
import { SOURCE_SCAN_BUDGET_MS } from "./source-scan-timeout.ts";

const TESTS = resolve(import.meta.dir, "..");

/**
 * Not scanned: the helper spawns the shell with the case it was handed,
 * and this file's own samples of the shapes are data.
 */
const NOT_SCANNED: ReadonlySet<string> = new Set([
  "helpers/shell-case.ts",
  "helpers/shell-case-census.test.ts",
]);

const LONG_LIVED_STAND_IN =
  "starts one stand-in service that runs until killed, on purpose; the test records its pid and kills it";
const FIXED_PIPELINE =
  "a pipeline the test writes around one run of the product; only quoted paths are filled in";
const SOURCES_A_SCRIPT =
  "sources one repository script by its quoted path and echoes a fixed marker";

/** Every file allowed to spawn a shell itself, with its number of sites and the reason. */
const ALLOWED: Readonly<Record<string, { readonly sites: number; readonly reason: string }>> = {
  "cli/interrupt-observability.test.ts": {
    sites: 3,
    reason: "inside a script the test generates: a fixed sleep, then an interrupt to its own pid",
  },
  "cli/stdout-flush-on-exit.test.ts": { sites: 2, reason: FIXED_PIPELINE },
  "cli/update-cli-links.test.ts": { sites: 1, reason: LONG_LIVED_STAND_IN },
  "cli/update-watch-restart.test.ts": { sites: 1, reason: LONG_LIVED_STAND_IN },
  "cli/update-watch-unit-command.test.ts": { sites: 1, reason: LONG_LIVED_STAND_IN },
  "cli/update-watch-unit-store.test.ts": { sites: 1, reason: LONG_LIVED_STAND_IN },
  "hooks/hygiene-digest.test.ts": { sites: 1, reason: FIXED_PIPELINE },
  "hooks/session-capture.test.ts": {
    sites: 1,
    reason: "opens a FIFO the test made, for writing, under the spawn's own timeout",
  },
  "hooks/subagent-inject.test.ts": { sites: 1, reason: FIXED_PIPELINE },
  "scripts/bun-precheck.test.ts": { sites: 1, reason: SOURCES_A_SCRIPT },
  "scripts/feature-catalog.test.ts": { sites: 1, reason: FIXED_PIPELINE },
  "scripts/launcher-bootstrap.test.ts": { sites: 1, reason: SOURCES_A_SCRIPT },
  "scripts/macos-sqlite-shim.test.ts": { sites: 1, reason: SOURCES_A_SCRIPT },
  "scripts/relocation-cli.test.ts": { sites: 1, reason: FIXED_PIPELINE },
};

const Q = "[\"'`]";
const SHELL =
  `(?:${Q}(?:[^"'\`\\s]*/)?env${Q}\\s*,\\s*)?` +
  `${Q}(?:[^"'\`\\s]*/)?(?:sh|bash|zsh|dash|ksh)(?:\\.exe)?${Q}`;
/** A string literal with nothing filled in, followed by the end of its argument. */
const PLAIN = `(?:"[^"\\\\\\n$]*"|'[^'\\\\\\n]*'|\`[^\`$\\\\]*\`)\\s*[,\\]]`;
/**
 * A spawn of a shell with `-c` and a script that is not {@link PLAIN}. The
 * `(?=\S)` keeps the white space before the script from being given back,
 * which would let the look-ahead see a space instead of the literal.
 */
const SITE = new RegExp(
  "\\b(?:spawn|spawnSync|execFile|execFileSync)\\s*\\(\\s*\\[?\\s*" +
    `${SHELL}\\s*,\\s*\\[?\\s*(?:${Q}-[A-Za-z-]+${Q}\\s*,\\s*)*?${Q}-[A-Za-z]*c${Q}` +
    `\\s*,\\s*(?=\\S)(?!${PLAIN})`,
  "g",
);

/** How many sites `source` holds, comments blanked. */
function shellSites(source: string): number {
  return [...lexSource(source).withoutComments.matchAll(SITE)].length;
}

function testSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return testSources(path);
    return /\.(?:ts|mts)$/.test(entry.name) ? [path] : [];
  });
}

describe("census: shells that run a script built at run time", () => {
  test("the detector finds the shapes it is for and passes plain literals", () => {
    expect(shellSites('spawnSync("sh", ["-c", command], { env });')).toBe(1);
    expect(shellSites('Bun.spawn(["bash", "-lc", `${line}\\necho`]);')).toBe(1);
    expect(shellSites('Bun.spawnSync(["bash", "-e", "-c", step.run!]);')).toBe(1);
    expect(shellSites('spawn("/bin/sh", ["-c", parts.join(" ")]);')).toBe(1);
    expect(shellSites('Bun.spawn(["env", "sh", "-c", script]);')).toBe(1);
    expect(shellSites('spawnSync(\n  "sh",\n  ["-c", cmd],\n);')).toBe(1);
    expect(shellSites('spawnSync("sh", ["-c", "command -v o2b"]);')).toBe(0);
    expect(shellSites("Bun.spawn(['bash', '-c', 'exec 3>\"$0\"; sleep 2', fifo]);")).toBe(0);
    expect(shellSites('Bun.spawn(["bash", "-c", `echo hi`]);')).toBe(0);
    expect(shellSites('// spawnSync("sh", ["-c", command]);')).toBe(0);
    expect(shellSites('toolPayload("shell", { command: ["bash", "-lc", post] });')).toBe(0);
  });

  test(
    "every other site goes through runShellCase",
    () => {
      const found: Record<string, number> = {};
      for (const path of testSources(TESTS)) {
        const name = relative(TESTS, path).split(sep).join("/");
        if (NOT_SCANNED.has(name)) continue;
        const sites = shellSites(readFileSync(path, "utf8"));
        if (sites > 0) found[name] = sites;
      }
      const allowed = Object.fromEntries(
        Object.entries(ALLOWED).map(([name, entry]) => [name, entry.sites]),
      );
      // A new file here runs a script built at run time: route it through
      // runShellCase, or list it above with the reason it may not. A listed
      // file that no longer has its sites is listed for nothing.
      expect(found).toEqual(allowed);
    },
    SOURCE_SCAN_BUDGET_MS,
  );
});
