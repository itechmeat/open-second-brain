/**
 * The entry the short hook writes (`src/core/delivery/capture-entry.ts`):
 * a projection of the payload that is captured as the payload would have
 * been, and that holds nothing else of what the host handed over.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { goneProjectPlaceOf } from "../../../src/core/brain/project-identity.ts";
import {
  captureSessionLifecycleEvent,
  isBrainFeedbackToolName,
} from "../../../src/core/brain/session-lifecycle.ts";
import { capturingPlace, environmentOf } from "../../../src/core/delivery/anticipatory-queue.ts";
import {
  CAPTURE_ENTRY_VERSION,
  CAPTURE_SETTING_NAMES,
  type CaptureEntry,
  type CaptureEntryOptions,
  captureEnvironment,
  captureEntryOf,
  capturePlaceOf,
  captureSettingsOf,
  isSessionEnd,
  readCaptureEntry,
  type RecordedProject,
  recordedPlaceOf,
  sendingOf,
} from "../../../src/core/delivery/capture-entry.ts";
import { DREAM_RUN_ENV, dreamSessionLine } from "../../../src/core/paths/index.ts";
import { hideCredentials } from "../../../src/core/redactor.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { FAKE_VENDOR_KEY, fakeCredential } from "../../helpers/fake-credentials.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { searchOperations, stampReads } from "../../helpers/search-ports.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";

const NOW = new Date("2026-12-25T10:00:00.000Z");

const OPTIONS: CaptureEntryOptions = {
  cwd: "/work",
  env: { VAULT_DIR: "/vault/a" },
  now: NOW,
  suppressed: () => false,
};

async function entryFor(
  payload: unknown,
  options: Partial<CaptureEntryOptions> = {},
): Promise<CaptureEntry> {
  const entry = await captureEntryOf(payload, { ...OPTIONS, ...options });
  if (entry === null) throw new Error("the event left no entry");
  return entry;
}

const FEEDBACK = { topic: "tabs", signal: "positive", principle: "Indent with tabs." };

describe("what an entry keeps", () => {
  test("the fields a capture reads and none beside them", async () => {
    const host = {
      hook_event_name: "SubagentStop",
      session_id: "s1",
      parent_session_id: "p",
      root_session_id: "r",
      agent_id: "a",
      transcript_path: "/t.jsonl",
      cwd: "/repo",
      source: "resume",
      work_id: "w",
      lane_id: "l",
      tool_name: "Write",
      compression_depth: 2,
      interrupted: true,
    };
    const entry = await entryFor({
      ...host,
      prompt: "  use tabs  ",
      message: "not read beside a prompt",
      tool_input: { file_path: "/repo/secret.ts", content: "the content of a file" },
      tool_response: { content: "the content of a file" },
      permission_mode: "default",
      a_field_of_tomorrow: "unknown",
    });
    expect(entry.payload).toEqual({ ...host, prompt: "use tabs" });
    expect(entry).toMatchObject({
      version: CAPTURE_ENTRY_VERSION,
      at: NOW.toISOString(),
      kind: "event",
      cwd: "/work",
    });
    expect(JSON.stringify(entry)).not.toMatch(/content of a file|secret\.ts|unknown|default/);
  });

  test("a message in either of its other places", async () => {
    expect((await entryFor({ message: "a text" })).payload).toEqual({ message: "a text" });
    const nested = await entryFor({ prompt: " ", message: { role: "user", content: "a text" } });
    expect(nested.payload).toEqual({ message: "a text" });
  });

  test("the input and the verdict of a feedback call, its answer's text not", async () => {
    const { payload } = await entryFor({
      tool_name: "mcp__plugin_x__brain_feedback",
      tool_input: { ...FEEDBACK, raw: `the key is ${FAKE_VENDOR_KEY}`, note: "left out" },
      tool_response: { success: false, content: "left out", is_error: "left out" },
    });
    expect(payload!["tool_response"]).toEqual({ success: false });
    expect(payload!["tool_input"]).toMatchObject(FEEDBACK);
    expect(JSON.stringify(payload)).not.toContain(FAKE_VENDOR_KEY);
    expect(JSON.stringify(payload)).not.toContain("left out");
  });

  test("which tool is a feedback call is what the capture says it is", async () => {
    const names = [
      "brain_feedback",
      " brain_feedback ",
      "mcp__x__brain_feedback",
      "x_brain_feedback",
      "brain_feedback_x",
      "Brain_Feedback",
      "",
    ];
    for (const name of names) {
      const { payload } = await entryFor({ tool_name: name, tool_input: FEEDBACK });
      const trimmed = name.trim() === "" ? undefined : name.trim();
      expect({ name, kept: "tool_input" in payload! }).toEqual({
        name,
        kept: isBrainFeedbackToolName(trimmed),
      });
    }
  });

  test("a payload that is no object is written as none, for the worker to set aside", async () => {
    for (const payload of [null, "text", 4, []]) {
      const entry = await entryFor(payload);
      expect(entry.payload).toBeNull();
      expect(readCaptureEntry(JSON.stringify(entry))).toEqual({ kind: "malformed" });
    }
  });

  test("a dream session leaves none", async () => {
    const prompt = `${dreamSessionLine("run-1")} and its task`;
    expect(await captureEntryOf({ prompt }, OPTIONS)).toBeNull();
    expect(
      await captureEntryOf({ prompt: "x" }, { ...OPTIONS, env: { [DREAM_RUN_ENV]: "run-1" } }),
    ).toBeNull();
  });
});

describe("secrets", () => {
  test("no credential and no sign-in code of a text reaches the entry; ids and paths stay", async () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const path = "/home/x/.claude/projects/-home-x/0f8fad5b-d9cb-469f-a165-70867728950e.jsonl";
    const password = fakeCredential("hunter", "2-long-enough");
    const prompt = `use tabs, key ${FAKE_VENDOR_KEY}, password: ${password}`;
    const entry = await entryFor({ prompt, session_id: id, transcript_path: path });
    expect(entry.payload).toMatchObject({ session_id: id, transcript_path: path });
    expect(entry.payload!["prompt"]).toStartWith("use tabs, key ");
    for (const secret of [FAKE_VENDOR_KEY, password]) {
      expect(JSON.stringify(entry)).not.toContain(secret);
    }
  });

  test("a message with a secret carries the boundary's answer for the message as received", async () => {
    const asked: string[] = [];
    const suppressed = (text: string): boolean => {
      asked.push(text);
      return text.includes(FAKE_VENDOR_KEY);
    };
    const prompt = `key ${FAKE_VENDOR_KEY}`;
    expect((await entryFor({ prompt }, { suppressed })).suppressed).toBe(true);
    expect(asked).toEqual([prompt]);
    expect("suppressed" in (await entryFor({ prompt: "use tabs" }, { suppressed }))).toBe(false);
    expect(asked).toHaveLength(1);
  });

  test("a message the boundary excludes is not in the entry, only that there was one", async () => {
    const secret = `key ${FAKE_VENDOR_KEY}, use tabs`;
    const suppressed = (): boolean => true;
    for (const payload of [
      { prompt: secret },
      { message: secret },
      { message: { content: secret } },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one entry after the other
      const entry = await entryFor({ session_id: "s1", ...payload }, { suppressed });
      expect(entry.suppressed).toBe(true);
      expect(entry.payload).toEqual({ session_id: "s1" });
    }
  });

  test("the environment is recorded by name: another variable is not in the entry", async () => {
    const env = {
      VAULT_DIR: "/vault/a",
      OPEN_SECOND_BRAIN_EMBEDDING_KEY: FAKE_VENDOR_KEY,
      OPEN_SECOND_BRAIN_OF_TOMORROW: "unlisted",
      AWS_PROFILE: "unlisted",
    };
    const entry = await entryFor({ prompt: "x" }, { env });
    expect(Object.keys(entry.settings).toSorted()).toEqual([...CAPTURE_SETTING_NAMES].toSorted());
    expect(entry.settings.VAULT_DIR).toBe("/vault/a");
    expect(entry.settings.O2B_DEVICE_ID).toBeNull();
    expect(JSON.stringify(entry)).not.toMatch(/unlisted|OF_TOMORROW|EMBEDDING/);
    expect(JSON.stringify(entry)).not.toContain(FAKE_VENDOR_KEY);
  });
});

describe("the size of a transcript", () => {
  test("is an end's alone, and absent without a file", async () => {
    const dir = mkdtempSync(join(process.env["O2B_TEST_TMPDIR"] ?? tmpdir(), "o2b-entry-"));
    try {
      const transcript_path = join(dir, "t.jsonl");
      writeFileSync(transcript_path, "é\n");
      const end = { hook_event_name: "SessionEnd", transcript_path };
      expect(await entryFor(end)).toMatchObject({ kind: "end", transcriptBytes: 3 });
      writeFileSync(transcript_path, "");
      expect((await entryFor(end)).transcriptBytes).toBe(0);
      for (const other of [
        { ...end, hook_event_name: "UserPromptSubmit" },
        { hook_event_name: "SessionEnd" },
        { ...end, transcript_path: join(dir, "gone.jsonl") },
        { ...end, transcript_path: dir },
      ]) {
        expect("transcriptBytes" in (await entryFor(other))).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the event's name is read as the capture reads it", () => {
    expect(isSessionEnd({ hook_event_name: " SessionEnd " })).toBe(true);
    expect(isSessionEnd({ hook_event_name: " ", event: "SessionEnd" })).toBe(true);
    expect(isSessionEnd({ hook_event_name: "Stop", event: "SessionEnd" })).toBe(false);
    expect(isSessionEnd({})).toBe(false);
    expect(isSessionEnd(null)).toBe(false);
  });
});

test("an entry is read back as it was written, for every payload", async () => {
  const seen = { message: 0, secret: 0, feedback: 0, end: 0 };
  const text = fc.oneof(
    fc.string({ unit: "grapheme" }),
    fc.constantFrom("use tabs", `key ${FAKE_VENDOR_KEY}`, "</private> a <private>"),
  );
  const payloads = fc.record(
    {
      hook_event_name: fc.constantFrom("UserPromptSubmit", "SessionEnd", "PostToolUse", " "),
      session_id: fc.oneof(fc.string(), fc.integer()),
      prompt: text,
      message: fc.oneof(text, fc.record({ content: text })),
      tool_name: fc.constantFrom("Write", "mcp__x__brain_feedback"),
      tool_input: fc.oneof(fc.jsonValue(), fc.record({ topic: text, principle: text })),
      tool_response: fc.jsonValue(),
      compression_depth: fc.oneof(fc.nat(), text),
      interrupted: fc.boolean(),
    },
    { requiredKeys: [] },
  );
  await fc.assert(
    fc.asyncProperty(payloads, async (payload) => {
      const entry = await entryFor(payload, { suppressed: () => true });
      expect(readCaptureEntry(JSON.stringify(entry))).toEqual({
        kind: "entry",
        entry: { ...entry, payload: entry.payload! },
      });
      expect(JSON.stringify(entry)).not.toContain(FAKE_VENDOR_KEY);
      const kept = entry.payload!["prompt"] ?? entry.payload!["message"];
      if (kept !== undefined) {
        // Hiding again changes nothing, so a capture that hides too sees the same text.
        expect(hideCredentials(kept as string)).toBe(kept as string);
        seen.message += 1;
      }
      if (entry.suppressed !== undefined) seen.secret += 1;
      if ("tool_input" in entry.payload!) seen.feedback += 1;
      if (isSessionEnd(entry.payload)) seen.end += 1;
    }),
    { numRuns: 300 },
  );
  for (const [situation, count] of Object.entries(seen)) {
    expect({ situation, enough: count >= 20 }).toEqual({ situation, enough: true });
  }
});

describe("the entry captured in place of the payload", () => {
  const CASES: Record<string, Record<string, unknown>> = {
    "a marker in a prompt": {
      hook_event_name: "UserPromptSubmit",
      prompt: 'text\n@osb feedback positive topic=tabs principle="Indent with tabs."',
    },
    "a feedback call": {
      hook_event_name: "PostToolUse",
      tool_name: "mcp__x__brain_feedback",
      tool_input: { ...FEEDBACK, scope: "coding", raw: "as said", agent: "claude" },
      tool_response: { content: [{ type: "text", text: "recorded" }] },
    },
    "a feedback call that failed": {
      hook_event_name: "PostToolUse",
      tool_name: "brain_feedback",
      tool_input: FEEDBACK,
      tool_response: { isError: true },
    },
    "a feedback call with fields nobody knows": {
      hook_event_name: "PostToolUse",
      tool_name: "brain_feedback",
      tool_input: { ...FEEDBACK, a_field_of_tomorrow: 1 },
    },
    "a malformed feedback call": {
      hook_event_name: "PostToolUse",
      tool_name: "brain_feedback",
      tool_input: { topic: 4 },
    },
    "a file written": {
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { content: '@osb feedback positive topic=tabs principle="Indent with tabs."' },
    },
    "an interrupted end": { hook_event_name: "SessionEnd", interrupted: true },
  };

  /** The cases that leave a signal; the others leave none. */
  const SIGNALS: Record<string, number> = {
    "a marker in a prompt": 1,
    "a feedback call": 1,
    "a feedback call with fields nobody knows": 1,
  };

  test.each(Object.keys(CASES))("comes to the same: %s", async (name) => {
    const payload = { session_id: "s1", ...CASES[name] };
    const { payload: projection } = await entryFor(payload);
    const captured = async (given: unknown) => {
      const env = makeStoreEnv("o2b-entry-capture-", { partitions: [], dualWrite: false });
      try {
        const result = await captureSessionLifecycleEvent(env.vault, given, {
          searchOperations,
          stampReads,
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          readDeviceId,
          protectToOwner: restrictToOwner,
          configPath: defaultConfigPath(),
          env: process.env,
          agent: "claude",
          now: NOW,
        });
        const inbox = join(env.vault, "Brain", "inbox");
        const signals = readdirSync(inbox)
          .filter((file) => file.startsWith("sig-"))
          .map((file) => readFileSync(join(inbox, file), "utf8"));
        // The two vaults differ in their folder alone.
        const { audit_path: _audit, log_path: _log, ...rest } = result;
        return { rest, signals };
      } finally {
        env.cleanup();
      }
    };
    const expected = await captured(payload);
    expect(expected.signals).toHaveLength(SIGNALS[name] ?? 0);
    expect(await captured(projection)).toEqual(expected);
  });
});

describe("the settings of an entry", () => {
  const settings = captureSettingsOf({ VAULT_DIR: "/vault/a", PATH: "/bin" });

  test("a child gets every recorded value, and no value for a name that was not set", () => {
    const env = { VAULT_DIR: "/vault/worker", O2B_DEVICE_ID: "worker", LANG: "C", GONE: undefined };
    expect(captureEnvironment(settings, env, "linux")).toEqual({
      VAULT_DIR: "/vault/a",
      PATH: "/bin",
      LANG: "C",
    });
  });

  test("on Windows a name is one name in every spelling", () => {
    const env = { Path: "C:\\worker", vault_dir: "D:\\", SystemRoot: "C:\\Windows" };
    expect(captureEnvironment(settings, env, "win32")).toEqual({
      VAULT_DIR: "/vault/a",
      PATH: "/bin",
      SystemRoot: "C:\\Windows",
    });
    expect(captureEnvironment(settings, env, "linux")).toMatchObject({ Path: "C:\\worker" });
  });

  describe("where a search sends text", () => {
    const switches = {
      OPEN_SECOND_BRAIN_SEARCH_SEMANTIC: "false",
      OPEN_SECOND_BRAIN_SEARCH_RERANK_ENABLED: "false",
    };
    const service = {
      OPEN_SECOND_BRAIN_SEARCH_SEMANTIC: "true",
      OPEN_SECOND_BRAIN_EMBEDDING_BASE_URL: "https://name:secret-word@example.com/v1",
      OPEN_SECOND_BRAIN_EMBEDDING_KEY: "the-key-itself",
    };
    const under = (env: Record<string, string>, own: Record<string, string>) =>
      captureEnvironment(captureSettingsOf(own), env, "linux", sendingOf(own));

    test("a child of the same words keeps them, the key included", () => {
      expect(under(service, { ...service, VAULT_DIR: "/vault/a" })).toEqual({
        ...service,
        VAULT_DIR: "/vault/a",
      });
      expect(under({}, {})).toEqual({});
    });

    test.each([
      ["the session set none", {}],
      ["the session switched it off", { OPEN_SECOND_BRAIN_SEARCH_SEMANTIC: "false" }],
      ["another address", { ...service, OPEN_SECOND_BRAIN_EMBEDDING_BASE_URL: "http://localhost" }],
      ["another model", { ...service, OPEN_SECOND_BRAIN_EMBEDDING_MODEL: "other" }],
      ["another ranking", { ...service, OPEN_SECOND_BRAIN_SEARCH_RERANK_PROVIDER: "other" }],
      ["open HTTP", { ...service, OPEN_SECOND_BRAIN_EMBEDDING_ALLOW_INSECURE_HTTP: "true" }],
      [
        "open HTTP for the ranking",
        { ...service, OPEN_SECOND_BRAIN_SEARCH_RERANK_ALLOW_INSECURE_HTTP: "true" },
      ],
      [
        "another address of the decision model",
        { ...service, OPEN_SECOND_BRAIN_DECISION_MODEL_BASE_URL: "http://localhost" },
      ],
      [
        "another provider of the decision model",
        { ...service, OPEN_SECOND_BRAIN_DECISION_MODEL_ZEN_ID: "other" },
      ],
      ["no key", { ...service, OPEN_SECOND_BRAIN_EMBEDDING_KEY: "" }],
    ])("a child of other words sends nothing: %s", (_case, own) => {
      expect(under(service, own)).toMatchObject(switches);
    });

    test("a worker that sets none sends nothing for a session that did", () => {
      expect(under({}, service)).toEqual(switches);
    });

    test("the worker compares its own with those of each entry", async () => {
      const options = { cwd: "/work", now: new Date(0), suppressed: () => false };
      const entry = await captureEntryOf({ hook_event_name: "Stop" }, { ...options, env: {} });
      const read = readCaptureEntry(JSON.stringify(entry));
      if (read.kind !== "entry") throw new Error("the entry cannot be read");
      expect(await environmentOf(read.entry, service)).toMatchObject(switches);
      expect(await environmentOf(read.entry, {})).toEqual({});
      const [own, other] = [
        await capturingPlace("/work", {}),
        await capturingPlace("/work", service),
      ];
      expect(capturePlaceOf(own)).toBe(capturePlaceOf(read.entry));
      expect(capturePlaceOf(other)).not.toBe(capturePlaceOf(read.entry));
    });

    test("on Windows no other spelling of a switch stays", () => {
      const env = { open_second_brain_search_semantic: "true" };
      expect(captureEnvironment(captureSettingsOf({}), env, "win32", "other")).toEqual(switches);
    });

    test("an entry says whether they are the same and holds none of them", async () => {
      const options = { cwd: "/work", now: new Date(0), suppressed: () => false };
      const [one, same, none] = await Promise.all(
        [service, { ...service }, {}].map((env) =>
          captureEntryOf({ hook_event_name: "Stop" }, { ...options, env }),
        ),
      );
      const text = JSON.stringify(one);
      expect(text).not.toContain("secret-word");
      expect(text).not.toContain("the-key-itself");
      expect(one!.sending).toBe(same!.sending!);
      expect(none!.sending).toBeUndefined();
      expect(readCaptureEntry(text)).toEqual({ kind: "entry", entry: one as never });
      expect(readCaptureEntry(JSON.stringify({ ...one, sending: 1 })).kind).toBe("malformed");
      expect(capturePlaceOf(one!)).toBe(capturePlaceOf(same!));
      expect(capturePlaceOf(one!)).not.toBe(capturePlaceOf(none!));
    });
  });

  test("two entries belong together when settings and folder are the same", () => {
    const place = capturePlaceOf({ settings, cwd: "/work" });
    expect(capturePlaceOf({ settings: { ...settings }, cwd: "/work" })).toBe(place);
    expect(capturePlaceOf({ settings, cwd: "/other" })).not.toBe(place);
    expect(capturePlaceOf({ settings, cwd: "/work", vault: "/vault/b" })).not.toBe(place);
    for (const name of CAPTURE_SETTING_NAMES) {
      const other = { ...settings, [name]: "another" };
      expect(capturePlaceOf({ settings: other, cwd: "/work" })).not.toBe(place);
      // Not set and set to nothing are two answers.
      const [unset, empty] = [null, ""].map((value) =>
        capturePlaceOf({ settings: { ...settings, [name]: value }, cwd: "/work" }),
      );
      expect(unset).not.toBe(empty!);
    }
  });
});

describe("the place of an event", () => {
  const placeOf = (cwd: string, env: Record<string, string>) =>
    recordedPlaceOf(cwd, { ...processDirsEnv(), env });

  /** A scratch folder with a repository, a linked worktree of it and what links the two to `vault`. */
  async function withFolders(
    check: (at: {
      readonly repository: string;
      readonly worktree: string;
      readonly vault: string;
      readonly env: Record<string, string>;
      readonly link: (folder: string, more?: object) => void;
    }) => void | Promise<void>,
  ): Promise<void> {
    const top = realpathSync.native(mkdtempSync(join(tmpdir(), "o2b-entry-place-")));
    const [repository, worktree, vault] = ["main", "tree", "vault"].map((name) => join(top, name));
    const own = join(repository!, ".git", "worktrees", "tree");
    for (const dir of [own, worktree!, vault!]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(worktree!, ".git"), `gitdir: ${own}\n`);
    writeFileSync(join(own, "commondir"), "../..\n");
    const projects: Record<string, { vault: string }> = {};
    try {
      await check({
        repository: repository!,
        worktree: worktree!,
        vault: vault!,
        env: { OPEN_SECOND_BRAIN_CONFIG: join(top, "config.yaml") },
        link: (folder, more = {}) => {
          writeFileSync(join(folder, ".o2b-vault.json"), JSON.stringify({ vault, ...more }));
          projects[folder] = { vault: vault! };
          writeFileSync(join(top, "projects.json"), JSON.stringify({ projects }));
        },
      });
    } finally {
      rmSync(top, { recursive: true });
    }
  }

  test("a repository names the project by its main folder, and names no vault", () =>
    withFolders(({ repository, worktree, env }) => {
      const project = { folder: repository, via: "repository", name: "main" } as const;
      expect(placeOf(worktree, env)).toEqual({ project });
      expect(placeOf("/", env)).toEqual({});
    }));

  test("a repository with a remote records no name: the remote gives it", () =>
    withFolders(({ repository, env }) => {
      const config = join(repository, ".git", "config");
      writeFileSync(config, '[core]\n\tbare = false\n[remote "origin"]\n\turl = h:o/n.git\n');
      expect(placeOf(repository, env)).toEqual({
        project: { folder: repository, via: "repository" },
      });
    }));

  test("a link names the vault and the project, unless a variable names the vault", () =>
    withFolders(({ worktree, vault, env, link }) => {
      link(worktree);
      const project = { folder: worktree, via: "linked", name: "tree" } as const;
      expect(placeOf(worktree, env)).toEqual({ vault, project });
      link(worktree, { project: "atlas" });
      const named = { folder: worktree, via: "named", name: "atlas" } as const;
      expect(placeOf(worktree, env)).toEqual({ vault, project: named });
      expect(placeOf(worktree, { ...env, VAULT_DIR: vault })).toEqual({ project: named });
      expect(placeOf(worktree, { ...env, VAULT_DIR: "/another" }).project).toMatchObject({
        name: "main",
      });
    }));

  test("a linked home folder names the vault, and the project is the repository's below it", () =>
    withFolders(({ repository, worktree, vault, env, link }) => {
      const home = dirname(repository);
      link(home);
      const at = recordedPlaceOf(worktree, { ...processDirsEnv(), env, home });
      expect(at).toEqual({
        vault,
        project: { folder: repository, via: "repository", name: "main" },
      });
    }));

  test("is read back as it was written, and a place of another form is no entry", () =>
    withFolders(async ({ worktree, vault, env, link }) => {
      link(worktree);
      const entry = { ...(await entryFor({ prompt: "use tabs" })), ...placeOf(worktree, env) };
      expect(entry).toMatchObject({ vault, project: { name: "tree" } });
      expect(readCaptureEntry(JSON.stringify(entry)) as unknown).toEqual({ kind: "entry", entry });
      for (const other of [
        { vault: "" },
        { vault: 1 },
        { project: "tree" },
        { project: { folder: worktree, via: "guess" } },
        { project: { folder: "", via: "linked" } },
        { project: { folder: worktree, via: "linked", name: 1 } },
      ]) {
        expect(readCaptureEntry(JSON.stringify({ ...entry, ...other }))).toEqual({
          kind: "malformed",
        });
      }
    }));

  test("a folder that is gone is the project it was", () =>
    withFolders(({ repository, worktree, vault, env }) => {
      const key = (project: RecordedProject): string | undefined =>
        goneProjectPlaceOf(project, vault, { configPaths: [], tempRoots: [vault] })?.identity.key;
      const { project } = placeOf(worktree, env);
      rmSync(worktree, { recursive: true });
      // The main folder is still there and names it, a remote that came later included.
      const config = join(repository, ".git", "config");
      writeFileSync(config, '[remote "origin"]\n\turl = h:o/atlas.git\n');
      expect(key(project!)).toBe("atlas");
      const unnamed = placeOf(repository, env).project;
      rmSync(repository, { recursive: true });
      expect([key(project!), key(unnamed!)]).toEqual(["main", undefined]);
      // A folder no project may be named by names none afterwards either.
      expect(key({ folder: vault, via: "linked", name: "vault" })).toBeUndefined();
    }));

  test("a removed worktree of a bare repository is the project the repository names", () =>
    withFolders(({ repository, vault }) => {
      // Inside another repository, which must not name it.
      const bare = join(repository, "atlas.git");
      mkdirSync(bare);
      writeFileSync(join(bare, "HEAD"), "ref: refs/heads/main\n");
      writeFileSync(join(bare, "config"), "[core]\n\tbare = true\n");
      const of = (name: string): string | undefined =>
        goneProjectPlaceOf({ folder: join(repository, name), via: "repository" }, vault, {
          configPaths: [],
          tempRoots: [vault],
        })?.identity.key;
      expect(of("atlas.git")).toBe("atlas");
      writeFileSync(join(bare, "config"), '[remote "origin"]\n\turl = h:o/compass.git\n');
      expect(of("atlas.git")).toBe("compass");
    }));
});
