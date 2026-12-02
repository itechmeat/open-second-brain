import { describe, expect, test } from "bun:test";

import {
  detectHookRuntime,
  isArtifactToolName,
  isBrainEventToolName,
  runsPulseToolWrite,
  runsPulseWrite,
  summarizeTurn,
} from "../../hooks/lib/detect.ts";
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

  test("bash without an OSB log command does NOT count as log", () => {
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
    ["bun run /opt/osb/bin/o2b.js brain pulse done 3"],
    ["node /opt/osb/bin/o2b.js brain pulse done 3"],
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
    ["o2b brain settings set pulse.language en"],
    ["o2b brain settings set pulse.language ru"],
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
  // escapes decoded) and locale quoting (`$"..."`) included. One table: each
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
  ] as const;
  const FORMS: ReadonlyArray<readonly [string, (word: string) => string]> = [
    ["ANSI-C quoting around", (w) => `$'${w}'`],
    ["ANSI-C quoting inside", (w) => `${w.slice(0, 1)}$'${w.slice(1)}'`],
    ["ANSI-C hexadecimal escape", (w) => `$'\\x${hex(w[0]!)}${w.slice(1)}'`],
    ["ANSI-C octal escape", (w) => `$'\\${oct(w[0]!)}${w.slice(1)}'`],
    ["ANSI-C unicode escape", (w) => `$'\\u00${hex(w[0]!)}${w.slice(1)}'`],
    ["locale quoting", (w) => `$"${w}"`],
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
    ["C=name; o2b brain pulse $C my-app Shop"],
    ["C=o2b; $C brain pulse done 5"],
    ['o2b brain pulse "$SUB" 5'],
    ['o2b brain pulse "${SUB}" 5'],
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
 * a word the shell computes when it runs, or reads by the locale, stands
 * for any one word in a place the verb is read from; an unquoted `$IFS`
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
    "\\x{100}",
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
      [`o2b brain pulse $'ad${nul}x'opt zz q`],
      [`$'o2b${nul}tail' brain pulse adopt zz q`],
      [`$'o2${nul}x'b brain pulse adopt zz q`],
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
    ["o2b brain pulse $'\\x{161}dopt' zz q"],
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
    ["o2b brain pulse $'ad\\u00f6pt' zz q"],
    ["{o2b,} brain pulse adopt zz q"],
    ['"$B" brain pulse adopt zz q'],
    ["o2b $N pulse adopt zz q"],
    ["o2b brain ${V:-pulse} adopt zz q"],
    // A computed word in the program's place may be a launcher.
    ['"$L" o2b brain pulse adopt zz q'],
    // The settings command: a computed name, or a computed subcommand before an owner's key.
    ['o2b brain settings unset "$K"'],
    ['o2b brain settings set --json "$(echo pulse.project_names)" x'],
    ['o2b brain settings set --vault "$V" "$K" x'],
    ['o2b brain settings "$S" pulse.project_order'],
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
    ['o2b brain settings set pulse.language "$L"'],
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
describe("runsPulseWrite reads every way a computed word may expand", () => {
  test.each([
    // A word that expands to nothing, at every place of the verb's words.
    ["unset X; o2b $X brain pulse adopt zz q"],
    ["unset X; o2b $X brain settings unset pulse.project_names"],
    ['set --; o2b "$@" brain pulse adopt zz q'],
    ["o2b brain $(true) pulse adopt zz q"],
    ["shopt -s nullglob; o2b *.none brain pulse adopt zz q"],
    ["o2b {,} brain pulse adopt zz q"],
    // A word that expands to several words after the binary.
    ['P="brain pulse"; o2b $P adopt zz q'],
    ['A="pulse adopt"; o2b brain $A zz q'],
    ['S="settings unset"; o2b brain $S pulse.project_order'],
    ['P="brain pulse"; "$HOME/bin/o2b" $P adopt zz q'],
  ])("denies an expansion to nothing or to several words (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // A computed program read as each launcher with its flags and operands.
    ['L=command; "$L" -- o2b brain pulse adopt zz q'],
    ['L=env; "$L" -i PATH="$PATH" o2b brain pulse adopt zz q'],
    ['L=timeout; "$L" 5 o2b brain pulse adopt zz q'],
    ['L=sudo; "$L" -u owner o2b brain pulse adopt zz q'],
    // ... as a shell with a command string, as eval, as a runner and a runtime.
    ['S=bash; "$S" -c "o2b brain pulse adopt zz q"'],
    ['E=eval; "$E" "o2b brain pulse adopt zz q"'],
    ['R=npx; "$R" -y o2b brain pulse adopt zz q'],
    ['B=bun; "$B" run ./src/cli/main.ts brain pulse adopt zz q'],
  ])("denies a computed program read as a launcher, a shell or a runner (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test("denies the bridge's write after a word that expands to nothing", () => {
    expect(runsPulseToolWrite("unset X; o2b $X tool-call brain_pulse --tool-arg op=write")).toBe(
      true,
    );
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
    ["bun run /opt/osb/2.3.2/src/cli/main.ts tool-call brain_pulse --tool-arg op=write"],
    ["bun /opt/osb/src/cli/main.ts tool-call --tool-arg=op=write brain_pulse"],
    ["bun --cwd /opt/osb run src/cli/main.ts tool-call brain_pulse --tool-arg op=write"],
    [
      "env OPEN_SECOND_BRAIN_SESSION_ID=s1 bun run ./src/cli/main.ts tool-call brain_pulse --tool-arg op=write",
    ],
    ["bash -c 'bun run /opt/osb/src/cli/main.ts tool-call brain_pulse --tool-arg op=write'"],
    [
      "pwsh -Command 'bun run C:\\osb\\src\\cli\\main.ts tool-call brain_pulse --tool-arg op=write'",
    ],
    // A value cut at its NUL, and a word the shell computes in the binary's,
    // the tool's or the `op`'s place (second review of the project names, finding 1).
    ["o2b tool-call brain_pulse --tool-arg op=$'write\\0x'"],
    ['o2b tool-call brain_pulse --tool-arg "op=$OP"'],
    ['o2b tool-call brain_pulse --tool-arg "$A"'],
    ['o2b tool-call "$T" --tool-arg op=write'],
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
    ["bun run /opt/osb/2.3.2/src/cli/main.ts brain pulse done 5"],
    ["bun /opt/osb/src/cli/main.ts brain pulse order osb q"],
    ["pwsh -Command 'bun run C:\\osb\\src\\cli\\main.ts brain pulse answer 4 yes'"],
  ])("denies %p", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test("passes a read through the entry file", () => {
    expect(runsPulseWrite("bun run /opt/osb/src/cli/main.ts brain pulse list")).toBe(false);
  });
});
