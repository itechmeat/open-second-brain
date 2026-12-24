/**
 * The door of `core/pages`: it exports the opener `openPages`, the three
 * values a caller needs while it builds the record of the pulse board, and
 * type names. `MEMBERS` holds the files each group loads and the values it
 * takes of each, every member the identical binding its file declares.
 * Loading the door loads no page server and no renderer.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openPages } from "../../src/core/pages/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = "src/core/pages";
const DOOR = `${UNIT}/index.ts`;
const OPEN = `${UNIT}/load-pages.ts`;

/** The values each group takes, by the file that declares them. */
const MEMBERS: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  boardPage: {
    "./html-state.ts": ["boardPages"],
  },
  watch: {
    "./pulse/watch.ts": [
      "SYSTEM_WATCH_CLOCK",
      "appendPulseWatchLog",
      "pulseWatchStatus",
      "spawnPulseWatch",
      "startPulseWatch",
    ],
  },
  unit: {
    "./pulse/watch-unit.ts": [
      "PULSE_WATCH_CONFIG_EXIT",
      "pulseWatchAutoOff",
      "pulseWatchUnitInstalled",
    ],
  },
  webSettings: {
    "./pulse/web-settings.ts": ["PULSE_WEB_PORT", "readPulseWebSettings"],
  },
  opener: {
    "./desktop.ts": ["noDesktopReason"],
    "./opener.ts": ["openTarget", "openerProgram"],
  },
};

/** The type names of the door, by the file each is forwarded from. */
const TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./load-pages.ts": [
    "PagesBoardPageGroup",
    "PagesGroupName",
    "PagesGroups",
    "PagesHandle",
    "PagesOpenerGroup",
    "PagesUnitGroup",
    "PagesWatchGroup",
    "PagesWebSettingsGroup",
  ],
  "./pulse/watch.ts": ["PulseWatchService", "WatchClock", "PulseWatchStatus"],
  "./pulse/watch-state.ts": ["PulseWatchState"],
  "./pulse/watch-unit.ts": ["PulseWatchUnitPlace"],
};

/** The files that reach the pages through the door alone. */
const HANDLERS = [
  "src/core/maintenance/pulse-operations.ts",
  "src/core/serving/shared/watch-module.ts",
];

/** The values the door forwards, with the file that declares each. */
const VALUES: ReadonlyArray<readonly [string, string]> = [
  ["./load-pages.ts", "BOARD_HTML_REFRESH_MIN_MS"],
  ["./load-pages.ts", "boardHtmlPath"],
  ["./load-pages.ts", "openPages"],
  ["./pulse/watch-state.ts", "heldBrain"],
  ["./pulse/watch-state.ts", "heldCommandSettings"],
  ["./pulse/watch-state.ts", "pulsePageHost"],
  ["./pulse/watch-state.ts", "runningPulseWatch"],
  ["./pulse/watch-state.ts", "servedPulseWebAddress"],
];

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

function parsed(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(join(REPO, path), "utf8"), ts.ScriptTarget.Latest);
}

describe("the door of core/pages", () => {
  test("it exports its opener and the listed types, each from the file that declares it", async () => {
    const values: string[] = [];
    const types: Record<string, string[]> = {};
    for (const statement of parsed(DOOR).statements) {
      if (
        !ts.isExportDeclaration(statement) ||
        statement.exportClause === undefined ||
        !ts.isNamedExports(statement.exportClause) ||
        statement.moduleSpecifier === undefined ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        throw new Error("a door holds only named re-exports");
      }
      const from = statement.moduleSpecifier.text;
      for (const element of statement.exportClause.elements) {
        if (statement.isTypeOnly) (types[from] ??= []).push(element.name.text);
        else values.push(`${from} ${element.name.text}`);
      }
    }
    expect(sorted(values)).toEqual(sorted(VALUES.map(([file, name]) => `${file} ${name}`)));
    expect(sorted(Object.keys(types))).toEqual(sorted(Object.keys(TYPES)));
    for (const [from, names] of Object.entries(TYPES)) {
      expect([from, sorted(types[from]!)]).toEqual([from, sorted(names)]);
    }
    const door = (await import("../../src/core/pages/index.ts")) as Record<string, unknown>;
    expect(sorted(Object.keys(door))).toEqual(sorted(VALUES.map(([, name]) => name)));
    for (const [file, name] of VALUES) {
      const own = (await import(join(REPO, UNIT, file))) as Record<string, unknown>;
      expect([name, door[name] === own[name]]).toEqual([name, true]);
    }
  });

  test("each group holds exactly its members, each the value its file declares", async () => {
    const handle = openPages() as unknown as Record<string, () => Promise<object>>;
    expect(sorted(Object.keys(handle))).toEqual(sorted([...Object.keys(MEMBERS)]));
    const seen: string[] = [];
    for (const [group, files] of Object.entries(MEMBERS)) {
      const members = (await handle[group]!()) as Record<string, unknown>;
      const names = Object.values(files).flat();
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(names)]);
      for (const [file, declared] of Object.entries(files)) {
        const module = (await import(join(REPO, UNIT, file))) as Record<string, unknown>;
        for (const name of declared) {
          expect([name, name in module, members[name] === module[name]]).toEqual([
            name,
            true,
            true,
          ]);
        }
      }
      seen.push(...names);
    }
    // Every member is in one group.
    expect(new Set(seen).size).toBe(seen.length);
  });

  test("the door loads of its module the opener and the state of the watch service, no server and no renderer", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const { loads } = measured.measurement;
    const door = loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(sorted([...door.files].filter((file) => file.startsWith(`${UNIT}/`)))).toEqual([
      DOOR,
      OPEN,
      `${UNIT}/pulse/watch-state.ts`,
      `${UNIT}/pulse/web-wake.ts`,
    ]);
  });

  test("each group method imports exactly its files, literally, and the opener nothing else", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(join(REPO, OPEN));
    expect(staticValueImports).toEqual(["node:path", "../store/store-paths.ts"]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(sorted(methods)).toEqual(sorted([...Object.keys(MEMBERS)]));
    expect(sorted(importsByMethod.keys())).toEqual(sorted(Object.keys(MEMBERS)));
    for (const [method, specifiers] of importsByMethod) {
      expect([method, sorted(specifiers)]).toEqual([method, sorted(Object.keys(MEMBERS[method]!))]);
    }
  });

  test.each(HANDLERS)("%s reaches the pages only through the door", (handler) => {
    const reached = new Set<string>();
    const visit = (node: ts.Node): void => {
      const specifier = ts.isImportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
      if (
        specifier !== undefined &&
        ts.isStringLiteral(specifier) &&
        /(?:^|\/)pages\//.test(specifier.text)
      ) {
        reached.add(specifier.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed(handler));
    expect([...reached].map((path) => path.replace(/^(?:\.\.\/)+/, ""))).toEqual([
      "pages/index.ts",
    ]);
  });
});
