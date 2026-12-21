import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The door and the product read and write one store (design Decision 7,
 * "Product integration"): what the CLI creates and writes reads through
 * the door, what the door writes reads through a product command, the
 * MCP server of each configuration reads its own store and never the
 * other's, an unavailable switched store answers apart from an empty one,
 * and the view writer takes both handle shapes, refusing a per-call clock
 * on an engine handle.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { writePreference } from "../../../src/core/rules/preference.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { initStore as legacyInitStore } from "../../../src/core/store/store-init.ts";
import { openStore as legacyOpenStore } from "../../../src/core/store/store-open.ts";
import { storesStateDir } from "../../../src/core/store/store-paths.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { VIEW_WRITER_REQUEST_KIND } from "../../../src/core/view/constants.ts";
import {
  claimSeen,
  claimSettled,
  claimViewWriter,
  readViewWriter,
  releaseIfRequested,
  requestViewWriter,
} from "../../../src/core/view/writer.ts";
import {
  appendRecord,
  createStoreResources,
  openStore,
  openStoreReadOnly,
  parseHlc,
  readStreamRecords,
  StoreClosedError,
} from "../../../src/core/store-engine/index.ts";
import { switchDevice } from "../../core/brain/store-only/fixtures.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { mcpHarness } from "../../helpers/in-process-mcp.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
  initDoor,
  line,
  place,
  readContext,
  snapshot,
  writeContext,
} from "./fixtures.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();

const CLI_DEVICE = "dev-cli";
const DOOR_DEVICE = "dev-door";
const AGENT = "door-test";
/** What the protection refusal of a switched store that does not open says. */
const UNKNOWN_RULES = "could not be opened; the rules stored there are unknown";

/** The isolated machine of one CLI case: its config, vault, store root and state base. */
function cliMachine(prefix: string) {
  const base = mkTemp(prefix);
  const vault = join(base, "vault");
  mkdirSync(vault, { recursive: true });
  const config = join(base, "config.yaml");
  writeFileSync(config, `vault: ${vault}\n`);
  const env = {
    OPEN_SECOND_BRAIN_CONFIG: config,
    [STORE_ROOT_ENV]: join(base, "store"),
    O2B_DEVICE_ID: CLI_DEVICE,
    HOME: join(base, "home"),
    XDG_STATE_HOME: join(base, "state"),
    LOCALAPPDATA: join(base, "state"),
  };
  const where = {
    root: join(base, "store"),
    storesStateDir: storesStateDir({ platform: process.platform, home: env.HOME, env }),
  };
  return { vault, env, where };
}

describe("the CLI and the door on one store", () => {
  test("a CLI write reads through the door, and a door write reads through the CLI", async () => {
    const { vault, env, where } = cliMachine("o2b-door-product-cli-");
    expect((await runCli(["store", "init", "--json"], { env })).returncode).toBe(0);
    const principle = `Door proof ${where.root.length} keeps the otters fed.`;
    const feedback = await runCli(
      [
        "brain",
        "feedback",
        "--vault",
        vault,
        "--topic",
        "door-proof",
        "--signal",
        "positive",
        "--principle",
        principle,
      ],
      { env },
    );
    expect(feedback.returncode).toBe(0);

    const resources = createStoreResources();
    try {
      const reader = openStoreReadOnly(readContext(where, resources));
      try {
        const events = readStreamRecords(reader, "shared", { stream: "events" });
        expect(events.unreadable).toEqual([]);
        const signals = events.records.filter((r) => r.kind === "signal");
        expect(
          signals.map((r) => (r.body["frontmatter"] as Record<string, unknown>)["principle"]),
        ).toEqual([principle]);
      } finally {
        reader.close();
      }

      const writer = openStore(
        writeContext(where, { resources, device: DOOR_DEVICE, now: () => Date.now() }),
      );
      try {
        appendRecord(writer, {
          partition: "shared",
          stream: "settings",
          kind: VIEW_WRITER_REQUEST_KIND,
          agent: AGENT,
          body: { authority: "human", device: DOOR_DEVICE, force: true },
        });
      } finally {
        writer.close();
      }
    } finally {
      resources.close();
    }

    const shown = await runCli(["view", "writer", "--json"], { env });
    expect(shown.returncode).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({ writer: DOOR_DEVICE });
  });
});

/** A rule whose text names its own store, so a read of the other store cannot pass for it. */
const ruleOf = (marker: string) => `Rule ${marker}: feed the herons after the otters.`;

/**
 * A switched store at a root of its own holding one confirmed rule named
 * by `marker`, served by an MCP server over a configuration of its own.
 */
function servedStore(marker: string | null) {
  const harness = mcpHarness(mkTemp, { brain: false });
  const root = join(harness.root, "store");
  legacyInitStore({ root, partitions: ["shared", "private"] });
  const device = process.env["O2B_DEVICE_ID"]!;
  switchDevice(root, device);
  const previous = process.env[STORE_ROOT_ENV];
  const use = () => {
    process.env[STORE_ROOT_ENV] = root;
    forgetMachineStateCache();
  };
  use();
  if (marker !== null) {
    writePreference(
      harness.vault,
      {
        slug: `rule-${marker}`,
        topic: `rule-${marker}`,
        principle: ruleOf(marker),
        created_at: "2026-11-01T00:00:00Z",
        unconfirmed_until: "2026-11-02T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-11-02T00:00:00Z",
        evidenced_by: ["[[sig-x]]"],
        confidence_value: 0.9,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
  }
  const restore = () => {
    if (previous === undefined) delete process.env[STORE_ROOT_ENV];
    else process.env[STORE_ROOT_ENV] = previous;
    forgetMachineStateCache();
  };
  return { harness, root, use, restore };
}

const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
});

describe("the MCP server of each configuration on its own store", () => {
  test("each server reads its own rule and never the other store's", async () => {
    const a = servedStore("alpha");
    restores.push(a.restore);
    const b = servedStore("beta");
    restores.push(b.restore);

    b.use();
    const fromB = await b.harness.call("brain_context", {});
    expect(fromB.isError).toBe(false);
    expect(fromB.text).toContain(ruleOf("beta"));
    expect(fromB.text).not.toContain(ruleOf("alpha"));

    a.use();
    const fromA = await a.harness.call("brain_context", {});
    expect(fromA.isError).toBe(false);
    expect(fromA.text).toContain(ruleOf("alpha"));
    expect(fromA.text).not.toContain(ruleOf("beta"));
  });

  test("an unavailable switched store is refused, while an empty one answers empty", async () => {
    const empty = servedStore(null);
    restores.push(empty.restore);
    const emptyContext = await empty.harness.call("brain_context", {});
    expect(emptyContext.isError).toBe(false);
    const emptyWrite = await empty.harness.call("brain_feedback", {
      topic: "tabs",
      principle: "Prefer tabs in makefiles.",
      signal: "positive",
    });
    expect(emptyWrite.isError).toBe(false);

    const gone = servedStore("gamma");
    restores.push(gone.restore);
    writeFileSync(join(gone.root, "private", "store.json"), "{");
    const goneWrite = await gone.harness.call("brain_feedback", {
      topic: "tabs",
      principle: "Prefer tabs in makefiles.",
      signal: "positive",
    });
    // The protection fails closed: the rules of a store that does not open
    // are unknown, which an empty store's answer never says.
    expect(goneWrite.isError).toBe(true);
    expect(goneWrite.text).toContain(UNKNOWN_RULES);
    expect(emptyContext.text).not.toContain(UNKNOWN_RULES);
    expect(emptyWrite.text).not.toContain(UNKNOWN_RULES);
  });
});

describe("the view writer takes both handle shapes", () => {
  const AT = Date.UTC(2026, 10, 6, 9);

  test("a legacy descriptor writes with the per-call clock", () => {
    const where = place(mkTemp, "o2b-door-view-legacy-");
    legacyInitStore({ root: where.root, partitions: ["shared"] });
    const store = legacyOpenStore({ root: where.root, device: CLI_DEVICE });
    const claim = claimViewWriter(store, { agent: AGENT, now: () => AT });
    expect(claim.claimed).toBe(true);
    if (!claim.claimed) return;
    expect(parseHlc(claim.record.record.hlc)!.physical).toBe(AT);
    expect(readViewWriter(store).writer).toBe(CLI_DEVICE);
  });

  test("an engine handle's refused per-call clock observes no clock and writes nothing", () => {
    const where = place(mkTemp, "o2b-door-view-engine-refused-");
    initDoor(where, { partitions: ["shared"] });
    // A peer's record the read would observe, raising this device's clock.
    appendShard(
      where.root,
      "shared",
      "settings/dev-peer/2026-11.jsonl",
      line({ device: "dev-peer", physical: AT + 5_000, id: 1, kind: "setting-set" }),
    );
    const resources = createStoreResources();
    const handle = openStore(
      writeContext(where, { resources, device: DOOR_DEVICE, now: () => AT }),
    );
    try {
      const before = snapshot(join(where.root, ".."));
      expect(() => claimViewWriter(handle, { agent: AGENT, now: () => AT })).toThrow(TypeError);
      expect(() =>
        requestViewWriter(handle, { agent: AGENT, now: () => AT, force: false }),
      ).toThrow(TypeError);
      expect(snapshot(join(where.root, ".."))).toEqual(before);
    } finally {
      handle.close();
      resources.close();
    }
  });

  /** A store whose door device holds the role and a peer asks for it, opened through the door. */
  function heldAndRequested(prefix: string) {
    const where = place(mkTemp, prefix);
    initDoor(where, { partitions: ["shared"] });
    const resources = createStoreResources();
    const handle = openStore(
      writeContext(where, { resources, device: DOOR_DEVICE, now: () => AT }),
    );
    expect(claimViewWriter(handle, { agent: AGENT }).claimed).toBe(true);
    const peer = legacyOpenStore({ root: where.root, device: CLI_DEVICE });
    requestViewWriter(peer, { agent: AGENT, force: false });
    return { where, resources, handle };
  }

  test("a refused per-call clock is never called, on a held role and before a release", () => {
    const { where, resources, handle } = heldAndRequested("o2b-door-view-engine-held-");
    let calls = 0;
    const now = () => {
      calls += 1;
      return AT;
    };
    try {
      const state = readViewWriter(handle);
      expect(state.writer).toBe(DOOR_DEVICE);
      expect(state.pending).not.toBeNull();
      const before = snapshot(join(where.root, ".."));
      expect(() => claimViewWriter(handle, { agent: AGENT, now })).toThrow(TypeError);
      expect(() => requestViewWriter(handle, { agent: AGENT, now, force: false })).toThrow(
        TypeError,
      );
      expect(() => releaseIfRequested(handle, state, { agent: AGENT, now })).toThrow(TypeError);
      expect(calls).toBe(0);
      expect(snapshot(join(where.root, ".."))).toEqual(before);
    } finally {
      handle.close();
      resources.close();
    }
  });

  test("a closed engine handle is refused before any view-writer read or write", () => {
    const { where, resources, handle } = heldAndRequested("o2b-door-view-engine-closed-");
    const state = readViewWriter(handle);
    handle.close();
    try {
      const before = snapshot(join(where.root, ".."));
      const calls: Array<() => unknown> = [
        () => readViewWriter(handle),
        () => claimViewWriter(handle, { agent: AGENT }),
        () => requestViewWriter(handle, { agent: AGENT, force: false }),
        () => requestViewWriter(handle, { agent: AGENT, force: true }),
        () => releaseIfRequested(handle, state, { agent: AGENT }),
        () => claimSettled(handle, state),
        () => claimSeen(handle, state),
      ];
      for (const call of calls) expect(call).toThrow(StoreClosedError);
      expect(snapshot(join(where.root, ".."))).toEqual(before);
    } finally {
      resources.close();
    }
  });

  test("an engine handle writes with its open context's clock and refuses a per-call clock", () => {
    const where = place(mkTemp, "o2b-door-view-engine-");
    initDoor(where, { partitions: ["shared"] });
    const resources = createStoreResources();
    const handle = openStore(
      writeContext(where, { resources, device: DOOR_DEVICE, now: () => AT }),
    );
    try {
      expect(() => claimViewWriter(handle, { agent: AGENT, now: () => AT })).toThrow(TypeError);
      expect(readViewWriter(handle).writer).toBeNull();
      const claim = claimViewWriter(handle, { agent: AGENT });
      expect(claim.claimed).toBe(true);
      if (!claim.claimed) return;
      expect(parseHlc(claim.record.record.hlc)!.physical).toBe(AT);
      expect(readViewWriter(handle).writer).toBe(DOOR_DEVICE);
    } finally {
      handle.close();
      resources.close();
    }
  });
});
