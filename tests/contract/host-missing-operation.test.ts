/**
 * An operation the caller owes and left out is refused by its name at every
 * entry of the install module and of maintenance, before a host file, a vault
 * or a store is written, and no catch on the way turns the refusal into
 * another answer (`docs/modules/core/install.md`,
 * `docs/modules/core/maintenance.md`).
 *
 * The entries open the policy door, the dream door and the view themselves,
 * so the doors are stood in for here with the one member missing. The
 * entries run in this process on a scratch home, in the form that writes
 * nothing where a form of the command has one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import ts from "typescript-api";

import { openMaintenance } from "../../src/core/maintenance/index.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { sourcesBelow } from "../helpers/shipped-sources.ts";

const root = mkdtempSync(join(os.tmpdir(), "o2b-host-missing-"));
const home = join(root, "home");
const vault = join(root, "vault");
const storeRoot = join(root, "store");
const configPath = join(root, "config.yaml");

const realOs = { ...os };
mock.module("node:os", () => ({ ...realOs, default: realOs, homedir: () => home }));

const policy = { ...(await import("../../src/core/brain/policy/index.ts")) };
const dream = { ...(await import("../../src/core/dream/index.ts")) };
const view = { ...(await import("../../src/core/view/index.ts")) };
const topics = { ...(await import("../../src/core/topics/index.ts")) };
const fixture = await import("../helpers/host-install-fixture.ts");
const { VIEW_WRITER_ON_CREATE, VIEW_WRITER_ROLE } = await import("../helpers/view-writer.ts");

/** The policy door whose `settingReads` lack the read of the install settings. */
function withholdInstallRead(): void {
  mock.module("../../src/core/brain/policy/index.ts", () => ({
    ...policy,
    openPolicy: (context: Parameters<typeof policy.openPolicy>[0]) => {
      const handle = policy.openPolicy(context);
      return {
        ...handle,
        groups: async (...names: Parameters<typeof handle.groups>) => ({
          ...(await handle.groups(...names)),
          loadInstallBlockSafe: undefined,
        }),
      };
    },
  }));
}

const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(
    configPath,
    `vault: "${vault}"\nagent_name: "claude-vps"\ntimezone: "UTC"\ndevice_id: "scratch"\n`,
  );
  const env = {
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
    // No host tool is on the path, so no adapter can start one.
    PATH: join(root, "no-tools"),
  };
  for (const [name, value] of Object.entries(env)) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  withholdInstallRead();
});

afterAll(() => {
  mock.module("../../src/core/brain/policy/index.ts", () => policy);
  mock.module("../../src/core/dream/index.ts", () => dream);
  mock.module("../../src/core/view/index.ts", () => view);
  mock.module("../../src/core/topics/index.ts", () => topics);
  mock.module("node:os", () => ({ ...realOs, default: realOs }));
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

/** The refusal of `call`, with everything below the scratch folder as it was. */
async function refusalOf(call: () => unknown): Promise<unknown> {
  const before = fixture.treeOf(root);
  const outcome = await (async () => await call())().catch((error: unknown) => error);
  expect(fixture.treeOf(root)).toEqual(before);
  expect(existsSync(storeRoot)).toBe(false);
  return outcome;
}

function expectMissing(outcome: unknown, member: string): void {
  expect(outcome).toBeInstanceOf(MissingOperationError);
  expect((outcome as Error).message).toContain(member);
}

const neverCalled = async (): Promise<never> => {
  throw new Error("the entry went on after the refusal");
};

const INSTALL_FORMS: ReadonlyArray<ReadonlyArray<string>> = [
  [],
  ["--check"],
  ["--friction"],
  ["--target", "cursor"],
  ["--target", "cursor", "--apply"],
];

const SETTING_ENTRIES: ReadonlyArray<{ name: string; call: () => Promise<unknown> }> = [
  ...INSTALL_FORMS.map((argv) => ({
    name: `the install command with ${argv.join(" ") || "no flag"}`,
    call: async () =>
      (await import("../../src/cli/install/install.ts")).cmdInstall(
        [...argv, "--config", configPath],
        { expectedTools: neverCalled },
      ),
  })),
  {
    name: "the removal of a target",
    call: async () =>
      (await import("../../src/cli/install/uninstall-target.ts")).cmdUninstallTarget([
        "--target",
        "cursor",
        "--apply",
        "--config",
        configPath,
      ]),
  },
  {
    name: "the interactive setup",
    call: async () => {
      const answers = [vault, "claude-vps", "UTC", "en"];
      return (await import("../../src/cli/install/init-interactive.ts")).runWizard({
        reader: { read: async () => answers.shift() ?? "none" },
        runner: neverCalled,
        stdout: fixture.quietOpts().stdout,
        stderr: fixture.quietOpts().stderr,
        configPath,
      });
    },
  },
  {
    name: "the setup of a target",
    call: async () =>
      (await import("../../src/cli/setup.ts")).cmdSetup(
        ["--target", "cursor", "--config", configPath],
        {
          cmdInit: neverCalled,
          runMcpProbe: neverCalled,
          expectedTools: neverCalled,
          runMain: neverCalled,
        },
      ),
  },
  {
    name: "the update of the installed targets",
    call: async () =>
      (await import("../../src/cli/update.ts")).cmdUpdate(["--dry-run", "--skip-store-migration"]),
  },
  ...["--check", "--token"].map((flag) => ({
    name: `the bootstrap of a target with ${flag}`,
    call: async () =>
      (await import("../../src/cli/bootstrap/run.ts")).cmdBootstrap([
        "--target",
        "opencode",
        "--agent",
        "reviewer",
        flag,
        "--config",
        configPath,
      ]),
  })),
  {
    name: "the hosts view of the wiring tool",
    call: async () => {
      const { WIRING_TOOLS } = await import("../../src/mcp/wiring-tools.ts");
      return WIRING_TOOLS[0]!.handler({ vault, configPath } as never, { view: "hosts" });
    },
  },
  {
    name: "the readiness probes",
    call: async () => {
      const readiness = await import("../../src/core/install/doctor-readiness.ts");
      return readiness.runReadinessProbes(
        { vault, configPath, config: {}, cwd: home } as never,
        readiness.DEFAULT_PROBES.filter(
          (probe) => probe.name === readiness.READINESS_PROBE.runtimeAdapterWiring,
        ),
      );
    },
  },
];

describe("an entry of install without the read of the install settings", () => {
  test("the scratch home stands in for the home of the machine", async () => {
    const { buildInstallEnv } = await import("../../src/core/install/env.ts");
    expect(buildInstallEnv({ vault, configPath, loadInstallBlockSafe: null }).home).toBe(home);
  });

  for (const { name, call } of SETTING_ENTRIES) {
    test(`${name} is refused by the name of the read and writes nothing`, async () => {
      expectMissing(await refusalOf(call), "loadInstallBlockSafe");
    });
  }

  test("an environment without the read refuses each payload, a plan and an update", async () => {
    const run = fixture.hostRun(join(root, "run"));
    const { loadInstallBlockSafe: _left, ...env } = run.env;
    const { carriesHostDimensions, payloadAsWritten } =
      await import("../../src/core/install/payload-host.ts");
    const { runUpdate } = await import("../../src/core/install/update.ts");
    const { defaultRegistry } = await import("../../src/core/install/registry.ts");
    const withSettings = fixture.FILE_ADAPTERS.filter(({ target }) =>
      carriesHostDimensions(target),
    );
    expect(withSettings.length).toBeGreaterThan(3);
    for (const adapter of withSettings) {
      expectMissing(
        await refusalOf(() => payloadAsWritten(adapter.target, run.payload, env)),
        "loadInstallBlockSafe",
      );
    }
    const cursor = defaultRegistry.get("cursor")!;
    expectMissing(await refusalOf(() => cursor.plan(run.payload, env)), "loadInstallBlockSafe");
    // An installed target reaches the hash of its payload, whose catch reports a bad setting.
    fixture.install(cursor, run);
    expectMissing(
      await refusalOf(() =>
        runUpdate(defaultRegistry, env, { dryRun: true, force: false, target: "cursor" }),
      ),
      "loadInstallBlockSafe",
    );
  });

  test("the check of a written fallback file is refused, never a report on the file", async () => {
    const run = fixture.hostRun(join(root, "copilot"));
    const { defaultRegistry } = await import("../../src/core/install/registry.ts");
    const copilot = defaultRegistry.get("copilot-cli")!;
    fixture.install(copilot, run);
    const { loadInstallBlockSafe: _left, ...env } = run.env;
    expectMissing(await refusalOf(() => copilot.verify(env)), "loadInstallBlockSafe");
  });

  test("a setting that cannot be read is still the error of its target", async () => {
    const run = fixture.hostRun(join(root, "broken"));
    const { runUpdate } = await import("../../src/core/install/update.ts");
    const { defaultRegistry } = await import("../../src/core/install/registry.ts");
    fixture.install(defaultRegistry.get("cursor")!, run);
    const env = {
      ...run.env,
      loadInstallBlockSafe: () => {
        throw new Error("unreadable settings");
      },
    };
    const { targets } = runUpdate(defaultRegistry, env, {
      dryRun: true,
      force: false,
      target: "cursor",
    });
    expect(targets.map((row) => row.status)).toEqual(["error"]);
  });
});

describe("the creation of a store without the claim of the view writer", () => {
  test("the creation itself, an init with no vault and the command refuse it by name", async () => {
    const bare = join(root, "bare.yaml");
    writeFileSync(bare, 'agent_name: "claude-vps"\ndevice_id: "scratch"\n');
    const { ensureBrainStore } = await import("../../src/core/install/init-store.ts");
    const { bootstrapBrain } = await import("../../src/core/install/init.ts");
    for (const call of [
      () => ensureBrainStore({ configPath: bare } as never),
      () => bootstrapBrain(null, { configPath: bare }),
    ]) {
      expectMissing(await refusalOf(call), "claimViewWriter");
    }
    // The claim of the dream owner is held the same way, before the store is made.
    const { claimViewWriter } = await view.openView().writer();
    for (const call of [
      () =>
        ensureBrainStore({
          configPath: bare,
          claimViewWriter,
          viewWriterRole: VIEW_WRITER_ROLE,
          dreamOwnerFor: { vault: null },
        } as never),
      () => bootstrapBrain(null, { configPath: bare, ...VIEW_WRITER_ON_CREATE }),
      // Asked before the configuration is looked for.
      () =>
        bootstrapBrain(null, { configPath: join(root, "absent.yaml"), ...VIEW_WRITER_ON_CREATE }),
    ]) {
      expectMissing(await refusalOf(call), "claimDreamOwnerOnCreate");
    }
    mock.module("../../src/core/view/index.ts", () => ({
      ...view,
      openView: () => ({
        ...view.openView(),
        writer: async () => ({ claimViewWriter: undefined }),
      }),
    }));
    const { cmdBrainInit } = await import("../../src/cli/brain/verbs/init.ts");
    expectMissing(await refusalOf(() => cmdBrainInit(["--config", bare])), "claimViewWriter");
  });
});

describe("the creation of a store without an operation of the view writer role", () => {
  test.each(["appendSetting", "assertClockShape", "readViewWriter"] as const)(
    "the creation itself, an init with no vault and the command refuse %s by name and make nothing",
    async (member) => {
      const bare = join(root, "bare.yaml");
      writeFileSync(bare, 'agent_name: "claude-vps"\ndevice_id: "scratch"\n');
      // The test before this one leaves the view without its member.
      mock.module("../../src/core/view/index.ts", () => view);
      const { ensureBrainStore } = await import("../../src/core/install/init-store.ts");
      const { bootstrapBrain } = await import("../../src/core/install/init.ts");
      const { claimViewWriter } = await view.openView().writer();
      const { claimDreamOwnerOnCreate } = await dream.openDream().creation();
      const viewWriterRole = {
        ...(await topics.openTopics().viewWriter()),
        [member]: undefined as never,
      };
      const creation = { configPath: bare, claimViewWriter, viewWriterRole };
      for (const call of [
        () => ensureBrainStore(creation),
        () => bootstrapBrain(null, { ...creation, claimDreamOwnerOnCreate }),
      ]) {
        expectMissing(await refusalOf(call), member);
      }
      mock.module("../../src/core/topics/index.ts", () => ({
        ...topics,
        openTopics: () => ({ ...topics.openTopics(), viewWriter: async () => viewWriterRole }),
      }));
      const { cmdBrainInit } = await import("../../src/cli/brain/verbs/init.ts");
      expectMissing(await refusalOf(() => cmdBrainInit(["--config", bare])), member);
      const { viewWriterRole: _left, ...without } = creation;
      expectMissing(await refusalOf(() => ensureBrainStore(without as never)), "viewWriterRole");
    },
  );
});

describe("the creation of a store without the claim of the dream owner", () => {
  test("the creation itself, an init with no vault and the command refuse it by name", async () => {
    const bare = join(root, "bare.yaml");
    writeFileSync(bare, 'agent_name: "claude-vps"\ndevice_id: "scratch"\n');
    const { claimViewWriter } = await view.openView().writer();
    const viewWriterRole = await topics.openTopics().viewWriter();
    // The test before this one leaves the topics without a member of the role.
    mock.module("../../src/core/topics/index.ts", () => topics);
    const { ensureBrainStore } = await import("../../src/core/install/init-store.ts");
    const { bootstrapBrain } = await import("../../src/core/install/init.ts");
    const creation = { configPath: bare, claimViewWriter, viewWriterRole };
    for (const call of [
      () => ensureBrainStore({ ...creation, dreamOwnerFor: { vault: null } } as never),
      () => bootstrapBrain(null, creation),
    ]) {
      expectMissing(await refusalOf(call), "claimDreamOwnerOnCreate");
    }
    mock.module("../../src/core/dream/index.ts", () => ({
      ...dream,
      openDream: () => ({
        ...dream.openDream(),
        creation: async () => ({ claimDreamOwnerOnCreate: undefined }),
      }),
    }));
    const { cmdBrainInit } = await import("../../src/cli/brain/verbs/init.ts");
    expectMissing(
      await refusalOf(() => cmdBrainInit(["--config", bare])),
      "claimDreamOwnerOnCreate",
    );
  });
});

/** The doors of `o2b init` with one operation missing from the group that holds it. */
const INIT_GAPS: ReadonlyArray<{ readonly member: string; readonly withhold: () => void }> = [
  {
    member: "claimViewWriter",
    withhold: () =>
      mock.module("../../src/core/view/index.ts", () => ({
        ...view,
        openView: () => ({
          ...view.openView(),
          writer: async () => ({ claimViewWriter: undefined }),
        }),
      })),
  },
  {
    member: "readViewWriter",
    withhold: () =>
      mock.module("../../src/core/topics/index.ts", () => ({
        ...topics,
        openTopics: () => ({
          ...topics.openTopics(),
          viewWriter: async () => ({
            ...(await topics.openTopics().viewWriter()),
            readViewWriter: undefined,
          }),
        }),
      })),
  },
  {
    member: "claimDreamOwnerOnCreate",
    withhold: () =>
      mock.module("../../src/core/dream/index.ts", () => ({
        ...dream,
        openDream: () => ({
          ...dream.openDream(),
          creation: async () => ({ claimDreamOwnerOnCreate: undefined }),
        }),
      })),
  },
];

describe("`o2b init` without an operation the creation of its store needs", () => {
  beforeEach(() => {
    mock.module("../../src/core/view/index.ts", () => view);
    mock.module("../../src/core/topics/index.ts", () => topics);
    mock.module("../../src/core/dream/index.ts", () => dream);
  });

  for (const { member, withhold } of INIT_GAPS) {
    for (const [form, vaultArgs] of [
      ["with a new vault", ["--vault", join(root, "new-vault")]],
      ["with no vault", []],
    ] as const) {
      for (const held of [true, false]) {
        test(`${form} refuses ${member} before it ${held ? "changes" : "makes"} the machine config`, async () => {
          withhold();
          const config = join(root, held ? "held.yaml" : "absent.yaml");
          if (held) writeFileSync(config, 'agent_name: "before"\ndevice_id: "scratch"\n');
          const { cmdInit } = await import("../../src/cli/dispatch.ts");
          const argv = [...vaultArgs, "--agent-name", "after", "--timezone", "UTC"];
          const call = () => cmdInit([...argv, "--config", config], neverCalled);
          expectMissing(await refusalOf(call), member);
          expect(existsSync(config)).toBe(held);
          if (held) expect(readFileSync(config, "utf8")).toContain('agent_name: "before"');
        });
      }
    }
  }
});

/** The members of the object handed to each call of `callee` in the shipped sources, by file. */
function handedTo(callee: string): Array<{ path: string; members: Map<string, string> }> {
  const calls: Array<{ path: string; members: Map<string, string> }> = [];
  for (const { path, text } of sourcesBelow("src")) {
    if (!text.includes(`${callee}(`)) continue;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.getText(source) === callee) {
        const members = new Map<string, string>();
        const argument = node.arguments[0];
        if (argument !== undefined && ts.isObjectLiteralExpression(argument)) {
          for (const member of argument.properties) {
            if (ts.isPropertyAssignment(member)) {
              members.set(member.name.getText(source), member.initializer.getText(source));
            } else if (ts.isShorthandPropertyAssignment(member)) {
              members.set(member.name.text, member.name.text);
            }
          }
        }
        calls.push({ path, members });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return calls;
}

/** The policy door whose `settingReads` lack `member`. */
function withholdSettingRead(member: string): void {
  mock.module("../../src/core/brain/policy/index.ts", () => ({
    ...policy,
    openPolicy: (context: Parameters<typeof policy.openPolicy>[0]) => {
      const handle = policy.openPolicy(context);
      return {
        ...handle,
        settingReads: async () => ({ ...(await handle.settingReads()), [member]: undefined }),
      };
    },
  }));
}

/** The entries of maintenance, each without one operation of its caller. */
const OWED_ENTRIES: ReadonlyArray<{ name: string; member: string; call: () => Promise<unknown> }> =
  [
    {
      name: "the plan of an upgrade",
      member: "loadBrainConfig",
      call: async () =>
        (await openMaintenance().upgrade()).planUpgrade(vault, configPath, {} as never),
    },
    {
      name: "an upgrade without a plan",
      member: "loadBrainConfig",
      call: async () => (await openMaintenance().upgrade()).applyUpgrade(vault, { configPath }),
    },
    {
      name: "the automatic upgrade, which records no failure for it",
      member: "loadBrainConfig",
      call: async () =>
        (await openMaintenance().upgrade()).runSelfHealUpgrade(vault, { configPath } as never),
    },
    {
      name: "the plan of an upgrade without the settings file of a new vault",
      member: "DEFAULT_BRAIN_CONFIG_YAML",
      call: async () =>
        (await openMaintenance().upgrade()).planUpgrade(vault, configPath, {
          loadBrainConfig: neverCalled,
        } as never),
    },
    {
      name: "an upgrade without a plan and without the settings file of a new vault",
      member: "DEFAULT_BRAIN_CONFIG_YAML",
      call: async () =>
        (await openMaintenance().upgrade()).applyUpgrade(vault, {
          configPath,
          loadBrainConfig: neverCalled,
        } as never),
    },
    {
      name: "the automatic upgrade without the settings file of a new vault",
      member: "DEFAULT_BRAIN_CONFIG_YAML",
      call: async () =>
        (await openMaintenance().upgrade()).runSelfHealUpgrade(vault, {
          configPath,
          loadBrainConfig: neverCalled,
        } as never),
    },
    {
      name: "the refresh of a vault without the search operations",
      member: "readDeviceId",
      call: async () =>
        (await openMaintenance().current()).ensureVaultCurrent(vault, {
          storeMigrationHost: neverCalled,
          searchOperations: {},
          configPath,
        } as never),
    },
    {
      name: "the refresh of a vault without the host of the migration",
      member: "store migration host",
      call: async () =>
        (await openMaintenance().current()).ensureVaultCurrent(vault, {
          configPath,
        } as never),
    },
  ];

describe("an entry of maintenance without an operation of its caller", () => {
  for (const { name, member, call } of OWED_ENTRIES) {
    test(`${name} is refused by name and writes nothing`, async () => {
      expectMissing(await refusalOf(call), member);
    });
  }

  test("the worker of the automatic upgrade is refused by name and leaves no failure record", async () => {
    const { cmdBrainUpgrade } = await import("../../src/cli/brain/verbs/upgrade.ts");
    withholdSettingRead("loadBrainConfig");
    try {
      const outcome = await refusalOf(() =>
        cmdBrainUpgrade(["--vault", vault, "--self-heal", "token"]),
      );
      expectMissing(outcome, "loadBrainConfig");
    } finally {
      withholdInstallRead();
    }
  });
});

describe("every caller", () => {
  test("of the install environment passes the read, or says that its run asks for no setting", () => {
    const callers = handedTo("buildInstallEnv");
    for (const { path, members } of callers) {
      expect([path, members.has("loadInstallBlockSafe")]).toEqual([path, true]);
    }
    expect([...new Set(callers.map(({ path }) => path))].toSorted()).toEqual([
      "src/cli/aider.ts",
      "src/cli/bootstrap/run.ts",
      "src/cli/dispatch.ts",
      "src/cli/install/init-interactive.ts",
      "src/cli/install/install.ts",
      "src/cli/install/uninstall-target.ts",
      "src/cli/setup.ts",
      "src/cli/update.ts",
      "src/core/install/doctor-readiness.ts",
      "src/mcp/wiring-tools.ts",
    ]);
    const without = callers.filter(({ members }) => members.get("loadInstallBlockSafe") === "null");
    expect(without.map(({ path }) => path).toSorted()).toEqual([
      "src/cli/aider.ts",
      "src/cli/bootstrap/run.ts",
    ]);
  });

  test("of the creation of a store passes the claim", () => {
    const callers = handedTo("ensureBrainStore");
    expect(callers.map(({ path }) => path).toSorted()).toEqual([
      "src/cli/dispatch.ts",
      "src/cli/store-migration-host.ts",
      "src/core/install/init.ts",
    ]);
    for (const { path, members } of callers) {
      expect([path, members.has("claimViewWriter")]).toEqual([path, true]);
      expect([path, members.has("viewWriterRole")]).toEqual([path, true]);
    }
    // The migration moves a brain that exists, so it asks for no dream owner.
    const newBrains = callers.filter(({ members }) => members.has("dreamOwnerFor"));
    expect(newBrains.map(({ path }) => path).toSorted()).toEqual([
      "src/cli/dispatch.ts",
      "src/core/install/init.ts",
    ]);
    for (const { path, members } of newBrains) {
      expect([path, members.get("dreamOwnerFor")]).toEqual([
        path,
        expect.stringContaining("claimDreamOwnerOnCreate"),
      ]);
    }
  });
});
