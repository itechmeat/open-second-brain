/**
 * A page of the product that repeats a sentence of a note says nothing of
 * where the sentence stood. Such a page leaves this machine only while every
 * note it repeats may, and no private region of a note is repeated at all.
 */

import { afterEach, beforeEach, describe, expect, test, type Mock } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import { createPledgePage } from "../../../src/core/commitments/pledges.ts";
import { defaultConfigPath, resolveAgentName } from "../../../src/core/config.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import {
  isPathReadableAtReach,
  pageTextForRemote,
} from "../../../src/core/sources/provenance/reach-read.ts";
import { listVaultPages } from "../../../src/core/vault.ts";
import { recordEmbeddingRequests } from "../../helpers/embedding-recorder.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { sqliteVecLoadable } from "../../helpers/sqlite-vec.ts";

const { detectTensionsInVault, listTensions } = await openClaims().groups("tensions");
const { tensionNoteWalk } = await openNotes().groups("walk");
const { indexVault } = await openSearch().groups("index");

let made: ReturnType<typeof createTempVault>;
let vault: string;
let sent: string[];
let fetchDouble: Mock<typeof fetch>;

beforeEach(() => {
  made = createTempVault("priv-repeat");
  vault = made.vault;
  ({ sent, fetchDouble } = recordEmbeddingRequests());
  writeMd(vault, "notes/open.md", "openmark\n");
});

afterEach(() => {
  fetchDouble.mockRestore();
  made.cleanup();
});

async function embed(baseUrl = "https://embeddings.invalid/v1"): Promise<string> {
  const semantic = {
    enabled: true,
    provider: "openai-compat" as const,
    baseUrl,
    model: "fake-model",
    apiKey: FAKE_PROVIDER_KEY,
    dimension: 4,
  };
  await indexVault(makeConfig({ vault, dbPath: made.dbPath, semantic }), { embeddings: true });
  return sent.join("\n");
}

const remote = (rel: string): boolean => isPathReadableAtReach(vault, rel, "remote", new Map());

const PRIVATE = "---\nvisibility: private\n---\nquotemark\n";
const QUOTED_KEY = '---\n"visibility": private\n---\nquotemark\n';
const REGION = "shell\n\n<private>quotemark</private>\n";

/** The pages that repeat the note `subject`, by the kind of page. */
const REPEATING: Readonly<Record<string, (subject: string) => string>> = {
  tension: (subject) =>
    `---\ntype: tension\nsubject_a: notes/open.md\nsubject_b: ${subject}\n---\nquotemark\n`,
  pledge: (subject) =>
    `---\ntitle: Send it\ndue: 2027-01-01\nsource: "[[${subject}]]"\nevidence: [quotemark]\nfulfilled: false\n---\nquotemark\n`,
  distillation: (subject) =>
    `---\nkind: brain-distillation\nsource_path: ${subject}\n---\nquotemark\n`,
  "source summary": (subject) =>
    `---\nkind: brain-source\nsource_path: ${subject}\n---\nquotemark\n`,
};

describe.skipIf(!sqliteVecLoadable())("a page that repeats a note is held back with it", () => {
  const NOTES: Readonly<Record<string, readonly [text: string, name: string]>> = {
    "a private note": [PRIVATE, "notes/source.md"],
    "a note with an unclear visibility": [QUOTED_KEY, "notes/source.md"],
    "a note with a comment after its visibility": [
      "---\nvisibility: private # for now\n---\nquotemark\n",
      "notes/source.md",
    ],
    "a note with a private region": [REGION, "notes/source.md"],
  };
  for (const [kind, repeat] of Object.entries(REPEATING)) {
    for (const [title, [text, name]] of Object.entries(NOTES)) {
      test(`${kind}: ${title}`, async () => {
        writeMd(vault, "notes/source.md", text);
        writeMd(vault, "notes/repeat.md", repeat(name));
        const all = await embed();
        expect(all).toContain("openmark");
        expect(all).not.toContain("quotemark");
      });
    }

    test(`${kind}: an open note leaves it sent`, async () => {
      writeMd(vault, "notes/source.md", "an open source\n");
      writeMd(vault, "notes/repeat.md", repeat("notes/source.md"));
      expect(await embed()).toContain("quotemark");
      expect(remote("notes/repeat.md")).toBe(true);
    });

    test(`${kind}: an endpoint on this machine gets it as before`, async () => {
      writeMd(vault, "notes/source.md", REGION);
      writeMd(vault, "notes/repeat.md", repeat("notes/source.md"));
      expect(await embed("http://127.0.0.1:9/v1")).toContain("quotemark");
    });

    test(`${kind}: a reader on another machine loses it with a private note`, () => {
      writeMd(vault, "notes/source.md", PRIVATE);
      writeMd(vault, "notes/repeat.md", repeat("notes/source.md"));
      expect(remote("notes/repeat.md")).toBe(false);
      const listed = listVaultPages(vault, { reach: "remote" }).map((p) =>
        relative(vault, p.path).replaceAll("\\", "/"),
      );
      expect(listed).toContain("notes/open.md");
      expect(listed).not.toContain("notes/repeat.md");
    });
  }

  test("a note named by the id it declares counts as well", async () => {
    writeMd(vault, "notes/source.md", QUOTED_KEY.replace("---\n", "---\nid: named\n"));
    writeMd(vault, "notes/repeat.md", REPEATING["tension"]!("named"));
    expect(await embed()).not.toContain("quotemark");
  });

  test("a distillation of an address or of a page that is gone is judged by itself", async () => {
    const repeat = REPEATING["distillation"]!;
    writeMd(vault, "notes/repeat.md", repeat("https://example.invalid/page.md"));
    writeMd(vault, "notes/gone.md", repeat("notes/removed.md"));
    await embed();
    expect(sent.filter((text) => text.includes("quotemark"))).toHaveLength(2);
  });

  for (const [name, spelled] of Object.entries<() => string>({
    "an absolute path": () => JSON.stringify(join(vault, "notes", "source.md")),
    "a path without its ending": () => "notes/source",
    "a link without its ending": () => '"[[notes/source]]"',
  })) {
    for (const kind of ["distillation", "source summary"]) {
      test(`${kind}: its note named by ${name}`, async () => {
        const repeat = REPEATING[kind]!(spelled());
        writeMd(vault, "notes/repeat.md", repeat);
        writeMd(vault, "notes/source.md", "an open source\n");
        expect(await embed()).toContain("quotemark");
        expect(remote("notes/repeat.md")).toBe(true);
        sent.length = 0;
        writeMd(vault, "notes/source.md", PRIVATE);
        writeMd(vault, "notes/repeat.md", `${repeat}more of the quotemark\n`);
        expect(await embed()).not.toContain("quotemark");
        expect(remote("notes/repeat.md")).toBe(false);
        const listed = listVaultPages(vault, { reach: "remote" }).map((page) => page.title);
        expect(listed).toEqual(["open"]);
      });
    }
  }

  test("two pages that restate each other end the question", async () => {
    const repeat = REPEATING["distillation"]!;
    writeMd(vault, "notes/one.md", repeat("notes/two.md"));
    writeMd(vault, "notes/two.md", repeat("notes/one.md"));
    expect(await embed()).not.toContain("quotemark");
    expect(remote("notes/one.md")).toBe(false);
  });

  test("the profile the product writes from every preference is no page to send", async () => {
    writeMd(vault, "Brain/profile.md", "# Profile\n\nquotemark\n");
    expect(await embed()).not.toContain("quotemark");
    expect(pageTextForRemote(vault, "Brain/profile.md", [], new Map())).toEqual({
      refusal: "internal",
    });
  });
});

test("a pledge as the product writes it goes with the page it was read from", () => {
  const text = "I will send the quotemark report on Friday.\n";
  writeMd(vault, "notes/source.md", text);
  const pledge = createPledgePage(vault, {
    title: "Send it",
    due: "2027-01-01",
    source: "notes/source.md",
    sourceText: text,
    visibility: [],
    evidence: ["quotemark report"],
    agent: "tester",
  } as unknown as Parameters<typeof createPledgePage>[1]);
  const rel = relative(vault, join(vault, relative(vault, pledge.path))).replaceAll("\\", "/");
  const at = readFileSync(join(vault, rel), "utf8");
  expect(at).toContain("quotemark report");
  expect(remote(rel)).toBe(true);
  writeMd(vault, "notes/source.md", `---\nvisibility: private\n---\n${text}`);
  expect(remote(rel)).toBe(false);
  expect(pageTextForRemote(vault, rel, [], new Map())).toEqual({ refusal: "private" });
});

test("a store record is the machine's own, whatever the index says of it", () => {
  expect(pageTextForRemote(vault, ".brain-store/shared/e1", [], new Map())).toEqual({
    refusal: "internal",
  });
});

test("the detector reads no private region", () => {
  mkdirSync(brainDirs(vault).brain, { recursive: true });
  atomicWriteFileSync(
    join(brainDirs(vault).brain, "_brain.yaml"),
    `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - notes\n`,
  );
  writeMd(vault, "notes/tabs.md", "Always use tabs for indentation in source files.\n");
  const never = "Never use tabs for indentation in source files.";
  // The folder is the one the open note of every test stands in, spelled as on
  // disk: where names differ by case only, "Notes" would be that same folder
  // under a name the walk does not meet.
  const detect = (): { created: number; scannedFiles: number } => {
    const { created, scannedFiles } = detectTensionsInVault(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      noteWalk: tensionNoteWalk(testRulePolicy),
      resolveAgentName,
      agent: "tester",
      configPath: defaultConfigPath(),
    });
    return { created, scannedFiles };
  };
  writeMd(vault, "notes/spaces.md", `Open words.\n\n<private>\n${never}\n</private>\n`);
  expect(detect()).toEqual({ created: 0, scannedFiles: 3 });
  writeMd(vault, "notes/spaces.md", `${never}\n\n<private>\nquotemark\n</private>\n`);
  expect(detect()).toEqual({ created: 1, scannedFiles: 3 });
  expect(JSON.stringify(listTensions(vault))).not.toContain("quotemark");
});

test("a page the index holds as private is settled without reading it", () => {
  writeMd(vault, "notes/source.md", PRIVATE);
  const cache = new Map();
  for (const tokens of [["private"], ["team", "private"]]) {
    expect(pageTextForRemote(vault, "notes/source.md", tokens, cache)).toEqual({
      refusal: "private",
    });
  }
  // Every page that is read is kept in the cache.
  expect(cache.size).toBe(0);
  expect(pageTextForRemote(vault, "notes/source.md", [], cache)).toEqual({ refusal: "private" });
  expect(cache.size).toBe(1);
});
