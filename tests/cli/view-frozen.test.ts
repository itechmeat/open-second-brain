/**
 * `o2b view render` and `o2b view accept --apply` on a frozen machine, one
 * that is switched and one that keeps its pages: a human edit the verb would store is refused by the freeze, and
 * the verb answers refused (exit 1, an error line, `ok: false` with
 * `--json`) instead of failing with an unhandled error. The page keeps the
 * edit and no version is recorded as read.
 */
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { handleViewSubcommand } from "../../src/cli/view.ts";
import { freezeVault, unfreezeVault } from "../../src/core/brain/policy/freeze.ts";
import { resetFreezeMarkerCache } from "../../src/core/brain/freeze-marker.ts";
import { resetVaultIdentityPins } from "../../src/core/brain/vault-identity.ts";
import { forgetMachineStateCache } from "../../src/core/state/machine-state.ts";
import { openStore, type StoreHandle } from "../../src/core/store/store-open.ts";
import { isLargeEdit, keptLargeEdit } from "../../src/core/view/accept.ts";
import { VIEW_REPLACED_KIND, VIEW_TARGET_ENV } from "../../src/core/view/constants.ts";
import { runViewPass, type ViewPassOptions } from "../../src/core/view/render.ts";
import { claimViewWriter } from "../../src/core/view/writer.ts";
import { partitionRecords, switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { seedPreference } from "../core/view/fixtures/seed.ts";
import { VIEW_RULES } from "../helpers/view-ports.ts";

const SEEDED = Date.UTC(2026, 10, 6, 10, 0, 0);

let env: StoreEnv | undefined;
let savedTarget: string | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
  if (savedTarget === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = savedTarget;
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

interface Bed {
  readonly env: StoreEnv;
  readonly view: string;
  readonly store: () => StoreHandle;
  readonly pass: (hooks?: ViewPassOptions["hooks"]) => void;
}

/** A machine that writes the view, switched or keeping its pages, with `rules` confirmed rules rendered twice. */
function bed(rules: number, keepsPages = false): Bed {
  savedTarget = process.env[VIEW_TARGET_ENV];
  env = makeStoreEnv("o2b-view-frozen-", { dualWrite: false, legacyTree: keepsPages });
  const e = env;
  const view = join(e.parent, "view");
  process.env[VIEW_TARGET_ENV] = view;
  if (!keepsPages) switchDevice(e.storeRoot);
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  const store = () => openStore({ root: e.storeRoot, device: "dev-a" });
  for (let i = 0; i < rules; i++) {
    seedPreference(store(), SEEDED + i, `pref-r${i}`, {
      principle: `Invented rule ${i} about how the owner works.`,
      status: "confirmed",
    });
  }
  claimViewWriter(store(), { agent: "t" });
  const pass = (hooks?: ViewPassOptions["hooks"]) =>
    void runViewPass(store(), {
      pulse: PULSE_VIEW_OPERATIONS,
      rules: VIEW_RULES,
      target: view,
      vault: e.vault,
      agent: "t",
      ...(hooks !== undefined ? { hooks } : {}),
    });
  pass();
  pass();
  return { env: e, view, store, pass };
}

function freeze(e: StoreEnv): void {
  freezeVault(e.vault, {
    agent: "@operator",
    deviceProvider: () => "dev-a",
    reason: "hold the fleet",
  });
}

/** Run one `o2b view` command in this process and capture what it prints. */
async function runView(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const out = spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const err = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  try {
    const code = await handleViewSubcommand(argv);
    return { code, stdout, stderr };
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
}

function replacedCount(e: StoreEnv): number {
  return partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === VIEW_REPLACED_KIND)
    .length;
}

describe.each([
  ["switched machine", false],
  ["machine that keeps its pages", true],
] as const)("o2b view on a frozen %s", (_name, keepsPages) => {
  test("render refuses a page with a human edit, in text and with --json, and keeps the page", async () => {
    const b = bed(1, keepsPages);
    const page = join(b.view, "about-me.md");
    const edited = readFileSync(page, "utf8").replace(
      "- Invented rule 0 about how the owner works.",
      "- Invented rule 0, in my words.",
    );
    expect(edited).toContain("in my words");
    writeFileSync(page, edited);
    freeze(b.env);

    const text = await runView(["render"]);
    expect(text.code).toBe(1);
    expect(text.stdout).toBe("");
    expect(text.stderr).toStartWith("error: ");
    expect(text.stderr).toContain("frozen");

    const json = await runView(["render", "--json"]);
    expect(json.code).toBe(1);
    const answer = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(answer["ok"]).toBe(false);
    expect(String(answer["error"])).toContain("frozen");

    expect(readFileSync(page, "utf8")).toBe(edited);
    expect(replacedCount(b.env)).toBe(0);

    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    expect((await runView(["render"])).code).toBe(0);
    expect(readFileSync(page, "utf8")).toContain("in my words");
    expect(replacedCount(b.env)).toBe(1);
  });

  test("an edit saved while a frozen pass replaces the page stays on the page", () => {
    const b = bed(1, keepsPages);
    const page = join(b.view, "about-me.md");
    seedPreference(b.store(), SEEDED + 9, "pref-r9", {
      principle: "Invented rule 9 about how the owner works.",
      status: "confirmed",
    });
    const edited = readFileSync(page, "utf8").replace("Invented rule 0 about", "My own rule about");
    freeze(b.env);
    expect(() =>
      b.pass({
        beforeCapture: (path) => {
          if (path === page) writeFileSync(page, edited);
        },
      }),
    ).toThrow(/frozen/);
    expect(readFileSync(page, "utf8")).toBe(edited);

    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    b.pass();
    // The owner's line stands first; the rule beside it joins with the next render.
    expect(readFileSync(page, "utf8")).toContain("My own rule about");
    b.pass();
    const after = readFileSync(page, "utf8");
    expect(after).toContain("My own rule about");
    expect(after).toContain("Invented rule 9 about");
    expect(replacedCount(b.env)).toBe(1);
  });

  test("accept --apply of a kept large edit is refused with --json, and nothing is applied", async () => {
    const b = bed(10, keepsPages);
    const page = join(b.view, "about-me.md");
    const kept = readFileSync(page, "utf8")
      .split("\n")
      .filter((l) => !/^- Invented rule [1-8] /u.test(l));
    writeFileSync(page, kept.join("\n"));
    b.pass();
    const found = keptLargeEdit(b.store(), "about-me.md");
    expect(isLargeEdit(found)).toBe(true);
    if (!isLargeEdit(found)) return;
    const before = replacedCount(b.env);
    freeze(b.env);

    const json = await runView(["accept", "about-me.md", "--apply", found.id, "--json"]);
    expect(json.code).toBe(1);
    const answer = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(answer["ok"]).toBe(false);
    expect(String(answer["error"])).toContain("frozen");
    expect(replacedCount(b.env)).toBe(before);
  });
});
