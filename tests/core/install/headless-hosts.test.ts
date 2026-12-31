/** The headless form of each host: which commands start a session on a prompt. */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { openInstall } from "../../../src/core/install/index.ts";

const { HEADLESS_HOSTS, headlessHostOf } = await openInstall().headless();

const words = (command: string): string[] => command.split(" ");

describe("headlessHostOf", () => {
  test.each([
    ["claude -p hello", "claude"],
    ["claude --model opus --print", "claude"],
    ["/opt/bin/claude -p", "claude"],
    ["C:\\tools\\claude.cmd -p", "claude"],
    ["codex exec hello", "codex"],
    ["codex -m small --search exec hello", "codex"],
    ["opencode run hello", "opencode"],
    ["grok --single=hello", "grok"],
    ["grok --prompt-file task.md", "grok"],
    ["pi --print hello", "pi"],
    ["hermes --oneshot hello", "hermes"],
    ["hermes chat -q hello", "hermes"],
    ["gemini -p hello", "gemini"],
    ["copilot --prompt=hello", "copilot"],
    ["aider --message hello a.js", "aider"],
    ["kiro-cli chat --no-interactive hello", "kiro-cli"],
    ["zcode -p hello --mode plan", "zcode"],
    ["zcode --target=hello", "zcode"],
  ])("%s starts %s", (command, bin) => {
    expect(headlessHostOf(words(command))).toBe(bin);
  });

  test.each([
    "claude",
    "claude mcp add notes -- server -p",
    "codex",
    "codex login exec",
    "opencode serve run",
    "zcode app-server",
    "claude-monitor -p",
    "mkdir -p claude",
    "",
  ])("%s starts none", (command) => {
    expect(headlessHostOf(words(command))).toBeNull();
  });

  test("the pre-tool hook's first look finds the program of every host", () => {
    const hook = readFileSync(join(import.meta.dir, "../../../hooks/pulse-gate.ts"), "utf8");
    const source = /HOST_NAMED_RE =\s+\/(.+)\/i;/.exec(hook)?.[1];
    const named = new RegExp(source!, "i");
    for (const { bin } of Object.values(HEADLESS_HOSTS)) {
      for (const start of [
        `${bin} -p x`,
        `/opt/bin/${bin} -p x`,
        `C:\\${bin}.cmd -p x`,
        `"${bin}" x`,
      ]) {
        expect(named.test(start), start).toBe(true);
      }
      expect(named.test(`cat ~/.${bin}/settings.json`), bin).toBe(false);
    }
  });
});
