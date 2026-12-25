/**
 * What an `@o2b` marker says belongs to the note it stands in. A marker of a
 * private note, or one inside a private region, makes a private signal, fact or
 * skill draft, and so does everything made of those later. A marker of an open
 * note makes what it always made.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { brainDirs, preferencePath } from "../../../src/core/brain/paths.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { importSession } from "../../../src/core/brain/sessions/index.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import { readDeviceId } from "../../../src/core/config.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { isPathReadableAtReach } from "../../../src/core/sources/provenance/reach-read.ts";
import { commitSkillPageDraft } from "../../../src/core/surface/skill-page-drafts.ts";
import {
  DECLARED_SKILL_PROPOSALS,
  acceptSkillProposal,
} from "../../../src/core/surface/skill-proposals.ts";
import { parseFrontmatter } from "../../../src/core/vault.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { dream } from "../../helpers/dream.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { searchOperations, stampReads } from "../../helpers/search-ports.ts";
import { makeTestVault, type TestVault } from "../../helpers/test-vault.ts";

const { scanInline } = await openNotes().markerScan();
const { writePreference } = await openRules().preferences();
const { extractFacts } = await openClaims().extraction();

const NOW = new Date("2026-07-27T09:00:00Z");

let made: TestVault;
let vault: string;

beforeEach(() => {
  made = makeTestVault("o2b-marker-private-");
  vault = made.vault;
  const dirs = brainDirs(vault);
  for (const dir of [dirs.inbox, dirs.processed, dirs.preferences, dirs.retired, dirs.log]) {
    mkdirSync(dir, { recursive: true });
  }
  mkdirSync(join(vault, "Daily"));
  writeFileSync(
    join(dirs.brain, "_brain.yaml"),
    `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - Daily\n`,
  );
});

afterEach(() => made.cleanup());

const note = (name: string, text: string): void =>
  writeFileSync(join(vault, "Daily", `${name}.md`), text);

const scan = () =>
  scanInline(vault, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readDeviceId,
    skillProposals: DECLARED_SKILL_PROPOSALS,
    agent: "tester",
    now: NOW,
    configPath: made.configPath,
  });

/** The pages of a folder under `Brain/`, by path. */
function pagesOf(folder: string): string[] {
  return readdirSync(join(vault, "Brain", folder), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => `Brain/${folder}/${entry.name}`)
    .toSorted();
}

const visibilityOf = (rel: string) => parseFrontmatter(join(vault, rel))[0]["visibility"];
const remote = (rel: string): boolean => isPathReadableAtReach(vault, rel, "remote", new Map());

const FEEDBACK = `@o2b feedback positive topic=naming principle="Rulemark first."`;

/** A note that holds `marker`, and the visibility of what the marker makes. */
const NOTES: Readonly<Record<string, readonly [(marker: string) => string, unknown]>> = {
  "a private note": [(m) => `---\nvisibility: private\n---\n${m}\n`, ["private"]],
  "a note with a privacy marker": [(m) => `---\naccess: private\n---\n${m}\n`, ["private"]],
  "a note with an unclear visibility": [
    (m) => `---\n"visibility": private\n---\n${m}\n`,
    ["private"],
  ],
  "a note with a scope": [(m) => `---\nvisibility: [team-a]\n---\n${m}\n`, ["team-a"]],
  "a private region of an open note": [
    (m) => `openmark\n<private>\n${m}\n</private>\n`,
    ["private"],
  ],
  "an open note": [(m) => `${m}\n`, undefined],
  "an open note beside a private region": [
    (m) => `<private>\nother\n</private>\n${m}\n<private>\nother\n</private>\n`,
    undefined,
  ],
};

describe("what a marker makes has the visibility of its note", () => {
  for (const [name, [text, visibility]] of Object.entries(NOTES)) {
    const open = !JSON.stringify(visibility ?? "").includes("private");

    for (const marker of [
      FEEDBACK,
      `\`\`\`o2b\nkind: feedback\nsignal: positive\ntopic: naming\nprinciple: Rulemark first.\n\`\`\``,
    ]) {
      const shape = marker.startsWith("@") ? "line" : "block";
      test(`a signal of ${name}, as a ${shape}`, async () => {
        note("n", text(marker));
        expect(await scan()).toMatchObject({ created: 1, errors: [] });
        const [signal] = pagesOf("inbox");
        expect(readFileSync(join(vault, signal!), "utf8")).toContain("Rulemark first.");
        expect(visibilityOf(signal!)).toEqual(visibility as string[]);
        expect(remote(signal!)).toBe(open);
      });
    }

    test(`a fact of ${name}`, async () => {
      writePreference(
        vault,
        {
          slug: "gate",
          topic: "gate",
          principle: "The gate is green.",
          created_at: "2026-07-01T00:00:00Z",
          unconfirmed_until: "2026-08-01T00:00:00Z",
          status: "confirmed",
          evidenced_by: [],
        },
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: made.configPath,
        },
      );
      note("n", text(`@o2b fact topic=deploy principle="Rulemark." premise=gate level=deduced`));
      expect(await scan()).toMatchObject({ facts: 1, errors: [] });
      expect(visibilityOf("Brain/preferences/pref-deploy.md")).toEqual(visibility as string[]);
      // The nightly pass rewrites the rule and keeps its visibility.
      dream(vault, { now: NOW, configPath: made.configPath });
      expect(remote("Brain/preferences/pref-deploy.md")).toBe(open);
    });

    test(`a skill of ${name}, drafted and accepted`, async () => {
      note("n", text(`@o2b skill name="release check" body="Rulemark steps"`));
      expect(await scan()).toMatchObject({ skills: 1, errors: [] });
      const [draft] = pagesOf("skill-proposals/pending");
      expect(visibilityOf(draft!)).toEqual(visibility as string[]);
      acceptSkillProposal(
        vault,
        parseFrontmatter(join(vault, draft!))[0]["slug"] as string,
        SNAPSHOT_GATE,
        { now: NOW },
      );
      const accepted = readdirSync(vault, { recursive: true, encoding: "utf8" })
        .map((rel) => rel.replaceAll("\\", "/"))
        .filter((rel) => rel.endsWith(".md") && !rel.startsWith("Daily/"))
        .filter((rel) => readFileSync(join(vault, rel), "utf8").includes("Rulemark steps"));
      expect(accepted.length).toBeGreaterThan(1);
      expect(accepted.map((rel) => [rel, remote(rel)])).toEqual(accepted.map((rel) => [rel, open]));
    });
  }
});

test("a rule the nightly pass makes of such signals stays private", async () => {
  ["one", "two", "three"].forEach((word, at) => {
    const head = at === 1 ? "---\nvisibility: private\n---\n" : "";
    note(word, `${head}@o2b feedback positive topic=naming principle="Rulemark ${word}."\n`);
  });
  expect(await scan()).toMatchObject({ created: 3 });
  dream(vault, { now: NOW, configPath: made.configPath });
  expect(visibilityOf(`Brain/preferences/pref-naming.md`)).toEqual(["private"]);
  expect(preferencePath(vault, "naming")).toBe(join(vault, "Brain/preferences/pref-naming.md"));
});

test("a signal the owner reserved in a form the reader cannot take makes a private rule", async () => {
  for (const word of ["one", "two", "three"]) {
    note(word, `@o2b feedback positive topic=naming principle="Rulemark ${word}."\n`);
  }
  await scan();
  const signal = join(vault, pagesOf("inbox")[1]!);
  const text = readFileSync(signal, "utf8");
  writeFileSync(signal, text.replace("---\n", '---\n"visibility": private\n'));
  dream(vault, { now: NOW, configPath: made.configPath });
  expect(visibilityOf(`Brain/preferences/pref-naming.md`)).toEqual(["private"]);
});

test("one private value makes the whole marker private", async () => {
  const block = `\`\`\`o2b\nkind: feedback\nsignal: positive\ntopic: naming`;
  note(
    "n",
    `openmark\n${block}\nprinciple: <private>Rulemark</private> first.\n\`\`\`\nopenmark\n`,
  );
  expect(await scan()).toMatchObject({ created: 1, errors: [] });
  expect(visibilityOf(pagesOf("inbox")[0]!)).toEqual(["private"]);
});

test("a signal page that exists is not rewritten", async () => {
  note("n", `${FEEDBACK}\n`);
  await scan();
  const [signal] = pagesOf("inbox");
  const before = readFileSync(join(vault, signal!), "utf8");
  note("n", `---\nvisibility: private\n---\n${FEEDBACK}\n`);
  expect(await scan()).toMatchObject({ created: 0, deduped: 1 });
  expect(pagesOf("inbox")).toEqual([signal!]);
  expect(readFileSync(join(vault, signal!), "utf8")).toBe(before);
});

test("a draft the owner reserved in a form the reader cannot take is accepted as private", async () => {
  note("n", `@o2b skill name="release check" body="Rulemark steps"\n`);
  await scan();
  const draft = join(vault, pagesOf("skill-proposals/pending")[0]!);
  const text = readFileSync(draft, "utf8");
  writeFileSync(draft, text.replace("---\n", '---\n"visibility": private\n'));
  const slug = parseFrontmatter(draft)[0]["slug"] as string;
  acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { now: NOW });
  const accepted = readdirSync(vault, { recursive: true, encoding: "utf8" })
    .map((rel) => rel.replaceAll("\\", "/"))
    .filter((rel) => rel.endsWith(".md") && !rel.startsWith("Daily/"))
    .filter((rel) => readFileSync(join(vault, rel), "utf8").includes("Rulemark steps"));
  expect(accepted.length).toBeGreaterThan(1);
  expect(accepted.filter(remote)).toEqual([]);
});

test("a skill drafted from a private page stays private", () => {
  const draft = { name: "backup-check", description: "d", triggers: ["backup"], body: "Rulemark" };
  for (const [head, visibility] of [
    ["visibility: private", ["private"]],
    ['"visibility": private', ["private"]],
    ["tier: core", undefined],
  ] as const) {
    note("page", `---\n${head}\n---\nRulemark\n`);
    const { path } = commitSkillPageDraft(vault, "Daily/page.md", draft, { now: NOW });
    expect(parseFrontmatter(path)[0]["visibility"]).toEqual(visibility as unknown as string[]);
    rmSync(path);
  }
});

describe("a marker in a private region of a conversation makes a private signal", () => {
  const TEXT = `@o2b feedback positive topic=open principle="Openmark."\n<private>\n${FEEDBACK}\n</private>`;
  const common = () => ({
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readDeviceId,
    configPath: made.configPath,
    env: process.env,
    agent: "tester",
    now: NOW,
  });
  const CAPTURES: Readonly<Record<string, () => Promise<{ signals_created: number }>>> = {
    "as it is typed": () =>
      captureSessionLifecycleEvent(
        vault,
        { hook_event_name: "UserPromptSubmit", session_id: "s", prompt: TEXT },
        { ...common(), searchOperations, stampReads, protectToOwner: restrictToOwner },
      ),
    "from its transcript": () => {
      const path = join(vault, "..", "session.jsonl");
      const message = { role: "user", content: [{ type: "text", text: TEXT }] };
      const turn = {
        type: "user",
        entrypoint: "cli",
        uuid: "u0",
        timestamp: NOW.toISOString(),
        sessionId: "s",
      };
      writeFileSync(path, `${JSON.stringify({ ...turn, parentUuid: null, message })}\n`);
      return importSession(vault, path, common());
    },
  };
  for (const [name, capture] of Object.entries(CAPTURES)) {
    test(name, async () => {
      expect((await capture()).signals_created).toBe(2);
      const signals = pagesOf("inbox").map((rel) => [rel.includes("naming"), visibilityOf(rel)]);
      expect(signals).toEqual([
        [true, ["private"]],
        [false, undefined],
      ] as never);
    });
  }
});

test("a fact taken out of a conversation comes from its open text alone", () => {
  const text = "ask open@example.com\n<private>\nask hidden@example.com\n</private>\n";
  expect(extractFacts(text).map((fact) => fact.text)).toEqual(["open@example.com"]);
});
