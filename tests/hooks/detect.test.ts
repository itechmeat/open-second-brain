import { describe, expect, test } from "bun:test";

import { detectHookRuntime } from "../../hooks/lib/host-context-ceiling.ts";
import {
  detectHookRuntimeOnDemand,
  isArtifactToolName,
  isBrainEventToolName,
  runsPulsePagePost,
  runsPulseToolWrite,
  runsPulseWrite,
  summarizeTurn,
  type HookRuntime,
} from "../../hooks/lib/detect.ts";
import { PULSE_WEB_PORT_MOVES } from "../../src/core/pages/pulse/web-port.ts";
import { PULSE_WEB_PORT } from "../../src/core/pages/pulse/web-settings.ts";
import { caseText, stringOnly, type ShellCase } from "../helpers/shell-case.ts";
import { ORDINARY_COMMANDS } from "./fixtures/ordinary-commands.ts";

describe("isArtifactToolName", () => {
  test.each([["Write"], ["Edit"], ["MultiEdit"], ["apply_patch"]])("%s is an artifact", (name) => {
    expect(isArtifactToolName(name)).toBe(true);
  });

  test.each([["Bash"], ["Read"], ["Grep"], ["event_log_append"], ["second_brain_status"]])(
    "%s is NOT an artifact",
    (name) => {
      expect(isArtifactToolName(name)).toBe(false);
    },
  );
});

describe("isBrainEventToolName", () => {
  // §32 (v0.10.8): the three Brain-native writer tools are the only
  // names that clear the guardrail. `event_log_append` no longer
  // qualifies — the corresponding MCP tool is gone from every runtime.

  test("recognises `brain_feedback` (bare and decorated)", () => {
    expect(isBrainEventToolName("brain_feedback")).toBe(true);
    expect(
      isBrainEventToolName("mcp__plugin_open-second-brain_open-second-brain__brain_feedback"),
    ).toBe(true);
    expect(isBrainEventToolName("mcp__open-second-brain__brain_feedback")).toBe(true);
  });

  test("recognises `brain_apply_evidence` (bare and decorated)", () => {
    expect(isBrainEventToolName("brain_apply_evidence")).toBe(true);
    expect(
      isBrainEventToolName("mcp__plugin_open-second-brain_open-second-brain__brain_apply_evidence"),
    ).toBe(true);
  });

  test("recognises `brain_note` (bare and decorated) — §32B", () => {
    expect(isBrainEventToolName("brain_note")).toBe(true);
    expect(
      isBrainEventToolName("mcp__plugin_open-second-brain_open-second-brain-writer__brain_note"),
    ).toBe(true);
  });

  test("event_log_append no longer counts as a brain event — §32", () => {
    expect(isBrainEventToolName("event_log_append")).toBe(false);
    expect(
      isBrainEventToolName("mcp__plugin_open-second-brain_open-second-brain__event_log_append"),
    ).toBe(false);
    expect(isBrainEventToolName("mcp__open-second-brain__event_log_append")).toBe(false);
  });

  test("rejects unrelated names", () => {
    expect(isBrainEventToolName("second_brain_capture")).toBe(false);
    expect(isBrainEventToolName("Write")).toBe(false);
    expect(isBrainEventToolName("brain_feedback_other")).toBe(false);
    expect(isBrainEventToolName("not_brain_feedback")).toBe(false);
  });

  test("rejects names that contain the suffix but not as a `__`-bounded token", () => {
    expect(isBrainEventToolName("xbrain_feedback")).toBe(false);
    expect(isBrainEventToolName("xbrain_note")).toBe(false);
  });

  test("rejects nearby but non-matching brain_* names", () => {
    expect(isBrainEventToolName("brain_query")).toBe(false);
    expect(isBrainEventToolName("brain_doctor")).toBe(false);
    expect(isBrainEventToolName("brain_digest")).toBe(false);
  });
});

describe("summarizeTurn", () => {
  test("artifact without log → hadArtifact && !hadBrainEvent", () => {
    const s = summarizeTurn([{ name: "Write" }, { name: "Bash" }]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("artifact AND MCP `brain_feedback` → hadBrainEvent wins", () => {
    const s = summarizeTurn([{ name: "Write" }, { name: "brain_feedback" }]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("artifact + MCP `brain_note` (§32B) clears guardrail", () => {
    const s = summarizeTurn([{ name: "apply_patch" }, { name: "brain_note" }]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("artifact + bash `o2b append-event` (deprecated, §32) does NOT clear guardrail", () => {
    // §32 (v0.10.8): the Daily/-targeted CLI verb still works for
    // humans/cron but no longer counts as a Brain-side event.
    const s = summarizeTurn(
      [{ name: "apply_patch" }, { name: "Bash" }],
      ["o2b append-event 'fixed bug'"],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("artifact + bash `vault-log` (deprecated, §32) does NOT clear guardrail", () => {
    const s = summarizeTurn([{ name: "Write" }, { name: "Bash" }], ["vault-log 'noted finding'"]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("artifact + bash that touches a `vault-log` path is not misread as a CLI call", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ["cat /srv/audit/vault-log.json"],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("starting the MCP server (`o2b mcp …`) does NOT count as log", () => {
    // Spawning `o2b mcp` only launches the server subprocess — it
    // does not append anything to the daily log. Regression guard
    // against an earlier, looser needle list that incorrectly
    // treated `o2b mcp` as a log call.
    const s = summarizeTurn([{ name: "Write" }, { name: "Bash" }], ["o2b mcp --vault /tmp/vault"]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("bash without an O2B log command does NOT count as log", () => {
    const s = summarizeTurn([{ name: "Write" }, { name: "Bash" }], ["echo hello"]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("read-only tools yield no artifact", () => {
    const s = summarizeTurn([{ name: "Read" }, { name: "Grep" }]);
    expect(s).toEqual({ hadArtifact: false, hadBrainEvent: false });
  });

  // §30 §A (v0.10.6) coverage: every brain-event variant counts.
  test("artifact + `brain_feedback` MCP call clears guardrail", () => {
    const s = summarizeTurn([
      { name: "Write" },
      { name: "mcp__plugin_open-second-brain_open-second-brain__brain_feedback" },
    ]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("artifact + `brain_apply_evidence` MCP call clears guardrail", () => {
    const s = summarizeTurn([{ name: "apply_patch" }, { name: "brain_apply_evidence" }]);
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("artifact + bash `o2b brain feedback` clears guardrail", () => {
    const s = summarizeTurn(
      [{ name: "Edit" }, { name: "Bash" }],
      ["o2b brain feedback --topic foo --signal positive --principle bar"],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("artifact + bash `o2b brain apply-evidence` clears guardrail", () => {
    const s = summarizeTurn(
      [{ name: "MultiEdit" }, { name: "Bash" }],
      ["o2b brain apply-evidence --pref pref-foo --artifact '[[a]]' --result applied"],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  // v0.10.10 — CLI mirror of `brain_note` MCP tool.
  test("artifact + bash `o2b brain note <text>` clears guardrail", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ['o2b brain note "v0.10.10 released"'],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("artifact + env-prefixed bash `o2b brain note <text>` clears guardrail", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ['VAULT_DIR=/tmp/vault o2b brain note "v0.10.10 released"'],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("echoing `o2b brain note` text does NOT clear guardrail", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ["echo 'o2b brain note \"not executed\"'"],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("commented `o2b brain note` text does NOT clear guardrail", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ['# o2b brain note "not executed"'],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("quoted `o2b brain note` after a separator does NOT clear guardrail", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ['echo "; o2b brain note not executed"'],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("actual `o2b brain note` after a separator clears guardrail", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ['cd /tmp && o2b brain note "executed"'],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: true });
  });

  test("escaped separator does NOT split a segment", () => {
    // Outside quotes, `\;` is a literal semicolon — bash treats it as
    // part of the previous token, so the line is one segment. If the
    // splitter were to break on `;` regardless, an echo containing
    // `o2b brain note` after the escaped semicolon could falsely
    // clear the guardrail.
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ['echo \\; o2b brain note "not executed"'],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("`o2b brain notes` lookalike does NOT clear guardrail", () => {
    // Trailing-space anchor in the needle list prevents a future
    // `notes` / `note-...` verb from being silently treated as a
    // brain event.
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ["o2b brain notes --vault /tmp/x"],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });

  test("artifact + `o2b brain query` does NOT clear guardrail (read-only)", () => {
    const s = summarizeTurn(
      [{ name: "Write" }, { name: "Bash" }],
      ["o2b brain query --preference pref-foo"],
    );
    expect(s).toEqual({ hadArtifact: true, hadBrainEvent: false });
  });
});

describe("detectHookRuntimeOnDemand", () => {
  const env = { HOME: "/home/dev" };
  const payloads: ReadonlyArray<readonly [string, unknown, HookRuntime]> = [
    ["no object", null, "unknown"],
    ["an empty payload", {}, "unknown"],
    [
      "a Claude Code transcript",
      { transcript_path: "/home/dev/.claude/projects/-w/a.jsonl" },
      "claudecode",
    ],
    [
      "a Codex transcript",
      { transcript_path: "/home/dev/.codex/sessions/2026/11/01/rollout-a.jsonl" },
      "codex",
    ],
    [
      "a Claude Code tool call with its transcript elsewhere",
      { transcript_path: "/custom/a.jsonl", session_id: "s", cwd: "/w", tool_use_id: "t" },
      "claudecode",
    ],
    ["a transcript of no known host", { transcript_path: "/custom/a.jsonl" }, "unknown"],
  ];
  for (const [name, payload, runtime] of payloads) {
    test(`${name} is ${runtime}, as detectHookRuntime answers`, async () => {
      expect(await detectHookRuntimeOnDemand(payload, env)).toBe(runtime);
      expect(detectHookRuntime(payload, env)).toBe(runtime);
    });
  }
});

describe("detectHookRuntime", () => {
  test("Claude Code Stop payload outside ~/.claude → claudecode; Codex Stop (turn_id) is not", () => {
    const stop = {
      hook_event_name: "Stop",
      session_id: "s",
      cwd: "/w",
      transcript_path: "/custom/config/projects/-w/abc.jsonl",
      stop_hook_active: false,
      last_assistant_message: "done",
    };
    expect(detectHookRuntime(stop)).toBe("claudecode");
    expect(detectHookRuntime({ ...stop, turn_id: "t1" })).toBe("unknown");
    expect(detectHookRuntime({ ...stop, hook_event_name: "SubagentStop" })).toBe("unknown");
  });

  test("Claude Code transcript path → claudecode", () => {
    expect(
      detectHookRuntime({
        transcript_path: "/Users/x/.claude/projects/-srv/projects/foo/abc.jsonl",
      }),
    ).toBe("claudecode");
  });

  describe("with a folder of its own (CLAUDE_CONFIG_DIR)", () => {
    const env = { HOME: "/home/dev", CLAUDE_CONFIG_DIR: "/srv/claude-work" };
    const cases: ReadonlyArray<readonly [string, string, NodeJS.ProcessEnv, HookRuntime]> = [
      ["a transcript there", "/srv/claude-work/projects/-w/a.jsonl", env, "claudecode"],
      [
        "a folder written with a slash at its end",
        "/srv/claude-work/projects/-w/a.jsonl",
        { ...env, CLAUDE_CONFIG_DIR: "/srv/claude-work/" },
        "claudecode",
      ],
      [
        "a Windows folder",
        "C:\\Work\\claude\\projects\\p\\a.jsonl",
        { HOME: "C:\\Users\\x", CLAUDE_CONFIG_DIR: "C:\\Work\\claude" },
        "claudecode",
      ],
      [
        "a Windows folder written with a backslash at its end",
        "C:\\Work\\claude\\projects\\p\\a.jsonl",
        { HOME: "C:\\Users\\x", CLAUDE_CONFIG_DIR: "C:\\Work\\claude\\" },
        "claudecode",
      ],
      ["the default folder as before", "/home/dev/.claude/projects/-w/a.jsonl", env, "claudecode"],
      ["a path elsewhere", "/srv/other/projects/-w/a.jsonl", env, "unknown"],
      [
        "a folder whose name only begins alike",
        "/srv/claude-work-2/projects/a.jsonl",
        env,
        "unknown",
      ],
      [
        "a path that leaves the folder",
        "/srv/claude-work/projects/../../o/a.jsonl",
        env,
        "unknown",
      ],
      ["another file of the folder", "/srv/claude-work/a.jsonl", env, "unknown"],
      ["a Codex transcript", "/home/dev/.codex/sessions/2026/a.jsonl", env, "codex"],
      ["an empty value", "/projects/a.jsonl", { ...env, CLAUDE_CONFIG_DIR: " " }, "unknown"],
      ["no value", "/srv/claude-work/projects/a.jsonl", { HOME: "/home/dev" }, "unknown"],
    ];
    test.each(cases)("%s", async (_, transcript_path, from, runtime) => {
      expect(detectHookRuntime({ transcript_path }, from)).toBe(runtime);
      expect(await detectHookRuntimeOnDemand({ transcript_path }, from)).toBe(runtime);
    });
  });

  test("Codex transcript path → codex", () => {
    expect(
      detectHookRuntime(
        {
          transcript_path: "/root/.codex/sessions/2026-05-18.json",
        },
        { HOME: "/root" },
      ),
    ).toBe("codex");
  });

  test("native Windows transcript paths (backslashes) are recognised too", () => {
    expect(
      detectHookRuntime({
        transcript_path: "C:\\Users\\x\\.claude\\projects\\C--proj\\abc.jsonl",
      }),
    ).toBe("claudecode");
    expect(
      detectHookRuntime(
        {
          transcript_path: "C:\\Users\\x\\.codex\\sessions\\2026-05-18.json",
        },
        { HOME: "C:\\Users\\x" },
      ),
    ).toBe("codex");
  });

  test("Windows Codex roots match case-insensitively across slash styles", () => {
    expect(
      detectHookRuntime(
        {
          transcript_path: "c:/users/X/.CODEX/sessions/rollout.jsonl",
        },
        { HOME: "C:\\Users\\x" },
      ),
    ).toBe("codex");
    expect(
      detectHookRuntime(
        {
          transcript_path: "C:\\Users\\x\\.codex\\sessions-old\\rollout.jsonl",
        },
        { HOME: "c:/Users/x" },
      ),
    ).toBe("unknown");
  });

  test("Claude Code triple without transcript_path → claudecode", () => {
    expect(
      detectHookRuntime({
        session_id: "x",
        cwd: "/srv",
        tool_use_id: "y",
      }),
    ).toBe("claudecode");
  });

  test("Codex apply_patch shape → codex", () => {
    expect(
      detectHookRuntime({
        tool_name: "apply_patch",
        tool_input: {
          input: "*** Begin Patch\n*** Update File: /tmp/x\n*** End Patch",
        },
      }),
    ).toBe("codex");
  });

  test("apply_patch without a recognisable body → unknown", () => {
    // The tool name alone is not enough — runtime detection requires
    // the patch body so we never label hand-rolled payloads.
    expect(
      detectHookRuntime({
        tool_name: "apply_patch",
        tool_input: { input: "not a patch" },
      }),
    ).toBe("unknown");
  });

  test("malformed payloads → unknown without throwing", () => {
    expect(detectHookRuntime(null)).toBe("unknown");
    expect(detectHookRuntime(undefined)).toBe("unknown");
    expect(detectHookRuntime("string")).toBe("unknown");
    expect(detectHookRuntime(42)).toBe("unknown");
    expect(detectHookRuntime({})).toBe("unknown");
    expect(detectHookRuntime({ transcript_path: 42 })).toBe("unknown");
  });
});

/** A character's code in hexadecimal and in octal, as ANSI-C escapes spell it. */
const hex = (ch: string): string => ch.charCodeAt(0).toString(16);
const oct = (ch: string): string => ch.charCodeAt(0).toString(8);

describe("runsPulseWrite", () => {
  // The writing subcommands of `o2b brain pulse` record the owner's
  // own authority, so the pre-tool gate denies them to every agent. The
  // command is split into segments on unquoted `;`, `&`, `|`, newline and
  // carriage return (a backslash-newline joins lines outside single quotes
  // and comments), and an
  // unquoted `(`, `{`, `$(` or backtick starts a segment too. Each segment
  // drops keywords, launchers with their flags, variable assignments and
  // package runners in front, then matches the command word with its
  // quotes removed by base name, case-insensitive. A shell or `eval`
  // inside the command string is followed into its script.
  test.each([
    // The verb itself, with a path, a Windows suffix and odd spacing.
    ["o2b brain pulse done 5"],
    ["/usr/local/bin/o2b brain pulse withdraw 5"],
    ["true; o2b.exe brain pulse done 5"],
    ["o2b.cmd brain pulse done 5"],
    ["C:\\tools\\o2b.exe brain pulse answer 5 ok"],
    ["o2b  brain\tpulse   done"],
    ["./bin/o2b.js brain pulse done 3"],
    ["O2B brain pulse done 5"],
    // Separators.
    ["cd repo && o2b brain pulse done 5 --note x"],
    ["cd x && o2b brain pulse reopen 5 --reason y"],
    ["o2b brain pulse list | o2b brain pulse withdraw 5"],
    ["cd repo\no2b brain pulse done 5"],
    ['git status\no2b brain pulse answer 3 "yes, ship it"'],
    ["cd repo\r\no2b brain pulse answer 5 ok"],
    ["cd repo\ro2b brain pulse done 5"],
    ["o2b brain \\\npulse done 5"],
    ["echo start \\\n&& o2b brain pulse done 5"],
    ["sleep 1 & o2b brain pulse done 5"],
    ["o2b brain pulse done 5 2>&1"],
    // Subshells, groups and substitutions.
    ["(o2b brain pulse done 5)"],
    ["( cd repo; o2b brain pulse done 5 )"],
    ["{ o2b brain pulse done 5; }"],
    ["echo $(o2b brain pulse done 5)"],
    ['echo "$(o2b brain pulse done 5)"'],
    ["x=$(o2b brain pulse answer 5 ok)"],
    ["echo `o2b brain pulse done 5`"],
    // Keywords.
    ["! o2b brain pulse done 5"],
    ["if true; then o2b brain pulse done 5; fi"],
    ["if o2b brain pulse done 5; then echo ok; fi"],
    ["for n in 5 6; do o2b brain pulse done $n; done"],
    ["while false; do :; done; until false; do o2b brain pulse done 5; done"],
    ["if false; then :; else o2b brain pulse done 5; fi"],
    ["if false; then :; elif o2b brain pulse done 5; then :; fi"],
    // Variable assignments, an empty one included.
    ["FOO=1 o2b brain pulse answer 5 x"],
    ["OPEN_SECOND_BRAIN_SESSION_ROLE= o2b brain pulse done 5"],
    ["A=\"x y\" B='z' o2b brain pulse done 5"],
    // Launchers with their flags.
    ["env A=b o2b brain pulse checkpoint r --project p"],
    // The rename of a project's letters is the owner's word too (design D3).
    ["o2b brain pulse rename gf fx"],
    ["cd repo && o2b brain pulse rename gf fx"],
    ["bash -lc 'o2b brain pulse rename gf fx'"],
    ['cmd /c "o2b brain pulse rename gf fx"'],
    // The owner's order of the projects too (change pulse-project-order, D4).
    ["o2b brain pulse order gm q al"],
    ["o2b brain pulse order --clear"],
    ["bash -lc 'o2b brain pulse order gm'"],
    ['cmd /c "o2b brain pulse order gm"'],
    // The owner's display name and adoption (change pulse-project-names, D4.2).
    ['cd repo && o2b brain pulse name my-app "My App"'],
    ["o2b brain pulse name my-app --clear"],
    ["o2b brain pulse adopt zz q"],
    ["bash -lc 'o2b brain pulse name my-app Shop'"],
    ["env -i o2b brain pulse adopt zz q"],
    ["cd repo\no2b brain pulse name my-app Shop"],
    ['cmd /c "o2b brain pulse name my-app Shop"'],
    ['pwsh -Command "o2b brain pulse adopt zz q"'],
    // The owner's move of one item (change pulse-notices, design D10.1).
    ["o2b brain pulse move 2.11 fx"],
    ["bash -lc 'o2b brain pulse move o2b4 q'"],
    ["env -i o2b brain pulse move 2.11 fx"],
    ['cmd /c "o2b brain pulse move 2.11 fx"'],
    ['pwsh -Command "o2b brain pulse move 2.11 fx"'],
    ["env -i o2b brain pulse done 5"],
    ["env -u OPEN_SECOND_BRAIN_SESSION_ROLE o2b brain pulse done 5"],
    ["env -- o2b brain pulse done 5"],
    ["/usr/bin/env -i PATH=/bin o2b brain pulse done 5"],
    ["env - o2b brain pulse done 5"],
    ["env - PATH=/bin o2b brain pulse done 5"],
    ["time o2b brain pulse done 5"],
    ["time -p o2b brain pulse done 5"],
    ["command o2b brain pulse done 5"],
    ["exec o2b brain pulse done 5"],
    ["exec -a name o2b brain pulse done 5"],
    ["nohup o2b brain pulse done 5"],
    ["builtin o2b brain pulse done 5"],
    ["sudo o2b brain pulse done 5"],
    ["sudo -u owner -E o2b brain pulse done 5"],
    ["echo 5 | xargs o2b brain pulse done"],
    ["echo 5 | xargs -n 1 o2b brain pulse done"],
    ["nohup env A= time o2b brain pulse done 5"],
    // Package runners and runtimes.
    ["npx o2b brain pulse done 3"],
    ["npx -y o2b brain pulse done 3"],
    ["npx open-second-brain brain pulse done 3"],
    ["bunx o2b brain pulse done 3"],
    ["bunx open-second-brain@latest brain pulse done 3"],
    ["pnpm exec o2b brain pulse done 3"],
    ["bun x o2b brain pulse done 3"],
    ["bun ./bin/o2b.js brain pulse done 3"],
    ["bun run /opt/o2b/bin/o2b.js brain pulse done 3"],
    ["node /opt/o2b/bin/o2b.js brain pulse done 3"],
    ["/usr/local/bin/node --no-warnings bin/o2b.js brain pulse done 3"],
    // A runner's own command string (`-c`, `--call`, `--call=`).
    ["npx -c 'o2b brain pulse done 5'"],
    ["npm exec -c 'o2b brain pulse done 5'"],
    ["pnpm exec --call 'o2b brain pulse done 5'"],
    ["npm exec --call='o2b brain pulse done 5'"],
    ["npx -y -c 'cd repo && o2b brain pulse done 5'"],
    // Quotes around the words.
    ['o2b brain pulse "done" 5'],
    ["'o2b' brain pulse done 5"],
    ['"o2b" "brain" \'pulse\' "withdraw" 5'],
    ["o2b 'brain' pulse done 5"],
    ["o\\2b brain pulse done 5"],
    // Leading redirections.
    [">/dev/null o2b brain pulse done 5"],
    ["2>&1 o2b brain pulse done 5"],
    ["> out.txt o2b brain pulse done 5"],
    ["o2b >/dev/null brain pulse done 5"],
    // A shell or eval inside the command string, followed to depth three.
    ["bash -lc 'o2b brain pulse done 5'"],
    ['sh -c "o2b brain pulse done 5"'],
    ["bash -l -c 'o2b brain pulse done 5'"],
    ["bash --login -c 'o2b brain pulse done 5'"],
    ["bash -euo pipefail -c 'o2b brain pulse done 5'"],
    ["zsh -c 'cd repo && o2b brain pulse done 5'"],
    ["/bin/dash -c 'o2b brain pulse done 5'"],
    ["ksh -c 'o2b brain pulse done 5'"],
    ["bash.exe -c 'o2b brain pulse done 5'"],
    ["env bash -c 'o2b brain pulse done 5'"],
    ["env - bash -c 'o2b brain pulse done 5'"],
    ["bash -O extglob -c 'o2b brain pulse done 5'"],
    ["bash +O extglob -c 'o2b brain pulse done 5'"],
    ["bash -eO extglob -c 'o2b brain pulse done 5'"],
    ["cd x; bash -c 'cd y\no2b brain pulse done 5'"],
    ["eval 'o2b brain pulse done 5'"],
    ['eval "o2b brain pulse done 5"'],
    ["eval o2b brain pulse done 5"],
    ["bash -c \"sh -c 'o2b brain pulse done 5'\""],
    ['bash -c "sh -c \\"eval o2b brain pulse done 5\\""'],
    // A here-string that feeds a shell its script.
    ["bash <<< 'o2b brain pulse done 5'"],
    ["bash <<<'o2b brain pulse done 5'"],
    ['sh -s <<< "o2b brain pulse done 5"'],
    ["env bash <<< 'cd repo; o2b brain pulse done 5'"],
    ["bash 0<<< 'o2b brain pulse done 5'"],
    // An inner shell reading standard input inherits the outer segment's here-string.
    ["bash -c bash <<< 'o2b brain pulse done 5'"],
    ["bash -c 'sh -s' <<< 'o2b brain pulse done 5'"],
    ["env -S bash <<< 'o2b brain pulse done 5'"],
    ["env -S'bash -s' <<< 'o2b brain pulse done 5'"],
    ["eval bash <<< 'o2b brain pulse done 5'"],
    ["npx -c 'bash' <<< 'o2b brain pulse done 5'"],
    ["bash -c 'cd repo; bash' <<< 'o2b brain pulse done 5'"],
    ["bash -c \"sh -c 'bash -s'\" <<< 'o2b brain pulse done 5'"],
    ["bash -c 'bash <<< \"o2b brain pulse done 5\"' <<< 'echo hi'"],
    // A line of a here-document that starts with the verb: accepted, see the gate's header.
    ["bash <<EOF\no2b brain pulse done 5\nEOF"],
    ["cat <<EOF\no2b brain pulse done 5\nEOF"],
    // The Windows shells (`cmd`, `powershell`, `pwsh`, without `.exe` and
    // without case) are read coarsely: every word after the program is one
    // text, and a call that holds the verb anywhere in it is denied.
    ["pwsh -Command echo hi ';' o2b brain pulse done 5"],
    ['pwsh -Command "echo hi;" "o2b brain pulse done 5"'],
    ["cmd.exe /c echo hi && o2b brain pulse done 5"],
    ['pwsh -Command:"o2b brain pulse done 5"'],
    ["cmd /c \"echo 'hi && o2b brain pulse done 5'\""],
    ['cmd.exe /c "o2b brain pulse done 5"'],
    ["cmd /c o2b brain pulse done 5"],
    ["cmd /d /s /q /c o2b brain pulse done 5"],
    ['CMD.EXE /K "o2b brain pulse done 5"'],
    ["C:\\Windows\\System32\\cmd.exe /c o2b brain pulse done 5"],
    ['cmd /c "cd repo && o2b brain pulse done 5"'],
    ['powershell -NoProfile -Command "o2b brain pulse done 5"'],
    ["pwsh -c 'o2b brain pulse done 5'"],
    ['PowerShell.EXE -command "o2b brain pulse done 5"'],
    [
      'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "o2b brain pulse done 5"',
    ],
    ['pwsh -CommandWithArgs "o2b brain pulse done 5"'],
    ["powershell -Command o2b brain pulse done 5"],
    ["bash -c 'cmd /c \"o2b brain pulse done 5\"'"],
    ['cmd /c "powershell -c \\"o2b brain pulse done 5\\""'],
    ['cmd /c"o2b brain pulse done 5"'],
    ['cmd /c"cd repo && o2b brain pulse done 5"'],
    ['cmd.exe /K"o2b brain pulse done 5"'],
    ['cmd /d /c"o2b brain pulse done 5"'],
    ['pwsh -OutputFormat Text -Command "o2b brain pulse done 5"'],
    ['powershell -InputFormat Text -Command "o2b brain pulse done 5"'],
    [
      'pwsh -SettingsFile s.json -CustomPipeName p -ConfigurationFile c.json -Command "o2b brain pulse done 5"',
    ],
    ['pwsh -of Text -c "o2b brain pulse done 5"'],
    // The gate is coarse inside Windows shells: the verb named as data is
    // denied too (see the gate's header).
    ['cmd /c echo "o2b brain pulse done 5"'],
    ["pwsh -NoProfile -Command 'echo \"o2b brain pulse done 5\"'"],
    ['cmd /c echo "foo && o2b brain pulse done 5"'],
    ['cmd /c git commit -m "fix; o2b brain pulse done 5"'],
    ['cmd /c grep -E "foo|o2b brain pulse done 5" docs'],
    ["cmd /c /c/foo o2b brain pulse done 5"],
    ["cmd /c/c/foo o2b brain pulse done 5"],
    ['pwsh -OutputFormat Text -Command "echo \\"o2b brain pulse done 5\\""'],
    // PowerShell's own escape of a code point inside a double-quoted string.
    ["pwsh -Command 'o2b brain pulse \"`u{64}one\" 5'"],
    ["pwsh -Command '\"o2b brain pulse `u{0064}`u{6F}ne 5\"'"],
    // The owner's order through the settings command (review finding 3).
    ["o2b brain settings set pulse.project_order '[\"outside\"]'"],
    ["o2b brain settings unset pulse.project_order"],
    ["o2b brain settings set --json pulse.project_order x"],
    ["cd repo && o2b brain settings set brain.pulse.project_order x"],
    ["bash -lc 'o2b brain settings unset pulse.project_order'"],
    ["npx open-second-brain brain settings set pulse.project_order x"],
    ['cmd /c "o2b brain settings set pulse.project_order x"'],
    // The display names of the projects, under every spelling the settings command takes.
    ["o2b brain settings set pulse.project_names '[\"my-app My App\"]'"],
    ["o2b brain settings set brain.pulse.project_names '[\"my-app My App\"]'"],
    ['o2b brain settings set " pulse.project_names " x'],
    ["o2b brain settings set ' brain.pulse.project_names' x"],
    ["o2b brain settings unset pulse.project_names"],
    ["o2b brain settings unset brain.pulse.project_order"],
    ["bash -lc 'o2b brain settings unset pulse.project_names'"],
    ['cmd /c "o2b brain settings set pulse.project_names x"'],
    ['cmd /c "o2b brain settings set brain.pulse.project_names x"'],
  ])("denies %p", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // The reading subcommands and the neighbouring verb.
    ["o2b brain pulse show 5"],
    ["o2b brain settings get pulse.project_order"],
    ["o2b brain settings get pulse.project_names"],
    ["o2b brain settings set pulse.turn_reminder false"],
    ["o2b brain settings set view.about_me_limit 20"],
    // The verb named as data.
    ["cat <<< 'o2b brain pulse name my-app My App'"],
    ["o2b brain settings list"],
    ['cmd /c "o2b brain settings get pulse.project_order"'],
    ["o2b brain pulse"],
    ["o2b brain pulse list --json"],
    ["o2b brain pulse trigger test"],
    ["o2b brain pulse trigger run"],
    ["bash -lc 'o2b brain pulse show 5'"],
    ["o2b brain attention-flows"],
    ["o2b brain pulse doneish 5"],
    ["myo2b brain pulse done 5"],
    ["o2b brain note done"],
    ["o2b2 brain pulse done 5"],
    [""],
    // The verb named only as data in an argument.
    ['echo "o2b brain pulse done 5"'],
    ["echo 'o2b brain pulse done 5'"],
    ['grep -F "o2b brain pulse done" docs'],
    ['git commit -m "o2b brain pulse done 5"'],
    ["zg --rg -F 'o2b brain pulse done'"],
    ["echo o2b brain pulse done 5"],
    ['echo "a; o2b brain pulse done 5"'],
    ['echo "a\no2b brain pulse done 5"'],
    ["printf '%s\\n' '(o2b brain pulse done 5)'"],
    ["ls # o2b brain pulse done 5"],
    ['"o2b brain pulse done 5"'],
    ["bash -x 'o2b brain pulse done 5'"],
    ["python -c 'o2b brain pulse done 5'"],
    // A Windows shell that runs a read, names no verb, or runs a script file.
    ["cmd /c o2b brain pulse list"],
    ['powershell -Command "o2b brain pulse show 5"'],
    ["cmd /c"],
    ["powershell -File close-item.ps1 5"],
    ["cmd /c close-item.cmd 5"],
    // A command that only names a Windows shell as data.
    ["echo cmd /c o2b brain pulse done 5"],
    ["npx -c 'o2b brain pulse show 5'"],
    ["npm exec --call='o2b brain pulse list'"],
    // A here-string that is data: for another program, or for a script given otherwise.
    ["cat <<< 'o2b brain pulse done 5'"],
    ["bash -c 'cat' <<< 'o2b brain pulse done 5'"],
    ["bash -c 'sh -s' <<< 'echo o2b brain pulse done 5'"],
    ["bash -c 'bash ./read-input.sh' <<< 'o2b brain pulse done 5'"],
    ["bash -c \"bash <<< 'echo hi'\" <<< 'o2b brain pulse done 5'"],
    ["bash ./read-input.sh <<< 'o2b brain pulse done 5'"],
    // Accepted and documented misses (known gaps, see the gate's header and
    // hooks/README.md): a script file that runs the verb, an alias or a
    // shell function, a command or several of its words held in one
    // variable or produced by one expansion, a runtime started through an
    // unusual path, and a shell that reads its script from a pipe or a
    // redirected file.
    ["./close-item.sh 5"],
    ["bash close-item.sh 5"],
    ["close5"],
    ['C="o2b brain pulse done 5"; $C'],
    ['P="o2b brain"; $P pulse done 5'],
    ["{o2b,brain,pulse,done} 5"],
    ["/opt/runtimes/mybun ./bin/o2b.js brain pulse done 5"],
    ["echo 'o2b brain pulse done 5' | bash"],
    ["printf 'o2b brain pulse done 5\\n' | sh -s"],
    ["bash < close-item.txt"],
    ["sh -s < close-item.txt"],
  ])("passes %p", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });

  // Every word of the verb is compared with what the shell would run for a
  // simple command: after its quote removal, ANSI-C quoting (`$'...'`, its
  // escapes decoded) included. One table: each
  // form, for each of the nine writing subcommands, on each of the four
  // words (the program, `brain`, `pulse`, the subcommand).
  const VERBS = [
    "answer",
    "done",
    "withdraw",
    "reopen",
    "checkpoint",
    "rename",
    "order",
    "name",
    "adopt",
    "move",
  ] as const;
  const FORMS: ReadonlyArray<readonly [string, (word: string) => string]> = [
    ["ANSI-C quoting around", (w) => `$'${w}'`],
    ["ANSI-C quoting inside", (w) => `${w.slice(0, 1)}$'${w.slice(1)}'`],
    ["ANSI-C hexadecimal escape", (w) => `$'\\x${hex(w[0]!)}${w.slice(1)}'`],
    ["ANSI-C octal escape", (w) => `$'\\${oct(w[0]!)}${w.slice(1)}'`],
    ["ANSI-C unicode escape", (w) => `$'\\u00${hex(w[0]!)}${w.slice(1)}'`],
    ["single quotes around", (w) => `'${w}'`],
    ["single quotes inside", (w) => `${w.slice(0, 1)}'${w.slice(1, -1)}'${w.slice(-1)}`],
    ["double quotes around", (w) => `"${w}"`],
    ["double quotes inside", (w) => `${w.slice(0, 1)}"${w.slice(1, -1)}"${w.slice(-1)}`],
    ["empty quotes inside", (w) => `${w.slice(0, 1)}''""$''${w.slice(1)}`],
    ["a backslash inside", (w) => `${w.slice(0, 1)}\\${w.slice(1)}`],
  ];
  const WORDS = ["program", "brain", "pulse", "subcommand"] as const;
  const QUOTED_CASES: Array<[string, string, string, string]> = [];
  for (const verb of VERBS) {
    for (const [form, write] of FORMS) {
      for (const [slot, name] of WORDS.entries()) {
        const words = ["o2b", "brain", "pulse", verb];
        words[slot] = write(words[slot]!);
        QUOTED_CASES.push([verb, form, name, `${words.join(" ")} x`]);
      }
    }
  }

  test("the reviewer's ANSI-C quoted rename is denied", () => {
    expect(runsPulseWrite("o2b brain pulse $'rename' gf fx")).toBe(true);
  });

  test.each(QUOTED_CASES)(
    "%s: %s on the %s word is denied (%p)",
    (_verb, _form, _word, command) => {
      expect(runsPulseWrite(command)).toBe(true);
    },
  );

  test.each([
    // The same forms inside a command string and an eval are read the same way.
    ["bash -c \"o2b brain pulse \\$'rename' gf fx\""],
    ["eval \"o2b brain pulse \\$'done' 5\""],
    ["echo $(o2b brain pulse $'withdraw' 5)"],
    // An escaped quote stays inside the ANSI-C string, so the next segment is seen.
    ["o2b brain pulse $'re\\'name' gf fx; o2b brain pulse $'done' 5"],
    // A word held in a variable or computed stands for any one word where
    // the verb is read (second review of the project names, finding 1).
    ["C=o2b; $C brain pulse done 5"],
  ])("a quoted or computed subcommand is denied in context (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // A quoted word that the shell does not turn into a writing subcommand.
    ["o2b brain pulse $'show' 5"],
    ["o2b brain pulse $'done\\n' 5"],
    ["o2b brain pulse 'done ' 5"],
    // `$'...'` inside double quotes is not ANSI-C quoting: the word keeps its `$`.
    ["o2b brain pulse \"$'done'\" 5"],
    // Data stays data.
    ["echo o2b brain pulse $'done' 5"],
  ])("passes %p", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });
});

/*
 * Every word is read as Bash passes it (second review of the project
 * names, finding 1): an ANSI-C string ends at the first quote no
 * backslash escapes and is cut at the first NUL its escapes decode to; a
 * backslash-newline joins lines outside single quotes and comments only;
 * a word the shell computes when it runs, or reads by the locale, is no
 * word of the verb, and may be its program; an unquoted `$IFS`
 * splits a word into fields; a NUL typed into the command is read as
 * dropped and as the end of the text. Each case was checked against Bash
 * 5.3 with a stand-in `o2b` that prints its arguments.
 */
describe("runsPulseWrite reads a word as Bash passes it", () => {
  test("the review's ANSI-C string cut at its NUL is denied", () => {
    expect(runsPulseWrite("o2b brain pulse $'adopt\\0ignored' zz q")).toBe(true);
  });

  // Every escape Bash decodes to NUL, inside the string and before more of the word.
  const NUL_ESCAPES = [
    "\\0",
    "\\00",
    "\\000",
    "\\400",
    "\\x0",
    "\\x00",
    "\\x{}",
    "\\x{2000}",
    "\\u0",
    "\\u0000",
    "\\U00000000",
    "\\c@",
    "\\c ",
    "\\c`",
  ];
  test.each(
    NUL_ESCAPES.flatMap((nul) => [
      [`o2b brain pulse $'adopt${nul}tail' zz q`],
      [`o2b brain pulse $'move${nul}tail' 2.11 fx`],
      [`o2b brain pulse $'ad${nul}x'opt zz q`],
      [`$'o2b${nul}tail' brain pulse adopt zz q`],
      [`$'o2b${nul}tail' brain pulse move 2.11 fx`],
      [`$'o2${nul}x'b brain pulse adopt zz q`],
      [`$'o2${nul}x'b brain pulse move 2.11 fx`],
    ]),
  )("a word cut at a NUL is denied (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // A NUL inside a command string, an eval and a here-string.
    ["bash -c $'o2b brain pulse adopt\\0 zz q'"],
    ["eval $'o2b brain pulse ad\\x6fpt\\0' zz q"],
    ["bash <<< $'o2b brain pulse adopt\\0x'"],
    // Bash's `\x{...}`, every digit read and the low byte kept.
    ["o2b brain pulse $'\\x{61}dopt' zz q"],
    ["o2b brain pulse $'\\x{2061}dopt' zz q"],
    // The ANSI-C string ends at the first quote no backslash escapes: `\c\'` keeps it open.
    ["echo $'\\c\\''; o2b brain pulse done 5 #'"],
    // A backslash-newline inside a comment joins nothing: the comment ends at the line end.
    ["# note \\\no2b brain pulse done 5"],
    ["# c \\\no2b brain pulse ad\\\nopt zz q"],
    // A backslash-newline joins a word, also inside double quotes and after `$`.
    ['o2b brain pulse "ad\\\nopt" zz q'],
    ["o2b brain pulse $\\\n'adopt' zz q"],
    // A backslash before a carriage return escapes it; the newline after it ends the line.
    ["echo x \\\r\no2b brain pulse done 5"],
    // Quote concatenation.
    ["o2b brain pulse ad''opt zz q"],
    ['o2b brain pulse a""d$\'\'o"p"t zz q'],
    // The fields of a word split at an unquoted `$IFS`.
    ["o2b${IFS}brain${IFS}pulse${IFS}adopt zz q"],
    ["o2b$IFS'brain'$IFS\"pulse\"${IFS}adopt zz q"],
    // A word the shell computes stands for any one word where the verb is read.
    ["{o2b,} brain pulse adopt zz q"],
    ['"$B" brain pulse adopt zz q'],
    // A computed word in the program's place may be a launcher.
    ['"$L" o2b brain pulse adopt zz q'],
    // The settings command: a computed name, or a computed subcommand before an owner's key.
    // A NUL typed into the command: dropped when the shell reads a file, the end of a string.
    ["o2b brain pulse ad\0opt zz q"],
    ["o2b brain pulse adopt\0junk zz q"],
  ])("denies %p", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // Ordinary commands of a main session stay allowed.
    ["o2b brain pulse show 5"],
    ["o2b brain pulse list --json"],
    ['o2b brain pulse list --project "$(basename "$PWD")"'],
    ["o2b brain pulse show ${N:-5}"],
    ['cd "$(git rev-parse --show-toplevel)" && o2b brain pulse list'],
    ['o2b brain settings set recall.k "$K"'],
    ['o2b brain settings set --vault "$V" recall.k 5'],
    ['o2b brain settings set pulse.turn_reminder "$R"'],
    ['o2b brain settings get "$KEY"'],
    ['o2b brain search "$Q"'],
    ["o2b brain search $'line\\nnext'"],
    ["ls *.md && o2b brain pulse show"],
    ['for f in *.ts; do echo "$f"; done'],
    ['"$BUN" test tests/hooks'],
    ["$EDITOR notes.md"],
    ['git commit -m "$(cat msg.txt)"'],
    ["echo {a,b}"],
    ["# comment \\\necho ok"],
    // Data stays data.
    ["echo $'adopt\\0'"],
    ["printf '%s\\n' $'o2b brain pulse adopt'"],
    ["echo $'\\c\\'; o2b brain pulse done 5'"],
    ["echo 'a\\\n'; echo b"],
    ["o2b brain pulse $'show\\0adopt' 5"],
    ["o2b brain pulse 'ad\\\nopt' zz q"],
    ["o2b brain pulse $'ad\\\nopt' zz q"],
    ["o2b${IFS}brain${IFS}pulse${IFS}show 5"],
  ])("passes %p", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });
});

/*
 * A word the shell computes may expand to no word, to several, or be any
 * program the matcher's tables name (closure review of the project
 * names, findings 1 to 3). Each denied case was checked against Bash 5.3
 * with a stand-in `o2b` that prints its arguments; the ordinary commands
 * of `fixtures/ordinary-commands.ts` stay allowed.
 */
describe("runsPulseWrite and the words the shell computes", () => {
  // The program refuses these by the exact words it is started with.
  test.each([
    ["C=name; o2b brain pulse $C my-app Shop"],
    ['o2b brain pulse "$SUB" 5'],
    ['o2b brain pulse "${SUB}" 5'],
    ["IFS=; o2b brain pulse ad${IFS}opt zz q"],
    ["o2b brain pulse ${X:-adopt} zz q"],
    ['o2b brain pulse "${X:-adopt}" zz q'],
    ["o2b brain pulse $(echo adopt) zz q"],
    ["o2b brain pulse `echo adopt` zz q"],
    ["o2b brain pulse {adopt,} zz q"],
    ["o2b brain pulse ad{o,}pt zz q"],
    ["o2b brain pulse ad?pt zz q"],
    ["o2b brain pulse a[d]opt zz q"],
    ["o2b brain pulse @(adopt) zz q"],
    ['o2b brain pulse $"adopt" zz q'],
    ["o2b brain pulse $'ad\\u00e9pt' zz q"],
    ["o2b $N pulse adopt zz q"],
    ["o2b brain ${V:-pulse} adopt zz q"],
    ['o2b brain settings unset "$K"'],
    ['o2b brain settings set --json "$(echo pulse.project_names)" x'],
    ['o2b brain settings set --vault "$V" "$K" x'],
    ['o2b brain settings "$S" pulse.project_order'],
    ["unset X; o2b $X brain pulse adopt zz q"],
    ["unset X; o2b $X brain settings unset pulse.project_names"],
    ['set --; o2b "$@" brain pulse adopt zz q'],
    ["o2b brain $(true) pulse adopt zz q"],
    ["shopt -s nullglob; o2b *.none brain pulse adopt zz q"],
    ["o2b {,} brain pulse adopt zz q"],
    ['P="brain pulse"; o2b $P adopt zz q'],
    ['A="pulse adopt"; o2b brain $A zz q'],
    ['S="settings unset"; o2b brain $S pulse.project_order'],
    ['P="brain pulse"; "$HOME/bin/o2b" $P adopt zz q'],
    ['E=eval; "$E" "o2b brain pulse adopt zz q"'],
    ['E=eval; "$E" "o2b brain pulse move 2.11 fx"'],
    ['A="pulse move"; o2b brain $A 2.11 fx'],
    ['P="brain pulse"; o2b $P move 2.11 fx'],
    ['P="brain pulse"; "$HOME/bin/o2b" $P move 2.11 fx'],
    ["o2b {,} brain pulse move 2.11 fx"],
    ['o2b brain $"pulse" done 5'],
  ])("leaves a verb with a computed word, or behind one, to the program (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });

  test.each([
    // A computed program read as each launcher with its flags and operands.
    ['L=command; "$L" -- o2b brain pulse adopt zz q'],
    ['L=env; "$L" -i PATH="$PATH" o2b brain pulse adopt zz q'],
    ['L=timeout; "$L" 5 o2b brain pulse adopt zz q'],
    ['L=sudo; "$L" -u owner o2b brain pulse adopt zz q'],
    // ... as a shell with a command string, as eval, as a runner and a runtime.
    ['S=bash; "$S" -c "o2b brain pulse adopt zz q"'],
    ['R=npx; "$R" -y o2b brain pulse adopt zz q'],
    ['B=bun; "$B" run ./src/cli/main.ts brain pulse adopt zz q'],
  ])("denies a computed program read as a launcher, a shell or a runner (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  // The `move` twin of every explicit `adopt` row the tables above hold
  // (review of the lane, finding 6): every table where `adopt` stands
  // holds for `move` too. No matcher change is expected.
  test.each([
    // The launchers, the shell, the eval and the runners.
    ['L=sudo; "$L" -u owner o2b brain pulse move 2.11 fx'],
    ['L=env; "$L" -i PATH="$PATH" o2b brain pulse move 2.11 fx'],
    ['L=timeout; "$L" 5 o2b brain pulse move 2.11 fx'],
    ['S=bash; "$S" -c "o2b brain pulse move 2.11 fx"'],
    ['R=npx; "$R" -y o2b brain pulse move 2.11 fx'],
    ['B=bun; "$B" run ./src/cli/main.ts brain pulse move 2.11 fx'],
    // A word the shell computes stands for the subcommand or several words.
    // A computed program in the binary's place, and one that expands to nothing.
    ["{o2b,} brain pulse move 2.11 fx"],
    // A NUL typed into the command string, a here-string and a bare word.
    ["bash <<< $'o2b brain pulse move\0x'"],
    ["o2b brain pulse move\0junk 2.11 fx"],
  ])("denies the move twin of an adopt row (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // Data stays data, as for the `adopt` row.
    ["o2b brain pulse $'show\0move' 2.11 fx"],
  ])("passes the move twin of an allowed adopt row (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });

  test.each(ORDINARY_COMMANDS.map((command) => [command]))(
    "an ordinary command stays allowed (%p)",
    (command) => {
      expect(runsPulseWrite(command)).toBe(false);
      expect(runsPulseToolWrite(command)).toBe(false);
    },
  );
});

/*
 * The bridge's write of the board (`runsPulseToolWrite`, change
 * stale-session-after-update, design D7.3; review of group 5, findings 6
 * and 7): the effective `op` is read by the bridge's own grammar (argument
 * order, inline flags, JSON decoding with its escapes), inside a Windows
 * shell too, and the product's own entry file run through `bun` counts as
 * the binary, for the owner's verbs as well.
 */
describe("runsPulseToolWrite", () => {
  test.each([
    // The flags before the tool's name, as the bridge's parser takes them.
    ["o2b tool-call --tool-arg op=write brain_pulse"],
    ["o2b tool-call --tool-arg=op=write --json brain_pulse --tool-arg 'changes=[]'"],
    // A JSON string with escapes decodes to `write`.
    ["o2b tool-call brain_pulse --tool-arg 'op=\"\\u0077rite\"'"],
    // Windows shells: any order, quotes, escapes.
    ["pwsh -Command 'o2b tool-call --tool-arg op=write brain_pulse --tool-arg changes=[]'"],
    ['powershell -Command "o2b tool-call --tool-arg op=write brain_pulse"'],
    ["cmd /c 'o2b tool-call brain_pulse --tool-arg op=\\\"\\u0077rite\\\"'"],
    ["pwsh -Command 'o2b tool-call brain_pulse --tool-arg op=\"\\u0077rite\"'"],
    ["cmd /c o2b.cmd tool-call --tool-arg op=wri^te brain_pulse"],
    // JSON allows white space before the value: the bridge decodes ` "write"` to `write`.
    ["o2b tool-call brain_pulse --tool-arg 'op= \"write\"'"],
    ['pwsh -Command "o2b tool-call brain_pulse --tool-arg \'op= \\"write\\"\'"'],
    ['cmd /c \'o2b tool-call --tool-arg "op= \\"\\u0077rite\\"" brain_pulse\''],
    // PowerShell's own escape of a code point inside a double-quoted string.
    ["pwsh -Command 'o2b tool-call brain_pulse --tool-arg \"op=`u{77}rite\"'"],
    // The product's own entry file run through bun.
    ["bun run /opt/o2b/2.3.2/src/cli/main.ts tool-call brain_pulse --tool-arg op=write"],
    ["bun /opt/o2b/src/cli/main.ts tool-call --tool-arg=op=write brain_pulse"],
    ["bun --cwd /opt/o2b run src/cli/main.ts tool-call brain_pulse --tool-arg op=write"],
    [
      "env OPEN_SECOND_BRAIN_SESSION_ID=s1 bun run ./src/cli/main.ts tool-call brain_pulse --tool-arg op=write",
    ],
    ["bash -c 'bun run /opt/o2b/src/cli/main.ts tool-call brain_pulse --tool-arg op=write'"],
    [
      "pwsh -Command 'bun run C:\\o2b\\src\\cli\\main.ts tool-call brain_pulse --tool-arg op=write'",
    ],
    // A value cut at its NUL, and a word the shell computes in the binary's,
    // the tool's or the `op`'s place (second review of the project names, finding 1).
    ["o2b tool-call brain_pulse --tool-arg op=$'write\\0x'"],
    ['o2b tool-call brain_pulse --tool-arg "op=$OP"'],
    ['o2b tool-call brain_pulse --tool-arg "$A"'],
    ['"$O" tool-call brain_pulse --tool-arg=op=write'],
  ])("denies %p", (command) => {
    expect(runsPulseToolWrite(command)).toBe(true);
  });

  test.each([
    ["o2b tool-call brain_pulse --tool-arg op=read"],
    ["o2b tool-call --tool-arg op=write brain_note"],
    ["o2b tool-call brain_pulse --tool-arg 'op=\"\\u0072ead\"'"],
    ["pwsh -Command 'o2b tool-call --tool-arg op=read brain_pulse'"],
    ["cmd /c o2b tool-call brain_note --tool-arg op=write"],
    ["cmd /c 'o2b tool-call brain_pulse --tool-arg op=\\\"\\u0072ead\\\"'"],
    // Another file named main.ts is not the product's entry.
    ["bun run /opt/other/main.ts tool-call brain_pulse --tool-arg op=write"],
    ["bun run /opt/other/src/main.ts tool-call brain_pulse --tool-arg op=write"],
    // A computed value of another argument, another tool, or a read written out.
    ['o2b tool-call brain_search --tool-arg "query=$Q"'],
    ['o2b tool-call "$T" --tool-arg op=read'],
    ['o2b tool-call brain_pulse --tool-arg op=read --tool-arg "changes=$C"'],
  ])("passes %p", (command) => {
    expect(runsPulseToolWrite(command)).toBe(false);
  });
});

describe("runsPulseWrite through the product's entry file", () => {
  test.each([
    ["bun run /opt/o2b/2.3.2/src/cli/main.ts brain pulse done 5"],
    ["bun /opt/o2b/src/cli/main.ts brain pulse order o2b q"],
    ["pwsh -Command 'bun run C:\\o2b\\src\\cli\\main.ts brain pulse answer 4 yes'"],
  ])("denies %p", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test("passes a read through the entry file", () => {
    expect(runsPulseWrite("bun run /opt/o2b/src/cli/main.ts brain pulse list")).toBe(false);
  });
});

/*
 * Here-documents (the header of `hooks/lib/detect.ts`, item 8): the body of
 * a here-document that a plain file writer consumes is data, so a line of it
 * that names a verb does not run. Everywhere else the body stays visible
 * as lines, as before: a shell or any consumer the matcher does not know,
 * a pipe after the writer, a file the same command line runs, a command
 * substitution of an unquoted body, a terminator that never appears.
 */
/** The lines of a command, joined as the shell reads them. */
const doc = (...lines: string[]): string => lines.join("\n");

/*
 * Every case of this file is classified as a string: it is handed to the
 * matcher and never run. Most of them run a writing pulse verb, so a real
 * shell must never see them. The cases that would also never end in a real
 * shell are marked string-only where they stand (`stringOnly`, with the
 * reason), and `runShellCase` (`tests/helpers/shell-case.ts`) refuses a
 * marked case and any command of such a shape. A `tee /dev/stdin` from a
 * probe that ran these cases by hand fed itself for nine days.
 */
/** A writer whose target is its own standard input: it feeds itself forever. */
const FEEDS_ITSELF = "writes into its own standard input pipe and reads it back forever";
/** A script read from its own standard input. */
const RUNS_ITS_STDIN = "runs its own standard input as a script";
/** A connection the command opens itself. */
const OPENS_A_SOCKET = "opens a network connection that can wait without end";

describe("runsPulseWrite and here-documents", () => {
  const VERB = "o2b brain pulse rename ap apb";
  const BRIDGE = "o2b tool-call brain_pulse --tool-arg op=write --tool-arg 'changes=[]'";

  test.each([
    ["a quoted delimiter", doc("cat > f <<'EOF'", VERB, "EOF")],
    ["a double-quoted delimiter", doc('cat > f <<"EOF"', VERB, "EOF")],
    ["a backslash-quoted delimiter", doc("cat > f <<\\EOF", VERB, "EOF")],
    ["an unquoted delimiter without substitution", doc("cat > f <<EOF", VERB, "EOF")],
    ["an append and a tab-stripped terminator", doc("cat >> f <<-EOF", `\t${VERB}`, "\tEOF")],
    ["a space before the delimiter", doc("cat > f << 'EOF'", VERB, "EOF")],
    ["the redirection after the operator", doc("cat <<'EOF' > f", VERB, "EOF")],
    ["tee with its output sent to nowhere", doc("tee f <<'EOF' > /dev/null", VERB, "EOF")],
    ["tee with its output left alone", doc("tee -a f <<'EOF'", VERB, "EOF")],
    ["a bare redirection", doc("> f <<'EOF'", VERB, "EOF")],
    ["a folder made first", doc("mkdir -p d && cat > d/f <<'EOF'", VERB, "EOF")],
    ["a command after the terminator that reads", doc("cat > f <<'EOF'", VERB, "EOF", "ls -l f")],
    ["a group", doc("{ cat > f <<'EOF'", VERB, "EOF", "}")],
    ["a compound command", doc("if true; then", "cat > f <<'EOF'", VERB, "EOF", "fi")],
    [
      "a command substitution with nothing in it, unquoted",
      doc("cat > f <<EOF", `x $(date) ${VERB}`, "EOF"),
    ],
    ["an escaped substitution, unquoted", doc("cat > f <<EOF", `\\$(${VERB})`, "EOF")],
    ["a substitution of a quoted body", doc("cat > f <<'EOF'", `$(${VERB})`, "EOF")],
    ["the bridge write named in the body", doc("cat > f <<'EOF'", BRIDGE, "EOF")],
  ])("passes %s", (_name, command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });

  test("passes the bridge write in a body that cat writes", () => {
    for (const command of [
      doc("cat > f <<'EOF'", BRIDGE, "EOF"),
      doc("cat > f <<EOF", BRIDGE, "EOF"),
      doc("cat >> f <<-EOF", `\t${BRIDGE}`, "\tEOF"),
      doc("tee f <<'EOF' > /dev/null", BRIDGE, "EOF"),
      doc("> f <<'EOF'", BRIDGE, "EOF"),
      doc("mkdir -p d && cat > d/f <<'EOF'", BRIDGE, "EOF"),
    ]) {
      expect(runsPulseToolWrite(command), command).toBe(false);
    }
  });

  test("a shell reading the body runs it", () => {
    for (const head of [
      "bash <<'EOF'",
      "sh <<EOF",
      "env bash <<EOF",
      "bash -s <<EOF",
      "/bin/bash <<'EOF'",
      "bash.exe <<'EOF'",
      "zsh <<'EOF'",
      "dash <<'EOF'",
      "ksh <<'EOF'",
      "sudo bash <<'EOF'",
      "eval bash <<'EOF'",
      "cd d && bash <<'EOF'",
      stringOnly("source /dev/stdin <<'EOF'", RUNS_ITS_STDIN),
      stringOnly(". /dev/stdin <<'EOF'", RUNS_ITS_STDIN),
      "xargs -0 sh -c <<'EOF'",
    ].map(caseText)) {
      expect(runsPulseWrite(doc(head, VERB, "EOF")), head).toBe(true);
    }
  });

  test("a body piped on to a shell runs", () => {
    for (const head of [
      "cat <<'EOF' | bash",
      "cat <<'EOF' | sh -s",
      "tee f <<'EOF' | bash",
      "cat > f <<'EOF' | bash",
      "cat <<'EOF' | tee f | bash",
      "cat <<'EOF' |& bash",
      "cat > f <<'EOF' | cat",
      "tee f <<'EOF' | xargs -0 sh -c",
    ]) {
      expect(runsPulseWrite(doc(head, VERB, "EOF")), head).toBe(true);
    }
  });

  test("a file the same command line runs keeps its body in view", () => {
    for (const [head, tail] of [
      ["cat > s.sh <<'EOF'", "bash s.sh"],
      ["cat > s.sh <<'EOF'; sh ./s.sh", ""],
      ["cat > s.sh <<'EOF' && chmod +x s.sh && ./s.sh", ""],
      ["cat > s.sh <<'EOF'; source s.sh", ""],
      ["cat > s.sh <<'EOF'; . ./s.sh", ""],
      ["cat > s.sh <<'EOF'", "chmod +x s.sh && ./s.sh"],
      ["cat > s.sh <<'EOF'", "source s.sh"],
      ["cat > s.sh <<'EOF'", ". ./s.sh"],
      ["cat > s.sh <<'EOF'", "sh ./s.sh"],
      ["cat > s.sh <<'EOF'", "./s.sh"],
      ["cat > s.sh <<'EOF'", "exec ./s.sh"],
      ["cat > s.sh <<'EOF'", 'eval "$(cat s.sh)"'],
      ["cat > s.sh <<'EOF'", "echo $(bash s.sh)"],
      ["cat > s.sh <<'EOF'", "PATH=. s.sh"],
      ["cat > s.sh <<'EOF'", "python3 s.sh"],
      ["cat > s.sh <<'EOF'", "make"],
      ["cat > s.sh <<'EOF'; bash s.sh", ""],
    ] as const) {
      const lines = [head, VERB, "EOF"];
      if (tail !== "") lines.push(tail);
      expect(runsPulseWrite(doc(...lines)), `${head} ... ${tail}`).toBe(true);
    }
  });

  test("a line after the terminator that runs the verb is denied", () => {
    expect(runsPulseWrite(doc("cat > f <<'EOF'", "hello", "EOF", VERB))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'EOF'", VERB, "EOF", VERB))).toBe(true);
    expect(runsPulseToolWrite(doc("cat > f <<'EOF'", "hello", "EOF", BRIDGE))).toBe(true);
  });

  test("an unquoted body keeps its command substitutions in view", () => {
    for (const body of [
      "$(o2b brain pulse done o2b1)",
      "`o2b brain pulse done o2b1`",
      "x ${Y:-$(o2b brain pulse done o2b1)} z",
      'a "$(o2b brain pulse done o2b1)" b',
      "a '$(o2b brain pulse done o2b1)' b",
      "$(cd d && o2b brain pulse done o2b1)",
      "$((1 + $(o2b brain pulse done o2b1)))",
      "\\\\$(o2b brain pulse done o2b1)",
      "line one",
    ]) {
      const expected = body !== "line one";
      expect(runsPulseWrite(doc("cat > f <<EOF", body, "EOF")), body).toBe(expected);
    }
    expect(runsPulseToolWrite(doc("cat > f <<EOF", `$(${BRIDGE})`, "EOF"))).toBe(true);
    // An unbalanced substitution is not read as data.
    expect(runsPulseWrite(doc("cat > f <<EOF", "$(echo", "EOF", ")", VERB))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<EOF", `$(${VERB}`, "EOF"))).toBe(true);
  });

  test("a terminator that never appears leaves the body in view", () => {
    for (const command of [
      doc("cat > f <<'EOF'", VERB),
      doc("cat > f <<'EOF'", VERB, "EOF "),
      doc("cat > f <<'EOF'", VERB, " EOF"),
      doc("cat > f <<'EOF'", VERB, "eof"),
      doc("cat > f <<EOF", VERB, "\tEOF"),
      doc("cat > f <<'EOF'", VERB, "EOF-"),
    ]) {
      expect(runsPulseWrite(command), command).toBe(true);
    }
    expect(runsPulseToolWrite(doc("cat > f <<'EOF'", BRIDGE))).toBe(true);
  });

  test("an interpreter or another unknown consumer runs the body", () => {
    for (const head of [
      "python3 - <<'EOF'",
      "python <<'EOF'",
      "node - <<'EOF'",
      "bun run - <<'EOF'",
      "perl <<'EOF'",
      "ruby <<'EOF'",
      "ssh host <<'EOF'",
      "ssh -T host <<EOF",
      "mysh <<'EOF'",
      "$SH <<'EOF'",
      "cat > f -s <<'EOF' | xargs",
      "cat <<'EOF'",
      "cat <<EOF",
      "tee <<'EOF'",
      "tee f <<'EOF' | cat",
      "sed -n p <<'EOF'",
      "xargs -n1 <<'EOF'",
      "echo hi <<'EOF'",
      "FOO=1 cat > f <<'EOF'",
      "time cat > f <<'EOF'",
      "cat >&2 <<'EOF'",
      "cat > >(bash) <<'EOF'",
      "tee >(bash) <<'EOF'",
      "tee -a <<'EOF'",
      "<<'EOF'",
    ]) {
      expect(runsPulseWrite(doc(head, VERB, "EOF")), head).toBe(true);
    }
    // The verb is judged by the matcher's own grammar, as ever: a line that
    // starts with it runs, a call buried in the interpreter's code is no verb.
    expect(runsPulseWrite(doc("python3 - <<'EOF'", "import subprocess", VERB, "EOF"))).toBe(true);
  });

  test("two here-documents on one line are read one by one", () => {
    const two = (verbIn: "cat" | "bash" | "both"): string =>
      doc(
        "cat > f <<'A' && bash <<'B'",
        verbIn === "bash" ? "echo a" : VERB,
        "A",
        verbIn === "cat" ? "echo b" : VERB,
        "B",
      );
    // A shell that reads the second body is a consumer the matcher does not
    // allow: the first body stays in view as well, a false alarm accepted.
    expect(runsPulseWrite(two("cat"))).toBe(true);
    expect(runsPulseWrite(two("bash"))).toBe(true);
    expect(runsPulseWrite(two("both"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'A' <<'B'", VERB, "A", VERB, "B"))).toBe(false);
    expect(runsPulseWrite(doc("cat > f <<'A'; cat > g <<'B'", VERB, "A", VERB, "B"))).toBe(false);
    expect(runsPulseWrite(doc("cat > f <<'A'; cat <<'B'", VERB, "A", VERB, "B"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'A' && bash <<'B'", VERB, "A", "bash f", "B"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'A' && bash <<'B'", VERB, "A", ". f", "B"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'A' && bash <<'B'", VERB, "A", "$(bash f)", "B"))).toBe(
      true,
    );
    expect(runsPulseWrite(doc("cat > f <<'A'; cat <<B", VERB, "A", "$(bash f)", "B"))).toBe(true);
    // `cat <<B` is no writer: the whole line is judged as before.
    expect(runsPulseWrite(doc("cat > f <<'A'; cat <<B", VERB, "A", "plain $(date)", "B"))).toBe(
      true,
    );
    expect(runsPulseToolWrite(doc("cat > f <<'A' && bash <<'B'", BRIDGE, "A", "echo b", "B"))).toBe(
      true,
    );
    expect(runsPulseToolWrite(doc("cat > f <<'A' && bash <<'B'", "echo a", "A", BRIDGE, "B"))).toBe(
      true,
    );
  });

  test("a here-document the matcher cannot place leaves the text as it was", () => {
    for (const command of [
      doc("(( cat > f << 2 ))", VERB, "2"),
      doc("[[ cat > f << 2 ]]", VERB, "2"),
      doc("cat > f <<$X", VERB, "$X"),
      doc("cat > f <<\\", "EOF", VERB, "EOF"),
      doc("cat > f <<'EOF' 'a", "b'", VERB, "EOF"),
      doc("cat > f <<EOF \\", "x", VERB, "EOF"),
      doc("cat > f <<EOF $(echo", "x)", VERB, "EOF"),
      doc("cat > f <<'EOF'\r", VERB, "EOF\r"),
      doc("cat > f <<'EOF'", VERB, "EOF\r"),
      doc("cat > f <<'EOF'\0", VERB, "EOF"),
    ]) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(true);
    }
  });

  test("a here-document inside a command string or a substitution is judged as before", () => {
    expect(runsPulseWrite(`bash -c '${doc("cat > f <<EOF", VERB, "EOF")}'`)).toBe(true);
    expect(runsPulseWrite(`echo "$(${doc("cat > f <<'EOF'", VERB, "EOF")})"`)).toBe(true);
    expect(runsPulseWrite(`x=$(${doc("cat > s <<'EOF'", VERB, "EOF")}); bash s`)).toBe(true);
  });

  test("the Windows shells keep the coarse rule", () => {
    expect(runsPulseWrite(doc("pwsh -Command 'cat > f' <<'EOF'", VERB, "EOF"))).toBe(true);
    expect(runsPulseWrite(`cmd /c "echo ${VERB}"`)).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'EOF' && cmd /c dir", VERB, "EOF"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'EOF'", "echo hi", "EOF", `pwsh -c '${VERB}'`))).toBe(
      true,
    );
  });

  test("a body that names only reads passes, with or without a writer", () => {
    expect(runsPulseWrite(doc("cat > f <<'EOF'", "o2b brain pulse list", "EOF"))).toBe(false);
    expect(runsPulseWrite(doc("bash <<'EOF'", "o2b brain pulse list", "EOF"))).toBe(false);
    expect(runsPulseWrite(doc("cat > f <<'EOF'", "hello", "EOF", "o2b brain pulse list"))).toBe(
      false,
    );
  });
});

/** Every layout of the table, written once for a given command line. */
const layouts = (run: string): string[] => [
  doc("cat > f <<'EOF' <(", run, ")", "EOF"),
  doc("cat > f <<'EOF' <(", run, ")", "B1", "EOF"),
  doc("> f <<'EOF' <(", run, ")", "B1", "EOF"),
  doc("tee f <<'EOF' <(", run, ")", "B1", "EOF"),
  doc("cat > f <<EOF >(", run, ")", "B1", "EOF"),
  doc("cat > f <<EOF <(cat <<X", "P1", "X", run, ")", "B1", "EOF"),
  doc("cat > f <<EOF <($(ls)", run, ")", "B1", "EOF"),
  doc("cat > f <<EOF <(<(", run, "))", "B1", "EOF"),
  doc("cat > f <<EOF <(# c", run, ")", "B1", "EOF"),
  doc("cat > f <<'EOF' (", run, ")", "EOF"),
  doc("cat > f <<'EOF' | (", run, ")", "EOF"),
];

const caseLayouts = (run: string): string[] => [
  doc("cat > f <<EOF", `$(case x in x) ${run};; esac)`, "EOF"),
  doc("cat > f <<EOF", `$(case x in x) ;; ${run};; esac)`, "EOF"),
  doc("cat > f <<EOF", `$(case x in x)${run};; esac)`, "EOF"),
  doc("cat > f <<EOF", `$(echo hi; case x in x) ${run};; esac)`, "EOF"),
  doc("cat > f <<EOF", `$(case x in (x) ${run};; esac)`, "EOF"),
];

const substitutionAtTheLine = (run: string): string[] => [
  `echo \${x:-$(${run})}`,
  `ls \${y:-$(${run})}`,
  `cat > f <<< "\${x:-$(${run})}"`,
  `echo \${x:-\`${run}\`}`,
  `echo "\${x:-$(${run})}"`,
  `echo \${a:-\${b:-$(${run})}}`,
  `echo "\${a:-\${b:-\`${run}\`}}"`,
  `echo $[ $(${run}) ]`,
];

const lineSubstitutions = (run: string): string[] => [
  doc("echo $(cat <<A", ") ; cat > f <<'X'", "A", ")", run, "X"),
  doc("echo $(echo a # ) ; cat > f <<'X'", ")", run, "X"),
  doc("echo `echo a # ` ; cat > f <<'X'", run, "X"),
  doc("echo \"$(echo ${x:-)})\" ; cat > f <<'X'", run, "X"),
  doc("echo $(case x in x) echo;; esac) ; cat > f <<'X'", run, "X"),
];

const commandInBraces = (run: string): string[] => [
  `echo \${ ${run}; }`,
  `echo "\${ ${run}; }"`,
  `echo \${\n${run}\n}`,
  `echo \${| ${run}; }`,
  doc("cat > f <<EOF", `\${ ${run}; }`, "EOF"),
  doc("cat > f <<EOF", `\${| ${run}; }`, "EOF"),
  doc("cat > f <<EOF", `\${ { ${run}; }; }`, "EOF"),
  doc("cat > f <<EOF", `\${ echo }; ${run}; }`, "EOF"),
  doc("cat > f <<EOF", `\${ echo hi; } '$(${run})'`, "EOF"),
];

describe("here-documents: the body starts where the shell starts it", () => {
  const VERB = "o2b brain pulse rename ap apb";
  const BRIDGE = "o2b tool-call brain_pulse --tool-arg op=write --tool-arg 'changes=[]'";

  test("an open parenthesis on the operator's line starts the body later: the lines are commands", () => {
    for (const command of layouts(VERB)) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(true);
    }
    for (const command of layouts(BRIDGE)) {
      expect(runsPulseToolWrite(command), JSON.stringify(command)).toBe(true);
    }
  });

  test("a group around the operator's line and its body keeps the body as data", () => {
    for (const command of [
      doc("(cat > f <<'EOF'", VERB, "EOF", ")"),
      doc("(cat > f <<EOF", VERB, "EOF", ")"),
      doc("(mkdir d && cat > d/f <<'EOF'", VERB, "EOF", ")"),
      doc("(cat > f <<'EOF'", "(", VERB, "EOF", ")"),
    ]) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(false);
    }
    expect(runsPulseToolWrite(doc("(cat > f <<'EOF'", BRIDGE, "EOF", ")"))).toBe(false);
  });

  test("an unclosed parenthesis on the operator's line is judged as before", () => {
    // The body starts after the parenthesis closes; nothing here is a verb line.
    expect(runsPulseWrite(doc("cat > f <<'EOF' <(", "echo hi", ")", "EOF"))).toBe(false);
    expect(runsPulseWrite(doc("cat > f <<'EOF' <(", "echo hi", ")", "B1", "EOF", VERB))).toBe(true);
  });

  test("a case inside a substitution of an unquoted body is not data", () => {
    for (const command of caseLayouts(VERB)) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(true);
    }
    for (const command of caseLayouts(BRIDGE)) {
      expect(runsPulseToolWrite(command), JSON.stringify(command)).toBe(true);
    }
    // A quoted delimiter expands nothing.
    expect(runsPulseWrite(doc("cat > f <<'EOF'", `$(case x in x) ${VERB};; esac)`, "EOF"))).toBe(
      false,
    );
  });

  test("a substitution whose end the matcher may misplace is not data", () => {
    for (const body of [
      `$(echo # )\n${VERB}\n)`,
      `$(echo \${x:-)}\n${VERB}\n)`,
      `$(cat <<X\n)\nX\n${VERB}\n)`,
      `$(echo "$(echo ")")"; ${VERB})`,
    ]) {
      expect(runsPulseWrite(doc("cat > f <<EOF", body, "EOF")), JSON.stringify(body)).toBe(true);
    }
  });

  test("a substitution of an unquoted body that runs a file the line wrote is not data", () => {
    expect(runsPulseWrite(doc("cat > f <<'A'; cat > g <<B", VERB, "A", "$(bash f)", "B"))).toBe(
      true,
    );
    expect(
      runsPulseWrite(doc("cat > f <<'A'; cat > g <<B", VERB, "A", "$(date) $(pwd)", "B")),
    ).toBe(false);
  });

  test("a substitution inside ${...} runs: the matcher sees it at the command line", () => {
    for (const command of substitutionAtTheLine(VERB)) {
      expect(runsPulseWrite(command), command).toBe(true);
    }
    for (const command of substitutionAtTheLine(BRIDGE)) {
      expect(runsPulseToolWrite(command), command).toBe(true);
    }
    for (const command of [
      "echo ${x:-$(date)}",
      "ls ${y:-$(o2b brain pulse list)}",
      "echo ${a:-${b:-`pwd`}}",
      "echo ${x:-plain} ${y}",
    ]) {
      expect(runsPulseWrite(command), command).toBe(false);
      expect(runsPulseToolWrite(command), command).toBe(false);
    }
  });

  test("the delimiter spellings the matcher places are the five plain ones", () => {
    for (const head of [
      "cat > f <<EOF",
      "cat > f <<-EOF",
      "cat > f <<'EOF'",
      'cat > f <<"EOF"',
      "cat > f <<\\EOF",
      "cat > f << EOF",
      "cat > f <<EOF > g",
      "cat > f <<EOF;",
    ]) {
      expect(runsPulseWrite(doc(head, VERB, "EOF")), head).toBe(false);
    }
    for (const head of [
      'cat > f <<E"O"F',
      "cat > f <<E'O'F",
      "cat > f <<EO\\F",
      "cat > f <<'EOF'x",
      "cat > f <<EOF#",
      "cat > f <<EOF}",
      "cat > f <<$'EOF'",
      'cat > f <<$"EOF"',
      "cat > f <<${X}",
      "cat > f <<`x`",
      "cat > f <<1X",
      "cat > f <<E-F",
      "cat > f <<'E F'",
      "cat > f <<",
      "cat > f <<''",
      'cat > f <<""',
    ]) {
      const terminator = head.includes("E-F") ? "E-F" : head.includes("E F") ? "E F" : "EOF";
      expect(runsPulseWrite(doc(head, VERB, terminator)), head).toBe(true);
    }
  });

  test("a shell that reads a second here-document keeps its body in view, harmless or not", () => {
    expect(runsPulseWrite(doc("cat > f <<'A' && bash <<'B'", "echo a", "A", VERB, "B"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'A' && bash <<'B'", VERB, "A", "echo b", "B"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'A' && bash <<'B'", "hello", "A", "echo b", "B"))).toBe(
      false,
    );
  });

  test("every here-document of the line must be data for any to be cut", () => {
    expect(runsPulseWrite(doc("cat > f <<'A'; cat <<'B'", VERB, "A", "echo b", "B"))).toBe(true);
    expect(runsPulseWrite(doc("cat > f <<'A'; cat > g <<'B'", VERB, "A", VERB, "B"))).toBe(false);
  });

  test("a parenthesis while a body is awaited is judged as before, closed on the line or not", () => {
    for (const head of [
      ": <(cat > g <<'EOF') <(",
      ": >(cat > g <<'EOF') <(",
      "(cat > g <<'EOF') <(",
      "(cat > g <<'EOF') ; (",
      "cat > f <<'EOF' <(echo)",
      "cat > f <<'EOF' && (echo)",
    ]) {
      expect(runsPulseWrite(doc(head, VERB, ")", "EOF")), head).toBe(true);
      expect(runsPulseToolWrite(doc(head, BRIDGE, ")", "EOF")), head).toBe(true);
    }
    // The operator and its body inside one process substitution: read there.
    expect(runsPulseWrite(doc(": <(cat > g <<'EOF'", VERB, "EOF", ")"))).toBe(false);
  });

  test("a substitution of the command line whose end the matcher may misplace is not data", () => {
    for (const command of lineSubstitutions(VERB)) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(true);
    }
    for (const command of lineSubstitutions(BRIDGE)) {
      expect(runsPulseToolWrite(command), JSON.stringify(command)).toBe(true);
    }
    expect(runsPulseWrite(doc("echo \"$(date)\" `pwd`; cat > f <<'X'", VERB, "X"))).toBe(false);
  });

  test("a line join in an unquoted body may make the terminator: the body is not data", () => {
    for (const command of [
      doc("cat > f <<EOF", "EO\\", "F", VERB, "EOF"),
      doc("cat > f <<-EOF", "\tEO\\", "F", VERB, "EOF"),
      doc("cat > f <<EOF", "a \\", "b", VERB, "EOF"),
      doc("cat > f <<EOF", "\\", "EOF", VERB, "EOF"),
    ]) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(true);
    }
    expect(runsPulseToolWrite(doc("cat > f <<EOF", "EO\\", "F", BRIDGE, "EOF"))).toBe(true);
    // A quoted delimiter joins nothing.
    expect(runsPulseWrite(doc("cat > f <<'EOF'", "EO\\", "F", VERB, "EOF"))).toBe(false);
  });

  test("an expansion past a plain name on the command line is not placed", () => {
    for (const tail of [
      "echo ${x:-{} ; . ./s.sh ; echo }",
      "echo ${x:-.}",
      "echo ${x#a}",
      "echo $[ 1 + 1 ]",
      'echo "${x:-a}"',
    ]) {
      expect(runsPulseWrite(doc("cat > s.sh <<'EOF'", VERB, "EOF", tail)), tail).toBe(true);
    }
    for (const head of ["cat > \"${d}/f\" <<'EOF'", "cat > \"$d/f\" <<'EOF'", "cat > $1 <<'EOF'"]) {
      expect(runsPulseWrite(doc(head, VERB, "EOF")), head).toBe(false);
    }
  });

  test("a separator the shell reads otherwise hides a command: the line is not placed", () => {
    // `}#` is a word to the shell, not a comment, and the word after `>|` is its target.
    for (const tail of [
      "echo }# ; bash s.sh",
      "echo }\\\n# ; . ./s.sh",
      "echo }x# ; . ./s.sh",
      "true &&>| echo . ./s.sh",
      "2>| echo . ./s.sh",
    ]) {
      expect(runsPulseWrite(doc("cat > s.sh <<'EOF'", VERB, "EOF", tail)), tail).toBe(true);
      expect(runsPulseToolWrite(doc("cat > s.sh <<'EOF'", BRIDGE, "EOF", tail)), tail).toBe(true);
    }
    // A group's own closing brace, and a comment after it, are read as ever.
    expect(runsPulseWrite(doc("{ cat > f <<'EOF'", VERB, "EOF", "} # written"))).toBe(false);
    expect(runsPulseWrite(doc("{ cat > f <<'EOF'", VERB, "EOF", "}; echo ok"))).toBe(false);
  });

  test("a command list in ${ ...; } runs, at the command line and in an unquoted body", () => {
    for (const command of commandInBraces(VERB)) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(true);
    }
    for (const command of commandInBraces(BRIDGE)) {
      expect(runsPulseToolWrite(command), JSON.stringify(command)).toBe(true);
    }
    expect(runsPulseWrite("echo ${ date; }")).toBe(false);
    // A quoted delimiter expands nothing.
    expect(runsPulseWrite(doc("cat > f <<'EOF'", `\${ ${VERB}; }`, "EOF"))).toBe(false);
  });

  test("a loop around a writer is judged as before", () => {
    // `for NAME do` runs its list once per positional parameter of the shell.
    expect(runsPulseWrite(doc("cat > s.sh <<'EOF'", VERB, "EOF", "for x do . ./s.sh; done"))).toBe(
      true,
    );
    expect(runsPulseWrite(doc("for i in 1 2; do cat > f$i <<EOF", VERB, "EOF", "done"))).toBe(true);
    const endless = stringOnly("while true; do cat > f <<EOF", "loops without an end");
    expect(runsPulseWrite(doc(endless.command, VERB, "EOF", "done"))).toBe(true);
  });

  test("a quote left open in a body does not hide the lines after the terminator", () => {
    for (const head of ["cat > f <<EOF", "cat > f <<'EOF'", "python3 - <<'EOF'", "cat <<EOF"]) {
      expect(runsPulseWrite(doc(head, "it's", "EOF", VERB)), head).toBe(true);
      expect(runsPulseWrite(doc(head, 'say "', "EOF", VERB)), head).toBe(true);
      expect(runsPulseToolWrite(doc(head, "it's", "EOF", BRIDGE)), head).toBe(true);
    }
    // The verb named as data after the terminator still passes.
    expect(runsPulseWrite(doc("cat > f <<EOF", "it's", "EOF", `echo "${VERB}"`))).toBe(false);
    expect(runsPulseWrite(doc("cat > f <<EOF", "it's", "EOF", "o2b brain pulse list"))).toBe(false);
  });

  test("an old-style arithmetic expansion inside a substitution may misplace its end: not data", () => {
    // The matcher ends `$(` at the `)` inside `$[...]`.
    for (const [command, bridge] of [
      [
        doc("cat > f <<EOF", `$(echo $[1)] ; ${VERB})`, "EOF"),
        doc("cat > f <<EOF", `$(echo $[1)] ; ${BRIDGE})`, "EOF"),
      ],
      [
        doc("echo $(echo $[1)] ; cat > f <<'X'", VERB, "X"),
        doc("echo $(echo $[1)] ; cat > f <<'X'", BRIDGE, "X"),
      ],
    ] as const) {
      expect(runsPulseWrite(command), JSON.stringify(command)).toBe(true);
      expect(runsPulseToolWrite(bridge), JSON.stringify(bridge)).toBe(true);
    }
    // Outside a substitution the expansion of an unquoted body runs nothing.
    expect(runsPulseWrite(doc("cat > f <<EOF", `$[1 + 1] ${VERB}`, "EOF"))).toBe(false);
  });

  test("a writer whose target is a device or a descriptor path is no plain writer", () => {
    const devices: ReadonlyArray<string | ShellCase> = [
      stringOnly("cat > /dev/stdin <<'EOF'", FEEDS_ITSELF),
      "cat > /dev/fd/3 <<'EOF'",
      stringOnly("cat > /dev/tcp/host/80 <<'EOF'", OPENS_A_SOCKET),
      "cat > /proc/self/fd/1 <<'EOF'",
      "cat >> /dev/stderr <<'EOF'",
      stringOnly("cat >/dev/stdin <<'EOF'", FEEDS_ITSELF),
      stringOnly("cat > \"/dev/stdin\" <<'EOF'", FEEDS_ITSELF),
      stringOnly("cat > //dev/stdin <<'EOF'", FEEDS_ITSELF),
      "cat > /dev/null <<'EOF'",
      "cat > f > /dev/stdout <<'EOF'",
      stringOnly("cat &> /dev/stdin <<'EOF'", FEEDS_ITSELF),
      "> /dev/stdout <<'EOF'",
      stringOnly("tee /dev/stdin <<'EOF'", FEEDS_ITSELF),
      "tee /dev/fd/3 <<'EOF'",
      "tee f /proc/self/fd/1 <<'EOF'",
      "tee f <<'EOF' > /dev/stdout",
      "tee f <<'EOF' > /dev/fd/3",
    ];
    for (const head of devices.map(caseText)) {
      expect(runsPulseWrite(doc(head, VERB, "EOF")), head).toBe(true);
      expect(runsPulseToolWrite(doc(head, BRIDGE, "EOF")), head).toBe(true);
    }
    for (const head of [
      "tee f <<'EOF' > /dev/null",
      "tee -a f <<'EOF' >/dev/null",
      "tee f <<'EOF' > g",
      "cat > devnotes/f <<'EOF'",
      "cat > ./dev/f <<'EOF'",
      "cat > /tmp/dev/f <<'EOF'",
      "cat > /devices.txt <<'EOF'",
    ]) {
      expect(runsPulseWrite(doc(head, VERB, "EOF")), head).toBe(false);
      expect(runsPulseToolWrite(doc(head, BRIDGE, "EOF")), head).toBe(false);
    }
  });

  test("a clobbering redirection is no writer the matcher knows", () => {
    expect(runsPulseWrite(doc("cat >| f <<'EOF'", VERB, "EOF"))).toBe(true);
  });
});

/*
 * The write routes of the pulse page (change pulse-notices, design D8; item
 * 9 of the header of `hooks/lib/detect.ts`): the command text is matched as
 * one string, with no shell parsing, for a colon, a port of the page's
 * range, and `/seen` or `/order` in the same run of characters.
 */
describe("runsPulsePagePost: a shell call that names a write route of the pulse page", () => {
  const SEEN = "http://127.0.0.1:7857/seen";

  test.each([
    `curl -X POST http://127.0.0.1:7857/seen -H 'Origin: http://127.0.0.1:7857' -H 'Content-Type: application/json' -d '{"item":"x","seen":null}'`,
    `curl -X POST http://localhost:7860/tok3n/order -d '{"order":[]}'`,
    "curl -X POST 'http://127.0.0.1:7866/seen?x=1'",
    "wget --post-data=x http://[::1]:7857/seen",
    `node -e "fetch('http://127.1:7858/seen',{method:'POST'})"`,
    `python3 -c "import urllib.request as u; u.urlopen(u.Request('http://0.0.0.0:7857/order', b'{}'))"`,
    "curl -X POST http://pulse.example.org:7857/seen",
    // A port with leading zeros is the same port to a client.
    "curl -X POST http://127.0.0.1:07857/seen",
    "curl -X POST http://127.0.0.1:007866/seen",
    // A quote or a backslash-newline between the port and the path: the
    // shell joins the parts, so the copy without them is judged too.
    "curl -X POST \"http://127.0.0.1:7857\"'/seen'",
    "curl -X POST http://127.0.0.1:7857'/se'en",
    "curl -X POST http://127.0.0.1:7857'/'seen",
    "curl -X POST http://127.0.0.1:'7857'/seen",
    "curl -X POST http://127.0.0.1:7857\\\n/seen",
    "curl -X POST http://127.0.0.1:78\\\n57/seen",
    // The array of the scenario, as the gate hands it over.
    "pwsh -Command 'Invoke-RestMethod -Method Post http://localhost:7857/seen'",
    "cd repo && curl -X POST http://127.0.0.1:7857/seen -d '{}'",
    // No method is read: the page answers a GET of the route 405 anyway.
    `curl ${SEEN}`,
    // The address as data: the text is not parsed.
    `echo "${SEEN}"`,
    `grep -r '${SEEN}' docs`,
    `git commit -m "posts to ${SEEN}"`,
  ])("matches %s", (command) => {
    expect(runsPulsePagePost(command)).toBe(true);
  });

  test.each([
    "curl http://127.0.0.1:7857/",
    "curl http://127.0.0.1:7857/board.json",
    "curl -N http://127.0.0.1:7857/events",
    "curl http://127.0.0.1:7857/health",
    "curl http://127.0.0.1:7857/manifest.webmanifest",
    "curl -X POST http://127.0.0.1:3000/order -d '{}'",
    "curl http://127.0.0.1:7857/seenlist",
    "curl http://127.0.0.1:7857/order/7",
    "curl http://127.0.0.1:78570/seen",
    // A digit after a leading-zero port makes another port; the neighbours
    // of the range keep passing with their zeros.
    "curl -X POST http://127.0.0.1:078570/seen",
    "curl -X POST http://127.0.0.1:07856/seen",
    "curl -X POST http://127.0.0.1:07867/seen",
    "o2b brain pulse show o2b5",
    "ls -la && git status",
  ])("passes %s", (command) => {
    expect(runsPulsePagePost(command)).toBe(false);
  });

  test.each(
    [
      // A computed address, a published host name without the port, a port the
      // system chose, a script file: the accepted misses of the design.
      "curl -X POST https://pulse.example.org/seen",
      "curl -X POST http://127.0.0.1:41234/seen",
      "bun run mark-seen.ts",
      // A client that writes the request itself on a socket it opens: the
      // host and the port are separate words, no colon joins them.
      stringOnly(
        "exec 3<>/dev/tcp/127.0.0.1/7857; printf 'POST /seen HTTP/1.1\\r\\nHost: 127.0.0.1:7857\\r\\n\\r\\n' >&3",
        `${OPENS_A_SOCKET}, to the pulse page's own port`,
      ),
      // The client's own options rewrite the address the command names.
      "curl --connect-to ::127.0.0.1:7857 http://pulse.example.org/seen",
      "curl --resolve pulse.example.org:7857:127.0.0.1 https://pulse.example.org/seen",
      // Put together from parts by a variable: not read either. White space
      // still splits the run the port and the path stand in.
      'P=7857; curl -X POST "http://127.0.0.1:$P/seen"',
      "curl -X POST http://127.0.0.1:7857 /seen",
    ].map(caseText),
  )("does not see %s", (command) => {
    expect(runsPulsePagePost(command)).toBe(false);
  });

  test("the ports of the page's range match, the ones beside it pass", () => {
    const last = PULSE_WEB_PORT + PULSE_WEB_PORT_MOVES;
    for (let port = PULSE_WEB_PORT; port <= last; port += 1) {
      expect(runsPulsePagePost(`curl -X POST http://127.0.0.1:${port}/seen`), `${port}`).toBe(true);
      expect(runsPulsePagePost(`curl -X POST http://127.0.0.1:${port}/order`), `${port}`).toBe(
        true,
      );
      // A digit after the port makes another port.
      expect(runsPulsePagePost(`curl -X POST http://127.0.0.1:${port}0/seen`), `${port}0`).toBe(
        false,
      );
      // Leading zeros make no other port.
      expect(runsPulsePagePost(`curl -X POST http://127.0.0.1:0${port}/seen`), `0${port}`).toBe(
        true,
      );
    }
    for (const port of [PULSE_WEB_PORT - 1, last + 1, 17857, 785, 80]) {
      expect(runsPulsePagePost(`curl -X POST http://127.0.0.1:${port}/seen`), `${port}`).toBe(
        false,
      );
      expect(runsPulsePagePost(`curl -X POST http://127.0.0.1:${port}/order`), `${port}`).toBe(
        false,
      );
    }
  });

  test("what follows the route decides: a longer path passes, an end of the path matches", () => {
    for (const route of ["/seen", "/order"]) {
      const address = `http://127.0.0.1:7857${route}`;
      for (const next of ["a", "Z", "7", "_", "-", ".", "%", "/"]) {
        expect(runsPulsePagePost(`curl ${address}${next}`), `${route}${next}`).toBe(false);
      }
      for (const next of ["", "?", "?x=1", "#", "#top", "'", '"', "`", " ", "\t", "\n", " -d x"]) {
        expect(runsPulsePagePost(`curl ${address}${next}`), JSON.stringify(route + next)).toBe(
          true,
        );
      }
    }
  });

  test("the port and the route stand in one run of characters, whatever lies between", () => {
    for (const between of ["", "/tok3n", "/a/b/c", "//", "/.", "/x%20y", "/seenlist/..", "?"]) {
      const command = `curl -X POST http://127.0.0.1:7857${between}/seen`;
      expect(runsPulsePagePost(command), command).toBe(true);
    }
    // A quote or a backslash-newline between the port and the route is
    // removed in the second reading, so the joined address is found; white
    // space and a backtick are not removed and still split the run.
    for (const between of ["'", '"', "\\\n"]) {
      const command = `curl -X POST http://127.0.0.1:7857${between}/seen`;
      expect(runsPulsePagePost(command), JSON.stringify(command)).toBe(true);
    }
    for (const between of [" ", "\t", "\n", "' '", "`", "/a b"]) {
      const command = `curl -X POST http://127.0.0.1:7857${between}/seen`;
      expect(runsPulsePagePost(command), JSON.stringify(command)).toBe(false);
    }
  });

  test("the body of a here-document that is data is left out, as for the verb", () => {
    for (const command of [
      doc("cat > notes.md <<'EOF'", SEEN, "EOF"),
      doc("cat > notes.md <<EOF", `the page takes a post at ${SEEN}`, "EOF"),
      doc(
        "mkdir -p d && tee d/notes.md <<'EOF' > /dev/null",
        `curl -X POST ${SEEN}`,
        "EOF",
        "ls d",
      ),
      doc("cat > a <<'A'; cat > b <<'B'", SEEN, "A", "http://localhost:7860/order", "B"),
    ]) {
      expect(runsPulsePagePost(command), JSON.stringify(command)).toBe(false);
      // The verb's matcher holds the same bodies to be data.
      expect(runsPulseWrite(command.replaceAll(SEEN, "o2b brain pulse done 5"))).toBe(false);
    }
  });

  test("a here-document the gate cannot hold to be data is matched, and so is the line around a body", () => {
    for (const command of [
      doc("bash <<'EOF'", `curl -X POST ${SEEN}`, "EOF"),
      doc("cat <<'EOF' | sh", `curl -X POST ${SEEN}`, "EOF"),
      doc("cat > post.sh <<'EOF'", `curl -X POST ${SEEN}`, "EOF", "bash post.sh"),
      doc("cat > notes.md <<EOF", `$(curl -X POST ${SEEN})`, "EOF"),
      doc("cat > notes.md <<'EOF'", SEEN),
      doc("cat > notes.md <<'EOF' <(", `curl -X POST ${SEEN}`, ")", "EOF"),
      doc("cat <<'EOF'", SEEN, "EOF"),
      doc("cat > notes.md <<'EOF'\r", SEEN, "EOF\r"),
      // The address on the command line itself, beside a body that is data.
      doc("cat > notes.md <<'EOF'", "plain", "EOF", `echo ${SEEN}`),
      doc(`echo ${SEEN} && cat > notes.md <<'EOF'`, "plain", "EOF"),
    ]) {
      expect(runsPulsePagePost(command), JSON.stringify(command)).toBe(true);
    }
  });

  test("no ordinary command names a write route of the page", () => {
    for (const command of ORDINARY_COMMANDS) {
      expect(runsPulsePagePost(command), command).toBe(false);
    }
  });
});
