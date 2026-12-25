/**
 * A write session and the import of late writes look at the same file an
 * earlier release left at a removed page: a session takes it for the page
 * exactly when the import would bring it back, and what a session committed
 * is the page after the import.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { openNotes, type WriteSessionEnvelope } from "../../../src/core/brain/notes/index.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { STORE_DUAL_WRITE_ENV } from "../../../src/core/store/constants.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import type { Machine } from "../store-migration/fixtures/fleet.ts";
import {
  ahead,
  asPerson,
  BY_PERSON,
  endFleet,
  file,
  HOUR,
  lateImport,
  migrate,
  MINUTE,
  onFiles,
  PAGE,
  read,
  remove,
  switched,
  switchedAndNext,
  sync,
  text,
  write,
} from "../store-migration/fixtures/left-files.ts";

const { dispatchSubmit, openArtifactSession } = await openNotes().session();

afterEach(endFleet);

const LEFT = text("the north shore");

type Intent = "create" | "overwrite";
const open = (m: Machine, intent: Intent): WriteSessionEnvelope =>
  openArtifactSession(m.vault, { readDeviceId, agent: "tester", targetPath: PAGE, intent });
function commit(m: Machine, artifact: string, intent: Intent = "create"): WriteSessionEnvelope {
  return dispatchSubmit(m.vault, {
    sessionId: open(m, intent).session_id,
    text: artifact,
    policy: testRulePolicy,
    configPath: defaultConfigPath(),
  });
}

/** A machine whose page came from a file and was removed since. */
function importedAndRemoved(): Machine {
  const m = onFiles().machine("dev-a");
  file(m, PAGE, text("the pier"), -2 * HOUR);
  migrate(m);
  remove(m);
  return m;
}

/** A page the next machine removed while its own pages were files, and that machine's switch. */
function removedBesideFiles(by: (run: () => void) => void): Machine {
  const [a, b] = switchedAndNext();
  a.use();
  write(a, text("the pier"));
  sync(a, b);
  b.use();
  process.env[STORE_DUAL_WRITE_ENV] = "1";
  file(b, PAGE, text("the pier"), -HOUR);
  by(() => remove(b));
  delete process.env[STORE_DUAL_WRITE_ENV];
  migrate(b);
  sync(b, a);
  a.use();
  return a;
}

/** Each history of a removed page, and whether the file left there is the page. */
const HISTORIES: ReadonlyArray<readonly [string, () => Machine, boolean]> = [
  [
    "an older file",
    () => {
      const m = switched();
      write(m, text("the pier"));
      remove(m);
      file(m, PAGE, LEFT, -HOUR);
      return m;
    },
    false,
  ],
  [
    "a later file",
    () => {
      const m = switched();
      write(m, text("the pier"));
      remove(m);
      file(m, PAGE, LEFT, MINUTE);
      return m;
    },
    true,
  ],
  [
    "a later file, the page from a machine five hours ahead",
    () => {
      const m = switched();
      ahead(5 * HOUR, () => write(m, text("the pier")));
      remove(m);
      file(m, PAGE, LEFT, MINUTE);
      return m;
    },
    true,
  ],
  [
    "a later file, an older one imported after both",
    () => {
      const m = importedAndRemoved();
      file(m, PAGE, text("the reef"), -HOUR);
      ahead(10 * MINUTE, () => lateImport(m));
      file(m, PAGE, LEFT, 5 * MINUTE);
      return m;
    },
    true,
  ],
  [
    "an older file, removed by an agent of a machine that still kept files",
    () => {
      const a = removedBesideFiles((run) => run());
      file(a, PAGE, LEFT, -HOUR);
      return a;
    },
    true,
  ],
  [
    "an older file, removed by a person on a machine that still kept files",
    () => {
      const a = removedBesideFiles(asPerson);
      file(a, PAGE, LEFT, -HOUR);
      return a;
    },
    false,
  ],
  [
    "an older file of a person, removed by a person on a machine that still kept files",
    () => {
      const a = removedBesideFiles(asPerson);
      file(a, PAGE, text("the north shore", BY_PERSON), -HOUR);
      return a;
    },
    true,
  ],
  [
    "a later file with the text the page had in the store alone",
    () => {
      const m = switched();
      write(m, LEFT);
      remove(m);
      file(m, PAGE, LEFT, MINUTE);
      return m;
    },
    true,
  ],
  [
    "a later file with the text an import took in before",
    () => {
      const m = importedAndRemoved();
      file(m, PAGE, text("the pier"), MINUTE);
      return m;
    },
    false,
  ],
  [
    "a later file, removed by a person",
    () => {
      const m = switched();
      write(m, text("the pier"));
      asPerson(() => remove(m));
      file(m, PAGE, LEFT, MINUTE);
      return m;
    },
    false,
  ],
];

describe("a session takes a left file for the page as the import does", () => {
  test.each(HISTORIES)("%s", (_, history, isPage) => {
    const m = history();
    const { existing } = open(m, "create");
    expect(existing !== null).toBe(isPage);
    if (isPage) {
      expect(commit(m, text("the dunes")).errors.map(({ code }) => code)).toEqual([
        "target-exists",
      ]);
    }
    lateImport(m);
    expect(read(m) !== null).toBe(isPage);
  });
});

test("a person's page an agent replaces is the page after the import, over a person's removal", () => {
  const m = removedBesideFiles(asPerson);
  file(m, PAGE, text("the north shore", BY_PERSON), -HOUR);
  expect(commit(m, text("the pier now"), "overwrite").status).toBe("done");
  lateImport(m);
  expect(read(m)).toBe(text("the pier now"));
});

describe("a page created or replaced with a text the store took in from a file before", () => {
  test.each([
    ["create", -HOUR],
    ["overwrite", 0],
  ] as const)("is the page after the import of a %s", (intent, at) => {
    const m = importedAndRemoved();
    file(m, PAGE, LEFT, at);
    expect(commit(m, text("the pier"), intent).status).toBe("done");
    expect(read(m)).toBe(text("the pier"));
    expect(commit(m, text("the dunes")).errors.map(({ code }) => code)).toEqual(["target-exists"]);
    lateImport(m);
    expect(read(m)).toBe(text("the pier"));
  });
});
