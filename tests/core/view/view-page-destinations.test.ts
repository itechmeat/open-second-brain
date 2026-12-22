/**
 * A path a command's input names is no way into a page whose edits count
 * as the owner's: an export refuses such a destination, the inbox drain
 * leaves such an idea staged, and the privacy restamp passes the page by.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assertDestinationOutsideView } from "../../../src/cli/helpers.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { planPrivacyMarkerRestamp } from "../../../src/core/brain/privacy-marker-restamp.ts";
import { CAPTURE_DRAIN_OBLIGATIONS } from "../../../src/core/commitments/obligations.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import {
  listStagedCaptures,
  writeCaptureNote,
} from "../../../src/core/sources/capture/capture-note.ts";
import { drainInbox } from "../../../src/core/sources/capture/inbox-drain.ts";
import { evaluateIngestAdmission } from "../../../src/core/upkeep/storage/gate.ts";
import { VIEW_TARGET_ENV } from "../../../src/core/view/constants.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { linkGraphSettings } from "../../helpers/policy-capabilities.ts";
import { testMarkerGrammar, testRulePolicy } from "../../helpers/rule-policy.ts";
import { runCli } from "../../helpers/run-cli.ts";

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
  ] as const) {
    process.env[VIEW_TARGET_ENV] = join(vault, view);
    await expect(assertDestinationOutsideView(join(vault, folder), "folder")).rejects.toThrow(
      /human view folder/,
    );
  }
  await assertDestinationOutsideView(join(vault, "exports"), "folder");
});

test("a page of another machine's view is refused by its own id line", async () => {
  process.env[VIEW_TARGET_ENV] = "none";
  writeFileSync(join(vault, "rules.md"), PAGE);
  await expect(assertDestinationOutsideView(join(vault, "rules.md"))).rejects.toThrow(
    /page of the human view/,
  );
});

test("the config export leaves a page as it is", async () => {
  writeFileSync(join(vault, "rules.md"), PAGE);
  const result = await runCli(["export-config", "--output", join(vault, "rules.md")]);
  expect(result.returncode).toBe(1);
  expect(result.stderr).toContain("page of the human view");
  expect(readFileSync(join(vault, "rules.md"), "utf8")).toBe(PAGE);
});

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
    admitIngest: evaluateIngestAdmission,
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
