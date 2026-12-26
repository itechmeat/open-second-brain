/**
 * Every variable the three parts of a captured event read is on a list:
 * recorded in the entry, or left out with a reason
 * (`src/core/delivery/capture-entry.ts`). The hooks run whole, in a child
 * whose environment notes each name that is asked for, in a scratch home.
 */
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  CAPTURE_SETTING_NAMES,
  CAPTURE_SETTINGS_LEFT_OUT,
} from "../../../src/core/delivery/capture-entry.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

const ROOT = resolve(import.meta.dir, "../../..");
const PRELOAD = join(import.meta.dir, "fixtures", "record-env-preload.ts");
const RUN_MS = 60_000;

const LEFT_OUT = CAPTURE_SETTINGS_LEFT_OUT.flatMap(({ names }) => names);
/** The recorder's own variable. */
const RECORDER = "RECORD_ENV_TO";

function transcriptOf(env: StoreEnv): string {
  const path = join(env.parent, "transcript.jsonl");
  const at = { sessionId: "s1", timestamp: "2026-12-25T10:00:00Z", cwd: env.parent };
  const user =
    'see https://example.com/a and 80% of it\n@osb feedback positive topic=tabs principle="Indent with tabs."';
  const rows = [
    { type: "user", uuid: "u1", ...at, message: { role: "user", content: user } },
    {
      type: "assistant",
      uuid: "u2",
      ...at,
      message: { role: "assistant", content: [{ type: "text", text: "done" }] },
    },
  ];
  writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
  return path;
}

/** The names `hook` asks for while it handles `payload`. */
function namesRead(env: StoreEnv, hook: string, payload: unknown): string[] {
  const recorded = join(env.parent, `names-${hook}-${crypto.randomUUID()}`);
  const passed = ["PATH", "SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "TMPDIR"];
  const state = ["HOME", "XDG_STATE_HOME", "LOCALAPPDATA"];
  const run = Bun.spawnSync(
    [process.execPath, "--preload", PRELOAD, join(ROOT, "hooks", `${hook}.ts`)],
    {
      stdin: Buffer.from(JSON.stringify(payload)),
      cwd: env.parent,
      env: {
        ...Object.fromEntries(
          [...passed, ...state].flatMap((name) => {
            const value = process.env[name];
            return value === undefined ? [] : [[name, value]];
          }),
        ),
        USERPROFILE: process.env["HOME"]!,
        APPDATA: join(env.parent, "appdata"),
        CLAUDE_CONFIG_DIR: join(env.parent, "claude"),
        CODEX_HOME: join(env.parent, "codex"),
        XDG_CONFIG_HOME: join(env.parent, "xdg-config"),
        XDG_DATA_HOME: join(env.parent, "xdg-data"),
        XDG_CACHE_HOME: join(env.parent, "xdg-cache"),
        OPEN_SECOND_BRAIN_CONFIG: env.configPath,
        OPEN_SECOND_BRAIN_STORE_ROOT: env.storeRoot,
        O2B_DEVICE_ID: "dev-a",
        // Everything in this process: a worker of its own would not be recorded.
        OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0",
        [RECORDER]: recorded,
      },
    },
  );
  expect({ hook, exitCode: run.exitCode }).toEqual({ hook, exitCode: 0 });
  return existsSync(recorded) ? readFileSync(recorded, "utf8").trimEnd().split("\n") : [];
}

describe("the variables a capture and the parts of a session end read", () => {
  test("no name is on both lists, and none twice", () => {
    const all = [...CAPTURE_SETTING_NAMES, ...LEFT_OUT];
    expect(new Set(all).size).toBe(all.length);
  });

  test.each([
    ["a vault with files", {}],
    ["a store alone", { legacyTree: false, configureVault: false }],
  ])(
    "are all listed: %s",
    (_name, options) => {
      const env = makeStoreEnv("o2b-capture-settings-", options);
      try {
        appendFileSync(env.configPath, "gap_loop_enabled: true\nsession_handoff: true\n");
        const event = { session_id: "s1", cwd: env.parent, transcript_path: transcriptOf(env) };
        const end = { ...event, hook_event_name: "SessionEnd", interrupted: true };
        const read = {
          prompt: namesRead(env, "session-capture", {
            ...event,
            hook_event_name: "UserPromptSubmit",
            prompt: "see https://example.com/a and 80% of it",
          }),
          feedback: namesRead(env, "session-capture", {
            ...event,
            hook_event_name: "PostToolUse",
            tool_name: "mcp__x__brain_feedback",
            tool_input: { topic: "tabs", signal: "positive", principle: "use tabs" },
          }),
          end: namesRead(env, "session-capture", end),
          pulse: namesRead(env, "pulse-session-end", end),
          gaps: namesRead(env, "gap-promote", end),
        };
        const listed = new Set<string>([...CAPTURE_SETTING_NAMES, ...LEFT_OUT, RECORDER]);
        for (const [part, names] of Object.entries(read)) {
          expect({ part, unlisted: names.filter((name) => !listed.has(name)) }).toEqual({
            part,
            unlisted: [],
          });
          // Each part ran far enough to look for its configuration.
          expect({ part, configured: names.includes("OPEN_SECOND_BRAIN_CONFIG") }).toEqual({
            part,
            configured: true,
          });
        }
      } finally {
        env.cleanup();
      }
    },
    RUN_MS,
  );

  test("no source reads the environment past the recorder", () => {
    const past = ["src", "hooks"].flatMap((folder) =>
      readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
        .filter((name) => name.endsWith(".ts") && !name.includes("node_modules"))
        .map((name) => join(folder, name))
        .filter((name) =>
          /\bBun\.env\b|\bimport\.meta\.env\b/.test(readFileSync(join(ROOT, name), "utf8")),
        ),
    );
    expect(past).toEqual([]);
  });
});
