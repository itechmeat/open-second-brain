import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DELIVER_WAIT_MS,
  HANDOVER_MAX_AGE_MS,
  HANDOVER_MAX_ENTRIES,
  stopAdvisoryHandoverDir,
  stopEventKey,
  takeStopAdvisories,
  writeStopAdvisoryHandover,
} from "../../hooks/lib/stop-advisory-handover.ts";
import { stateRootDir } from "../../src/core/runtime/platform-dirs.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

afterEach(() => rmSync(stopAdvisoryHandoverDir(), { recursive: true, force: true }));

const HOOKS = join(import.meta.dir, "..", "..", "hooks");

const PAYLOAD = {
  hook_event_name: "Stop",
  session_id: "sess-handover",
  prompt_id: "prompt-a",
  stop_hook_active: false,
  last_assistant_message: "done",
};

describe("the Stop event key", () => {
  test("one event, one key; another prompt or answer, another key; no session, no key", () => {
    const key = stopEventKey(PAYLOAD);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(stopEventKey({ ...PAYLOAD })).toBe(key);
    expect(stopEventKey({ ...PAYLOAD, prompt_id: "prompt-b" })).not.toBe(key);
    expect(stopEventKey({ ...PAYLOAD, last_assistant_message: "other" })).not.toBe(key);
    expect(stopEventKey({ ...PAYLOAD, session_id: undefined })).toBeNull();
  });
});

describe("the hand-over directory", () => {
  test("lives in the device-local state root, outside every vault", () => {
    expect(stopAdvisoryHandoverDir()).toBe(join(stateRootDir(), "stop-advisories"));
  });

  test("a write drops leftovers past the age limit and keeps the count bounded", () => {
    const dir = stopAdvisoryHandoverDir();
    mkdirSync(dir, { recursive: true });
    const old = join(dir, "0".repeat(32) + "-stop-log-guardrail.json");
    writeFileSync(old, '{"advisory":null}\n');
    const past = (Date.now() - HANDOVER_MAX_AGE_MS - 60_000) / 1000;
    utimesSync(old, past, past);
    for (let i = 0; i < HANDOVER_MAX_ENTRIES + 5; i++) {
      writeFileSync(join(dir, `${String(i).padStart(32, "1")}-delivered`), "");
    }
    expect(writeStopAdvisoryHandover(PAYLOAD, "answer-quote-check", "text")).toBe(true);
    const names = readdirSync(dir);
    expect(names).not.toContain(old.slice(dir.length + 1));
    // The cap applies before the new file lands, so at most one past it.
    expect(names.length).toBeLessThanOrEqual(HANDOVER_MAX_ENTRIES + 1);
    expect(names).toContain(`${stopEventKey(PAYLOAD)}-answer-quote-check.json`);
  });
});

describe("taking the advisories of one event", () => {
  test("returns them in producer order, skips the empty ones, removes every file, then returns nothing", () => {
    writeStopAdvisoryHandover(PAYLOAD, "hygiene-digest", "digest");
    writeStopAdvisoryHandover(PAYLOAD, "answer-quote-check", null);
    writeStopAdvisoryHandover(PAYLOAD, "stop-log-guardrail", "nudge");
    const expected = ["stop-log-guardrail", "answer-quote-check", "hygiene-digest"] as const;
    expect(takeStopAdvisories(PAYLOAD, expected, 0)).toEqual(["nudge", "digest"]);
    expect(readdirSync(stopAdvisoryHandoverDir()).filter((n) => n.endsWith(".json"))).toEqual([]);
    expect(takeStopAdvisories(PAYLOAD, expected, 0)).toEqual([]);
  });

  test("another event's hand-over is never taken", () => {
    writeStopAdvisoryHandover({ ...PAYLOAD, prompt_id: "prompt-b" }, "stop-log-guardrail", "x");
    expect(takeStopAdvisories(PAYLOAD, ["stop-log-guardrail"], 0)).toEqual([]);
    expect(
      takeStopAdvisories({ ...PAYLOAD, prompt_id: "prompt-b" }, ["stop-log-guardrail"], 0),
    ).toEqual(["x"]);
  });
});

describe("the hook that delivers the advisories", () => {
  test(
    "waits for no hygiene digest where memory is kept out of the prompt",
    () => {
      writeStopAdvisoryHandover(PAYLOAD, "stop-log-guardrail", "nudge");
      writeStopAdvisoryHandover(PAYLOAD, "answer-quote-check", null);
      const started = Date.now();
      const run = Bun.spawnSync(
        [
          process.execPath,
          "run",
          join(import.meta.dir, "..", "..", "hooks", "stop-advisory-deliver.ts"),
        ],
        {
          stdin: Buffer.from(JSON.stringify(PAYLOAD)),
          env: {
            ...process.env,
            CLAUDECODE: "1",
            CLAUDE_PLUGIN_ROOT: join(import.meta.dir, "..", ".."),
            OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED: "true",
            OPEN_SECOND_BRAIN_PROMPT_MEMORY: "deferred",
          },
        },
      );
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString()).toContain("nudge");
      expect(Date.now() - started).toBeLessThan(DELIVER_WAIT_MS);
    },
    CLI_SPAWN_BUDGET_MS,
  );

  test(
    "in a child session waits for the quote check alone: the other producers hand nothing over",
    async () => {
      const child = {
        ...process.env,
        CLAUDECODE: "1",
        CLAUDE_PLUGIN_ROOT: join(import.meta.dir, "..", ".."),
        OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED: "true",
        OPEN_SECOND_BRAIN_SESSION_ROLE: "child",
      };
      const run = async (hook: string): Promise<string> => {
        const argv = [process.execPath, "run", join(HOOKS, `${hook}.ts`)];
        const proc = Bun.spawn(argv, {
          stdin: Buffer.from(JSON.stringify(PAYLOAD)),
          env: child,
          stdout: "pipe",
        });
        const said = await new Response(proc.stdout).text();
        expect(await proc.exited).toBe(0);
        return said;
      };
      expect(await Promise.all(["stop-log-guardrail", "hygiene-digest"].map(run))).toEqual([
        "",
        "",
      ]);
      expect(existsSync(stopAdvisoryHandoverDir())).toBe(false);
      writeStopAdvisoryHandover(PAYLOAD, "answer-quote-check", "a quote to check");
      const started = Date.now();
      expect(await run("stop-advisory-deliver")).toContain("a quote to check");
      expect(Date.now() - started).toBeLessThan(DELIVER_WAIT_MS);
    },
    CLI_SPAWN_BUDGET_MS,
  );

  test(
    "leaves them in place when a module it needs does not load",
    () => {
      const root = mkdtempSync(join(tmpdir(), "o2b-stop-deliver-"));
      try {
        writeStopAdvisoryHandover(PAYLOAD, "stop-log-guardrail", "nudge");
        const broken = join(root, "broken-module.ts");
        writeFileSync(
          broken,
          `import { plugin } from "bun";
plugin({
  name: "broken-module",
  setup(build) {
    build.onLoad({ filter: /host-context-ceiling/ }, () => {
      throw new Error("replaced while it ran");
    });
  },
});
`,
        );
        const hook = join(import.meta.dir, "..", "..", "hooks", "stop-advisory-deliver.ts");
        const deliver = (preload: ReadonlyArray<string>): string => {
          const run = Bun.spawnSync([process.execPath, "run", ...preload, hook], {
            stdin: Buffer.from(JSON.stringify(PAYLOAD)),
            env: {
              ...process.env,
              CLAUDECODE: "1",
              CLAUDE_PLUGIN_ROOT: join(import.meta.dir, "..", ".."),
            },
          });
          expect(run.exitCode).toBe(0);
          return run.stdout.toString();
        };
        expect(deliver(["--preload", broken])).toBe("");
        expect(deliver([])).toContain("nudge");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    CLI_SPAWN_BUDGET_MS,
  );
});
