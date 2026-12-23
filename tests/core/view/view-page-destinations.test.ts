/**
 * A path a command's input names is no way into a page whose edits count
 * as the owner's: an export refuses such a destination, the inbox drain
 * leaves such an idea staged, and the privacy restamp passes the page by.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assertDestinationOutsideView } from "../../../src/cli/helpers.ts";
import { openPortability } from "../../../src/core/brain/portability/index.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { planPrivacyMarkerRestamp } from "../../../src/core/repairs/privacy-marker-restamp.ts";
import { CAPTURE_DRAIN_OBLIGATIONS } from "../../../src/core/commitments/obligations.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import {
  listStagedCaptures,
  writeCaptureNote,
} from "../../../src/core/sources/capture/capture-note.ts";
import { drainInbox } from "../../../src/core/sources/capture/inbox-drain.ts";
import { VIEW_TARGET_CONFIG_KEY } from "../../../src/core/paths/index.ts";
import { VIEW_TARGET_ENV } from "../../../src/core/view/constants.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { linkGraphSettings } from "../../helpers/policy-capabilities.ts";
import { testPortabilityPolicy } from "../../helpers/portability-policy.ts";
import { testMarkerGrammar, testRulePolicy } from "../../helpers/rule-policy.ts";
import { runCli } from "../../helpers/run-cli.ts";
import {
  uninstallKnowledgePackGuarded as uninstallKnowledgePack,
  viewGuardInputs,
} from "../../helpers/view-guard.ts";
import { admitIngest } from "../../helpers/upkeep-ports.ts";

const {
  OKF_PAGE_DIRS,
  installKnowledgePack,
  previewKnowledgePack,
  readKnowledgePack,
  sealKnowledgePack,
  selectKnowledgePack,
  writeOkfBundle,
} = await openPortability().groups("knowledgePack", "okf");
/** The folder the module stages imported pages under, as its contract names it. */
const OKF_REVIEW_REL = "OKF Review";

const { createIdeaHubStager } = await openLinkGraph().hubs();

const PAGE = "<!-- open-second-brain-view store=S page=rules.md -->\n\n# Rules\n\n- A rule.\n";

let vault: string;
let savedView: string | undefined;

beforeEach(() => {
  savedView = process.env[VIEW_TARGET_ENV];
  vault = mkdtempSync(join(tmpdir(), "o2b-view-destinations-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  if (savedView === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = savedView;
  rmSync(vault, { recursive: true, force: true });
});

test("an export refuses a page of the view, present or missing, wherever the view stands", async () => {
  for (const view of [vault, join(vault, "o2b-memory"), join(vault, "Brain", "..", "elsewhere")]) {
    process.env[VIEW_TARGET_ENV] = view;
    for (const page of ["rules.md", "RULES.MD", "decisions/2025.md", "topics/plan/plan.md"]) {
      await expect(assertDestinationOutsideView(join(view, page))).rejects.toThrow(
        /human view folder/,
      );
    }
    await assertDestinationOutsideView(join(vault, "Notes", "rules.md"));
    await assertDestinationOutsideView(join(view, "rules.json"));
  }
  process.env[VIEW_TARGET_ENV] = join(vault, "o2b-memory");
  await expect(
    assertDestinationOutsideView(join(vault, "o2b-memory", "bundle"), "folder"),
  ).resolves.toBeUndefined();
  for (const [view, folder] of [
    ["o2b-memory", "o2b-memory"],
    ["o2b-memory", "o2b-memory/topics"],
    [".", "topics"],
    [".", "history"],
    [".", "topics/plan"],
  ] as const) {
    process.env[VIEW_TARGET_ENV] = join(vault, view);
    await expect(assertDestinationOutsideView(join(vault, folder), "folder")).rejects.toThrow(
      /human view folder/,
    );
  }
  await assertDestinationOutsideView(join(vault, "exports"), "folder");
});

test("a bundle is not exported around a view in one of its page folders", async () => {
  process.env[VIEW_TARGET_ENV] = join(vault, "bundle", "concepts");
  const refused = assertDestinationOutsideView(join(vault, "bundle"), "folder", OKF_PAGE_DIRS);
  await expect(refused).rejects.toThrow(/human view folder/);
  await assertDestinationOutsideView(join(vault, "exports"), "folder", OKF_PAGE_DIRS);
});

test.skipIf(process.platform === "win32")(
  "a link to a folder of the view is that folder",
  async () => {
    process.env[VIEW_TARGET_ENV] = vault;
    mkdirSync(join(vault, "topics"));
    symlinkSync(join(vault, "topics"), join(vault, "linked"));
    await expect(assertDestinationOutsideView(join(vault, "linked"), "folder")).rejects.toThrow(
      /human view folder/,
    );
  },
);

test("a page of another machine's view is refused by its own id line", async () => {
  process.env[VIEW_TARGET_ENV] = "none";
  writeFileSync(join(vault, "rules.md"), PAGE);
  await expect(assertDestinationOutsideView(join(vault, "rules.md"))).rejects.toThrow(
    /page of the human view/,
  );
});

test.each([
  ["a symbolic link", symlinkSync],
  ["a hard link", linkSync],
] as const)("an export through %s of another name leaves the page as it is", async (_n, link) => {
  const page = join(vault, "rules.md");
  const dump = join(vault, "dump.json");
  writeFileSync(page, PAGE);
  try {
    link(page, dump);
  } catch {
    return; // this system makes no such link
  }
  const result = await runCli(["export-config", "--output", dump]);
  expect(result.returncode).not.toBe(0);
  expect(result.stderr).toContain("human view");
  expect(readFileSync(page, "utf8")).toBe(PAGE);
});

test("an export through a link plants no missing page of the view", async () => {
  process.env[VIEW_TARGET_ENV] = vault;
  const dump = join(vault, "dump.json");
  try {
    symlinkSync(join(vault, "rules.md"), dump);
  } catch {
    return; // this system makes no such link
  }
  await expect(assertDestinationOutsideView(dump)).rejects.toThrow(/human view/);
  // A link to a file that is no page stays a destination.
  symlinkSync(join(vault, "mine.json"), join(vault, "other.json"));
  await assertDestinationOutsideView(join(vault, "other.json"));
});

test("an export below a link into the view plants no page and no folder of it", async () => {
  const view = join(vault, "o2b-memory");
  process.env[VIEW_TARGET_ENV] = view;
  mkdirSync(view);
  const shortcut = join(vault, "shortcut");
  try {
    symlinkSync(view, shortcut, "junction");
  } catch {
    return; // this system makes no such link
  }
  const page = join(shortcut, "rules.md");
  const result = await runCli(["export-config", "--output", page]);
  expect(result.returncode).not.toBe(0);
  expect(result.stderr).toContain("human view");
  expect(existsSync(page)).toBe(false);
  await expect(assertDestinationOutsideView(join(shortcut, "reports"), "folder")).rejects.toThrow(
    /human view/,
  );
});

test("links in a circle end the look at a destination", async () => {
  const names = ["a.json", "b.json", "c.json"].map((n) => join(vault, n));
  try {
    names.forEach((name, i) => symlinkSync(names[(i + 1) % names.length]!, name));
  } catch {
    return; // this system makes no such link
  }
  await assertDestinationOutsideView(names[0]!);
});

test("the view of the configuration the command names is judged, not the default one", async () => {
  delete process.env[VIEW_TARGET_ENV];
  const config = join(vault, "given.yaml");
  writeFileSync(config, `vault: ${vault}\nview_target: ${vault}\n`);
  const page = join(vault, "rules.md");
  await assertDestinationOutsideView(page);
  const result = await runCli(["export-config", "--config", config, "--output", page]);
  expect(result.returncode).not.toBe(0);
  expect(result.stderr).toContain("human view");
  expect(existsSync(page)).toBe(false);
});

test("the config export leaves a page as it is", async () => {
  writeFileSync(join(vault, "rules.md"), PAGE);
  const result = await runCli(["export-config", "--output", join(vault, "rules.md")]);
  expect(result.returncode).toBe(2);
  expect(result.stderr).toStartWith("error: ");
  expect(result.stderr).toContain("page of the human view");
  expect(result.stderr).not.toContain("    at ");
  expect(readFileSync(join(vault, "rules.md"), "utf8")).toBe(PAGE);
});

test("the config export judges its destination by the configuration it is given", async () => {
  const view = join(vault, "pages");
  const own = join(vault, "own.yaml");
  writeFileSync(own, `vault: ${vault}\n${VIEW_TARGET_CONFIG_KEY}: ${view}\n`);
  delete process.env[VIEW_TARGET_ENV];
  const output = join(view, "rules.md");
  const result = await runCli(["export-config", "--config", own, "--output", output]);
  expect(result.returncode).toBe(2);
  expect(result.stderr).toContain("human view folder");
  expect(existsSync(output)).toBe(false);
});

test("the earlier name of the default folder is the view until the new one stands", async () => {
  process.env[VIEW_TARGET_ENV] = join(vault, "o2b-memory");
  mkdirSync(join(vault, "brain-view", "topics"), { recursive: true });
  const page = () => assertDestinationOutsideView(join(vault, "brain-view", "rules.md"));
  const folder = () => assertDestinationOutsideView(join(vault, "brain-view", "topics"), "folder");
  await expect(page()).rejects.toThrow(/human view folder/);
  await expect(folder()).rejects.toThrow(/human view folder/);
  mkdirSync(join(vault, "o2b-memory"));
  await page();
  await folder();
});

test.skipIf(process.platform === "win32")(
  "a link to a page is that page, present or missing, whatever the link is called",
  async () => {
    process.env[VIEW_TARGET_ENV] = join(vault, "pages");
    mkdirSync(join(vault, "pages"));
    writeFileSync(join(vault, "pages", "rules.md"), PAGE);
    const links = {
      "a.md": "rules.md",
      "b.json": "rules.md",
      "c.md": "about-me.md",
      "d.json": "about-me.md",
    };
    for (const [link, page] of Object.entries(links)) {
      symlinkSync(join(vault, "pages", page), join(vault, link));
      await expect(assertDestinationOutsideView(join(vault, link))).rejects.toThrow(/human view/);
    }
    // The refusal names the page, not the link to it.
    process.env[VIEW_TARGET_ENV] = "none";
    await expect(assertDestinationOutsideView(join(vault, "b.json"))).rejects.toThrow(
      /^rules\.md is a page of the human view/,
    );
    process.env[VIEW_TARGET_ENV] = join(vault, "pages");
    // A link on the way is followed before the step up after it.
    mkdirSync(join(vault, "pages", "topics"));
    symlinkSync(join(vault, "pages", "topics"), join(vault, "sub"));
    symlinkSync("sub/../about-me.md", join(vault, "e.md"));
    await expect(assertDestinationOutsideView(join(vault, "e.md"))).rejects.toThrow(/human view/);
    // A link that leads round to itself is judged, not followed for ever.
    symlinkSync(join(vault, "loop.md"), join(vault, "loop.md"));
    await assertDestinationOutsideView(join(vault, "loop.md"));
  },
);

test("an idea whose note would be a page stays staged", () => {
  process.env[VIEW_TARGET_ENV] = join(vault, "captured");
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "rules",
    provenance: { source: "telegram", sender: "1", capturedAt: "2026-07-19T12:00:00Z" },
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "t",
    now: new Date("2026-07-19T12:00:00Z"),
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items.map((item) => item.classification)).toEqual(["unroutable"]);
  expect(report.items[0]!.reason).toContain("human view folder");
  expect(listStagedCaptures(vault)).toHaveLength(1);
  expect(existsSync(join(vault, "captured"))).toBe(false);
});

test("the privacy restamp names a page it passes over and stamps the rest", () => {
  const marked = "---\nsensitivity: confidential\n---\n\n";
  writeFileSync(join(vault, "rules.md"), marked + PAGE);
  writeFileSync(join(vault, "team.md"), `${marked}Text.\n`);
  const result = planPrivacyMarkerRestamp(vault, { apply: true });
  expect(result.updated).toBe(1);
  expect(result.skipped.map((skip) => skip.path)).toEqual(["rules.md"]);
  expect(readFileSync(join(vault, "rules.md"), "utf8")).toBe(marked + PAGE);
});

/** A pack that holds one note, `rules.md`, sealed with `body` as its text. */
function packOfRulesNote(body = "A note.\n") {
  const from = join(vault, "pack-source");
  mkdirSync(join(from, "Brain"), { recursive: true });
  writeFileSync(join(from, "rules.md"), `---\ntitle: Rules\n---\nA note.\n`);
  const selected = selectKnowledgePack(from, ["rules.md"], { policy: testPortabilityPolicy });
  const sealed = sealKnowledgePack({
    name: "team",
    version: "1",
    selection: selected.selection,
    okfManifest: selected.okfManifest,
    pageFiles: selected.pageFiles.map((file) => ({
      ...file,
      contents: file.contents.replace("A note.\n", body),
    })),
    preferences: [],
  });
  const dir = join(vault, "pack");
  writeOkfBundle(dir, { manifest: selected.okfManifest, files: sealed.files });
  return readKnowledgePack(dir);
}

test("a pack neither stages nor removes a page when the view is the review folder", () => {
  const rules = `${OKF_REVIEW_REL}/rules.md`;
  const pack = packOfRulesNote();
  const install = () =>
    installKnowledgePack(vault, pack, viewGuardInputs(), defaultConfigPath()).pages;
  const uninstall = (confirm: boolean) =>
    uninstallKnowledgePack(vault, "team", SNAPSHOT_GATE, { confirm });

  process.env[VIEW_TARGET_ENV] = join(vault, OKF_REVIEW_REL);
  const refused = install();
  expect(refused.written).toEqual([]);
  expect(refused.errors[0]!.message).toContain("human view folder");

  // Staged while the view stood elsewhere; the view was moved here later.
  process.env[VIEW_TARGET_ENV] = "none";
  expect(install().written).toEqual([rules]);
  expect(uninstall(false).remove.map((entry) => entry.path)).toEqual([rules]);
  process.env[VIEW_TARGET_ENV] = join(vault, OKF_REVIEW_REL);
  const kept = uninstall(true);
  expect(kept.kept.map(({ entry, reason }) => [entry.path, reason])).toEqual([
    [rules, "view_page"],
  ]);
  expect(kept.kept[0]!.detail).toContain("human view folder");
  expect(kept.deleted).toEqual([]);
  expect(existsSync(join(vault, rules))).toBe(true);
  process.env[VIEW_TARGET_ENV] = "none";
  expect(uninstall(true).deleted).toEqual([rules]);
});

test("a pack of an earlier release that carries a page says so before and at the install", () => {
  process.env[VIEW_TARGET_ENV] = "none";
  const rules = `${OKF_REVIEW_REL}/rules.md`;
  const pack = packOfRulesNote(PAGE);
  const install = () =>
    installKnowledgePack(vault, pack, viewGuardInputs(), defaultConfigPath()).pages;
  expect(previewKnowledgePack(vault, pack, testPortabilityPolicy).conflicts).toEqual([
    { kind: "page", id: "rules.md", reason: "view_page", detail: rules },
  ]);
  const refused = install();
  expect(refused.written).toEqual([]);
  expect(refused.errors.map((error) => error.path)).toEqual([rules]);
  // One an earlier release staged is skipped as any staged page is.
  mkdirSync(join(vault, OKF_REVIEW_REL), { recursive: true });
  writeFileSync(join(vault, rules), PAGE);
  expect(
    previewKnowledgePack(vault, pack, testPortabilityPolicy).conflicts.map((c) => c.reason),
  ).toEqual(["review_target_exists"]);
  expect(install()).toEqual({ written: [], skipped: [rules], errors: [] });
});

test("an export names the pages it leaves out", async () => {
  process.env[VIEW_TARGET_ENV] = "none";
  writeFileSync(join(vault, "quoted.md"), PAGE);
  writeFileSync(join(vault, "note.md"), "A note.\n");
  const out = join(vault, "exports");
  mkdirSync(out);
  for (const argv of [
    ["okf-export", "--out", join(out, "bundle")],
    ["graph-export", "--out", join(out, "graph.json")],
    ["bank-export", "--out", join(out, "bank.json")],
  ]) {
    const run = await runCli(["brain", ...argv, "--vault", vault]);
    expect(run.returncode).toBe(0);
    expect(run.stderr).toContain("page(s) of the human view left out");
    expect(run.stderr).toContain("quoted.md");
  }
  const { nodes } = JSON.parse(readFileSync(join(out, "graph.json"), "utf8")) as {
    nodes: Array<{ path: string }>;
  };
  expect(nodes.map((node) => node.path)).toContain("note.md");
  expect(nodes.map((node) => node.path)).not.toContain("quoted.md");
  expect(
    selectKnowledgePack(vault, ["note.md", "quoted.md"], { policy: testPortabilityPolicy }).blocked,
  ).toEqual([{ kind: "page", id: "quoted.md", reason: "view_page" }]);
  expect(() =>
    selectKnowledgePack(vault, ["quoted.md"], { policy: testPortabilityPolicy }),
  ).toThrow(/blocked .*human view/);
});
