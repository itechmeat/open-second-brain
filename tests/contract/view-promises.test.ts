/**
 * The seven promises of the contract page of the human view, exercised
 * through the door of `core/view` only. Every store and view folder is
 * temporary and every instant is supplied. The cases behind each promise
 * are in `tests/core/view/`; the last one runs in full over two brains in
 * `view-two-vaults.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openTopics, VIEW_WRITER_REQUEST_KIND } from "../../src/core/topics/index.ts";
import { openView, type ViewPassReport } from "../../src/core/view/index.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../src/core/migration-gate.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { resetFreezeMarkerCache } from "../../src/core/store/freeze-gate.ts";
import { resetVaultIdentityPins } from "../../src/core/brain/vault-identity.ts";
import { sha256Hex } from "../../src/core/integrity/index.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { forgetMachineStateCache } from "../../src/core/state/machine-state.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { partitionRecords } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv } from "../core/store/fixtures/store-env.ts";
import { makeMachines, type Machines } from "../core/view/fixtures/machines.ts";
import { seedLogEvent, seedPreference } from "../core/view/fixtures/seed.ts";
import { treeEntries } from "../helpers/vault-digest.ts";
import { VIEW_PORTS } from "../helpers/view-ports.ts";

const view = await openView().groups("pass", "writer", "recover", "accept");
const role = await openTopics().viewWriter();

const T0 = Date.UTC(2026, 10, 7, 9, 0, 0);
const MINUTE = 60_000;
const PAGE = "about-me.md";

let machines: Machines | undefined;
let clock = T0;
const now = (): number => clock;

afterEach(() => {
  machines?.cleanup();
  machines = undefined;
});

/** The machines `devices` over one brain with `rules` rules; the first holds the writer role. */
function brain(devices: ReadonlyArray<string>, rules = 1): Machines {
  clock = T0;
  machines = makeMachines(devices, "o2b-view-promises-");
  const store = machines.open(devices[0]!);
  for (let i = 0; i < rules; i++) {
    seedPreference(store, T0 - MINUTE + i, `pref-r${i}`, {
      principle: `Rule number ${i}.`,
      status: "confirmed",
    });
  }
  view.claimViewWriter(store, { agent: "t", now, role });
  machines.sync();
  return machines;
}

function pass(m: Machines, device = "dev-a", more: object = {}): ViewPassReport {
  clock += MINUTE;
  return view.runViewPass(m.open(device), {
    ...VIEW_PORTS,
    target: m.view(device),
    vault: null,
    agent: "t",
    now,
    ...more,
  });
}

/** A brain whose first machine has rendered its pages. */
function rendered(rules = 1, devices: ReadonlyArray<string> = ["dev-a"]): Machines {
  const m = brain(devices, rules);
  // A fresh claim waits for one catch-up.
  expect(pass(m).status).toBe("waiting-for-claim");
  expect(pass(m).status).toBe("rendered");
  return m;
}

const pageOf = (m: Machines, page = PAGE): string => join(m.view("dev-a"), page);
const text = (path: string): string => readFileSync(path, "utf8");
const pageStatus = (report: ViewPassReport, page = PAGE): string | undefined =>
  report.status === "rendered" ? report.pages.find((p) => p.page === page)?.status : report.status;

function reword(m: Machines, from: string, to: string): void {
  expect(text(pageOf(m))).toContain(from);
  writeFileSync(pageOf(m), text(pageOf(m)).replace(from, to));
}

const written = (store: StoreHandle): number => partitionRecords(store.root, "shared").length;

describe("the promises of core/view", () => {
  test("1. only the holder of the role writes pages, and an agent cannot move the role", () => {
    const m = brain(["dev-a", "dev-b"]);
    pass(m);
    expect(pass(m, "dev-b")).toMatchObject({ status: "not-writer", writer: "dev-a" });
    expect(existsSync(m.view("dev-b"))).toBe(false);

    const b = m.open("dev-b");
    const ask = (authority: string): void =>
      void appendRecord(
        b,
        {
          partition: "shared",
          stream: "settings",
          kind: VIEW_WRITER_REQUEST_KIND,
          agent: "t",
          body: { authority, device: "dev-b", force: true },
        },
        { now },
      );
    ask("agent");
    expect(role.readViewWriter(b, now).writer).toBe("dev-a");
    ask("human");
    expect(role.readViewWriter(b, now).writer).toBe("dev-b");
  });

  test("2. a page is a function of the store, and a repeated pass writes nothing", () => {
    const m = rendered(3, ["dev-a", "dev-b"]);
    const store = m.open("dev-a");
    const before = {
      records: written(store),
      at: statSync(pageOf(m)).mtimeMs,
      page: text(pageOf(m)),
    };
    expect(pageStatus(pass(m))).toBe("unchanged");
    expect({
      records: written(store),
      at: statSync(pageOf(m)).mtimeMs,
      page: text(pageOf(m)),
    }).toEqual(before);
    // Another machine that gets the same records and the role renders the same bytes.
    const b = m.open("dev-b");
    m.sync();
    view.requestViewWriter(b, { agent: "t", force: true, now, role });
    pass(m, "dev-b");
    expect(pass(m, "dev-b").status).toBe("rendered");
    expect(text(join(m.view("dev-b"), PAGE))).toBe(before.page);
  });

  test("3. private text reaches no page, and a private edit no shared shard", () => {
    const m = brain(["dev-a"]);
    const store = m.open("dev-a");
    seedLogEvent(store, T0 - 5, "note", { text: "Call tamarisk on Friday" });
    seedLogEvent(store, T0 - 4, "note", { text: "Call <private>juniper</private> on Friday" });
    pass(m);
    pass(m);
    const pages = [...treeEntries(m.view("dev-a")).keys()]
      .filter((rel) => rel.endsWith(".md"))
      .map((rel) => text(join(m.view("dev-a"), rel)))
      .join("\n");
    expect(pages).toContain("tamarisk");
    expect(pages).not.toContain("juniper");

    reword(m, "- Rule number 0.", "- Rule <private>rowan</private> number 0.");
    pass(m);
    expect(JSON.stringify(partitionRecords(store.root, "shared"))).not.toContain("rowan");
  });

  test("4. an edit is kept before its page is replaced, and a large deletion waits for the owner", () => {
    const m = rendered(10);
    const store = m.open("dev-a");
    reword(m, "- Rule number 0.", "- Rule number 0, in my words.");
    pass(m);
    expect(text(pageOf(m))).toContain("- Rule number 0, in my words.");
    const human = partitionRecords(store.root, "shared").filter(
      (r) => r.kind === "preference-set" && r.body["authority"] === "human",
    );
    expect(JSON.stringify(human)).toContain("in my words");

    const kept = text(pageOf(m)).split("\n");
    writeFileSync(pageOf(m), kept.filter((l) => !/^- Rule number [1-8]\./u.test(l)).join("\n"));
    pass(m);
    expect(text(pageOf(m))).toContain("- Rule number 4.");
    const large = view.keptLargeEdit(store, PAGE, VIEW_PORTS.topics, now);
    if (!view.isLargeEdit(large)) throw new Error(large.reason);
    expect(large.counts.retired).toBe(8);
    expect(view.listReplacedVersions(store, PAGE, now).map((v) => v.id)).toContain(large.id);
    view.applyLargeEdit(store, PAGE, large.id, VIEW_PORTS.topics, {
      agent: "owner",
      vault: null,
      now,
    });
    pass(m);
    expect(text(pageOf(m))).not.toContain("- Rule number 4.");
  });

  test("5. pages stay in the view folder, and a file of the person is not taken over", () => {
    const m = rendered();
    const own = "My own notes.\n";
    const outside = join(m.view("dev-a"), "..", "outside.md");
    rmSync(pageOf(m, "pulse.md"), { force: true });
    writeFileSync(pageOf(m, "pulse.md"), own);
    writeFileSync(outside, own);
    // A render record of another device, whole in every other field, names a
    // file beside the view folder and the bytes that file holds.
    const store = m.open("dev-a");
    const real = partitionRecords(store.root, "shared").find((r) => r.kind === "view-render");
    expect(typeof real?.body["base"]).toBe("string");
    appendRecord(
      store,
      {
        partition: "shared",
        stream: "log",
        kind: "view-render",
        agent: "t",
        body: { ...real!.body, page: "topics/../../outside.md", sum: sha256Hex(own) },
      },
      { now: () => T0 - 1 },
    );
    pass(m);
    expect(pageStatus(pass(m), "pulse.md")).toBe("refused");
    expect(text(pageOf(m, "pulse.md"))).toBe(own);
    expect(text(outside)).toBe(own);
  });

  test("6. a stopped vault takes no edit and changes only in its pages, and a late pass defers whole pages", async () => {
    const m = rendered();
    const before = treeEntries(m.view("dev-a"));
    const late = pass(m, "dev-a", { shouldStop: () => true });
    if (late.status !== "rendered") throw new Error(late.status);
    expect(late.pages.length).toBeGreaterThan(0);
    expect(late.pages.every((p) => p.status === "deferred")).toBe(true);
    expect(treeEntries(m.view("dev-a"))).toEqual(before);

    const env = makeStoreEnv("o2b-view-promises-frozen-", { dualWrite: false, legacyTree: true });
    const forget = (): void => {
      forgetMachineStateCache();
      resetFreezeMarkerCache();
      resetVaultIdentityPins();
    };
    try {
      // A machine that keeps its pages: only the view sees the stop here.
      forget();
      const store = openStore({ root: env.storeRoot, device: "dev-a" });
      seedPreference(store, T0 - MINUTE, "pref-a", { principle: "Rule A.", status: "confirmed" });
      view.claimViewWriter(store, { agent: "t", role });
      const target = join(env.parent, "view");
      const run = (): ViewPassReport =>
        view.runViewPass(store, { ...VIEW_PORTS, target, vault: env.vault, agent: "t" });
      run();
      expect(run().status).toBe("rendered");

      seedPreference(store, T0, "pref-b", { principle: "Rule B.", status: "confirmed" });
      holdMigrationGate(env.vault, "run-view-promises");
      forget();
      const held = treeEntries(env.vault);
      expect(run().status).toBe("rendered");
      expect(text(join(target, PAGE))).toContain("- Rule B.");
      expect(treeEntries(env.vault)).toEqual(held);
      releaseMigrationGate(env.vault, "run-view-promises");
      forget();

      const edited = text(join(target, PAGE)).replace("- Rule A.", "- Rule A, in my words.");
      writeFileSync(join(target, PAGE), edited);
      const policy = openPolicy({
        vault: env.vault,
        configPath: env.configPath,
        deviceProvider: () => "dev-a",
      });
      (await policy.freeze()).freezeVault({ agent: "@operator", reason: "hold" });
      expect(run).toThrow(/frozen/u);
      expect(text(join(target, PAGE))).toBe(edited);
      expect(JSON.stringify(partitionRecords(env.storeRoot, "shared"))).not.toContain(
        "in my words",
      );
    } finally {
      env.cleanup();
      forget();
    }
  });

  test("7. a missing operation is refused by name before any effect, and brains stay apart", () => {
    const m = brain(["dev-a"]);
    const before = treeEntries(m.parent);
    for (const member of ["foldRuleSubjects", "heldBackFromAboutMe", "PERSON_FACETS"]) {
      const rules = { ...VIEW_PORTS.rules, [member]: undefined } as never;
      const refused = (): unknown => pass(m, "dev-a", { rules });
      expect(refused).toThrow(MissingOperationError);
      expect(refused).toThrow(member);
    }
    for (const member of Object.keys(VIEW_PORTS.topics)) {
      const topics = { ...VIEW_PORTS.topics, [member]: undefined } as never;
      const refused = (): unknown => pass(m, "dev-a", { topics });
      expect(refused).toThrow(MissingOperationError);
      expect(refused).toThrow(member);
    }
    for (const member of ["appendSetting", "assertClockShape", "readViewWriter"]) {
      const incomplete = { ...role, [member]: undefined } as never;
      const store = m.open("dev-a");
      for (const refused of [
        () => view.claimViewWriter(store, { agent: "t", now, role: incomplete }),
        () => view.requestViewWriter(store, { agent: "t", now, force: false, role: incomplete }),
      ]) {
        expect(refused).toThrow(MissingOperationError);
        expect(refused).toThrow(member);
      }
    }
    expect(treeEntries(m.parent)).toEqual(before);

    const one = makeMachines(["dev-a"], "o2b-view-promises-one-");
    const two = makeMachines(["dev-a"], "o2b-view-promises-two-");
    try {
      const all: ReadonlyArray<readonly [Machines, string]> = [
        [one, "maple"],
        [two, "birch"],
      ];
      for (const [brainOf, word] of all) {
        const store = brainOf.open("dev-a");
        seedPreference(store, T0 - MINUTE, "pref-a", {
          principle: `Only ${word}.`,
          status: "confirmed",
        });
        view.claimViewWriter(store, { agent: "t", now, role });
      }
      for (let turn = 0; turn < 2; turn++) for (const [brainOf] of all) pass(brainOf);
      for (const [brainOf, word] of all) {
        const other = word === "maple" ? "birch" : "maple";
        expect(text(pageOf(brainOf))).toContain(`Only ${word}.`);
        expect(text(pageOf(brainOf))).not.toContain(other);
      }
    } finally {
      one.cleanup();
      two.cleanup();
    }
  });
});
