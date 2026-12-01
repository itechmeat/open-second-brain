import { describe, expect, test } from "bun:test";

import {
  detectHookRuntime,
  isArtifactToolName,
  isBrainEventToolName,
  runsPulseWrite,
  summarizeTurn,
} from "../../hooks/lib/detect.ts";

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
  // carriage return (a backslash-newline joins lines first), and an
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
  ])("denies %p", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // The reading subcommands and the neighbouring verb.
    ["o2b brain pulse show 5"],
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
    // shell function, a command or a word of it held in a variable, a
    // runtime started through an unusual path, and a shell that reads its
    // script from a pipe or a redirected file.
    ["./close-item.sh 5"],
    ["bash close-item.sh 5"],
    ["close5"],
    ["C=o2b; $C brain pulse done 5"],
    ['o2b brain pulse "$SUB" 5'],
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
  // form, for each of the six writing subcommands, on each of the four
  // words (the program, `brain`, `pulse`, the subcommand).
  const VERBS = ["answer", "done", "withdraw", "reopen", "checkpoint", "rename"] as const;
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
  ])("a quoted subcommand is denied in context (%p)", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    // A quoted word that the shell does not turn into a writing subcommand.
    ["o2b brain pulse $'show' 5"],
    ["o2b brain pulse $'done\\n' 5"],
    ["o2b brain pulse 'done ' 5"],
    // `$'...'` inside double quotes is not ANSI-C quoting: the word keeps its `$`.
    ["o2b brain pulse \"$'done'\" 5"],
    // A word that holds a parameter expansion is not decided (accepted miss).
    ['o2b brain pulse "${SUB}" 5'],
    // Data stays data.
    ["echo o2b brain pulse $'done' 5"],
  ])("passes %p", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });
});
