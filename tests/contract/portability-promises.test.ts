/**
 * Promises 2 to 7 of the portability contract page, exercised through the
 * door of `core/brain/portability` only; promise 1, the bytes of the
 * formats, is held by `portability-formats.test.ts`. Every vault is
 * temporary with a configuration of its own, and the property tests use a
 * fixed seed.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { openPortability } from "../../src/core/brain/portability/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { withOperationPrivacy } from "../../src/core/store/operation-scope.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { compress, expand } from "../../src/core/text/index.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv } from "../core/store/fixtures/store-env.ts";
import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { testPortabilityPolicy as policy } from "../helpers/portability-policy.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { digestVaultTree } from "../helpers/vault-digest.ts";

setDefaultTimeout(60_000);

const portability = await openPortability().groups(
  "bank",
  "bankImport",
  "graph",
  "knowledgePack",
  "okf",
  "pointer",
  "preferences",
  "profiles",
  "recallSources",
);
const { moveToRetired, writePreference } = await openRules().preferences();

const mkTemp = tempDirs();
const SEED = 20261222;
const NOW = new Date("2026-06-15T12:00:00.000Z");
const VAULT_NAME = "portability-fixture";

afterEach(() => setSystemTime());

/** One vault with a configuration of its own. */
interface Place {
  readonly root: string;
  readonly vault: string;
  readonly configPath: string;
}

function place(): Place {
  const root = mkTemp("o2b-portability-promises-");
  const vault = join(root, VAULT_NAME);
  const configPath = join(root, "config.yaml");
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
  writeFileSync(configPath, `vault: ${vault}\nagent_name: fixture-agent\n`, "utf8");
  return { root, vault, configPath };
}

/** A place whose machine switched: its rules live in a store of its own. */
interface SwitchedPlace extends Place {
  readonly storeRoot: string;
}

const DEVICE = "dev-a";

function switchedPlace(): SwitchedPlace {
  const root = mkTemp("o2b-portability-store-");
  const vault = join(root, VAULT_NAME);
  const configPath = join(root, "config.yaml");
  const storeRoot = join(root, "store");
  mkdirSync(vault);
  writeFileSync(configPath, `vault: ${vault}\nagent_name: fixture-agent\n`, "utf8");
  initStore({ root: storeRoot, partitions: ["shared", "private"] });
  switchDevice(storeRoot, DEVICE);
  return { root, vault, configPath, storeRoot };
}

/** Run `run` with the store and the configuration of `p`, restoring the environment after. */
function inStoreOf<T>(p: SwitchedPlace, run: () => T): T {
  const values = {
    [STORE_ROOT_ENV]: p.storeRoot,
    OPEN_SECOND_BRAIN_CONFIG: p.configPath,
    O2B_DEVICE_ID: DEVICE,
  };
  const saved = Object.keys(values).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, values);
  try {
    return run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function put({ vault }: Place, rel: string, text: string): void {
  const path = join(vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
  utimesSync(path, NOW, NOW);
}

const read = ({ vault }: Place, rel: string): string => readFileSync(join(vault, rel), "utf8");
const has = ({ vault }: Place, rel: string): boolean => existsSync(join(vault, rel));
const ruleFile = (slug: string): string => `Brain/preferences/pref-${slug}.md`;

type RuleInput = Parameters<typeof writePreference>[1];

/** Write the confirmed rule `slug`, or a variant of it. */
function rule(p: Place, slug: string, over: Partial<RuleInput> = {}): void {
  writePreference(
    p.vault,
    {
      slug,
      topic: slug,
      principle: `rule ${slug}: name the artifact it governs`,
      created_at: "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-08T00:00:00Z",
      status: "confirmed",
      confirmed_at: "2026-05-02T00:00:00Z",
      evidenced_by: [],
      ...over,
    },
    {
      policy,
      platformDirsEnv: processDirsEnv(),
      configPath: p.configPath,
      overwrite: true,
    },
  );
  utimesSync(join(p.vault, ruleFile(slug)), NOW, NOW);
}

/** Add an informal marker to a written rule, as an operator does by hand. */
function mark(p: Place, rel: string, line: string): void {
  put(p, rel, read(p, rel).replace(/^---\n/, `---\n${line}\n`));
}

const exportBank = (p: Place, includeReserved = false) =>
  portability.exportBankBundleDetailed(p.vault, { policy, includeReserved }).bundle;

function importBank(p: Place, bundle: object, trustedRestore = false) {
  return portability.importBankBundle(
    p.vault,
    JSON.parse(JSON.stringify(bundle)) as never,
    { policy, platformDirsEnv: processDirsEnv(), mode: "skip", trustedRestore },
    p.configPath,
  );
}

const importGraph = (p: Place, graph: object) =>
  portability.importVaultGraph(p.vault, JSON.parse(JSON.stringify(graph)) as never, {
    platformDirsEnv: processDirsEnv(),
    configPath: p.configPath,
    policy,
  });

const okfBundle = ({ vault }: Place) =>
  portability.buildOkfBundleFromPages(
    vault,
    portability.collectOkfPages(vault),
    portability.buildLog(vault),
  );

/** Seal the selection as the pack `name` in a folder of its own, and return the folder. */
function packOf(p: Place, name: string, selectors: ReadonlyArray<string>): string {
  const selected = portability.selectKnowledgePack(p.vault, selectors, { policy });
  const sealed = portability.sealKnowledgePack({
    name,
    version: "1",
    selection: selected.selection,
    okfManifest: selected.okfManifest,
    pageFiles: selected.pageFiles,
    preferences: selected.preferences,
    now: NOW,
  });
  const dir = join(p.root, `pack-${name}`);
  portability.writeOkfBundle(dir, { manifest: selected.okfManifest, files: sealed.files });
  return dir;
}

const install = (p: Place, dir: string) =>
  portability.installKnowledgePack(
    p.vault,
    portability.readKnowledgePack(dir),
    { policy, platformDirsEnv: processDirsEnv(), now: NOW },
    p.configPath,
  );

const uninstall = (p: Place, name: string, confirm: boolean) =>
  portability.uninstallKnowledgePack(p.vault, name, SNAPSHOT_GATE, {
    policy,
    platformDirsEnv: processDirsEnv(),
    configPath: p.configPath,
    confirm,
    now: NOW,
  });

const installed = (p: Place) =>
  portability
    .listInstalledKnowledgePacks(p.vault, policy)
    .map((pack) => ({ name: pack.name, paths: pack.entries.map((e) => e.path).toSorted() }));

describe("promise 2: an export does not depend on listing order", () => {
  test("two vaults that receive the same content in different orders export the same bytes", async () => {
    const name = fc.stringMatching(/^[a-z]{3,8}$/);
    const content = fc.uniqueArray(
      fc.record({ kind: fc.constantFrom("page", "rule"), name, text: name }),
      { minLength: 2, maxLength: 6, selector: (item) => `${item.kind}:${item.name}` },
    );
    const everyExport = (p: Place): string =>
      JSON.stringify([
        portability.exportPreferencesJson(p.vault, policy),
        portability.exportPreferencesLlmsTxtDetailed(p.vault, policy),
        exportBank(p),
        portability.exportVaultGraph(p.vault),
        okfBundle(p),
        portability.selectKnowledgePack(p.vault, ["tag:demo"], { policy }),
      ]);
    await fc.assert(
      fc.property(
        content.chain((items) =>
          fc.tuple(
            fc.constant(items),
            fc.shuffledSubarray(items, { minLength: items.length, maxLength: items.length }),
          ),
        ),
        (orders) => {
          setSystemTime(NOW);
          const [first, second] = orders.map((items) => {
            const p = place();
            put(p, "Notes/always.md", "---\ntitle: Always\ntags: [demo]\n---\nHere.\n");
            for (const item of items) {
              if (item.kind === "rule") rule(p, item.name, { principle: `keep ${item.text}` });
              else {
                put(
                  p,
                  `Notes/${item.name}.md`,
                  `---\ntitle: ${item.name}\ntags: [demo]\nupdated_at: 2026-06-01T10:00:00Z\n---\n[[${item.text}]] and [[always]]\n`,
                );
              }
            }
            const text = everyExport(p);
            expect(everyExport(p)).toBe(text);
            return text;
          });
          expect(second).toBe(first!);
        },
      ),
      { seed: SEED, numRuns: 15 },
    );
  });
});

describe("promise 3: round trips preserve content", () => {
  test("expand of compress returns its input", async () => {
    const piece = fc.oneof(
      fc.string(),
      fc.constantFrom("\u00a7", "`a  b`", "```\n x   y\n```\n", "\n\n\n\n", "          ", "\t"),
    );
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 12 }), (pieces) => {
        const text = pieces.join("");
        expect(expand(compress(text))).toBe(text);
      }),
      { seed: SEED, numRuns: 300 },
    );
  });

  test("a graph with single-target relations comes back equal", () => {
    const from = place();
    put(from, "Notes/A.md", '---\ntitle: A\nextends: "[[B]]"\n---\nSee [[C]].\n');
    put(from, "Notes/B.md", "---\ntitle: B\n---\nSee [[A]].\n");
    put(from, "Deep/C.md", '---\ntitle: C\nrelated: "[[A]]"\n---\nLeaf.\n');
    const graph = portability.exportVaultGraph(from.vault);
    expect(
      graph.nodes.map((n) => n.relations).filter((r) => Object.keys(r).length > 0),
    ).toHaveLength(2);
    const to = place();
    expect(importGraph(to, graph).created).toHaveLength(3);
    expect(portability.exportVaultGraph(to.vault)).toEqual(graph);
  });

  test("a relation with two targets comes back as links to both", () => {
    const from = place();
    put(from, "Notes/A.md", '---\ntitle: A\nrelated: ["[[B]]", "[[C]]"]\n---\nBody.\n');
    const graph = portability.exportVaultGraph(from.vault);
    expect(graph.nodes[0]!.relations["related"]).toHaveLength(2);
    const to = place();
    importGraph(to, graph);
    const [node] = portability.exportVaultGraph(to.vault).nodes;
    expect(node!.links).toEqual(expect.arrayContaining(["B", "C"]));
    expect(node!.relations["related"]).toBeUndefined();
  });

  test("a trusted restore exports the same rows, apart from the fields it names", () => {
    const from = place();
    rule(from, "alpha", { applied_count: 3, pinned: true });
    rule(from, "beta", { scope: "writing" });
    const bundle = exportBank(from);
    const to = place();
    const result = importBank(to, bundle, true);
    expect(result.preferences.failed).toEqual([]);
    const lost = new Set<string>(result.preferences.fieldsNotRestored);
    const kept = (rows: ReadonlyArray<object>) =>
      rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !lost.has(key))));
    expect(kept(exportBank(to).preferences)).toEqual(kept(bundle.preferences));
  });

  test("a default import lands a confirmed rule as a fresh trial", () => {
    const from = place();
    rule(from, "alpha");
    const to = place();
    const { preferences } = importBank(to, exportBank(from));
    expect(preferences.restored).toEqual(["pref-alpha"]);
    expect(preferences.demotedToUnconfirmed).toEqual(["pref-alpha"]);
    const [row] = exportBank(to).preferences;
    expect(row!.status).toBe("unconfirmed");
    expect(Date.parse(row!.unconfirmed_until)).toBeGreaterThan(Date.now());
  });

  test("a row that meets a newer or a divergent record is refused and leaves it alone", () => {
    const from = place();
    rule(from, "alpha", { revision: 5 });
    rule(from, "beta", { revision: 5 });
    const bundle = exportBank(from);
    for (const [revision, principle] of [
      [7, "the newer rule this vault already holds"],
      [5, "another rule that shares the revision"],
    ] as const) {
      const to = place();
      rule(to, "alpha", { revision, principle });
      const before = read(to, ruleFile("alpha"));
      const { preferences } = importBank(to, bundle);
      expect(preferences.failed.map(({ id, reason }) => [id, reason])).toEqual([
        ["pref-alpha", "revision_conflict"],
      ]);
      expect(read(to, ruleFile("alpha"))).toBe(before);
      expect(preferences.restored).toEqual(["pref-beta"]);
      expect(preferences.carried).toBe(
        preferences.restored.length + preferences.kept.length + preferences.failed.length,
      );
    }
  });

  test("a default import leaves a confirmed and a rejected rule as they are and names each", () => {
    const p = place();
    for (const slug of ["same", "other", "rejected", "gone"]) rule(p, slug);
    const { preferences: rows, ...rest } = exportBank(p);
    const bundle = {
      ...rest,
      preferences: rows.map((row) =>
        row.id === "pref-other" ? { ...row, principle: "other words", revision: 9 } : row,
      ),
    };
    for (const [slug, reason] of [
      ["rejected", "user-rejected"],
      ["gone", "stale-no-evidence"],
    ] as const) {
      moveToRetired(p.vault, join(p.vault, ruleFile(slug)), reason, {
        now: NOW,
        retired_by: "[[log]]",
      });
    }
    const before = [ruleFile("same"), ruleFile("other"), "Brain/retired/ret-rejected.md"].map(
      (rel) => [rel, read(p, rel)] as const,
    );

    const { preferences } = importBank(p, bundle);
    expect(preferences.kept).toEqual(["pref-same"]);
    expect(preferences.restored).toEqual(["pref-gone"]);
    expect(preferences.failed.map(({ id, reason }) => [id, reason]).toSorted()).toEqual([
      ["pref-other", "rule_held"],
      ["pref-rejected", "rule_retired_by_owner"],
    ]);
    expect(preferences.carried).toBe(4);
    for (const [rel, text] of before) expect(read(p, rel)).toBe(text);
    expect(has(p, ruleFile("rejected"))).toBe(false);
  });
});

describe("promise 4: denied content stays in the vault and is reported", () => {
  function reserved(): Place {
    const p = place();
    rule(p, "open");
    rule(p, "hidden", { principle: "the hidden principle" });
    mark(p, ruleFile("hidden"), "access: private");
    rule(p, "local", { principle: "the local principle" });
    mark(p, ruleFile("local"), "visibility: private");
    put(p, "Notes/open.md", "---\ntags: [demo]\n---\nOpen text.\n");
    put(p, "Notes/hidden.md", "---\ntags: [demo]\naccess: private\n---\nHidden text.\n");
    return p;
  }

  test("the shared exports leave a denied rule out and name its deny key", () => {
    const p = reserved();
    const json = portability.exportPreferencesJson(p.vault, policy);
    const llms = portability.exportPreferencesLlmsTxtDetailed(p.vault, policy);
    const bank = exportBank(p);
    for (const [carried, denied] of [
      [JSON.stringify(json.preferences), json.omitted],
      [llms.text, llms.omitted],
      [JSON.stringify(bank.preferences), bank.preferences_omitted],
    ] as const) {
      expect(carried).toContain("rule open");
      expect(carried).not.toContain("the hidden principle");
      expect(carried).not.toContain("the local principle");
      expect(denied?.map((d) => [d.id, d.denied_by])).toEqual([
        ["pref-hidden", "access"],
        ["pref-local", "visibility"],
      ]);
    }
  });

  test("a pack carries the open page and lists what it blocked, and an empty one fails", () => {
    const p = reserved();
    const selected = portability.selectKnowledgePack(p.vault, ["tag:demo", "topic:hidden"], {
      policy,
    });
    expect(selected.okfManifest.pages.map((page) => page.path)).toEqual(["Notes/open.md"]);
    expect(selected.blocked.map((b) => b.id).toSorted()).toEqual([
      "Notes/hidden.md",
      "pref-hidden",
    ]);
    expect(JSON.stringify(selected)).not.toContain("Hidden text");
    expect(() => portability.selectKnowledgePack(p.vault, ["topic:hidden"], { policy })).toThrow(
      portability.KnowledgePackError,
    );
  });

  test("the personal backup override carries the rule and reports no denial", () => {
    const bundle = exportBank(reserved(), true);
    expect(bundle.preferences.map((row) => row.id)).toEqual([
      "pref-hidden",
      "pref-local",
      "pref-open",
    ]);
    expect(bundle.preferences_omitted).toBeUndefined();
  });

  test("private log events stay out of the change log and are counted", () => {
    const env = makeStoreEnv("o2b-portability-private-log-");
    try {
      switchDevice(env.storeRoot);
      const note = (day: string, text: string): void =>
        void appendLogEvent(env.vault, {
          timestamp: `2026-06-${day}T09:00:00Z`,
          eventType: "note",
          body: { text },
        });
      note("01", "a shared event");
      withOperationPrivacy(true, () => note("02", "a private event"));
      const bundle = portability.buildOkfBundleFromPages(
        env.vault,
        portability.collectOkfPages(env.vault),
        portability.buildLog(env.vault),
      );
      const log = bundle.files.find((file) => file.path === "log.md")!.contents;
      expect(log).toContain("a shared event");
      expect(log).not.toContain("a private event");
      expect(bundle.manifest.log_private_omitted).toBe(1);
    } finally {
      env.cleanup();
    }
  });
});

describe("promise 5: an import refuses damaged input and stages untrusted pages", () => {
  test("a bank bundle of an unsupported schema writes nothing", () => {
    const from = place();
    rule(from, "alpha");
    put(from, "Notes/A.md", "Body.\n");
    const to = place();
    const before = digestVaultTree(to.vault);
    expect(() => importBank(to, { ...exportBank(from), schema: "999" })).toThrow(
      portability.BankImportError,
    );
    expect(digestVaultTree(to.vault)).toBe(before);
  });

  test("a pack with one changed byte fails its check and installs nothing", () => {
    const from = place();
    rule(from, "alpha");
    put(from, "Notes/A.md", "---\ntags: [demo]\n---\nThe sealed text.\n");
    const dir = packOf(from, "demo", ["tag:demo", "topic:alpha"]);
    const [file] = pageFiles(dir);
    const text = readFileSync(join(dir, file!), "utf8");
    writeFileSync(join(dir, file!), text.replace("sealed", "seaIed"), "utf8");
    const pack = portability.readKnowledgePack(dir);
    expect(pack.integrity.verified).toBe(false);
    const to = place();
    const before = digestVaultTree(to.vault);
    expect(() => install(to, dir)).toThrow(portability.KnowledgePackError);
    expect(digestVaultTree(to.vault)).toBe(before);
  });

  test("a graph node outside the vault or in the machinery root is refused, valid ones land", () => {
    const to = place();
    const result = importGraph(to, {
      nodes: [
        { path: "../escaped.md", title: "Out" },
        { path: "Brain/preferences/pref-forged.md", title: "Forged" },
        { path: "Notes/valid.md", title: "Valid" },
      ],
    });
    expect(result.rejected).toEqual(["../escaped.md", "Brain/preferences/pref-forged.md"]);
    expect(result.created).toEqual(["Notes/valid.md"]);
    expect(existsSync(join(to.root, "escaped.md"))).toBe(false);
    expect(has(to, ruleFile("forged"))).toBe(false);
  });

  test("an untrusted page is staged for review and changes no live page", () => {
    const from = place();
    put(from, "Notes/A.md", "---\ntitle: A\n---\nThe imported text.\n");
    const dir = join(from.root, "okf");
    portability.writeOkfBundle(dir, okfBundle(from));
    const to = place();
    put(to, "Notes/A.md", "The live text.\n");
    const result = portability.importOkfBundle(to.vault, portability.readOkfBundle(dir), {
      policy,
      platformDirsEnv: processDirsEnv(),
      configPath: to.configPath,
      now: NOW,
    });
    expect(result.mode).toBe("review");
    expect(result.written).toEqual(["OKF Review/Notes/A.md"]);
    expect(read(to, "OKF Review/Notes/A.md")).toMatch(/okf_review: "?pending"?/);
    expect(read(to, "Notes/A.md")).toBe("The live text.\n");
  });
});

/** The page files of the sealed pack in `dir`, by their pack-relative path. */
function pageFiles(dir: string): string[] {
  const manifest = JSON.parse(readFileSync(join(dir, "knowledge-pack.json"), "utf8")) as {
    integrity: { files: Record<string, string> };
  };
  return Object.keys(manifest.integrity.files).filter((path) => path.includes("/"));
}

describe("promise 6: a knowledge pack installs and uninstalls as a unit", () => {
  test("removing one pack leaves the other, unstamped content and entries with local work", () => {
    const from = place();
    rule(from, "alpha");
    rule(from, "beta");
    rule(from, "gamma");
    put(from, "Notes/one.md", "---\ntags: [one]\n---\nOne.\n");
    put(from, "Notes/edited.md", "---\ntags: [one]\n---\nTo edit.\n");
    put(from, "Notes/promoted.md", "---\ntags: [one]\n---\nTo promote.\n");
    put(from, "Notes/two.md", "---\ntags: [two]\n---\nTwo.\n");
    const to = place();
    rule(to, "own");
    put(to, "Notes/own.md", "My own page.\n");
    install(to, packOf(from, "first", ["tag:one", "topic:alpha", "topic:beta"]));
    install(to, packOf(from, "second", ["tag:two", "topic:gamma"]));
    const second = installed(to).find((pack) => pack.name === "second")!;
    expect(second.paths).toEqual([ruleFile("gamma"), "OKF Review/Notes/two.md"]);

    // Work of this vault on three entries of the first pack: evidence, an edit, and a page moved out of review.
    put(
      to,
      ruleFile("beta"),
      read(to, ruleFile("beta")).replace(
        /^_evidenced_by:.*$/m,
        '_evidenced_by: ["[[sig-2026-06-01-local]]"]',
      ),
    );
    put(
      to,
      "OKF Review/Notes/edited.md",
      read(to, "OKF Review/Notes/edited.md").replace("To edit.", "Edited here."),
    );
    renameSync(join(to.vault, "OKF Review/Notes/promoted.md"), join(to.vault, "Notes/promoted.md"));
    const before = digestVaultTree(to.vault);
    const plan = uninstall(to, "first", false);
    expect(plan.deleted).toEqual([]);
    expect(digestVaultTree(to.vault)).toBe(before);

    const kept = () =>
      [ruleFile("own"), "Notes/own.md", "Notes/promoted.md"].map((rel) => read(to, rel));
    const own = kept();
    const done = uninstall(to, "first", true);
    expect(done.deleted.toSorted()).toEqual([ruleFile("alpha"), "OKF Review/Notes/one.md"]);
    expect(done.kept.map((k) => [k.entry.path, k.reason]).toSorted()).toEqual([
      [ruleFile("beta"), "local_evidence"],
      ["Notes/promoted.md", "promoted"],
      ["OKF Review/Notes/edited.md", "edited"],
    ]);
    expect(installed(to).find((pack) => pack.name === "second")).toEqual(second);
    expect(kept()).toEqual(own);
  });
});

describe("promise 7: vaults do not affect each other", () => {
  test("operations on two vaults in the order A, B, A keep each vault and registry its own", () => {
    const [a, b, source] = [place(), place(), place()];
    rule(source, "alpha");
    put(source, "Notes/P.md", "---\ntags: [demo]\n---\nPacked.\n");
    const pack = packOf(source, "demo", ["tag:demo"]);
    const bundle = exportBank(source);

    install(a, pack);
    portability.createProfile(a.configPath, "work", a.vault, processDirsEnv());
    portability.addRecallSource(a.configPath, a.vault, "shared", source.vault);
    const afterA = digestVaultTree(a.root);
    importBank(b, bundle);
    portability.createProfile(b.configPath, "home", b.vault, processDirsEnv());
    const project = join(b.root, "project");
    mkdirSync(project);
    portability.writeVaultPointer(project, b.vault, {
      dirs: processDirsEnv(),
      configPath: b.configPath,
    });
    portability.registerLinkedProject(b.configPath, project, b.vault);
    expect(digestVaultTree(a.root)).toBe(afterA);
    const afterB = digestVaultTree(b.root);
    importGraph(a, { nodes: [{ path: "Notes/late.md", title: "Late" }] });
    portability.createProfile(a.configPath, "late", a.vault, processDirsEnv());
    expect(digestVaultTree(b.root)).toBe(afterB);

    const profiles = (p: Place) =>
      portability.listProfiles(p.configPath).profiles.map((profile) => profile.name);
    expect([profiles(a), profiles(b)]).toEqual([["late", "work"], ["home"]]);
    expect(portability.listLinkedProjects(a.configPath)).toEqual([]);
    expect(portability.listLinkedProjects(b.configPath)).toHaveLength(1);
    expect(portability.listRecallSources(a.configPath, a.vault)).toHaveLength(1);
    expect(portability.listRecallSources(b.configPath, b.vault)).toEqual([]);
    expect([installed(a).length, installed(b).length]).toEqual([1, 0]);
    expect(exportBank(a).preferences).toEqual([]);
    expect(exportBank(b).preferences.map((row) => row.id)).toEqual(["pref-alpha"]);
  });

  test("operations on two switched vaults in the order A, B, A keep each store its own", () => {
    const bundleOf = (slug: string) => {
      const source = place();
      rule(source, slug);
      return exportBank(source);
    };
    const bundles = [bundleOf("alpha"), bundleOf("beta"), bundleOf("gamma")] as const;
    const [a, b] = [switchedPlace(), switchedPlace()];
    const ids = (p: SwitchedPlace) =>
      inStoreOf(p, () => exportBank(p).preferences.map((row) => row.id));

    inStoreOf(a, () => importBank(a, bundles[0]));
    const afterA = digestVaultTree(a.root);
    inStoreOf(b, () => importBank(b, bundles[1]));
    expect(ids(b)).toEqual(["pref-beta"]);
    expect(digestVaultTree(a.root)).toBe(afterA);
    const afterB = digestVaultTree(b.root);
    inStoreOf(a, () => importBank(a, bundles[2]));
    expect(ids(a)).toEqual(["pref-alpha", "pref-gamma"]);
    expect(ids(b)).toEqual(["pref-beta"]);
    expect(digestVaultTree(b.root)).toBe(afterB);
    // The rules are records of the stores, not pages of the vaults.
    expect([has(a, "Brain"), has(b, "Brain")]).toEqual([false, false]);
  });

  test("two configuration files in one directory share their registries", () => {
    const p = place();
    const other = join(p.root, "other.yaml");
    writeFileSync(other, `vault: ${p.vault}\n`, "utf8");
    portability.createProfile(p.configPath, "work", p.vault, processDirsEnv());
    expect(portability.listProfiles(other).profiles.map((profile) => profile.name)).toEqual([
      "work",
    ]);
  });
});
