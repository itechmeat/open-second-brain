/**
 * No way of storing a handoff keeps a secret of the conversation: the
 * command, the session hook, the `session-hook` command and the three ways
 * that derive a stale page again. The page holds the harmless text as it was
 * said, and the log it was made from keeps its bytes.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { fakeCredential, vendorTokens } from "../../helpers/fake-credentials.ts";
import { mcpHarness } from "../../helpers/in-process-mcp.ts";
import { homeEnv } from "../../helpers/platform.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(import.meta.dir, "..", "..", "..", "hooks", "session-capture.ts");
const SESSION = "garden-session";
/** Vendors whose tokens stand in the words with no label. */
const VENDOR_KINDS = ["github", "gitlab", "slack", "aws", "google", "openai", "stripe"] as const;
const SECRET_KINDS = ["password", "apiKey", "address", "member", "path", ...VENDOR_KINDS] as const;
type Secrets = Readonly<Record<(typeof SECRET_KINDS)[number], string>>;

const mkTemp = tempDirs();

/** A value of its own for each secret of a run. */
function generated(): Secrets {
  const value = () => fakeCredential("Zq", crypto.randomUUID().replaceAll("-", "").slice(0, 20));
  return {
    ...(Object.fromEntries(SECRET_KINDS.map((kind) => [kind, value()])) as unknown as Secrets),
    ...vendorTokens(),
  };
}

/** Lines the page takes as they were said, `mark` telling one version of the log from the next. */
const harmless = (mark: string): ReadonlyArray<string> => [
  `Fix the garden importer (${mark}).`,
  "Note that the password reset page and the token counter keep their names.",
  "Done: `const total = rows.length;` stands in src/core/garden.ts:42",
  "Fixed in 9f8e7d6c5b4a32100112aabbccddeeff00112233, see https://example.com/docs/a?page=2#top",
  "Next step: open http://localhost:5173/@vite/client and ssh://git@example.com/garden.git",
];

const said = (secrets: Secrets, mark: string): { user: string; assistant: string } => {
  const [request, note, done, fixed, next] = harmless(mark);
  return {
    user:
      `${request} password=${secrets.password}\n${note}\n` +
      `Important: API_KEY=${secrets.apiKey} is for staging.\n${next}\n` +
      `TODO: connect to postgres://app:${secrets.address}@db.example.com:5432/garden\n` +
      `Remaining: ${secrets.github}, ${secrets.gitlab} and ${secrets.slack} expire soon`,
    assistant:
      `${done}\n${fixed}\nCreated the file {"client_secret": "${secrets.member}"}\n` +
      `Added ${secrets.aws} and ${secrets.openai} to the vault\n` +
      `Created ${secrets.google} and ${secrets.stripe}`,
  };
};

const changedFile = (secrets: Secrets): string => `out/token=${secrets.path}/garden.ts`;

let root: string;
let vault: string;
let log: string;
let config: string;
let secrets: Secrets;

beforeEach(() => {
  root = mkTemp("o2b-handoff-secrets-");
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  config = join(root, "config.yaml");
  writeFileSync(config, `vault: ${vault}\n`);
  log = join(root, "session.jsonl");
  secrets = generated();
});

/** Writes the log of the session, whose words hold every secret. */
function record(mark: string): void {
  const { user, assistant } = said(secrets, mark);
  const row = (type: string, content: unknown) =>
    JSON.stringify({
      parentUuid: null,
      sessionId: SESSION,
      type,
      uuid: `u-${type}`,
      timestamp: "2026-06-10T10:00:01.000Z",
      message: { role: type, content },
    });
  const head = JSON.stringify({
    type: "queue-operation",
    timestamp: "2026-06-10T10:00:00.000Z",
    sessionId: SESSION,
  });
  const file_path = changedFile(secrets);
  const write = (id: string, path: string) => ({
    type: "tool_use",
    id,
    name: "Write",
    input: { file_path: path, content: "x" },
  });
  const answer = [
    { type: "text", text: assistant },
    write("w1", file_path),
    write("w2", "src/core/token-store/api-key.ts"),
  ];
  writeFileSync(log, `${[head, row("user", user), row("assistant", answer)].join("\n")}\n`);
}

/** Every file below `dir`, as one text. */
function everything(dir: string): string {
  if (!existsSync(dir)) return "";
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "latin1"))
    .join("\n");
}

/** The kinds of secret that stand in `text`. */
const kept = (text: string): string[] =>
  SECRET_KINDS.filter((kind) => text.includes(secrets[kind]));

function expectClean(text: string, mark: string): void {
  expect(kept(text)).toEqual([]);
  for (const line of harmless(mark)) expect(text).toContain(line);
  expect(text).toContain("src/core/token-store/api-key.ts");
}

/** The one stored page: clean, and made from this version of the log. */
function expectStoredClean(mark: string): void {
  expectClean(everything(join(vault, "Brain", "handoffs")), mark);
  expect(kept(everything(vault))).toEqual([]);
  expect(kept(readFileSync(log, "utf8"))).toEqual([...SECRET_KINDS]);
}

const childEnv = (): Record<string, string> => ({
  ...homeEnv(join(root, "home")),
  VAULT_DIR: vault,
  OPEN_SECOND_BRAIN_CONFIG: config,
  OPEN_SECOND_BRAIN_SESSION_HANDOFF: "true",
  OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0",
});

const sessionEnd = (): string =>
  JSON.stringify({
    hook_event_name: "SessionEnd",
    session_id: SESSION,
    transcript_path: log,
    cwd: root,
  });

const cli = (...args: string[]) =>
  runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: config }, cwd: root });

/** A page the session hook wrote, whose log has changed since. */
async function stalePage(): Promise<void> {
  record("first");
  const hook = await runCli(["brain", "session-hook"], { env: childEnv(), stdin: sessionEnd() });
  expect(hook.stderr).toBe("");
  record("second");
}

describe("a stored handoff holds no secret of the conversation", () => {
  test("o2b brain handoff", async () => {
    record("first");
    const result = await cli("brain", "handoff", log, "--vault", vault);
    expect(result.returncode).toBe(0);
    expectStoredClean("first");
  });

  test("the hook at the end of a session", async () => {
    record("first");
    const hook = Bun.spawn([process.execPath, "run", HOOK], {
      stdin: new Blob([sessionEnd()]),
      stdout: "ignore",
      stderr: "pipe",
      env: { ...(process.env as Record<string, string>), ...childEnv() },
    });
    expect(await new Response(hook.stderr).text()).toBe("");
    expect(await hook.exited).toBe(0);
    expectStoredClean("first");
  });

  test("o2b brain session-hook", async () => {
    record("first");
    const hook = await runCli(["brain", "session-hook"], { env: childEnv(), stdin: sessionEnd() });
    expect(hook.returncode).toBe(0);
    expectStoredClean("first");
  });

  test("o2b brain refresh", async () => {
    await stalePage();
    const result = await cli("brain", "refresh", "--stale", "--vault", vault);
    expect(result.stderr).toBe("");
    expectStoredClean("second");
  });

  test("o2b brain hygiene apply", async () => {
    await stalePage();
    const scan = await cli("brain", "hygiene", "scan", "--json", "--vault", vault);
    const { findings } = JSON.parse(scan.stdout) as {
      findings: ReadonlyArray<{ id: string; proposed_action: string }>;
    };
    const ids = findings.filter((f) => f.proposed_action === "recompile").map((f) => f.id);
    expect(ids).toHaveLength(1);
    const applied = await cli("brain", "hygiene", "apply", "--ids", ids[0]!, "--vault", vault);
    expect(applied.returncode).toBe(0);
    expectStoredClean("second");
  });

  test.each(["refresh", "apply"])("the brain_hygiene tool, %s", async (mode) => {
    const server = mcpHarness(mkTemp);
    vault = server.vault;
    config = server.configPath;
    await stalePage();
    const scan = await server.call("brain_hygiene", { mode: "scan" });
    const { findings } = scan.structured as {
      findings: ReadonlyArray<{ id: string; proposed_action: string }>;
    };
    const ids = findings.filter((f) => f.proposed_action === "recompile").map((f) => f.id);
    expect(ids).toHaveLength(1);
    const args = mode === "apply" ? { mode, ids } : { mode };
    const result = await server.call("brain_hygiene", { ...args, dry_run: false });
    expect(result.isError).toBe(false);
    expectStoredClean("second");
  });

  describe("in a brain store", () => {
    let env: StoreEnv | undefined;
    afterEach(() => {
      env?.cleanup();
      env = undefined;
    });

    test("the record of the page", async () => {
      env = makeStoreEnv("o2b-handoff-store-", { legacyTree: false });
      record("first");
      const { configPath, storeRoot } = env;
      const result = await runCli(["brain", "handoff", log, "--vault", env.vault], {
        env: { OPEN_SECOND_BRAIN_CONFIG: configPath, OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot },
        cwd: root,
      });
      expect(result.returncode).toBe(0);
      const stored = everything(env.parent);
      expect(stored).toContain("Fix the garden importer (first).");
      expect(kept(stored)).toEqual([]);
    });
  });
});

describe("the lines of the page", () => {
  const turn = (text: string) =>
    ({ role: "user", text, turnId: "t", timestamp: "2026-06-10T10:00:00Z" }) as const;
  const note = (text: string): string =>
    buildHandoffNote([turn(text)], { sessionId: "s", agent: "a" });

  test("a secret that starts on one line and ends on another leaves none of its lines", () => {
    const text = `Request.\nsecret: |\n  todo ${secrets.password}\n  later ${secrets.apiKey}\nTODO: tag it`;
    const page = note(text);
    expect(kept(page)).toEqual([]);
    expect(page).toContain("- TODO: tag it");
  });

  test("a value below its label goes with the label, and the line after it stays", () => {
    const labels = [
      "Password:",
      "api_key =",
      "Password:\n",
      "**Password:**",
      "`Password:`",
      "- **Password**:",
      "Password:\n```",
      "Password:\n\n```text",
      "Authorization:\nBearer",
      "Authorization:\nBasic",
    ];
    for (const label of labels) {
      const page = note(`${label}\n${secrets.password}\nTODO: tag it`);
      expect([label, kept(page)]).toEqual([label, []]);
      expect(page).toContain("- TODO: tag it");
    }
  });

  test("a value below its label is hidden however it is written", () => {
    for (const [said, ...parts] of [
      ["Password:\nhun\u200Bter2", "hun", "ter2"],
      ["Password:\nab<cd9", "ab<", "cd9"],
      ["Password:\n```hunter2```", "hunter2"],
      ['api_key =\n"first part\nsecond part"', "first part", "second part"],
      ["password:\n  correct horse\n  battery staple", "correct horse", "battery staple"],
      ["Your sign-in code:\n482\u200B913", "482", "913"],
      ["Your sign-in code:\n482913", "482913"],
      ["Your sign-in code:\n- 482913", "482913"],
      ["Password:\nhunter2 token=abc", "hunter2", "abc"],
      ["Is this correct?\npassword:\n  correct\n  horse battery", "horse battery"],
      ["A correct horse.\npassword:\n  correct horse\n  staple", "staple"],
    ] as const) {
      const page = note(`${said}\nTODO: tag it`);
      expect([said, parts.filter((part) => page.includes(part))]).toEqual([said, []]);
      expect(page).toContain("- TODO: tag it");
    }
    expect(note("Your code:\nworks\nTODO: tag it")).toContain("Your code:\nworks\n");
  });

  test("two files that differ only in a secret are listed once", () => {
    const write = (value: string) => ({
      name: "Write",
      input: { file_path: `out/token=${value}` },
    });
    const toolCalls = [write(secrets.path), write(secrets.member)];
    const page = buildHandoffNote([{ ...turn("Go."), toolCalls }], { sessionId: "s", agent: "a" });
    expect(kept(page)).toEqual([]);
    expect(page.match(/^- out\/token=/gmu)).toHaveLength(1);
  });

  test("a line that ends in a colon takes no harmless line with it", () => {
    for (const words of [
      "Do this:\n- Fix the importer\nFiles:\nsrc/core/token.ts\nThen ship it",
      "Steps for the token:\n- add tests\n- ship it",
      "Fix password:\n- TODO: add the reset form",
    ]) {
      expect(note(words)).toContain(words);
    }
  });

  test("an invisible character hides no secret, and a line without one keeps it", () => {
    const family = "\u{1F468}\u200D\u{1F469}";
    const code = "Your sign-in code is 482\u200B913";
    const page = note(`For ${family}.\n${code}\npass\u200Bword=${secrets.password}`);
    expect(page).toContain(`For ${family}.`);
    expect(page.replaceAll("\u200B", "")).not.toContain("482913");
    expect(kept(page)).toEqual([]);
  });

  test("a secret at the limit of the request leaves no part of itself", () => {
    const label = "password=";
    const before = "x".repeat(500 - label.length - 8);
    const page = note(`${before} ${label}${secrets.password}`);
    expect(page).toContain(before);
    expect(page).not.toContain(secrets.password.slice(0, 6));
  });

  test("a private region and a sign-in code go as before", () => {
    const page = note("Plan <private>harbour</private> it. Your sign-in code is 482913.");
    expect(page).toContain("Plan");
    expect(page).not.toContain("harbour");
    expect(page).not.toContain("482913");
  });
});
