/**
 * What shows the program that the owner makes a call
 * (`src/cli/helpers.ts`): a terminal no agent host marked, and a scratch
 * brain. The account's home folder and the terminal are stood in for, since
 * the first is read from the system's own record and the second is whatever
 * runs the tests.
 */
import { afterAll, beforeAll, describe, expect, mock, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { dirname, join, parse } from "node:path";
import * as tty from "node:tty";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The streams that are a terminal: all three, none, or the one of a descriptor. */
let terminal: boolean | number = false;
let accountHome = "";
const realOs = { ...os };
const realTty = { ...tty };
mock.module("node:os", () => ({
  ...realOs,
  default: realOs,
  userInfo: () => ({ ...realOs.userInfo(), homedir: accountHome }),
}));
mock.module("node:tty", () => ({
  ...realTty,
  default: realTty,
  isatty: (descriptor: number) => terminal === true || terminal === descriptor,
}));

const { configPathFromEnv } = await import("../../src/core/paths/index.ts");
const { STORE_IDENTITY_FILE, STORE_RELOCATED_FILE } =
  await import("../../src/core/store-engine/index.ts");
const { runCli } = await import("../helpers/run-cli.ts");

/** The store id a relocation marker and both identity files of a test store hold. */
const TEST_STORE_ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

/** The home of an account that has no brain. */
const NO_HOME = join(parse(process.cwd()).root, "no-such-open-second-brain-home");
const FAR = join(parse(process.cwd()).root, "no-such-open-second-brain-vault");
/** Every name the check takes for an agent's mark, switched off. */
const NO_MARKS: Record<string, string> = {
  CLAUDE_CODE_CHILD_SESSION: "",
  CODEX_CI: "",
  CODEX_TOOL_CALL_ID: "",
  COPILOT_AGENT_SESSION_ID: "",
  COPILOT_CLI: "",
  CURSOR_AGENT: "",
  GEMINI_CLI: "",
  GROK_AGENT: "",
  OPENCODE_SESSION_ID: "",
};

let folder: string;

/** Whether `o2b view accept` goes on under a machine config of `lines`. */
async function goesOn(lines: string, env: Record<string, string> = {}): Promise<boolean> {
  const home = mkdtempSync(join(folder, "home-"));
  const config = join(home, "config.yaml");
  writeFileSync(config, `${lines}\nagent_name: tester\n`);
  const run = await runCli(["view", "accept", "x", "--apply", "y"], {
    env: {
      HOME: home,
      OPEN_SECOND_BRAIN_CONFIG: config,
      OPEN_SECOND_BRAIN_STORE_ROOT: join(home, "store"),
      ...NO_MARKS,
      OPEN_SECOND_BRAIN_SESSION_ROLE: "",
      ...env,
    },
  });
  return !/owner-only|child-session/.test(run.stdout + run.stderr);
}

beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(realOs.tmpdir(), "o2b-owner-call-")));
  accountHome = NO_HOME;
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
  mock.module("node:os", () => realOs);
  mock.module("node:tty", () => realTty);
});

describe("the owner's terminal", () => {
  test("shows the owner's call, and nothing does without one", async () => {
    terminal = true;
    expect(await goesOn(`vault: ${FAR}`)).toBe(true);
    // Neither names an agent's call: an editor sets the first in the owner's own terminal.
    expect(await goesOn(`vault: ${FAR}`, { CLAUDECODE: "1", AI_AGENT: "x" })).toBe(true);
    // The value of this name may be an agent file the owner chose.
    expect(await goesOn(`vault: ${FAR}`, { GROK_AGENT: "reviewer" })).toBe(true);
    terminal = false;
    expect(await goesOn(`vault: ${FAR}`)).toBe(false);
  });

  test.each([0, 1, 2])("is shown by stream %i alone", async (descriptor) => {
    terminal = descriptor;
    expect(await goesOn(`vault: ${FAR}`)).toBe(true);
    terminal = false;
  });

  test.each(Object.keys(NO_MARKS))("is not the owner's under %s", async (name) => {
    terminal = true;
    expect(await goesOn(`vault: ${FAR}`, { [name]: "1" })).toBe(false);
    terminal = false;
  });

  test("is not a child session's, and another role marks nothing", async () => {
    terminal = true;
    const role = (value: string) => ({ OPEN_SECOND_BRAIN_SESSION_ROLE: value });
    expect(await goesOn(`vault: ${FAR}`, role("child"))).toBe(false);
    expect(await goesOn(`vault: ${FAR}`, role("main"))).toBe(true);
    terminal = false;
  });
});

describe("a scratch brain", () => {
  const vaultIn = (name: string): string => {
    const vault = join(folder, name);
    mkdirSync(vault, { recursive: true });
    return vault;
  };

  test("has every folder in a temporary folder", async () => {
    const vault = vaultIn("vault");
    expect(await goesOn(`vault: ${vault}`)).toBe(true);
    expect(await goesOn(`vault: ${vault}`, { OPEN_SECOND_BRAIN_STORE_ROOT: join(FAR, "s") })).toBe(
      false,
    );
    expect(await goesOn(`vault: ${vault}\nview_target: ${join(FAR, "pages")}`)).toBe(false);
    expect(await goesOn(`vault: ${vault}`, { VAULT_DIR: FAR })).toBe(false);
  });

  test("may be named by the environment alone, with its store in the vault", async () => {
    const own = { VAULT_DIR: vaultIn("session-vault"), OPEN_SECOND_BRAIN_STORE_ROOT: "" };
    expect(await goesOn("timezone: UTC", own)).toBe(true);
    // With no vault at all the store is the one of the user, which is no scratch one.
    const user = { VAULT_DIR: "", HOME: FAR, XDG_DATA_HOME: "", LOCALAPPDATA: join(FAR, "local") };
    expect(await goesOn("timezone: UTC", { ...own, ...user })).toBe(false);
  });

  test("is not made by a temporary config that names a vault elsewhere", async () => {
    expect(await goesOn(`vault: ${FAR}`)).toBe(false);
  });

  test.skipIf(process.platform === "win32")("is not reached through a link", async () => {
    const link = join(folder, "link");
    symlinkSync(dirname(FAR), link);
    expect(await goesOn(`vault: ${join(link, "no-such-open-second-brain-vault")}`)).toBe(false);
  });

  test.skipIf(process.platform === "win32").each(["shared", "private"])(
    "is none when its %s partition leads elsewhere",
    async (partition) => {
      const vault = vaultIn("linked-vault");
      const store = vaultIn(`linked-store-${partition}`);
      expect(await goesOn(`vault: ${vault}`, { OPEN_SECOND_BRAIN_STORE_ROOT: store })).toBe(true);
      symlinkSync(join(FAR, partition), join(store, partition));
      expect(await goesOn(`vault: ${vault}`, { OPEN_SECOND_BRAIN_STORE_ROOT: store })).toBe(false);
    },
  );

  test("may lie anywhere when its config says so", async () => {
    expect(await goesOn(`vault: ${FAR}\nscratch_brain: true`)).toBe(true);
    expect(await goesOn(`vault: ${FAR}\nscratch_brain: false`)).toBe(false);
  });

  const writeStoreIdentity = (root: string): void => {
    mkdirSync(join(root, "shared"), { recursive: true });
    writeFileSync(
      join(root, "shared", STORE_IDENTITY_FILE),
      `${JSON.stringify({ store_id: TEST_STORE_ID, format: 1 })}\n`,
    );
  };

  test("is not a temporary store that a relocation marker moves to the account's store", async () => {
    accountHome = vaultIn("account-relocated");
    const accountStore = vaultIn("account-relocated-store");
    writeStoreIdentity(accountStore);
    const accountConfig = configPathFromEnv({
      platform: process.platform,
      home: accountHome,
      env: {},
    });
    mkdirSync(dirname(accountConfig), { recursive: true });
    writeFileSync(
      accountConfig,
      `vault: ${vaultIn("account-relocated-vault")}\nstore_root: ${accountStore}\n`,
    );
    try {
      const scratchStore = vaultIn("scratch-relocated-store");
      writeStoreIdentity(scratchStore);
      writeFileSync(
        join(scratchStore, STORE_RELOCATED_FILE),
        `${JSON.stringify({
          store_id: TEST_STORE_ID,
          to: accountStore,
          device: "dev-a",
          at: new Date(0).toISOString(),
          files: {},
        })}\n`,
      );
      const home = mkdtempSync(join(folder, "relocated-home-"));
      const config = join(home, "config.yaml");
      // The mark leaves the overlap with the account's store as the only reason to refuse.
      writeFileSync(
        config,
        `vault: ${vaultIn("scratch-relocated-vault")}\nscratch_brain: true\nagent_name: tester\n`,
      );
      const run = await runCli(["view", "accept", "x", "--apply", "y"], {
        env: {
          HOME: home,
          OPEN_SECOND_BRAIN_CONFIG: config,
          OPEN_SECOND_BRAIN_STORE_ROOT: scratchStore,
          ...NO_MARKS,
          OPEN_SECOND_BRAIN_SESSION_ROLE: "",
        },
      });
      expect(run.stdout + run.stderr).toContain("owner-only");
    } finally {
      accountHome = NO_HOME;
    }
  });

  test("is not a scratch config beside the account's device token map for a token write", async () => {
    accountHome = vaultIn("account-token");
    const accountConfig = configPathFromEnv({
      platform: process.platform,
      home: accountHome,
      env: {},
    });
    mkdirSync(dirname(accountConfig), { recursive: true });
    writeFileSync(accountConfig, `vault: ${vaultIn("account-token-vault")}\n`);
    try {
      const scratchConfig = join(dirname(accountConfig), "scratch.yaml");
      // The mark leaves the shared token-map path as the only reason to refuse.
      writeFileSync(
        scratchConfig,
        `vault: ${vaultIn("scratch-token-vault")}\nscratch_brain: true\nagent_name: tester\n`,
      );
      const home = mkdtempSync(join(folder, "token-home-"));
      const run = await runCli(["mcp", "token", "rotate", "--name", "mcp_token_ada"], {
        env: {
          HOME: home,
          OPEN_SECOND_BRAIN_CONFIG: scratchConfig,
          OPEN_SECOND_BRAIN_STORE_ROOT: join(home, "store"),
          ...NO_MARKS,
          OPEN_SECOND_BRAIN_SESSION_ROLE: "",
        },
      });
      expect(run.stderr).toStartWith("error: owner-only: ");
    } finally {
      accountHome = NO_HOME;
    }
  });

  test("is never the brain the account's own config names", async () => {
    const mine = vaultIn("mine");
    // The account of this test, with a config of its own in its home folder.
    accountHome = vaultIn("account");
    const config = configPathFromEnv({ platform: process.platform, home: accountHome, env: {} });
    mkdirSync(dirname(config), { recursive: true });
    writeFileSync(config, `vault: ${mine}\n`);
    try {
      for (const vault of [mine, join(mine, "notes"), dirname(mine)]) {
        for (const lines of [`vault: ${vault}`, `vault: ${vault}\nscratch_brain: true`]) {
          // oxlint-disable-next-line no-await-in-loop -- one run at a time
          expect(await goesOn(lines), lines).toBe(false);
        }
      }
      // The folder of the account's pages is a folder of its brain.
      writeFileSync(config, `vault: ${mine}\nview_target: ${vaultIn("my-pages")}\n`);
      const pages = `vault: ${vaultIn("other")}\nview_target: ${vaultIn("my-pages")}`;
      expect(await goesOn(`${pages}\nscratch_brain: true`)).toBe(false);
      // `~` in the account's config is the account's home, whatever HOME says.
      const tilde = join(accountHome, "vault");
      mkdirSync(tilde);
      writeFileSync(config, "vault: ~/vault\n");
      expect(await goesOn(`vault: ${tilde}\nscratch_brain: true`)).toBe(false);
      // Another vault that says it is a scratch one still is.
      expect(await goesOn(`vault: ${vaultIn("other")}\nscratch_brain: true`)).toBe(true);
      // A temporary folder that holds the account's home makes nothing scratch.
      expect(await goesOn(`vault: ${vaultIn("other")}`)).toBe(false);
    } finally {
      accountHome = NO_HOME;
    }
  });
});
