/**
 * The door of `core/pulse` (spec `pulse-board-module` "The door holds the
 * opener and types", "Code reaches the module through its door or a
 * recorded edge"): it exports the opener `openPulse` and type names only,
 * each type forwarded from the file that declares it. Every operation is a
 * member of exactly one group of the pulse handle, the identical binding
 * its file declares; a group loads the files `PULSE_GROUP_MEMBERS` pins,
 * by literal imports at its call, and opening the handle loads the door
 * and the opener alone. `RECORDED` is the whole list of shipped edges past
 * the door.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openPulse } from "../../src/core/pulse/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";
import { PULSE_DOOR_TYPES, PULSE_GROUP_MEMBERS } from "../helpers/pulse-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = "src/core/pulse/";
const DOOR = join(REPO, UNIT, "index.ts");
const OPEN = join(REPO, UNIT, "open.ts");

const GROUPS = Object.keys(PULSE_GROUP_MEMBERS);
const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

/** The types the opener adds to the door. */
const OPENER_TYPES = [
  "PulseGroupName",
  "PulseGroups",
  "PulseGroupsOf",
  "PulseHandle",
  ...GROUPS.map((group) => `Pulse${group[0]!.toUpperCase()}${group.slice(1)}Group`),
];

/**
 * The shipped files that reach an inner file of the module, by the reason
 * of the edge: `table` reads a value while it loads, `synchronous` is
 * called from synchronous code, `importer` waits for its move,
 * `host` and `view` turn to the door when their own module is
 * declared.
 */
const RECORDED: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  // recorded:start
  table: {
    "hooks/lib/messages.ts": ["notice-rule.ts"],
    "hooks/lib/pulse-ask-check.ts": [
      "ask-verdict.ts",
      "constants.ts",
      "handler.ts",
      "resolver.ts",
      "snapshot.ts",
    ],
    "hooks/pulse-gate.ts": ["constants.ts"],
    "src/cli/brain/help-text.ts": ["constants.ts"],
    "src/mcp/brain/feedback-tools.ts": ["notice-rule.ts"],
    "src/mcp/brain/pulse-tools.ts": [
      "ask-rule.ts",
      "constants.ts",
      "handler.ts",
      "identity.ts",
      "language-rule.ts",
      "notice-rule.ts",
      "outcomes.ts",
      "rename.ts",
      "replace-plan.ts",
    ],
    "src/mcp/pulse-instructions.ts": ["ask-rule.ts", "language-rule.ts", "notice-rule.ts"],
  },
  synchronous: {
    "hooks/lib/agent-context-blocks.ts": ["constants.ts", "session-block.ts"],
    "hooks/lib/pulse-watch-start.ts": ["handler.ts", "snapshot.ts"],
    "src/cli/install/pulse-watch-unit.ts": ["handler.ts", "snapshot.ts"],
    "src/mcp/stale-server.ts": ["handler.ts", "outdated-facts.ts", "outdated-marks.ts"],
  },
  importer: {
    "hooks/pulse-reply.ts": [
      "ask-rule.ts",
      "constants.ts",
      "handler.ts",
      "i18n.ts",
      "identity.ts",
      "language-rule.ts",
      "reply.ts",
      "snapshot.ts",
    ],
    "hooks/pulse-session-end.ts": ["handler.ts", "identity.ts"],
    "src/cli/brain/verbs/pulse-owner.ts": [
      "adopt.ts",
      "constants.ts",
      "fold.ts",
      "group-order.ts",
      "handler.ts",
      "i18n.ts",
      "move.ts",
      "name-rule.ts",
      "project-name-read.ts",
      "project-names.ts",
      "project-order.ts",
      "resolver.ts",
      "snapshot.ts",
    ],
    "src/cli/brain/verbs/pulse-watch.ts": ["handler.ts"],
    "src/cli/brain/verbs/pulse.ts": [
      "constants.ts",
      "handler.ts",
      "i18n.ts",
      "name-rule.ts",
      "outcomes.ts",
      "read.ts",
      "trigger-run.ts",
    ],
    "src/cli/update.ts": ["handler.ts"],
    "src/core/maintenance/detached-launcher.ts": ["view-operations.ts"],
    "src/core/maintenance/pulse-operations.ts": [
      "host-facts.ts",
      "settings-operations.ts",
      "types.ts",
      "view-operations.ts",
    ],
    "src/core/serving/shared/watch-module.ts": ["handler.ts", "snapshot.ts"],
    "src/core/upkeep/maintenance/dream-pass-steps.ts": ["view-operations.ts"],
    "src/mcp/brain/context-active-tools.ts": ["session-block.ts"],
    "src/mcp/brain/owner-quote.ts": ["rename.ts"],
  },
  host: {
    "src/core/pages/pulse/watch-state.ts": [
      "constants.ts",
      "host-facts.ts",
      "outdated-facts.ts",
      "outdated-marks.ts",
    ],
    "src/core/pages/pulse/watch.ts": [
      "constants.ts",
      "handler.ts",
      "outdated-marks.ts",
      "project-order.ts",
      "seen.ts",
      "snapshot.ts",
      "types.ts",
      "view-operations.ts",
    ],
    "src/core/pages/pulse/web-board.ts": [
      "constants.ts",
      "group-order.ts",
      "i18n.ts",
      "listing.ts",
      "name-rule.ts",
      "types.ts",
    ],
    "src/core/pages/pulse/web-port.ts": ["constants.ts"],
    "src/core/pages/pulse/web-wake.ts": ["constants.ts", "wake-signal.ts"],
  },
  view: {
    "src/core/view/auto-render.ts": ["view-operations.ts"],
    "src/core/view/decisions-page.ts": ["constants.ts", "fold.ts", "records.ts"],
    "src/core/view/dream-view-step.ts": ["view-operations.ts"],
    "src/core/view/pulse-page.ts": [
      "constants.ts",
      "group-order.ts",
      "i18n.ts",
      "listing.ts",
      "name-rule.ts",
      "outdated-marks.ts",
      "types.ts",
      "view-operations.ts",
    ],
    "src/core/view/pulse-render.ts": ["constants.ts", "details-blocks.ts"],
    "src/core/view/render.ts": ["snapshot.ts", "view-operations.ts"],
  },
  // recorded:end
};

interface DoorStatements {
  readonly values: ReadonlyArray<string>;
  readonly valueFiles: ReadonlyArray<string>;
  /** Each type name with the file it is forwarded from. */
  readonly types: ReadonlyMap<string, string>;
}

function doorStatements(): DoorStatements {
  const source = ts.createSourceFile(DOOR, readFileSync(DOOR, "utf8"), ts.ScriptTarget.Latest);
  const values: string[] = [];
  const valueFiles = new Set<string>();
  const types = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error("a door holds only named re-exports");
    }
    for (const element of statement.exportClause.elements) {
      if (statement.isTypeOnly) types.set(element.name.text, statement.moduleSpecifier.text);
      else values.push(element.name.text);
    }
    if (!statement.isTypeOnly) {
      valueFiles.add(statement.moduleSpecifier.text);
    }
  }
  return { values, valueFiles: [...valueFiles], types };
}

/** The recorded edges of shipped files past the door, from the committed baseline. */
function recordedEdges(): string[] {
  const edges: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (line === "") continue;
        const row = JSON.parse(line) as { rule: string; file: string; target?: string };
        if (row.rule !== "D1" || row.target?.startsWith(UNIT) !== true) continue;
        if (/^(?:tests|scripts)\//.test(row.file)) continue;
        edges.push(`${row.file} ${row.target.slice(UNIT.length)}`);
      }
    }
  };
  walk(join(REPO, "boundaries", "baseline"));
  return edges.toSorted();
}

describe("the door of core/pulse", () => {
  test("it exports exactly its opener and types, each type from the file that declares it", async () => {
    const { values, types } = doorStatements();
    expect(values).toEqual(["openPulse"]);
    expect(Object.keys(await import(DOOR))).toEqual(["openPulse"]);
    const expected = [
      ...OPENER_TYPES.map((name) => [name, "./open.ts"] as const),
      ...Object.entries(PULSE_DOOR_TYPES).flatMap(([file, names]) =>
        names.map((name) => [name, file] as const),
      ),
    ];
    expect(sorted([...types].map(([name, file]) => `${name} ${file}`))).toEqual(
      sorted(expected.map(([name, file]) => `${name} ${file}`)),
    );
  });

  test("each group gives exactly its members, each the value its file declares", async () => {
    const handle = openPulse() as unknown as Record<string, () => Promise<Record<string, unknown>>>;
    expect(sorted(Object.keys(handle))).toEqual(sorted([...GROUPS, "groups"]));
    const seen: string[] = [];
    for (const [group, files] of Object.entries(PULSE_GROUP_MEMBERS)) {
      // oxlint-disable-next-line no-await-in-loop -- one group after the other names the one at fault
      const members = await handle[group]!();
      const names = Object.values(files).flat();
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(names)]);
      for (const [file, own] of Object.entries(files)) {
        // oxlint-disable-next-line no-await-in-loop -- see above
        const declared = (await import(join(REPO, UNIT, file))) as Record<string, unknown>;
        for (const name of own) {
          expect([group, name, name in declared]).toEqual([group, name, true]);
          expect([group, name, members[name] === declared[name]]).toEqual([group, name, true]);
        }
      }
      seen.push(...names);
    }
    // Every member is in one group, so several groups merge without a clash.
    expect(sorted(new Set(seen))).toEqual(sorted(seen));
    const [merged, seenGroup, wake] = await Promise.all([
      openPulse().groups("seen", "wake"),
      openPulse().seen(),
      openPulse().wake(),
    ]);
    expect(merged).toEqual({ ...seenGroup, ...wake });
  });

  test("each group imports exactly its files, literally, at its call alone", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(OPEN);
    expect(staticValueImports).toEqual([]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(sorted(methods)).toEqual(sorted([...GROUPS, "groups"]));
    expect(
      Object.fromEntries([...importsByMethod].map(([method, files]) => [method, sorted(files)])),
    ).toEqual(
      Object.fromEntries(
        Object.entries(PULSE_GROUP_MEMBERS).map(([group, files]) => [
          group,
          sorted(Object.keys(files)),
        ]),
      ),
    );
  });

  test("the static closure of the door is the door and the opener", () => {
    // The opener has no static value import (above), so its one importer ends the walk.
    expect(doorStatements().valueFiles).toEqual(["./open.ts"]);
  });

  test("the shipped edges past the door are the listed ones", () => {
    const listed = Object.values(RECORDED).flatMap((files) =>
      Object.entries(files).flatMap(([file, inner]) => inner.map((target) => `${file} ${target}`)),
    );
    expect(recordedEdges()).toEqual(listed.toSorted());
  });
});
