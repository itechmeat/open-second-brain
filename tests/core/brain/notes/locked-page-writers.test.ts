/**
 * No writer of the product changes a page its owner locked. Each row runs
 * one writer over one page that carries the mark, and over the same page
 * with `locked: false`: the locked page keeps its bytes and its path and is
 * named with `PAGE_LOCKED`, the open one is changed, so the row is known to
 * reach the page. The census at the end finds a file that replaces, moves or
 * removes files and is in neither list.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { openLinkGraph } from "../../../../src/core/brain/link-graph/index.ts";
import { openNotes } from "../../../../src/core/brain/notes/index.ts";
import { openPortability } from "../../../../src/core/brain/portability/index.ts";
import { executeRecompile, planRecompile } from "../../../../src/core/brain/recompile.ts";
import { readDeviceId } from "../../../../src/core/config.ts";
import {
  atomicCopyFileSync,
  atomicWriteFileSync,
  atomicWriteText,
} from "../../../../src/core/fs-atomic.ts";
import { NOTE_LIFECYCLE_ACTION } from "../../../../src/core/paths/index.ts";
import { planPrivacyMarkerRestamp } from "../../../../src/core/repairs/privacy-marker-restamp.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import { processDirsEnv, restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { openSearch } from "../../../../src/core/search/index.ts";
import { retireDocumentCopies } from "../../../../src/core/snapshots/document-retire.ts";
import { updateManifest } from "../../../../src/core/sources/ingest/content-manifest.ts";
import { deleteBySource } from "../../../../src/core/sources/source-cleanup.ts";
import { openUpkeep } from "../../../../src/core/upkeep/index.ts";
import { moveLanePage, removeLanePage } from "../../../../src/core/store/lane-pages.ts";
import { DECLARED_SKILL_PROPOSALS } from "../../../../src/core/surface/skill-proposals.ts";
import {
  NOTE_LIFECYCLE_EFFECTS,
  SNAPSHOT_GATE,
  SOURCE_CLEANUP_EFFECTS,
} from "../../../helpers/destructive-effects.ts";
import { withStepBeforeLock } from "../../../helpers/held-note.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { runCli } from "../../../helpers/run-cli.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";
import { lexSource } from "../../../helpers/source-lexer.ts";
import { uninstallKnowledgePackGuarded, viewGuardInputs } from "../../../helpers/view-guard.ts";

const {
  importOkfBundle,
  importVaultGraph,
  installKnowledgePack,
  readKnowledgePack,
  sealKnowledgePack,
  selectKnowledgePack,
  writeOkfBundle,
} = await openPortability().groups("graph", "knowledgePack", "okf");
const { writeSignal } = await openRules().signals();
const { runHealEnrichment } = await openUpkeep().dreamSteps();
const { lintConsolidate } = await openUpkeep().consolidate();
const { noteRefreshOperations } = await openSearch().freshness();
const { REPAIR_CONFIRM_PHRASE, runRepairLane } = await openLinkGraph().repairLane();
const { applyMarkerWritebacks, applyWriteBatch, folderLifecycle, noteLifecycle, scanInline } =
  await openNotes().groups("batch", "lifecycle", "markerScan", "markerWriteback");

type ParsedOkfBundle = Parameters<typeof importOkfBundle>[1];

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");
const NOW = new Date("2026-06-10T12:00:00Z");
const NAMED = /PAGE_LOCKED/u;

let root: string;
let vault: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-locked-writers-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Notes"), { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

/** How the block and the line of the mark are written. */
interface Form {
  readonly name: string;
  readonly mark: string;
  readonly write: (text: string) => string;
}

const asIs = (text: string): string => text;
const LOCKED: Form = { name: "locked: true", mark: "locked: true", write: asIs };
const OPEN: Form = { name: "locked: false", mark: "locked: false", write: asIs };
const FORMS: ReadonlyArray<Form> = [
  LOCKED,
  { name: "quoted, in capitals, with a comment", mark: 'Locked: "TRUE" # mine', write: asIs },
  {
    name: "CRLF line ends after a byte order mark",
    mark: "locked: true",
    write: (text) => `\uFEFF${text.replaceAll("\n", "\r\n")}`,
  },
];

function put(rel: string, text: string): string {
  const abs = join(vault, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
  return abs;
}

/** The page under test, with the mark in its front matter; `fields` stand beside it. */
function held(form: Form, rel: string, body = "Mine.\n", fields = ""): string {
  return put(rel, form.write(`---\n${fields}${form.mark}\n---\n${body}`));
}

const lifecycleInput = () => ({
  ...viewGuardInputs(),
  refreshSpawn: async () => {},
  refresh: noteRefreshOperations(searchOperations),
  protectToOwner: restrictToOwner,
  apply: true,
});

type Operations = Parameters<typeof applyWriteBatch>[1];
const inBatch = (...operations: Operations) =>
  applyWriteBatch(vault, operations, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath: join(root, "config.yaml"),
  });

type NoteAction = Parameters<typeof noteLifecycle>[1]["action"];
const onNote = (action: NoteAction, path: string, to?: string, deleteLinked?: boolean) =>
  noteLifecycle(
    vault,
    {
      ...lifecycleInput(),
      action,
      path,
      confirm: true,
      ...(to !== undefined ? { to } : {}),
      ...(deleteLinked !== undefined ? { deleteLinked } : {}),
    },
    NOTE_LIFECYCLE_EFFECTS,
  );

interface Row {
  readonly writer: string;
  /** The files of `src` whose question about the mark this row covers. */
  readonly holds: ReadonlyArray<string>;
  /** What the writer announces before it writes, where it has a preview. */
  readonly preview?: () => unknown;
  /** Pages the refusal leaves as they are too: nothing is done by half. */
  readonly keeps?: ReadonlyArray<string>;
  /** A folder that gains no file from the locked page. */
  readonly gains?: string;
  /** An open page beside the locked one that a pass still changes. */
  readonly goesOn?: string;
  /** Lays out the vault and returns the page that carries the mark. */
  readonly seed: (form: Form) => string;
  readonly run: () => unknown;
  /** The forms this row runs over, where it reads no marker before a carriage return. */
  readonly forms?: ReadonlyArray<Form>;
  /** Why a second run after the owner's edit has nothing left to do on the page. */
  readonly once?: string;
}

const REPAIRS = ["Notes/Held.md", "Notes/Open.md"].map((source) => ({
  source,
  target: "Notes/Target.md",
  strength: "explicit_reference" as const,
  confidence: 1,
  reason: "named",
}));

const PLAIN = (form: Form): string => held(form, "Notes/Held.md");
const NODES = ["Held", "Open"].map((id) => ({
  id,
  path: `Notes/${id}.md`,
  title: id,
  links: ["New"],
  relations: {},
}));

function installedPackPage(form: Form): string {
  const source = join(root, "source");
  const pack = join(root, "pack");
  for (const dir of [source, vault])
    mkdirSync(join(dir, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(source, "Notes"));
  writeFileSync(join(source, "Notes", "runbook.md"), "---\ntags: [ops]\n---\nDrain first.\n");
  const { policy, platformDirsEnv, configPath } = viewGuardInputs();
  const selected = selectKnowledgePack(source, ["tag:ops"], { policy });
  const sealed = sealKnowledgePack({
    name: "ops",
    version: "1.0.0",
    selection: selected.selection,
    okfManifest: selected.okfManifest,
    pageFiles: selected.pageFiles,
    preferences: selected.preferences,
    now: NOW,
  });
  writeOkfBundle(pack, { manifest: selected.okfManifest, files: sealed.files });
  installKnowledgePack(vault, readKnowledgePack(pack), { policy, platformDirsEnv }, configPath);
  const staged = join(vault, "OKF Review", "Notes", "runbook.md");
  const text = readFileSync(staged, "utf8").replace("---\n", `---\n${form.mark}\n`);
  writeFileSync(staged, form.write(text));
  return staged;
}

const ROWS: ReadonlyArray<Row> = [
  {
    writer: "the shared writer",
    holds: ["src/core/fs-atomic.ts"],
    seed: PLAIN,
    run: () => atomicWriteFileSync(join(vault, "Notes/Held.md"), "New.\n"),
  },
  {
    writer: "the shared writer of text",
    holds: ["src/core/fs-atomic.ts"],
    seed: PLAIN,
    run: () => atomicWriteText(join(vault, "Notes/Held.md"), "New.\n"),
  },
  {
    writer: "the shared copy",
    holds: ["src/core/fs-atomic.ts"],
    seed: PLAIN,
    run: () => atomicCopyFileSync(put("other.md", "New.\n"), join(vault, "Notes/Held.md")),
  },
  {
    writer: "the update of a note",
    holds: ["src/core/brain/notes/write-batch.ts"],
    seed: PLAIN,
    run: () => inBatch({ kind: "update_note", path: "Notes/Held.md", frontmatter: { a: "b" } }),
  },
  {
    writer: "the append to a note, in a batch with an open one",
    holds: ["src/core/brain/notes/write-batch.ts"],
    keeps: ["Notes/Open.md"],
    seed: (form) => {
      put("Notes/Open.md", "Open.\n");
      return PLAIN(form);
    },
    run: () =>
      inBatch(
        { kind: "append_note", path: "Notes/Open.md", content: "New." },
        { kind: "append_note", path: "Notes/Held.md", content: "New." },
      ),
  },
  {
    writer: "the deletion of a note",
    holds: ["src/core/brain/notes/lifecycle.ts"],
    seed: PLAIN,
    run: () => onNote(NOTE_LIFECYCLE_ACTION.delete, "Notes/Held.md"),
  },
  {
    writer: "the deletion of a note with what was derived from it",
    holds: ["src/core/brain/notes/lifecycle.ts"],
    seed: (form) => {
      put("Notes/Source.md", "Rows.\n");
      mkdirSync(join(vault, "Brain", "inbox"), { recursive: true });
      const { policy, platformDirsEnv } = viewGuardInputs();
      const signal = {
        topic: "rows",
        signal: "positive" as const,
        agent: "t",
        principle: "Only the rows say this.",
        created_at: "2026-06-01T00:00:00Z",
        date: "2026-06-01",
        slug: "rows",
        source: ["[[Notes/Source]]"],
      };
      const { path } = writeSignal(vault, signal, { policy, platformDirsEnv, readDeviceId });
      const text = readFileSync(path, "utf8").replace("---\n", `---\n${form.mark}\n`);
      writeFileSync(path, form.write(text));
      return path;
    },
    keeps: ["Notes/Source.md"],
    run: () => onNote(NOTE_LIFECYCLE_ACTION.delete, "Notes/Source.md", undefined, true),
  },
  {
    writer: "the renaming of a note",
    holds: ["src/core/brain/notes/lifecycle.ts"],
    seed: PLAIN,
    run: () => onNote(NOTE_LIFECYCLE_ACTION.rename, "Notes/Held.md", "Notes/Other.md"),
  },
  {
    writer: "the move of a note",
    holds: ["src/core/brain/notes/lifecycle.ts"],
    seed: PLAIN,
    run: () => onNote(NOTE_LIFECYCLE_ACTION.move, "Notes/Held.md", "Else/Held.md"),
  },
  {
    writer: "the archive of a note",
    holds: ["src/core/brain/notes/lifecycle.ts"],
    seed: PLAIN,
    run: () => onNote(NOTE_LIFECYCLE_ACTION.archive, "Notes/Held.md"),
  },
  ...(
    [
      [NOTE_LIFECYCLE_ACTION.renameFolder, "Ideas"],
      [NOTE_LIFECYCLE_ACTION.moveFolder, "Else"],
    ] as const
  ).map(([action, to]): Row => ({
    writer: `${action} of the folder around it`,
    holds: ["src/core/brain/notes/folder-lifecycle.ts"],
    seed: (form) => {
      put("Notes/First.md", "First.\n");
      put("Else/x.md", "x\n");
      return held(form, "Notes/Deep/Held.md");
    },
    run: () => folderLifecycle(vault, { ...lifecycleInput(), action, path: "Notes", to }),
  })),
  {
    writer: "the rewriting of links to a renamed note",
    holds: ["src/core/brain/notes/wikilink-retarget.ts"],
    once: "the other note has its new name by then",
    seed: (form) => {
      put("Notes/Old.md", "Old.\n");
      put("Notes/Open.md", "See [[Old]].\n");
      return held(form, "Notes/Held.md", "See [[Old]].\n");
    },
    goesOn: "Notes/Open.md",
    run: () => onNote(NOTE_LIFECYCLE_ACTION.rename, "Notes/Old.md", "Notes/New.md"),
  },
  {
    writer: "the archive of a stale derived page",
    holds: ["src/core/brain/recompile.ts"],
    seed: (form) =>
      held(form, "Brain/orphan.md", "x\n", 'source_paths: ["gone.md"]\nsource_hashes: ["ab"]\n'),
    run: () => {
      const { policy, configPath } = viewGuardInputs();
      const plan = planRecompile(vault, { policy, configPath });
      return executeRecompile(vault, plan, SNAPSHOT_GATE, {
        policy,
        configPath,
        agent: "t",
        now: NOW,
      });
    },
  },
  {
    writer: "the cleanup of a source with its original",
    holds: ["src/core/sources/source-cleanup.ts"],
    seed: (form) => {
      mkdirSync(join(vault, "Brain"));
      return held(form, "Notes/Held.md");
    },
    preview: () =>
      deleteBySource(vault, "Notes/Held.md", SOURCE_CLEANUP_EFFECTS, {
        ...viewGuardInputs(),
        includeOriginals: true,
      }),
    run: () =>
      deleteBySource(vault, "Notes/Held.md", SOURCE_CLEANUP_EFFECTS, {
        ...viewGuardInputs(),
        confirm: true,
        includeOriginals: true,
        now: NOW,
      }),
  },
  ...(["the copy itself", "a page that links to the copy"] as const).map((which): Row => ({
    writer: `the retirement of a document copy, ${which}`,
    holds: ["src/core/snapshots/document-retire.ts"],
    seed: (form) => {
      const page = (slug: string) =>
        `kind: brain-source\nsource_path: imports/${slug}.md\nsource_hash: ${"a".repeat(64)}\n`;
      put("imports/a.md", "one\n");
      put("imports/b.md", "two\n");
      held(OPEN, "Brain/sources/src-a.md", "Same words.\n", page("a"));
      const isCopy = which === "the copy itself";
      const abs = held(isCopy ? form : OPEN, "Brain/sources/src-b.md", "Same words.\n", page("b"));
      const citing = held(isCopy ? OPEN : form, "Brain/cites.md", "See [[src-b]].\n");
      put("Brain/also.md", "See [[src-b]].\n");
      updateManifest(vault, ["imports/a.md", "imports/b.md"]);
      return isCopy ? abs : citing;
    },
    keeps: ["Brain/also.md", "Brain/cites.md", "Brain/sources/src-b.md"],
    run: () =>
      retireDocumentCopies(
        vault,
        [{ path: "Brain/sources/src-b.md", canonical: "Brain/sources/src-a.md" }],
        { ...viewGuardInputs(), agent: "t", now: NOW },
      ),
  })),
  {
    writer: "the removal of a knowledge pack",
    holds: ["src/core/brain/portability/knowledge-pack.ts"],
    once: "a page edited since the installation is kept",
    seed: installedPackPage,
    preview: () => uninstallKnowledgePackGuarded(vault, "ops", SNAPSHOT_GATE),
    run: () =>
      uninstallKnowledgePackGuarded(vault, "ops", SNAPSHOT_GATE, { confirm: true, now: NOW }),
  },
  {
    writer: "the removal of a lane page that is a file",
    holds: ["src/core/store/lane-pages.ts"],
    seed: PLAIN,
    run: () => removeLanePage(vault, join(vault, "Notes/Held.md"), SNAPSHOT_GATE),
  },
  {
    writer: "the move of a lane page that is a file",
    holds: ["src/core/store/lane-pages.ts"],
    seed: PLAIN,
    run: () =>
      moveLanePage(vault, join(vault, "Notes/Held.md"), join(vault, "Else/Held.md"), SNAPSHOT_GATE),
  },
  {
    writer: "the repair of links",
    holds: ["src/core/brain/link-graph/repair-lane.ts"],
    seed: (form) => {
      put("Notes/Target.md", "# Target\n");
      put("Notes/Open.md", "Uses Target.\n");
      return held(form, "Notes/Held.md", "Uses Target.\n");
    },
    goesOn: "Notes/Open.md",
    preview: () => runRepairLane(vault, REPAIRS, viewGuardInputs()),
    run: () =>
      runRepairLane(vault, REPAIRS, {
        ...viewGuardInputs(),
        apply: true,
        confirm: REPAIR_CONFIRM_PHRASE,
      }),
  },
  {
    writer: "the normalisation of links",
    holds: ["src/cli/brain/verbs/links.ts"],
    seed: (form) => {
      put("Notes/Old.md", "# Old\n");
      put("Open.md", "See [[Old]].\n");
      mkdirSync(join(vault, "Brain"));
      return held(form, "Held.md", "See [[Old]].\n");
    },
    goesOn: "Open.md",
    preview: () => o2b("brain", "links", "normalize", "", "--mode", "full"),
    run: () => o2b("brain", "links", "normalize", "", "--mode", "full", "--write"),
  },
  {
    writer: "healing",
    holds: ["src/core/upkeep/heal-run.ts"],
    seed: (form) => {
      put("Notes/Acme.md", "---\ntitle: Acme\n---\nThe page.\n");
      put("Notes/Open.md", "---\ntitle: Open\n---\nWe rely on Acme daily.\n");
      return held(form, "Notes/Held.md", "We rely on Acme daily.\n", "title: Held\n");
    },
    goesOn: "Notes/Open.md",
    run: () => runHealEnrichment(vault),
  },
  {
    writer: "the write-back of a marker that names it",
    holds: ["src/core/brain/notes/marker-writeback.ts"],
    seed: (form) => {
      markerConfig();
      put("Notes/journal.md", "@o2b set note=Held field=status value=queued\n");
      return held(form, "Notes/Held.md", "Mine.\n", "type: paper\n");
    },
    preview: () => markers("Notes/journal.md", false),
    run: () => markers("Notes/journal.md"),
  },
  {
    writer: "the write-back of a marker that stands on it",
    holds: ["src/core/brain/notes/marker-writeback.ts"],
    seed: (form) => {
      markerConfig();
      put("Notes/Paper.md", "---\ntype: paper\n---\nx\n");
      return held(form, "Notes/Held.md", "@o2b set note=Paper field=status value=queued\n");
    },
    keeps: ["Notes/Paper.md"],
    preview: () => markers("Notes/Held.md", false),
    run: () => markers("Notes/Held.md"),
  },
  {
    writer: "the scan that consumes markers",
    holds: ["src/core/brain/notes/inline-scan.ts"],
    forms: FORMS.slice(0, 2),
    seed: (form) => {
      mkdirSync(join(vault, "Brain", "inbox"), { recursive: true });
      return held(
        form,
        "Notes/Held.md",
        '@o2b feedback positive topic=plan principle="Plan first"\n',
      );
    },
    gains: "Brain/inbox",
    run: () =>
      scanInline(vault, {
        ...viewGuardInputs(),
        readDeviceId,
        skillProposals: DECLARED_SKILL_PROPOSALS,
        paths: ["Notes"],
        agent: "t",
      }),
  },
  {
    writer: "the consolidation of merged links",
    holds: ["src/core/upkeep/lint-consolidate.ts"],
    seed: (form) => {
      put("Brain/preferences/pref-canon.md", "---\nid: pref-canon\ntopic: x\nprinciple: y\n---\n");
      put(
        "Brain/preferences/pref-dup.md",
        "---\nid: pref-dup\ntopic: x\nprinciple: y\nmerged_into: pref-canon\n---\n",
      );
      put("Brain/log/2026-05-26.md", "saw [[pref-dup]] today\n");
      return held(form, "Brain/log/2026-05-25.md", "saw [[pref-dup]] today\n");
    },
    goesOn: "Brain/log/2026-05-26.md",
    preview: () => consolidate(false),
    run: () => consolidate(true),
  },
  {
    writer: "the demotion of a stale rule",
    holds: ["src/core/upkeep/lint-consolidate.ts"],
    seed: (form) => {
      const stale = (id: string) =>
        `id: ${id}\ntopic: x\nprinciple: y\ncreated_at: 2020-01-01T00:00:00Z\n_lifecycle: stable\n`;
      put("Brain/preferences/pref-z.md", `---\n${stale("pref-z")}---\n`);
      return held(form, "Brain/preferences/pref-held.md", "", stale("pref-held"));
    },
    goesOn: "Brain/preferences/pref-z.md",
    preview: () => consolidate(false),
    run: () => consolidate(true),
  },
  {
    writer: "the restamping of privacy marks",
    holds: ["src/core/repairs/privacy-marker-restamp.ts"],
    seed: (form) => {
      put("Notes/Open.md", "---\naccess: private\n---\nx\n");
      return held(form, "Notes/Held.md", "Mine.\n", "access: private\n");
    },
    goesOn: "Notes/Open.md",
    run: () => planPrivacyMarkerRestamp(vault, { apply: true }),
  },
  ...(["overwrite", "merge"] as const).map((mode): Row => ({
    writer: `the import of a graph, ${mode}`,
    holds: ["src/core/brain/portability/graph.ts"],
    seed: (form) => {
      put("Notes/Open.md", "Mine.\n");
      return held(form, "Notes/Held.md");
    },
    goesOn: "Notes/Open.md",
    run: () => importVaultGraph(vault, { nodes: NODES }, { ...viewGuardInputs(), mode }),
  })),
  {
    writer: "the import of a bundle",
    holds: ["src/core/fs-atomic.ts"],
    seed: PLAIN,
    run: () =>
      importOkfBundle(
        vault,
        {
          manifest: { producer: "open-second-brain" },
          foreign: false,
          pages: [
            {
              entry: {
                id: "x",
                path: "Notes/Held.md",
                bundle_path: "concepts/x.md",
                class: "concept",
                kind: "note",
              },
              frontmatter: {},
              body: "New.\n",
            },
          ],
        } as unknown as ParsedOkfBundle,
        { ...viewGuardInputs(), trusted: true, overwrite: true } as Parameters<
          typeof importOkfBundle
        >[2],
      ),
  },
  {
    writer: "an export of the config onto it",
    holds: ["src/cli/helpers.ts"],
    seed: PLAIN,
    run: () => o2b("export-config", "--output", join(vault, "Notes", "Held.md")),
  },
  {
    writer: "an export of the memory onto it",
    holds: ["src/cli/helpers.ts", "src/cli/brain/verbs/export.ts"],
    seed: (form) => {
      mkdirSync(join(vault, "Brain"));
      return held(form, "Notes/Held.md");
    },
    run: () =>
      o2b(
        "brain",
        "export",
        "--format",
        "llms-txt",
        "--force",
        "--out",
        join(vault, "Notes", "Held.md"),
      ),
  },
  {
    writer: "an export of the graph onto it",
    holds: ["src/cli/helpers.ts"],
    seed: (form) => {
      mkdirSync(join(vault, "Brain"));
      return held(form, "Notes/Held.md");
    },
    run: () => o2b("brain", "graph-export", "--out", join(vault, "Notes", "Held.md")),
  },
  {
    writer: "the index of the vault",
    holds: ["src/cli/dispatch.ts"],
    seed: (form) => held(form, "Brain/_INDEX.md"),
    run: () => o2b("index"),
  },
];

const consolidate = (apply: boolean) =>
  lintConsolidate(vault, { policy: viewGuardInputs().policy, apply });

function markerConfig(): void {
  put(
    "Brain/_brain.yaml",
    "schema_version: 1\nschema:\n  page_types: [paper]\n  attributes:\n    - paper.status=state\n" +
      "notes:\n  read_paths:\n    - Notes\nguardrails:\n  marker_writeback: true\n",
  );
}

const markers = (file: string, apply = true) =>
  applyMarkerWritebacks(vault, {
    ...viewGuardInputs(),
    files: [file],
    apply,
    agent: "t",
    now: NOW,
  });

async function o2b(...args: string[]) {
  const config = join(root, "config.yaml");
  writeFileSync(config, `vault: ${vault}\n`);
  const named = args[0] === "export-config" ? [] : ["--vault", vault];
  const run = await runCli([...args, ...named], {
    env: { ...process.env, OPEN_SECOND_BRAIN_CONFIG: config },
  });
  return `${run.stdout}\n${run.stderr}`;
}

/** What the writer said: its report, or its refusal. */
async function answerOf(run: () => unknown): Promise<string> {
  try {
    return JSON.stringify(await run()) ?? "";
  } catch (err) {
    return `${(err as Error).name}: ${(err as Error).message}`;
  }
}

const stands = (path: string): Buffer | null => (existsSync(path) ? readFileSync(path) : null);

describe.each(ROWS)("$writer", (row) => {
  test.each(row.forms ?? FORMS)("leaves a locked page and names it: $name", async (form) => {
    const page = row.seed(form);
    const before = readFileSync(page);
    const read = (rel: string): string => readFileSync(join(vault, rel), "utf8");
    const kept = (row.keeps ?? []).map(read);
    const other = row.goesOn === undefined ? "" : read(row.goesOn);
    const files = row.gains === undefined ? [] : readdirSync(join(vault, row.gains));
    if (row.preview !== undefined) expect(await answerOf(row.preview)).toMatch(NAMED);
    const answer = await answerOf(row.run);
    expect(stands(page)).toEqual(before);
    expect(answer).toMatch(NAMED);
    expect((row.keeps ?? []).map(read)).toEqual(kept);
    if (row.gains !== undefined) expect(readdirSync(join(vault, row.gains))).toEqual(files);
    if (row.goesOn !== undefined) expect([answer, read(row.goesOn)]).not.toEqual([answer, other]);
  });

  test("changes the page that says false", async () => {
    const page = row.seed(OPEN);
    const before = readFileSync(page);
    const answer = await answerOf(row.run);
    expect(answer).not.toMatch(NAMED);
    expect({ answer, same: stands(page)?.equals(before) ?? false }).toEqual({
      answer,
      same: false,
    });
  });

  test.skipIf(row.once !== undefined)(
    "changes the page once its owner took the line out",
    async () => {
      const page = row.seed(LOCKED);
      await answerOf(row.run);
      writeFileSync(page, readFileSync(page, "utf8").replace("locked: true", "title: Held"));
      const before = readFileSync(page);
      const answer = await answerOf(row.run);
      expect(answer).not.toMatch(NAMED);
      expect({ answer, same: stands(page)?.equals(before) ?? false }).toEqual({
        answer,
        same: false,
      });
    },
  );
});

describe("a page its owner locks while a writer waits for it", () => {
  const LOCKED_NOW = "---\nlocked: true\n---\nMine now.\n";
  const lockFirst = (run: () => unknown) => {
    const page = join(vault, "Notes/Held.md");
    return withStepBeforeLock(
      page,
      () => writeFileSync(page, LOCKED_NOW),
      () => answerOf(run),
    );
  };

  test.each([
    [NOTE_LIFECYCLE_ACTION.delete, undefined],
    [NOTE_LIFECYCLE_ACTION.rename, "Notes/Other.md"],
    [NOTE_LIFECYCLE_ACTION.archive, undefined],
  ] as const)("%s asks again under the lock", async (action, to) => {
    const page = put("Notes/Held.md", "Mine.\n");
    expect(await lockFirst(() => onNote(action, "Notes/Held.md", to))).toMatch(NAMED);
    expect(readFileSync(page, "utf8")).toBe(LOCKED_NOW);
  });

  test("a marker that names it is refused as a row, and the run goes on", async () => {
    markerConfig();
    const page = put("Notes/Held.md", "---\ntype: paper\n---\nMine.\n");
    const other = put("Notes/Paper.md", "---\ntype: paper\n---\nx\n");
    put(
      "Notes/journal.md",
      ["Held", "Paper"]
        .map((name) => `@o2b set note=${name} field=status value=queued\n`)
        .join("\n"),
    );
    const lockedNow = LOCKED_NOW.replace("---\n", "---\ntype: paper\n");
    const input = viewGuardInputs();
    const { validateAttributeAssignment } = input.policy;
    // The owner locks it after the look at the page and before the write.
    const policy: typeof input.policy = {
      ...input.policy,
      validateAttributeAssignment: (...assignment) => {
        if (!readFileSync(page, "utf8").includes("locked")) writeFileSync(page, lockedNow);
        return validateAttributeAssignment(...assignment);
      },
    };
    const said = await answerOf(() =>
      applyMarkerWritebacks(vault, {
        ...input,
        policy,
        files: ["Notes/journal.md"],
        apply: true,
        agent: "t",
        now: NOW,
      }),
    );
    expect(said).toMatch(/"status":"refused"[^}]*PAGE_LOCKED/u);
    expect(readFileSync(page, "utf8")).toBe(lockedNow);
    expect(readFileSync(other, "utf8")).toContain("status=queued");
  });
});

test("a link that stands on a locked page already asks nothing of its owner", () => {
  put("Notes/Target.md", "# Target\n");
  const page = held(LOCKED, "Notes/Held.md", "See [[Notes/Target]].\n");
  const text = readFileSync(page, "utf8");
  for (const options of [{}, { apply: true, confirm: REPAIR_CONFIRM_PHRASE }]) {
    const { decisions } = runRepairLane(vault, REPAIRS.slice(0, 1), {
      ...viewGuardInputs(),
      ...options,
    });
    expect(decisions.map(({ action }) => action)).toEqual(["skip-existing"]);
  }
  expect(readFileSync(page, "utf8")).toBe(text);
});

test.skipIf(IS_WINDOWS)(
  "an export asks for the mark at the name it is given and where that leads",
  async () => {
    const page = put("Notes/Held.md", "---\nlocked: true\n---\nMine.\n");
    const link = join(root, "config.json");
    for (const make of [symlinkSync, linkSync]) {
      make(page, link);
      // oxlint-disable-next-line no-await-in-loop -- one name, two kinds of link
      expect(await o2b("export-config", "--output", link)).toMatch(NAMED);
      rmSync(link);
    }
    expect(readFileSync(page, "utf8")).toContain("Mine.");
  },
);

/** Files with a question about the mark that a test beside their own fixtures holds. */
const HELD_ELSEWHERE: Readonly<Record<string, string>> = {
  "src/core/brain/notes/revert.ts": "tests/core/brain/notes/revert.test.ts",
  "src/cli/brain/verbs/tiers.ts": "tests/cli/brain-tiers.test.ts",
  "src/core/brain/portability/okf.ts": "tests/core/brain/portability/okf.test.ts",
  "src/core/surface/skill-proposals.ts": "tests/core/brain/skill-proposals-rewrite.test.ts",
  "src/core/view/page-io.ts": "tests/core/view/page-io.test.ts",
  "src/mcp/brain/lifecycle-file-tools.ts": "tests/mcp/note-lifecycle.test.ts",
};

/** Files that replace, move or remove files by themselves, none of them a note of the user. */
const NO_NOTE: Readonly<Record<string, ReadonlyArray<string>>> = {
  "pages, logs and state the product keeps under `Brain/` or in the state of the device": [
    "src/core/audit/lineage/identity.ts",
    "src/core/brain/checkpoint-store.ts",
    "src/core/brain/idempotency-ledger.ts",
    "src/core/brain/log-append-io.ts",
    "src/core/brain/notes/pending/pending-lanes.ts",
    "src/core/brain/notes/pending/settlement.ts",
    "src/core/brain/notes/write-record.ts",
    "src/core/brain/policy/freeze.ts",
    "src/core/brain/policy/permissions/ledger.ts",
    "src/core/brain/portability/pointer.ts",
    "src/core/brain/secrets/crypto.ts",
    "src/core/brain/secrets/envelope.ts",
    "src/core/brain/secrets/store.ts",
    "src/core/brain/secrets/token-store.ts",
    "src/core/brain/sync-lockfile.ts",
    "src/core/claims/truth/store.ts",
    "src/core/commitments/exact-state.ts",
    "src/core/commitments/intentions.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/delivery/anticipatory-prune.ts",
    "src/core/delivery/anticipatory-queue.ts",
    "src/core/dream/dream-apply.ts",
    "src/core/dream/owner/owner.ts",
    "src/core/dream/queue/agent-check.ts",
    "src/core/dream/queue/agent-executor.ts",
    "src/core/dream/queue/agent-verified.ts",
    "src/core/dream/queue/run-record.ts",
    "src/core/dream/trigger/claim.ts",
    "src/core/dream/trigger/record.ts",
    "src/core/project-history/git/ingest.ts",
    "src/core/reliability/audit.ts",
    "src/core/repairs/runner.ts",
    "src/core/rules/preference.ts",
    "src/core/rules/signal-retire.ts",
    "src/core/sources/capture/capture-note.ts",
    "src/core/state/machine-state.ts",
    "src/core/state/state-moves.ts",
    "src/core/surface/skill-accept-journal.ts",
    "src/core/topics/writer-state.ts",
    "src/core/upkeep/payload-inventory.ts",
    "src/core/upkeep/watchdog.ts",
  ],
  "the record store, its migration, its locks and the recovery points": [
    "src/core/fs-lock.ts",
    "src/core/migration-gate.ts",
    "src/core/snapshots/snapshot.ts",
    "src/core/snapshots/tar-extract.ts",
    "src/core/sqlite-file-set.ts",
    "src/core/store-engine/atomic.ts",
    "src/core/store-engine/blob-write.ts",
    "src/core/store-engine/clock.ts",
    "src/core/store-migration/auto-claimed-writes.ts",
    "src/core/store-migration/auto-removal-notice.ts",
    "src/core/store-migration/auto-removal.ts",
    "src/core/store-migration/auto-state.ts",
    "src/core/store-migration/backup.ts",
    "src/core/store-migration/exporters.ts",
    "src/core/store-migration/freeze-carry.ts",
    "src/core/store-migration/journal.ts",
    "src/core/store-migration/local-state.ts",
    "src/core/store-migration/relocation-surface.ts",
    "src/core/store-migration/removal.ts",
    "src/core/store-migration/rollback.ts",
    "src/core/store-migration/spill-map.ts",
    "src/core/store-migration/state-migrate.ts",
    "src/core/store-migration/worker-log.ts",
    "src/core/store/clock-store.ts",
    "src/core/store/held-ledger.ts",
    "src/core/store/local-lock.ts",
    "src/core/store/partition-leave.ts",
    "src/core/store/process-lock.ts",
    "src/core/store/safe-fs.ts",
    "src/core/store/session-paths-clear.ts",
    "src/core/store/store-relocation.ts",
    "src/core/vault-adapter/vault-binding.ts",
  ],
  "the view's own pages, the pulse page and their stamps, temp files and day marks": [
    "src/core/board/departure.ts",
    "src/core/board/observed-record.ts",
    "src/core/board/quiet-notice-day.ts",
    "src/core/board/scan-ledger.ts",
    "src/core/board/session-paths.ts",
    "src/core/pages/html-state.ts",
    "src/core/pages/pulse/watch.ts",
    "src/core/pages/pulse/web-port.ts",
    "src/core/pages/pulse/web-wake.ts",
    "src/core/pulse/outdated-marks.ts",
    "src/core/pulse/snapshot.ts",
    "src/core/pulse/trigger-run.ts",
    "src/core/pulse/trigger.ts",
    "src/core/view/default-folder.ts",
    "src/core/view/page-stats.ts",
    "src/core/view/pulse-page.ts",
    "src/core/view/start-pass.ts",
    "src/core/view/view-records.ts",
  ],
  "the search index, its queue and the data of the benchmarks": [
    "src/core/search/activation/store.ts",
    "src/core/search/bench/embedding-cache.ts",
    "src/core/search/bench/fixture.ts",
    "src/core/search/bench/phases.ts",
    "src/core/search/bench/run-store.ts",
    "src/core/search/build-progress.ts",
    "src/core/search/embeddings/registry.ts",
    "src/core/search/feedback.ts",
    "src/core/search/freshen.ts",
    "src/core/search/indexer.ts",
    "src/core/search/link-ratchet.ts",
    "src/core/search/reinforce.ts",
    "src/core/search/rerank/registry.ts",
    "src/core/search/session-focus.ts",
    "src/core/search/store/lifecycle.ts",
    "src/core/search/tuning-store.ts",
    "src/core/search/tuning.ts",
  ],
  "the program itself, the hosts it is connected to and its caches: no note of the vault": [
    "src/cli/install-cli-windows.ts",
    "src/cli/install-cli.ts",
    "src/cli/install/pulse-watch-unit.ts",
    "src/cli/launcher-entries.ts",
    "src/cli/launcher-lock.ts",
    "src/cli/launcher.ts",
    "src/cli/mcp-http.ts",
    "src/cli/mcp-shared.ts",
    "src/cli/shared-update.ts",
    "src/cli/uninstall.ts",
    "src/core/doctor.ts",
    "src/core/install/adapters/aider.ts",
    "src/core/install/adapters/generic.ts",
    "src/core/install/adapters/pi.ts",
    "src/core/install/doctor-selftest.ts",
    "src/core/install/init.ts",
    "src/core/install/pretool-host-backup.ts",
    "src/core/maintenance/dependency-tree.ts",
    "src/core/maintenance/o2b-command.ts",
    "src/core/maintenance/self-heal-upgrade-state.ts",
    "src/core/runtime/device-config.ts",
    "src/core/serving/shared/address.ts",
    "src/core/serving/shared/lock.ts",
    "src/mcp/artifact-store.ts",
  ],
  "an export of JSON to a name the command builds": [
    "src/cli/brain/verbs/continuity.ts",
    "src/cli/search/verbs/schema-export.ts",
  ],
  "the writer of the generated index, whose one caller asks before it": ["src/core/vault.ts"],
};

/** The calls that replace, move or remove a file without the shared writers. */
const DIRECT_RE =
  /(?<!function\s)(?<![\w$])(?:renameSync|renameWithRetry|rmSync|unlinkSync|unlinkWithRetry|removeTreeSync|copyFileSync|cpSync|linkSync|writeFileSync|truncateSync|rename|unlink|rm|writeFile|copyFile)\(/u;
const FILE_CALLS_RE = /node:fs|fs-atomic|Bun\.write/u;
const ASKS_RE =
  /(?<!function\s)(?<![\w$])(?:assertPageNotLocked|isLockedPage|isLockedPageFile|lockedPagesUnder)\(|instanceof LockedPageError/u;

test("every file that replaces, moves or removes files asks for the mark or touches no note", async () => {
  const asking: string[] = [];
  const direct: string[] = [];
  const sources = new Bun.Glob("src/**/*.ts").scan(REPO_ROOT);
  for await (const file of sources) {
    const source = await Bun.file(join(REPO_ROOT, file)).text();
    if (!FILE_CALLS_RE.test(source)) continue;
    const rel = file.replaceAll("\\", "/");
    const { code } = lexSource(source);
    if (ASKS_RE.test(code)) asking.push(rel);
    else if (DIRECT_RE.test(code)) direct.push(rel);
  }
  // A new file here gets a row above, or a test named in HELD_ELSEWHERE.
  const rows = ROWS.flatMap((row) => row.holds);
  expect(asking.toSorted()).toEqual(
    [...new Set([...rows, ...Object.keys(HELD_ELSEWHERE)])].toSorted(),
  );
  // A new file here asks for the mark, or is listed with the reason it touches no note.
  expect(direct.toSorted()).toEqual(Object.values(NO_NOTE).flat().toSorted());
  for (const path of Object.values(HELD_ELSEWHERE)) {
    expect(await Bun.file(join(REPO_ROOT, path)).text()).toContain("PAGE_LOCKED");
  }
});
