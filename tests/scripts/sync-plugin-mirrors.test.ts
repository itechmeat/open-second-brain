/**
 * `scripts/sync-plugin-mirrors.ts` - the Codex plugin ships real files, not
 * symlinks, and they stay byte-identical to their sources.
 *
 * Codex copies only `plugins/codex/` into its plugin cache and drops
 * symlinks on the way, so a symlinked `hooks` or `skills` dir there reached
 * users as nothing at all.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CODEX_HOOK_TIMEOUT_FLOOR_SEC,
  CODEX_SESSION_END_TIMEOUT_CAP_SEC,
  CODEX_SKIPPED_HOOKS,
  codexHooksJson,
  codexWindowsHookCommand,
  findDrift,
  REPO_BLOB_URL,
  REPO_RAW_URL,
  withAbsoluteLinks,
  writeMirrors,
} from "../../scripts/sync-plugin-mirrors.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

type HookGroups = Array<{
  hooks: Array<{ command: string; commandWindows?: string; timeout?: number }>;
}>;

/** A POSIX hook command in the shape the sync accepts. */
function CMD(name: string): string {
  return `command -v o2b-hook >/dev/null 2>&1 && exec o2b-hook ${name}; exit 0`;
}

/** Every hook name a hooks.json document runs, in file order. */
function hookNames(doc: { hooks: Record<string, HookGroups> }): string[] {
  return Object.values(doc.hooks).flatMap((groups) =>
    groups.flatMap((group) => group.hooks.map((hook) => hookName(hook.command) ?? "")),
  );
}

/** The hook name a POSIX command runs. */
function hookName(command: string): string | undefined {
  return /exec o2b-hook ([a-z0-9-]+); exit 0$/.exec(command)?.[1];
}

describe("the repository", () => {
  test("the Codex plugin mirrors are in sync with their sources", () => {
    expect(findDrift(REPO_ROOT)).toEqual([]);
  });

  test("no plugin directory tracks a symlink", () => {
    // Mode 120000 is a symlink in the git index. Checked in the index rather
    // than on disk because a Windows checkout without `core.symlinks`
    // materialises one as a plain file, which the disk check cannot tell apart.
    const r = spawnSync("git", ["ls-files", "-s", "--", "plugins", ".agents"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    if (r.status !== 0) return; // not a git checkout (a packed tarball)
    const links = r.stdout.split("\n").filter((line) => line.startsWith("120000 "));
    expect(links).toEqual([]);
  });

  test("the Codex hooks mirror carries hooks.json only, never the hook scripts", () => {
    // Codex exports CLAUDE_PLUGIN_ROOT as its cache dir; a `.ts` hook there
    // would win `o2b-hook`'s resolution and then fail on `../src` imports.
    const hooksJson = join(REPO_ROOT, "plugins/codex/hooks/hooks.json");
    expect(existsSync(hooksJson)).toBe(true);
    expect(existsSync(join(REPO_ROOT, "plugins/codex/hooks/active-inject.ts"))).toBe(false);
  });
});

describe("the Codex hooks.json", () => {
  test("caps SessionEnd timeouts at the Codex limit, raises the others to the Codex floor, and leaves everything else alone", () => {
    const source = readFileSync(join(REPO_ROOT, "hooks/hooks.json"), "utf8");
    const src = JSON.parse(source);
    const out = JSON.parse(codexHooksJson(source));

    const sessionEnd = out.hooks.SessionEnd.flatMap((g: { hooks: unknown[] }) => g.hooks);
    expect(sessionEnd.length).toBeGreaterThan(0);
    for (const hook of sessionEnd) {
      expect(hook.timeout).toBeLessThanOrEqual(CODEX_SESSION_END_TIMEOUT_CAP_SEC);
    }
    // A cold `o2b-hook` on Windows takes 5 to 12 s (issue 406), past the
    // shared 10 s; every other Codex hook gets the floor's headroom.
    let others = 0;
    for (const [event, groups] of Object.entries(out.hooks) as [string, HookGroups][]) {
      if (event === "SessionEnd") continue;
      for (const group of groups) {
        for (const hook of group.hooks) {
          expect(hook.timeout).toBeGreaterThanOrEqual(CODEX_HOOK_TIMEOUT_FLOOR_SEC);
          others++;
        }
      }
    }
    expect(others).toBeGreaterThan(0);
    expect(CODEX_HOOK_TIMEOUT_FLOOR_SEC).toBe(30);

    // Apart from those timeouts, the added Windows commands and the
    // skipped hooks, the Codex copy is the shared file.
    for (const [event, groups] of Object.entries(src.hooks) as [string, HookGroups][]) {
      for (const group of groups) {
        for (const hook of group.hooks) {
          hook.timeout =
            event === "SessionEnd"
              ? Math.min(hook.timeout!, CODEX_SESSION_END_TIMEOUT_CAP_SEC)
              : Math.max(hook.timeout!, CODEX_HOOK_TIMEOUT_FLOOR_SEC);
        }
      }
    }
    for (const groups of Object.values(src.hooks) as HookGroups[]) {
      for (const group of groups) {
        group.hooks = group.hooks.filter(
          (hook) => !CODEX_SKIPPED_HOOKS.includes(hookName(hook.command) ?? ""),
        );
      }
    }
    for (const groups of Object.values(out.hooks) as HookGroups[]) {
      for (const group of groups) {
        for (const hook of group.hooks) delete hook.commandWindows;
      }
    }
    expect(out).toEqual(src);
  });

  test("leaves out the background Stop deliver hook, and nothing else", () => {
    // The shared file carries the async deliver half of the Claude Code Stop
    // advisories; on Codex the synchronous Stop hooks print their own block
    // and nothing is handed over, so the copy has no such entry.
    const source = readFileSync(join(REPO_ROOT, "hooks/hooks.json"), "utf8");
    const src = hookNames(JSON.parse(source));
    const out = hookNames(JSON.parse(codexHooksJson(source)));
    expect(src).toContain("stop-advisory-deliver");
    expect(out).not.toContain("stop-advisory-deliver");
    expect(out).toEqual(src.filter((name) => name !== "stop-advisory-deliver"));
    expect(CODEX_SKIPPED_HOOKS).toEqual(["stop-advisory-deliver"]);
    // No async entry is left for Codex, where a background Stop hook reaches nobody.
    expect(codexHooksJson(source)).not.toContain('"async"');
  });

  test("a skipped hook goes wherever it sits; its siblings stay", () => {
    const source = JSON.stringify({
      hooks: {
        Stop: [
          {
            hooks: [
              { type: "command", command: CMD("stop-log-guardrail") },
              { type: "command", command: CMD("stop-advisory-deliver"), async: true },
            ],
          },
        ],
      },
    });
    const out = JSON.parse(codexHooksJson(source));
    expect(out.hooks.Stop[0].hooks.map((h: { command: string }) => hookName(h.command))).toEqual([
      "stop-log-guardrail",
    ]);
  });

  test("gives every hook a PowerShell form that runs the same o2b-hook", () => {
    // On Windows Codex runs a hook's `commandWindows` (through PowerShell
    // as of codex-cli 0.172.0, issue 406), never the POSIX command.
    const source = readFileSync(join(REPO_ROOT, "hooks/hooks.json"), "utf8");
    const out = JSON.parse(codexHooksJson(source));
    let count = 0;
    for (const groups of Object.values(out.hooks) as HookGroups[]) {
      for (const group of groups) {
        for (const hook of group.hooks) {
          const name = /exec o2b-hook ([a-z0-9-]+); exit 0$/.exec(hook.command)?.[1];
          expect(name).toBeDefined();
          expect(hook.commandWindows).toBe(codexWindowsHookCommand(name!));
          const keys = Object.keys(hook);
          expect(keys.indexOf("commandWindows")).toBe(keys.indexOf("command") + 1);
          count++;
        }
      }
    }
    expect(count).toBeGreaterThan(0);
  });

  test("the PowerShell form runs only an application found on PATH and never blocks", () => {
    const cmd = codexWindowsHookCommand("session-capture");
    expect(cmd).toBe(
      "$env:NoDefaultCurrentDirectoryInExePath='1'; " +
        "foreach ($o2b in Get-Command o2b-hook -CommandType Application -ErrorAction SilentlyContinue) " +
        "{ . $o2b session-capture; break }; exit 0",
    );
    // The lookup and the call are one: the first application Get-Command
    // found on PATH is the one that runs, never an `o2b-hook.ps1` PowerShell
    // would prefer by name, and a missing one is skipped without a word.
    expect(cmd).toContain("-CommandType Application -ErrorAction SilentlyContinue");
    expect(cmd).toContain("{ . $o2b session-capture; break }");
    expect(cmd.endsWith("; exit 0")).toBe(true);
    // Windows PowerShell 5.1 refuses the pipeline chain operators at parse
    // time, which is what made every hook fail. No double quote, so a host
    // that wraps the line in quotes passes it through whole; no `%`, `"` or
    // backtick for any layer to expand or escape.
    expect(cmd).not.toMatch(/&&|\|\||["%`]/);
    // An older Codex runs the line through cmd.exe. Without `&`, `|`, `<`,
    // `>` or `^` it is one command there, named by its first word, which
    // holds a colon no file in the project folder can have: nothing runs.
    expect(cmd).not.toMatch(/[&|<>^]/);
    expect(cmd.split(/[\s=;,]/)[0]).toBe("$env:NoDefaultCurrentDirectoryInExePath");
  });

  test("refuses a hook name the PowerShell form could not pass as one plain word", () => {
    for (const name of ["", "Session", "a b", "a;exit 1", "$(calc)", "-x", "a'b"]) {
      expect(() => codexWindowsHookCommand(name)).toThrow(/hook name/);
    }
  });

  test("raises a short timeout to the floor, keeps a longer one and adds none", () => {
    const source = JSON.stringify({
      hooks: {
        Stop: [
          {
            hooks: [
              { type: "command", command: CMD("stop-log-guardrail"), timeout: 10 },
              { type: "command", command: CMD("stop-pin-reminder"), timeout: 45 },
              { type: "command", command: CMD("stop-pin-check") },
            ],
          },
        ],
        SessionEnd: [{ hooks: [{ type: "command", command: CMD("session-capture"), timeout: 2 }] }],
      },
    });
    const out = JSON.parse(codexHooksJson(source));
    expect(out.hooks.Stop[0].hooks.map((h: { timeout?: number }) => h.timeout)).toEqual([
      CODEX_HOOK_TIMEOUT_FLOOR_SEC,
      45,
      undefined,
    ]);
    expect(out.hooks.SessionEnd[0].hooks[0].timeout).toBe(2);
  });

  test("refuses a hook command whose Windows form it cannot derive", () => {
    const source = JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "command", command: "echo hi", timeout: 5 }] }] },
    });
    expect(() => codexHooksJson(source)).toThrow(/cannot derive its Windows form/);
  });

  test("keeps the source's formatting, so the mirror passes fmt:check", () => {
    // With every timeout at the floor, only the SessionEnd ones change (to
    // the cap); put back, everything but the added commandWindows lines is
    // the source, byte for byte.
    // The skipped deliver entry is cut from the source the same way.
    const floor = `"timeout": ${CODEX_HOOK_TIMEOUT_FLOOR_SEC}`;
    const source = readFileSync(join(REPO_ROOT, "hooks/hooks.json"), "utf8")
      .replace(/"timeout": 10/g, floor)
      .replace(/,\n *\{\n[^{}]*o2b-hook stop-advisory-deliver[^{}]*\}/, "");
    const capped = new RegExp(`"timeout": ${CODEX_SESSION_END_TIMEOUT_CAP_SEC}(?!\\d)`, "g");
    const out = codexHooksJson(source)
      .replace(capped, floor)
      .split("\n")
      .filter((line) => !line.trimStart().startsWith('"commandWindows": '))
      .join("\n");
    expect(out).toBe(source);
  });
});

describe("the Codex copies of the root documents", () => {
  test("the plugin subtree carries its own license, readme, security policy and ignore list", () => {
    for (const name of ["LICENSE", "README.md", "SECURITY.md", ".codexignore"]) {
      expect(existsSync(join(REPO_ROOT, "plugins/codex", name))).toBe(true);
    }
    expect(readFileSync(join(REPO_ROOT, "plugins/codex/LICENSE"))).toEqual(
      readFileSync(join(REPO_ROOT, "LICENSE")),
    );
  });

  test("relative links and images become absolute; URLs, anchors and mail stay as they are", () => {
    const source = [
      "![poster](docs/images/poster.jpg)",
      "See [the guide](./install/codex.md) and [`install/`](install/).",
      "[CLI](docs/cli-reference.md#knowledge-packs) [site](https://obsidian.md)",
      "[top](#what-is-new) [mail](mailto:someone@example.com) [root](/abs)",
    ].join("\n");
    expect(withAbsoluteLinks(source)).toBe(
      [
        `![poster](${REPO_RAW_URL}/docs/images/poster.jpg)`,
        `See [the guide](${REPO_BLOB_URL}/install/codex.md) and [\`install/\`](${REPO_BLOB_URL}/install/).`,
        `[CLI](${REPO_BLOB_URL}/docs/cli-reference.md#knowledge-packs) [site](https://obsidian.md)`,
        "[top](#what-is-new) [mail](mailto:someone@example.com) [root](/abs)",
      ].join("\n"),
    );
  });
});

describe("drift detection", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "o2b-plugin-mirrors-"));
    mkdirSync(join(root, "skills/alpha"), { recursive: true });
    writeFileSync(join(root, "skills/alpha/SKILL.md"), "alpha\n");
    mkdirSync(join(root, "hooks"), { recursive: true });
    writeFileSync(join(root, "hooks/hooks.json"), '{"hooks":{}}\n');
    writeFileSync(join(root, "hooks/active-inject.ts"), "// not mirrored\n");
    writeFileSync(join(root, "LICENSE"), "license\n");
    writeFileSync(join(root, ".codexignore"), ".env\n");
    writeFileSync(join(root, "README.md"), "# readme\n");
    writeFileSync(join(root, "SECURITY.md"), "# security\n");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test("a fresh write is clean, and copies only what the specs name", () => {
    expect(writeMirrors(root)).toBe(6);
    expect(findDrift(root)).toEqual([]);
    expect(readFileSync(join(root, "plugins/codex/skills/alpha/SKILL.md"), "utf8")).toBe("alpha\n");
    expect(existsSync(join(root, "plugins/codex/hooks/active-inject.ts"))).toBe(false);
  });

  test("a missing, a changed and an extra file are each reported", () => {
    writeMirrors(root);
    writeFileSync(join(root, "skills/alpha/SKILL.md"), "alpha, edited\n");
    mkdirSync(join(root, "skills/beta"));
    writeFileSync(join(root, "skills/beta/SKILL.md"), "beta\n");
    writeFileSync(join(root, "plugins/codex/skills/stale.md"), "gone upstream\n");

    expect(findDrift(root)).toEqual([
      { path: "plugins/codex/skills/stale.md", reason: "extra" },
      { path: "plugins/codex/skills/alpha/SKILL.md", reason: "differs" },
      { path: "plugins/codex/skills/beta/SKILL.md", reason: "missing" },
    ]);

    writeMirrors(root);
    expect(findDrift(root)).toEqual([]);
    expect(existsSync(join(root, "plugins/codex/skills/stale.md"))).toBe(false);
  });

  test.skipIf(process.platform === "win32")(
    "a symlinked mirror dir is drift, and a write replaces it with real files",
    () => {
      mkdirSync(join(root, "plugins/codex"), { recursive: true });
      symlinkSync("../../skills", join(root, "plugins/codex/skills"));
      symlinkSync("../../hooks", join(root, "plugins/codex/hooks"));

      expect(findDrift(root)).toEqual([
        { path: "plugins/codex/skills", reason: "symlink" },
        { path: "plugins/codex/hooks", reason: "symlink" },
        // The single-file mirrors were never written in this fixture.
        { path: "plugins/codex/LICENSE", reason: "missing" },
        { path: "plugins/codex/.codexignore", reason: "missing" },
        { path: "plugins/codex/README.md", reason: "missing" },
        { path: "plugins/codex/SECURITY.md", reason: "missing" },
      ]);

      writeMirrors(root);
      expect(findDrift(root)).toEqual([]);
      expect(existsSync(join(root, "hooks/active-inject.ts"))).toBe(true);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a symlinked single-file mirror is drift, and a write replaces it with a real file",
    () => {
      writeMirrors(root);
      rmSync(join(root, "plugins/codex/LICENSE"));
      symlinkSync("../../LICENSE", join(root, "plugins/codex/LICENSE"));

      expect(findDrift(root)).toEqual([{ path: "plugins/codex/LICENSE", reason: "symlink" }]);

      writeMirrors(root);
      expect(findDrift(root)).toEqual([]);
      expect(lstatSync(join(root, "plugins/codex/LICENSE")).isSymbolicLink()).toBe(false);
    },
  );
});
