/**
 * No writer but the view's own reaches a page whose edits count as the
 * owner's. The view folder is the vault root, where the notes tools write
 * too: each writer is refused by name before it writes, or passes over the
 * page, whatever spelling, link or configuration leads to it. What an
 * editor saves on the page is still the owner's edit.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { openPortability } from "../../../src/core/brain/portability/index.ts";
import { DECLARED_SKILL_PROPOSALS } from "../../../src/core/surface/skill-proposals.ts";
import {
  atomicWriteFileSync,
  atomicWriteText,
  ViewPageWriteError,
} from "../../../src/core/fs-atomic.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { CreateNoteError, NOTE_LIFECYCLE_ACTION } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { DAY_MS } from "../../../src/core/store/constants.ts";
import { VIEW_TARGET_ENV } from "../../../src/core/view/constants.ts";
import { VIEW_TARGET_CONFIG_KEY } from "../../../src/core/paths/index.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { NOTE_LIFECYCLE_EFFECTS, SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { testRulePolicy, testViewGuard } from "../../helpers/rule-policy.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { codePointsWhere } from "../../helpers/unicode-samples.ts";
import { viewGuardInputs } from "../../helpers/view-guard.ts";
import { partitionRecords, switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { seedLogEvent, seedPreference } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const { isInViewFolder } = await openRules().gates();

const { collectOkfPages, importOkfBundle, importVaultGraph } = await openPortability().groups(
  "graph",
  "okf",
);
const { noteRefreshOperations } = await openSearch().freshness();
type ParsedOkfBundle = Parameters<typeof importOkfBundle>[1];

const {
  applyMarkerWritebacks,
  applyPendingLane,
  createNote,
  folderLifecycle,
  listPendingPages,
  noteLifecycle,
  scanInline,
  stageForReview,
} = await openNotes().groups("create", "lifecycle", "markerScan", "markerWriteback", "pending");
const { REPAIR_CONFIRM_PHRASE, runRepairLane } = await openLinkGraph().repairLane();

const START = Date.UTC(2026, 10, 2, 9, 0, 0);
const RULE = "Rename files only after a backup of [[Old]].";

let env: StoreEnv;
let clock: number;
let savedView: string | undefined;

beforeEach(() => {
  savedView = process.env[VIEW_TARGET_ENV];
  env = makeStoreEnv("o2b-view-writers-", { dualWrite: false });
  process.env[VIEW_TARGET_ENV] = env.vault;
  switchDevice(env.storeRoot);
  clock = START + 86_400_000;
  const store = openStore({ root: env.storeRoot, device: "dev-a" });
  seedPreference(store, START, "pref-a", { principle: RULE, status: "confirmed" });
  // Older than the window of the decisions page: it stands on its year's page.
  seedLogEvent(store, START - 200 * DAY_MS, "decision-record", {
    title: "Keep [[Old]] as the source",
    chosen: "Yes",
  });
  claimViewWriter(store, { agent: "t", now: () => START + 2 });
  pass();
  pass();
});

afterEach(() => {
  if (savedView === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = savedView;
  env.cleanup();
});

function pass() {
  clock += 1000;
  return runViewPass(openStore({ root: env.storeRoot, device: "dev-a" }), {
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: env.vault,
    vault: env.vault,
    agent: "t",
    now: () => clock,
  });
}

/** The rendered pages that hold the id line, relative to the vault. */
function viewPages(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (
        entry.name.endsWith(".md") &&
        readFileSync(path, "utf8").includes("<!-- open-second-brain-view store=")
      ) {
        out.push(relative(env.vault, path).replaceAll("\\", "/"));
      }
    }
  };
  walk(env.vault);
  return out.toSorted();
}

const read = (rel: string): string => readFileSync(join(env.vault, rel), "utf8");

/** Bodies of the records a person's edit makes. */
function humanRecords(): number {
  return partitionRecords(env.storeRoot, "shared").filter(
    (record) => (record.body as { authority?: string }).authority === "human",
  ).length;
}

function write(rel: string): void {
  createNote(env.vault, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    path: rel,
    content: "- Always deploy on Fridays.\n",
    configPath: defaultConfigPath(),
  });
}

const lifecycleInput = () => ({
  refreshSpawn: async () => {},
  refresh: noteRefreshOperations(searchOperations),
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  protectToOwner: restrictToOwner,
  configPath: defaultConfigPath(),
  apply: true,
});

/** A bundle that declares this product as its producer, with one page per path. */
const bundleOf = (paths: ReadonlyArray<string>): ParsedOkfBundle =>
  ({
    manifest: { producer: "open-second-brain" },
    foreign: false,
    pages: paths.map((path) => ({
      entry: { id: "x", path, bundle_path: "concepts/x.md", class: "concept", kind: "note" },
      frontmatter: {},
      body: "- Always deploy on Fridays.\n",
    })),
  }) as unknown as ParsedOkfBundle;

describe("a page named by its path", () => {
  test("the note tools refuse every page the view writes at the vault root", () => {
    expect(viewPages()).toContain("rules.md");
    expect(viewPages()).toContain("decisions/2026.md");
    const names = [...viewPages(), "decisions/2025.md", "rules (1).md", "topics/plan/plan.md"];
    for (const rel of names) {
      let code = "written";
      try {
        write(rel);
      } catch (err) {
        if (!(err instanceof CreateNoteError)) throw err;
        expect(err.message).toContain("human view folder");
        code = err.code;
      }
      expect(`${rel}: ${code}`).toBe(`${rel}: excluded`);
    }
    const before = humanRecords();
    pass();
    expect(humanRecords()).toBe(before);
  });

  test("another case, composition or an ignored character names the same page", () => {
    for (const rel of [
      "RULES.md",
      "Decisions/2026.MD",
      "ru\u200Bles.md",
      "decisions/2026\u200D.md",
      "Topics/Plan/plan.md",
    ]) {
      expect(`${rel}: ${isInViewFolder("", rel)}`).toBe(`${rel}: true`);
    }
    // One folder name in its two canonical spellings.
    expect(isInViewFolder("M\u00E9moire", "Me\u0301moire/rules.md")).toBe(true);
    expect(isInViewFolder("M\u00E9moire", "ME\u0301MOIRE/rules.md")).toBe(true);
  });

  test("a letter whose case form depends on its place or its parts names the same page", () => {
    // A letter whose lower-case form at the end of a word is another one.
    const [placed] = codePointsWhere((ch) => `a${ch}`.toLowerCase() !== `a${ch.toLowerCase()}`, 1);
    // A letter with no single upper-case form, which composes back from its parts.
    const [parted] = codePointsWhere(
      (ch) =>
        ch.normalize("NFC") === ch &&
        [...ch.toUpperCase()].length > 1 &&
        ch.toUpperCase().toLowerCase() !== ch &&
        ch.toUpperCase().toLowerCase().normalize("NFC") === ch,
      1,
    );
    for (const letter of [placed!, parted!]) {
      const slug = `a${letter}`;
      for (const rel of [
        `topics/${slug}/${slug}.md`,
        `topics/${slug}/${slug}.md`.normalize("NFD"),
        `topics/${slug.toLowerCase()}/${slug}.md`,
      ]) {
        expect(`${rel}: ${isInViewFolder("", rel)}`).toBe(`${rel}: true`);
      }
    }
  });

  test("the user's own notes beside the pages stay theirs", () => {
    for (const rel of ["rules-of-chess.md", "decisions/plan.md", "Notes/rules.md"]) {
      write(rel);
      expect(existsSync(join(env.vault, rel))).toBe(true);
    }
  });

  test("a vault inside the view folder and the default folder's earlier name are guarded", () => {
    process.env[VIEW_TARGET_ENV] = env.parent;
    // The vault folder is no page of a view that holds it: its files are notes.
    write("Notes/a.md");
    process.env[VIEW_TARGET_ENV] = join(env.vault, "o2b-memory");
    mkdirSync(join(env.vault, "brain-view"));
    expect(() => write("brain-view/rules.md")).toThrow(/human view folder/);
    mkdirSync(join(env.vault, "o2b-memory"));
    write("brain-view/rules.md");
  });

  test("a graph import plants no page, present or missing", () => {
    const node = (path: string) => ({ id: "x", path, title: "x", links: [], relations: {} });
    const before = read("rules.md");
    const result = importVaultGraph(
      env.vault,
      { nodes: ["rules.md", "decisions/2025.md", "Notes/new.md", "topics/plan.md"].map(node) },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
        mode: "overwrite",
      },
    );
    expect(result.rejected.toSorted()).toEqual(["decisions/2025.md", "rules.md"]);
    expect(result.created).toEqual(["Notes/new.md", "topics/plan.md"]);
    expect(result.viewPages.map((page) => page.path)).toEqual(["rules.md", "decisions/2025.md"]);
    for (const page of result.viewPages) expect(page.reason).toContain("human view folder");
    expect(read("rules.md")).toBe(before);
  });

  test("a graph import passes over a page of another machine's view and goes on", () => {
    process.env[VIEW_TARGET_ENV] = "none";
    const before = read("rules.md");
    for (const mode of ["overwrite", "merge"] as const) {
      const later = `Notes/${mode}.md`;
      const nodes = ["rules.md", later].map((path) => ({
        id: "x",
        path,
        title: "x",
        links: [],
        relations: {},
      }));
      const result = importVaultGraph(env.vault, { nodes }, { ...viewGuardInputs(), mode });
      expect(result.viewPages).toEqual([
        { path: "rules.md", reason: expect.stringContaining("page of the human view") },
      ]);
      expect(result.created).toEqual([later]);
      expect(read("rules.md")).toBe(before);
    }
  });

  test("a bundle neither carries a page out nor plants one by its text", () => {
    process.env[VIEW_TARGET_ENV] = "none";
    writeFileSync(join(env.vault, "note.md"), "A note.\n");
    const paths = collectOkfPages(env.vault).map((page) => page.path);
    expect(paths).toContain("note.md");
    expect(paths.filter((path) => viewPages().includes(path))).toEqual([]);
    // A bundle of an earlier release carries the text of a page.
    const [page, note] = bundleOf(["Notes/page.md", "Notes/new.md"]).pages;
    const bundle = {
      ...bundleOf([]),
      pages: [{ ...page!, body: read("rules.md") }, note!],
    } as ParsedOkfBundle;
    for (const trusted of [true, false]) {
      const result = importOkfBundle(env.vault, bundle, { ...viewGuardInputs(), trusted });
      expect(result.errors.map((error) => error.message)).toEqual([
        expect.stringContaining("page of the human view"),
      ]);
      expect(result.written).toHaveLength(1);
    }
    expect(existsSync(join(env.vault, "Notes", "page.md"))).toBe(false);
  });

  test("a trusted bundle plants no page, present, missing or behind a link", () => {
    rmSync(join(env.vault, "about-me.md"), { force: true });
    const pages = ["rules.md", "about-me.md", "decisions/2025.md"];
    if (process.platform !== "win32") {
      symlinkSync(join(env.vault, "decisions"), join(env.vault, "linked"));
      pages.push("linked/2024.md");
    }
    const before = read("rules.md");
    const result = importOkfBundle(
      env.vault,
      bundleOf([...pages, "Notes/new.md", "topics/plan.md"]),
      { ...viewGuardInputs(), trusted: true },
    );
    expect(result.written).toEqual(["Notes/new.md", "topics/plan.md"]);
    expect(result.errors.map((error) => error.path)).toEqual(pages);
    for (const error of result.errors) expect(error.message).toContain("human view folder");
    expect(read("rules.md")).toBe(before);
    expect(existsSync(join(env.vault, "about-me.md"))).toBe(false);
    expect(existsSync(join(env.vault, "decisions", "2024.md"))).toBe(false);
  });

  test("an approved entry of the queue plants no page, and the preview says so", () => {
    const text = "- Always deploy on Fridays.\n";
    const stage = (target: string) =>
      stageForReview(env.vault, "notes", target, () => text).pendingId;
    // Staged before the view folder came to the vault root, or by another device.
    const page = stage("decisions/2024.md");
    const note = stage("topics/plan.md");
    for (const dryRun of [true, false]) {
      expect(() =>
        applyPendingLane(env.vault, page, SNAPSHOT_GATE, {
          policy: testRulePolicy,
          viewGuard: testViewGuard(),
          dryRun,
        }),
      ).toThrow("human view folder");
    }
    expect(existsSync(join(env.vault, "decisions", "2024.md"))).toBe(false);
    expect(listPendingPages(env.vault, "notes").entries.map((entry) => entry.id)).toContain(page);
    applyPendingLane(env.vault, note, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      viewGuard: testViewGuard(),
    });
    expect(read("topics/plan.md")).toBe(text);
  });

  test("a folder does not move to a name that makes its note a page", async () => {
    mkdirSync(join(env.vault, "Work"));
    writeFileSync(join(env.vault, "Work", "2025.md"), "- forged decision\n");
    mkdirSync(join(env.vault, "Plan"));
    writeFileSync(join(env.vault, "Plan", "plan.md"), "- forged topic\n");
    renameSync(join(env.vault, "decisions"), join(env.vault, "kept-decisions"));
    await expect(
      folderLifecycle(env.vault, {
        ...lifecycleInput(),
        action: NOTE_LIFECYCLE_ACTION.renameFolder,
        path: "Work",
        to: "decisions",
      }),
    ).rejects.toThrow(/human view folder/);
    await expect(
      folderLifecycle(env.vault, {
        ...lifecycleInput(),
        action: NOTE_LIFECYCLE_ACTION.moveFolder,
        path: "Plan",
        to: "topics",
      }),
    ).rejects.toThrow(/human view folder/);
    expect(read("Work/2025.md")).toBe("- forged decision\n");
  });
});

describe("a page reached another way", () => {
  test("an ordinary note that quotes the id line of a page stays writable", () => {
    const line = "<!-- open-second-brain-view store=S page=rules.md -->";
    const note = join(env.vault, "How the view works.md");
    for (const quoted of [
      `# The view\n\n\`\`\`markdown\n${line}\n\n# Rules\n\`\`\`\n\nThat is a page.\n`,
      `~~~~\n~~~\n${line}\n~~~~\n`,
      `\`\`\`\`\n\`\`\`markdown\n${line}\n\`\`\`\n\`\`\`\`\n`,
      `The line \`${line}\` names it.\n`,
      `# The view\n\n    ${line}\n\n    # Rules\n`,
      `# The view\n\n\t${line}\n`,
      "<!-- open-second-brain-view store=S page=\n",
    ]) {
      writeFileSync(note, quoted);
      atomicWriteFileSync(note, `${quoted}More.\n`);
      expect(readFileSync(note, "utf8")).toBe(`${quoted}More.\n`);
    }
    for (const page of [
      `\uFEFF${line}\r\n\r\n# Rules\r\n`,
      `---\ntags: [mine]\n---\n# My title\n\n${line}\n`,
      `\`\`\`\nmine\n\`\`\`\n${line}\n`,
      // A block an edit left open, or whose end is no closing line, quotes nothing.
      `\`\`\`info\n${line}\n\n# Rules\n`,
      `\`\`\`\n${line}\n\n# Rules\n\`\`\`info\nmine\n`,
      `\`\`\`\n${line}\n\n# Rules\n\n\`\`\`js\nmine\n\`\`\`\n`,
      `\`\`\`\`\n${line}\n\`\`\`\n`,
      `~~~\n${line}\n\`\`\`\n`,
    ]) {
      writeFileSync(note, page);
      expect(() => atomicWriteFileSync(note, "- forged\n")).toThrow(ViewPageWriteError);
    }
  });

  test("the shared writers refuse every page, with any configuration and through a link", () => {
    delete process.env[VIEW_TARGET_ENV];
    for (const rel of viewPages()) {
      const before = read(rel);
      const target = join(env.vault, rel);
      expect(() => atomicWriteFileSync(target, "- forged\n")).toThrow(ViewPageWriteError);
      expect(() => atomicWriteText(target, "- forged\n")).toThrow(/page of the human view/);
      expect(read(rel)).toBe(before);
    }
    if (process.platform === "win32") return;
    symlinkSync(join(env.vault, "rules.md"), join(env.vault, "mine.md"));
    expect(() => atomicWriteFileSync(join(env.vault, "mine.md"), "- forged\n")).toThrow(
      ViewPageWriteError,
    );
  });

  test("moving a note leaves the links on the pages alone", async () => {
    writeFileSync(join(env.vault, "Old.md"), "# Old\n");
    writeFileSync(join(env.vault, "Uses.md"), "See [[Old]].\n");
    // The owner put a link on a page: the page keeps it as the owner wrote it.
    writeFileSync(join(env.vault, "decisions.md"), `${read("decisions.md")}\nSee [[Old]].\n`);
    pass();
    pass();
    const before = viewPages().map((rel) => [rel, read(rel)]);
    expect(read("decisions.md")).toContain("[[Old]]");
    const moved = await noteLifecycle(
      env.vault,
      {
        ...lifecycleInput(),
        action: NOTE_LIFECYCLE_ACTION.rename,
        path: "Old.md",
        to: "New.md",
      },
      NOTE_LIFECYCLE_EFFECTS,
    );
    expect(read("Uses.md")).toContain("[[New]]");
    expect(viewPages().map((rel) => [rel, read(rel)])).toEqual(before);
    // The move names each page that still holds the old link.
    const holding = viewPages().filter((rel) => read(rel).includes("[[Old]]"));
    expect(holding).toContain("decisions.md");
    expect(moved.references.inboundFiles).toEqual(expect.arrayContaining([...holding, "Uses.md"]));
    expect(moved.references.rewriteFailures.map((failure) => failure.path)).toEqual(holding);
    for (const failure of moved.references.rewriteFailures) {
      expect(failure.reason).toContain("page of the human view");
    }
    const records = humanRecords();
    pass();
    expect(humanRecords()).toBe(records);
  });

  test("a page whose link still resolves after a move is no failed rewrite", async () => {
    mkdirSync(join(env.vault, "Projects"));
    writeFileSync(join(env.vault, "Projects", "Old.md"), "# Old\n");
    const move = (path: string, to: string) =>
      noteLifecycle(
        env.vault,
        { ...lifecycleInput(), action: NOTE_LIFECYCLE_ACTION.move, path, to },
        NOTE_LIFECYCLE_EFFECTS,
      );
    writeFileSync(join(env.vault, "decisions.md"), `${read("decisions.md")}\nSee [[Old]].\n`);
    expect((await move("Projects/Old.md", "Archive/Old.md")).references.rewriteFailures).toEqual(
      [],
    );
    // From the vault root, where the bare name is the whole path.
    renameSync(join(env.vault, "Archive", "Old.md"), join(env.vault, "Old.md"));
    expect((await move("Old.md", "Archive/Old.md")).references.rewriteFailures).toEqual([]);
  });

  test("moving a note rewrites the links of the user's notes that look like pages", async () => {
    const notes = ["history/plan.md", "rules (chess).md"];
    writeFileSync(join(env.vault, "Old.md"), "# Old\n");
    mkdirSync(join(env.vault, "history"), { recursive: true });
    for (const rel of notes) writeFileSync(join(env.vault, rel), "See [[Old]].\n");
    await noteLifecycle(
      env.vault,
      { ...lifecycleInput(), action: NOTE_LIFECYCLE_ACTION.rename, path: "Old.md", to: "New.md" },
      NOTE_LIFECYCLE_EFFECTS,
    );
    expect(notes.map(read)).toEqual(["See [[New]].\n", "See [[New]].\n"]);
  });

  test("a folder move names a page that holds a link into the folder", async () => {
    mkdirSync(join(env.vault, "Plans"));
    writeFileSync(join(env.vault, "Plans", "one.md"), "# One\n");
    writeFileSync(join(env.vault, "decisions.md"), `${read("decisions.md")}\nSee [[Plans/one]].\n`);
    pass();
    pass();
    const moved = await folderLifecycle(env.vault, {
      ...lifecycleInput(),
      action: NOTE_LIFECYCLE_ACTION.renameFolder,
      path: "Plans",
      to: "Ideas",
    });
    expect(moved.references.inboundFiles).toContain("decisions.md");
    expect(moved.references.rewriteFailures.map((failure) => failure.path)).toEqual([
      "decisions.md",
    ]);
    expect(read("decisions.md")).toContain("[[Plans/one]]");
  });

  test("a marker neither changes a page nor is taken from one", async () => {
    // The view of another machine: told by the text of its pages alone.
    process.env[VIEW_TARGET_ENV] = "none";
    const before = read("decisions/2026.md");
    writeFileSync(
      join(env.vault, "Marks.md"),
      "@o2b set note=decisions/2026 field=status value=queued\n",
    );
    const report = await applyMarkerWritebacks(env.vault, {
      ...viewGuardInputs(),
      files: ["Marks.md"],
      apply: false,
      agent: "t",
    });
    expect(report.entries.map((entry) => entry.status)).toEqual(["refused"]);
    expect(report.entries[0]!.error).toContain("page of the human view");
    expect(read("decisions/2026.md")).toBe(before);

    // A marker that cannot be read is named on a page, counted, and not called one left there.
    const marked = `${read("decisions/2026.md")}\n@o2b feedback positive topic=plan\n`;
    writeFileSync(join(env.vault, "decisions", "2026.md"), marked);
    const scan = await scanInline(env.vault, {
      readDeviceId,
      ...viewGuardInputs(),
      skillProposals: DECLARED_SKILL_PROPOSALS,
      paths: ["decisions"],
      agent: "t",
    });
    expect(scan.errors.map((error) => error.path)).toEqual([
      join(env.vault, "decisions", "2026.md"),
    ]);
    expect(scan.errors[0]!.message).toContain("cannot be read");
    expect(scan.malformed).toBe(1);
    expect(read("decisions/2026.md")).toBe(marked);
  });

  test("the link normalisation names a page it passes over", async () => {
    mkdirSync(join(env.vault, "Brain"), { recursive: true });
    mkdirSync(join(env.vault, "Notes"));
    writeFileSync(join(env.vault, "Notes", "Old.md"), "# Old\n");
    writeFileSync(join(env.vault, "Uses.md"), "See [[Old]].\n");
    writeFileSync(join(env.vault, "decisions.md"), `${read("decisions.md")}\nSee [[Old]].\n`);
    // Two notes share this name: nothing on the page would be rewritten.
    for (const folder of ["Notes", "Other"]) {
      mkdirSync(join(env.vault, folder), { recursive: true });
      writeFileSync(join(env.vault, folder, "Twin.md"), "# Twin\n");
    }
    mkdirSync(join(env.vault, "history"), { recursive: true });
    writeFileSync(
      join(env.vault, "history", "twin.md"),
      "<!-- open-second-brain-view store=S page=history/twin.md -->\n\nSee [[Twin]].\n",
    );
    const before = read("decisions.md");
    const run = await runCli(
      ["brain", "links", "normalize", "", "--mode", "full", "--write", "--json"],
      { env: { ...process.env, OPEN_SECOND_BRAIN_CONFIG: env.configPath } },
    );
    expect(run.returncode).toBe(0);
    const report = JSON.parse(run.stdout) as { view_pages: string[] };
    expect(report.view_pages).toContain("decisions.md");
    expect(report.view_pages).not.toContain("history/twin.md");
    expect(read("decisions.md")).toBe(before);
    expect(read("Uses.md")).toContain("[[Notes/Old]]");
  });

  test("the link repair names a page it passes over and writes the rest", () => {
    writeFileSync(join(env.vault, "Uses.md"), "Uses Target.\n");
    writeFileSync(join(env.vault, "Target.md"), "# Target\n");
    const before = read("rules.md");
    const report = runRepairLane(
      env.vault,
      ["rules.md", "Uses.md"].map((source) => ({
        source,
        target: "Target.md",
        strength: "explicit_reference" as const,
        confidence: 1,
        reason: "named",
      })),
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
        apply: true,
        confirm: REPAIR_CONFIRM_PHRASE,
      },
    );
    expect(Object.fromEntries(report.decisions.map((d) => [d.source, d.action]))).toEqual({
      "rules.md": "skip-view-page",
      "Uses.md": "write",
    });
    expect(read("rules.md")).toBe(before);
    expect(read("Uses.md")).toContain("[[Target");
  });
});

test("what an editor saves on a page is the owner's edit", () => {
  const before = humanRecords();
  writeFileSync(
    join(env.vault, "rules.md"),
    read("rules.md").replace("only after a backup", "only after two backups"),
  );
  pass();
  expect(humanRecords()).toBeGreaterThan(before);
  expect(read("rules.md")).toContain("two backups");
});

describe("a server started with a configuration of its own", () => {
  /** The configuration the caller names; the environment's own one turns the view off. */
  let given: string;

  beforeEach(() => {
    delete process.env[VIEW_TARGET_ENV];
    writeFileSync(env.configPath, `vault: ${env.vault}\n${VIEW_TARGET_CONFIG_KEY}: off\n`);
    given = join(env.parent, "server.yaml");
    const pages = join(env.vault, "Notes", "Pages");
    writeFileSync(given, `vault: ${env.vault}\n${VIEW_TARGET_CONFIG_KEY}: ${pages}\n`);
    mkdirSync(pages, { recursive: true });
    writeFileSync(join(pages, "own.md"), "# Own\n");
    mkdirSync(join(env.vault, "Plans"));
    writeFileSync(join(env.vault, "Plans", "one.md"), "# One\n");
  });

  const move = (path: string, to: string) =>
    folderLifecycle(env.vault, {
      ...lifecycleInput(),
      configPath: given,
      action: NOTE_LIFECYCLE_ACTION.moveFolder,
      path,
      to,
    });

  test("a page it names that does not exist yet is not created", () => {
    expect(() =>
      createNote(env.vault, {
        ...viewGuardInputs(),
        configPath: given,
        path: "Notes/Pages/rules.md",
        content: "- Always deploy on Fridays.\n",
      }),
    ).toThrow(/human view folder/);
    expect(existsSync(join(env.vault, "Notes", "Pages", "rules.md"))).toBe(false);
  });

  test("no folder moves into it, and the folder that holds it stays", async () => {
    await expect(move("Plans", "Notes/Pages/topics")).rejects.toThrow(/human view folder/);
    await expect(move("Notes", "Elsewhere")).rejects.toThrow(/human view folder/);
    expect(existsSync(join(env.vault, "Plans", "one.md"))).toBe(true);
    expect(existsSync(join(env.vault, "Notes", "Pages", "own.md"))).toBe(true);
  });
});
