import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  collectExplorerData,
  renderExportedHtml,
  __resetExplorerTemplateCacheForTests,
} from "../../../src/core/brain/temporal/explorer.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-explorer-dl-"));
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Brain", "retired"), { recursive: true });
});

afterEach(() => {
  __resetExplorerTemplateCacheForTests();
  try {
    rmSync(vault, { recursive: true, force: true });
  } catch {}
});

describe("explorer deep-link", () => {
  test("renderExportedHtml substitutes vault path", () => {
    const graph = collectExplorerData(vault, {
      policy: testRulePolicy,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
    });
    const html = renderExportedHtml(graph, "/my/vault");
    expect(html).toContain("\\/my\\/vault");
    expect(html).not.toContain("__VAULT_PATH__");
  });

  test("renderExportedHtml with no vault path renders empty", () => {
    const graph = collectExplorerData(vault, {
      policy: testRulePolicy,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
    });
    const html = renderExportedHtml(graph);
    expect(html).not.toContain("__VAULT_PATH__");
  });
});
