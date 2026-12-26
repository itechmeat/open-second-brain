/**
 * What an import of the files left in a vault makes of the ordinary histories
 * of a page, a rule and the pinned context: one row is one history, what
 * stands after the import and which files its result names. Every row imports
 * a second time, which must change nothing. Where the release before had
 * another outcome, the row says which one. The tests beside read the rows.
 */
import { expect } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { renderOutcome } from "../../../../src/cli/brain/verbs/migrate-store.ts";
import { readPinnedContext, writePinnedContext } from "../../../../src/core/delivery/pinned.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import {
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  STORE_DUAL_WRITE_ENV,
} from "../../../../src/core/store/constants.ts";
import { foldPreferences } from "../../../../src/core/store/fold-preferences.ts";
import { REPAIR_UNDO_KIND } from "../../../../src/core/store/repair-records.ts";
import { moveLanePage } from "../../../../src/core/store/lane-pages.ts";
import { readPartition } from "../../../../src/core/store/state-digest.ts";
import { openStoreMigration } from "../../../../src/core/store-migration/index.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";
import type { Machine } from "./fleet.ts";
import {
  ahead,
  asPerson,
  BY_PERSON,
  endFleet,
  FAST,
  file,
  HOUR,
  migrate,
  MINUTE,
  onFiles,
  PAGE,
  read,
  remove,
  sync,
  text,
  write,
} from "./left-files.ts";
import { migrateStore, rollback } from "./outcome.ts";

const { runAutoTransition } = await openStoreMigration().transition();
const { rewriteStorePreference, storePreferencePages, writePreferencePageText } =
  await openRules().preferencePages();

export const AUTO_MIGRATION_ENV = "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION";
const savedAuto = process.env[AUTO_MIGRATION_ENV];

/** For `afterEach`: the environment as it was, and no machine left. */
export function endHistory(): void {
  if (savedAuto === undefined) delete process.env[AUTO_MIGRATION_ENV];
  else process.env[AUTO_MIGRATION_ENV] = savedAuto;
  endFleet();
}

const DAY = 24 * HOUR;
/** When a file was written: before or after the text of the store, which is written now. */
const BEFORE = -HOUR;
const AFTER = HOUR;

/** The text the page came from a file with, the one of the store, and that of the file left there. */
const FIRST = "the cove";
const STORE = "the pier";
const FILE = "the dunes";
/** The texts after these. */
const STORE_2 = "the marsh";
const FILE_2 = "the shore";
/** A page that is not there. */
const GONE = null;
/** What a caller below local reach is told of a page it may not see. */
const HIDDEN = null;

const OTHER = "Brain/notes/gulls.md";
export const RULE = "Brain/preferences/pref-terns.md";
const PINNED = "Brain/pinned.md";
const PRIVATE = "visibility: private\n";

/** The files the result of an import names, by what it says of them. */
interface Says {
  /** Older than what the store holds. */
  readonly older?: ReadonlyArray<string>;
  /** Taken in without a mark, of a page that stays private. */
  readonly keptPrivate?: ReadonlyArray<string>;
  /** Left for a later import. */
  readonly waiting?: ReadonlyArray<string>;
}

interface Row {
  readonly name: string;
  /** Builds the history; the machine that imports, and what brings the missing text of the store to it. */
  readonly history: () => Machine | readonly [Machine, () => void];
  /** What the row looks at; the text of the page, the rule or the pinned context when absent. */
  readonly see?: (m: Machine) => unknown;
  readonly stands: unknown;
  readonly says?: Says;
  /** The outcome of the release before, where it is another one, and why it changed on purpose. */
  readonly before?: { readonly stands: unknown; readonly why?: string };
  /** A text of the store has not arrived: the outcome once it has, by the next import. */
  readonly arrived?: { readonly stands: unknown; readonly says?: Says };
}

const OLDER: Says = { older: [PAGE] };
const KEPT_PRIVATE: Says = { keptPrivate: [PAGE] };
const WAITING: Says = { waiting: [PAGE] };

const wordOf = (content: string | null): string | null =>
  content === null ? null : (/nest at (the \w+)/.exec(content)?.[1] ?? content);
const page = (m: Machine, rel = PAGE): string | null => wordOf(read(m, rel));
/** The page for its owner, and for a caller below local reach. */
const pageAndRemote = (m: Machine): unknown => [page(m), withPrivateWithheld(true, () => page(m))];
const bothPages = (m: Machine): unknown => [page(m), page(m, OTHER)];
export const pinned = (m: Machine): string => readPinnedContext(m.vault).content.trim();

type Step = (m: Machine) => void;

const run = (m: Machine, steps: ReadonlyArray<Step>): void => {
  for (const step of steps) step(m);
};
const stores =
  (word: string, more = "", rel = PAGE): Step =>
  (m) =>
    write(m, text(word, more), rel);
const left =
  (word: string, ms: number, more = "", rel = PAGE): Step =>
  (m) =>
    file(m, rel, text(word, more), ms);
const imports: Step = (m) => void importLeft(m);
/** The page came from a file, long ago. */
const fromFile =
  (more = ""): Step =>
  (m) =>
    run(m, [left(FIRST, -9 * HOUR, more), imports]);
const removes: Step = (m) => remove(m);
const deletesFile: Step = (m) => rmSync(join(m.vault, PAGE));
const moves: Step = (m) =>
  moveLanePage(m.vault, join(m.vault, PAGE), join(m.vault, OTHER), SNAPSHOT_GATE);
const rollsBack: Step = (m) => {
  rollback(m.vault);
  m.use();
};
const person =
  (...steps: Step[]): Step =>
  (m) =>
    asPerson(() => run(m, steps));
/** The steps on a machine whose clock is `ms` ahead. */
const clock =
  (ms: number, ...steps: Step[]): Step =>
  (m) =>
    ahead(ms, () => run(m, steps));

const ruleText = (words: string, more = "", status = "confirmed"): string =>
  `---\nid: pref-terns\nkind: brain-preference\ntopic: terns\ncreated_at: 2026-01-01T00:00:00Z\nprinciple: ${words}\n_status: ${status}\n${more}---\n\nProse.\n`;
const ruleLeft =
  (words: string, ms: number, more = "", status = "confirmed"): Step =>
  (m) =>
    file(m, RULE, ruleText(words, more, status), ms);
const ruleFromFile =
  (status = "confirmed"): Step =>
  (m) =>
    run(m, [ruleLeft(FIRST, -9 * HOUR, "", status), imports]);
const ruleBorn: Step = (m) => void writePreferencePageText(m.vault, "terns", ruleText(STORE));
const ruleGets =
  (more: Record<string, unknown>): Step =>
  (m) => {
    const held = storePreferencePages(m.vault).find((p) => p.slug === "terns")!;
    rewriteStorePreference(m.vault, held, { ...held.meta, ...more } as typeof held.meta);
  };
const ruleRemoved =
  (authority: "agent" | "human"): Step =>
  (m) =>
    void appendRecord(m.store(), {
      partition: "shared",
      stream: "events",
      kind: PREFERENCE_REMOVE_KIND,
      agent: "tester",
      body: { authority, preference: "pref-terns" },
    });
/** The state of the rule as a repair copied it from a record in `private`, written now. */
const ruleStateCopied =
  (status: string): Step =>
  (m) =>
    void appendRecord(m.store(), {
      partition: "shared",
      stream: "events",
      kind: PREFERENCE_SET_KIND,
      agent: "tester",
      body: {
        authority: "product",
        preference: "pref-terns",
        fields: { status },
        moved: { authority: "agent", agent: "tester", at: `${Date.now()}.0`, device: "dev-b" },
        repair: { rule: "rule-states-follow-rules", version: "1", run: "run", key: "pref-terns" },
      },
    });
/** The owner takes back every copy of the state of the rule. */
const ruleCopiesUndone: Step = (m) =>
  void appendRecord(m.store(), {
    partition: "shared",
    stream: "events",
    kind: REPAIR_UNDO_KIND,
    agent: "tester",
    body: {
      authority: "human",
      rule: "rule-states-follow-rules",
      target: "pref-terns",
      voids: m
        .records()
        .filter((record) => record.body["repair"] !== undefined)
        .map(({ id }) => id),
    },
  });
/** What a person says of the rule, in a record of its own. */
const ruleSetByPerson =
  (fields: Record<string, unknown>): Step =>
  (m) =>
    void appendRecord(m.store(), {
      partition: "shared",
      stream: "events",
      kind: PREFERENCE_SET_KIND,
      agent: "tester",
      body: { authority: "human", preference: "pref-terns", fields },
    });
/** The words and the state of the rule. */
export const rule = (m: Machine): string | null => {
  const held = foldPreferences(m.records()).preferences.get("pref-terns");
  if (held === undefined || !held.exists) return null;
  return `${String(held.fields["principle"])}, ${String(held.fields["status"])}`;
};
/** Whether the part of the store that other people may be given says `word`. */
const shared = (m: Machine, word: string): boolean =>
  readPartition(join(m.storeRoot, "shared")).some((shard) =>
    shard.all.some((record) => JSON.stringify(record.body).includes(word)),
  );

const pins =
  (words: string): Step =>
  (m) =>
    void writePinnedContext(m.vault, words);
const pinnedLeft =
  (words: string, ms: number): Step =>
  (m) =>
    file(m, PINNED, `${words}\n`, ms);
const pinnedFromFile: Step = (m) => run(m, [pinnedLeft(FIRST, -9 * HOUR), imports]);

/**
 * Machines that hold one store, of which the first `onStore` work from it and
 * the others from files. Their vaults begin empty: a row brings what it needs.
 */
function machines(names: ReadonlyArray<string>, onStore: number): Machine[] {
  const all = onFiles(names);
  const made = names.map((name) => all.machine(name));
  for (const { vault } of made) {
    rmSync(join(vault, "Brain"), { recursive: true });
    mkdirSync(join(vault, "Brain"));
  }
  const [first, ...others] = made as [Machine, ...Machine[]];
  migrate(first);
  for (const [i, next] of others.entries()) {
    all.syncVaultFile(first.name, next.name, "Brain/vault-id.json");
    sync(first, next);
    if (i + 1 >= onStore) continue;
    migrate(next);
    sync(next, first);
  }
  first.use();
  return made;
}

/** The history of one machine that works from the store. */
const one =
  (...steps: Step[]) =>
  (): Machine => {
    const [a] = machines(["dev-a"], 1) as [Machine];
    run(a, steps);
    return a;
  };
/** What happens on `m`, and reaches the other machine by sync. */
function acts(m: Machine, other: Machine, ...steps: Step[]): void {
  m.use();
  run(m, steps);
  sync(m, other);
  other.use();
}
type Two = (a: Machine, b: Machine) => Machine | readonly [Machine, () => void];
/** Two machines that work from the store, each with all of the other. */
const two = (history: Two) => (): ReturnType<Two> => {
  const [a, b] = machines(["dev-a", "dev-b"], 2) as [Machine, Machine];
  return history(a, b);
};
/** The first machine works from the store, the second one holds it and still works from files. */
const oneAndNext = (history: Two) => (): ReturnType<Two> => {
  const [a, b] = machines(["dev-a", "dev-b"], 1) as [Machine, Machine];
  return history(a, b);
};
/** What a machine that works from files writes beside them. */
const beside =
  (...steps: Step[]): Step =>
  (m) => {
    process.env[STORE_DUAL_WRITE_ENV] = "1";
    run(m, steps);
    delete process.env[STORE_DUAL_WRITE_ENV];
  };

/** A text so large that it lies in a file of its own beside the line that names it. */
const large = (word: string): string => `${word}${" and on".repeat(20_000)}`;
/**
 * What `wrote` puts in the store of the first machine reaches the second one
 * without its large texts; the second imports what `lies` leaves in its vault.
 */
const missing = (wrote: Step[], lies: Step[], known: Step[] = []) =>
  two((a, b) => {
    acts(a, b, ...known);
    a.use();
    run(a, wrote);
    sync(a, b, (rel) => !rel.includes("blob"));
    b.use();
    run(b, lies);
    return [
      b,
      () => {
        sync(a, b);
        b.use();
      },
    ];
  });

/** The clock of the second machine is `ms` ahead when it writes `there`; the first goes on with `here`. */
const clocks = (ms: number, there: Step, ...here: Step[]) =>
  two((a, b) => {
    acts(a, b, fromFile());
    acts(b, a, clock(ms, there));
    run(a, here);
    return a;
  });
const otherPage = stores(FIRST, "", OTHER);

/** The histories of a page on machines that work from the store: also what the import that runs by itself meets. */
export const PAGES: ReadonlyArray<Row> = [
  // One page and one file.
  {
    name: "edited in the file only",
    history: one(fromFile(), left(FILE, BEFORE)),
    stands: FILE,
  },
  {
    name: "rewritten in the store only",
    history: one(fromFile(), stores(STORE)),
    stands: STORE,
  },
  {
    name: "rewritten in the store, then edited in the file",
    history: one(fromFile(), stores(STORE), left(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "edited in the file, not imported, then rewritten in the store",
    history: one(fromFile(), left(FILE, BEFORE), stores(STORE)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "store, file, store, file, each taken in",
    history: one(
      fromFile(),
      stores(STORE),
      left(FILE, MINUTE),
      imports,
      stores(STORE_2),
      left(FILE_2, 2 * MINUTE),
    ),
    stands: FILE_2,
  },
  {
    name: "rewritten in the store before and after an import of an old file",
    history: one(fromFile(), stores(STORE), left(FILE, BEFORE), imports, stores(STORE_2)),
    stands: STORE_2,
  },
  {
    name: "rewritten in the store twice, with a second old file after the import of the first",
    history: one(
      fromFile(),
      stores(STORE),
      left(FILE, -5 * HOUR),
      imports,
      stores(STORE_2),
      left(FILE_2, BEFORE),
    ),
    stands: STORE_2,
    says: OLDER,
    before: { stands: FILE_2 },
  },
  {
    name: "two old files one after the other",
    history: one(fromFile(), stores(STORE), left(FILE, -5 * HOUR), imports, left(FILE_2, BEFORE)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE_2 },
  },
  {
    name: "born in the store, with an old file",
    history: one(stores(STORE), left(FILE, BEFORE)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "born in the store, with a later file of a person",
    history: one(stores(STORE), left(FILE, AFTER, BY_PERSON)),
    stands: STORE,
    says: OLDER,
    before: {
      stands: FILE,
      why: "the time of a file can be that of its arrival, so it does not prove an edit",
    },
  },
  {
    name: "back at its first text in the store, with a later file",
    history: one(fromFile(), stores(STORE), stores(FIRST), left(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "back at its first text in the store, with an old file",
    history: one(fromFile(), stores(STORE), stores(FIRST), left(FILE, BEFORE)),
    stands: FIRST,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    // A text counts from the record that brought it.
    name: "the imported text saved again in the store by a person, with an old file",
    history: one(fromFile(), person(stores(FIRST)), left(FILE, BEFORE)),
    stands: FILE,
  },
  {
    name: "the text of the store in a later file",
    history: one(stores(STORE), left(STORE, AFTER)),
    stands: STORE,
  },
  {
    name: "the text of the store in an old file",
    history: one(fromFile(), stores(STORE), left(STORE, BEFORE)),
    stands: STORE,
  },
  {
    name: "set aside, its text then written into the page by a person, and the file edited again",
    history: one(
      fromFile(),
      stores(STORE),
      left(FILE, BEFORE),
      imports,
      person(stores(FILE)),
      left(FILE_2, AFTER, BY_PERSON),
    ),
    stands: FILE_2,
  },
  {
    name: "born in the store, its file set aside, written into the page, and edited again",
    history: one(
      stores(STORE),
      left(FILE, BEFORE),
      imports,
      person(stores(FILE)),
      left(FILE_2, AFTER, BY_PERSON),
    ),
    stands: FILE,
    says: OLDER,
    before: {
      stands: FILE_2,
      why: "a file that was set aside is not where the page comes from",
    },
  },
  {
    name: "rewritten in the store by a person, with an old file of a person",
    history: one(fromFile(), person(stores(STORE)), left(FILE, BEFORE, BY_PERSON)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "rewritten in the store by a person, then edited in the file by one",
    history: one(fromFile(), person(stores(STORE)), left(FILE, AFTER, BY_PERSON)),
    stands: FILE,
  },
  {
    name: "rewritten in the store by a person, then edited in the file without a mark",
    // The text of a person stands over one that does not say a person wrote it, whichever is later.
    history: one(fromFile(), person(stores(STORE)), left(FILE, AFTER)),
    stands: STORE,
    says: OLDER,
  },

  {
    name: "from a file of a person, then edited in the file without a mark",
    history: one(fromFile(BY_PERSON), left(FILE, AFTER)),
    stands: FIRST,
    says: OLDER,
  },
  {
    name: "from a file of a person, then made private in the file without a mark of one",
    history: one(fromFile(BY_PERSON), left(FILE, AFTER, PRIVATE)),
    see: pageAndRemote,
    stands: [FIRST, HIDDEN],
    says: OLDER,
  },

  // The file is deleted, renamed or put back.
  {
    name: "its file deleted",
    history: one(fromFile(), deletesFile),
    stands: FIRST,
  },
  {
    name: "its file deleted and made again with the same content",
    history: one(fromFile(), deletesFile, left(FIRST, AFTER)),
    stands: FIRST,
  },
  {
    // An item is imported once, so a file that holds what was taken in before is no edit.
    name: "rewritten in the store, its file deleted and made again with the same content",
    history: one(fromFile(), stores(STORE), deletesFile, left(FIRST, AFTER)),
    stands: STORE,
  },
  {
    name: "rewritten in the store, its file put back to a text taken in before",
    history: one(fromFile(), left(FILE, BEFORE), imports, stores(STORE), left(FIRST, AFTER)),
    stands: STORE,
  },
  {
    name: "set aside, and the same file saved again later",
    history: one(fromFile(), stores(STORE), left(FILE, BEFORE), imports, left(FILE, AFTER)),
    stands: STORE,
    before: { stands: FILE, why: "the import that set the file aside named it" },
  },
  {
    // An imported text has the time of its import, which says nothing of the text.
    name: "taken in from a file, then an older file comes",
    history: one(fromFile(), left(FILE, BEFORE), imports, left(FILE_2, -5 * HOUR)),
    stands: FILE_2,
  },
  {
    name: "with a copy a sync client made of its old file",
    history: one(
      fromFile(),
      stores(STORE),
      left(FILE, BEFORE, "", "Brain/notes/terns.sync-conflict-20260101-120000-ABCDEFG.md"),
    ),
    stands: STORE,
  },
  {
    name: "its file renamed",
    history: one(fromFile(), deletesFile, left(FIRST, BEFORE, "", OTHER)),
    see: bothPages,
    stands: [FIRST, FIRST],
  },
  {
    name: "renamed in the store, its file edited before",
    history: one(fromFile(), left(FILE, BEFORE), moves),
    see: bothPages,
    stands: [GONE, FIRST],
    says: OLDER,
    before: { stands: [FILE, FIRST] },
  },
  {
    name: "renamed in the store, its file edited later",
    history: one(fromFile(), moves, left(FILE, AFTER)),
    see: bothPages,
    stands: [FILE, FIRST],
  },
  {
    name: "renamed in the store, then a file at the new path",
    history: one(fromFile(), moves, left(FILE, AFTER, "", OTHER)),
    see: bothPages,
    stands: [GONE, FIRST],
    says: { older: [OTHER] },
    before: {
      stands: [GONE, FILE],
      why: "the page at the new path never came from a file",
    },
  },

  // Removed in the store.
  {
    name: "removed by an agent, with an old file",
    history: one(fromFile(), removes, left(FILE, BEFORE)),
    stands: GONE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "removed by an agent, with a later file",
    history: one(fromFile(), removes, left(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "removed by an agent, its file made again later with the same content",
    history: one(fromFile(), removes, deletesFile, left(FIRST, AFTER)),
    stands: GONE,
  },
  {
    name: "removed by a person, with an old file",
    history: one(fromFile(), person(removes), left(FILE, BEFORE)),
    stands: GONE,
    says: OLDER,
  },
  {
    name: "removed by a person, with a later file from an editor",
    history: one(fromFile(), person(removes), left(FILE, AFTER)),
    stands: GONE,
    says: OLDER,
  },
  {
    name: "removed by a person, with a later file of a person",
    history: one(fromFile(), person(removes), left(FILE, AFTER, BY_PERSON)),
    stands: GONE,
    says: OLDER,
    before: {
      stands: FILE,
      why: "the mark tells that a person wrote the page once, not that this edit is theirs",
    },
  },
  {
    name: "removed by an agent and written again in the store, with an old file",
    history: one(fromFile(), removes, stores(STORE), left(FILE, BEFORE)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "removed by an agent and written again by a person, with an old file",
    history: one(fromFile(), removes, person(stores(STORE)), left(FILE, BEFORE)),
    stands: STORE,
    says: OLDER,
  },

  // Private pages: the text for the owner, and for a caller below local reach.
  {
    name: "private in the store, with an old open file",
    history: one(fromFile(), stores(STORE, PRIVATE), left(FILE, BEFORE)),
    see: pageAndRemote,
    stands: [STORE, HIDDEN],
    says: OLDER,
    before: { stands: [FILE, FILE] },
  },
  {
    name: "private in the store, with a later open file",
    history: one(fromFile(), stores(STORE, PRIVATE), left(FILE, AFTER)),
    see: pageAndRemote,
    stands: [FILE, HIDDEN],
    says: KEPT_PRIVATE,
    before: { stands: [FILE, FILE] },
  },
  {
    name: "from a private file, whose mark a person removes later",
    history: one(fromFile(PRIVATE), left(FILE, AFTER, BY_PERSON)),
    see: pageAndRemote,
    stands: [FILE, HIDDEN],
    says: KEPT_PRIVATE,
    before: {
      stands: [FILE, FILE],
      why: "an import makes no private page open",
    },
  },
  {
    name: "from a file that is made private later",
    history: one(fromFile(), stores(STORE), left(FILE, AFTER, PRIVATE)),
    see: pageAndRemote,
    stands: [FILE, HIDDEN],
  },
  {
    name: "born open in the store, with a file made private later",
    history: one(stores(STORE), left(FILE, AFTER, PRIVATE + BY_PERSON)),
    see: pageAndRemote,
    stands: [STORE, HIDDEN],
    says: OLDER,
    before: {
      stands: [FILE, HIDDEN],
      why: "the text is that of a page born in the store, the mark of the file is kept",
    },
  },
  {
    name: "rewritten in the store by a person, then made private in the file without a mark of one",
    history: one(fromFile(), person(stores(STORE)), left(FILE, AFTER, PRIVATE)),
    see: pageAndRemote,
    stands: [STORE, HIDDEN],
    says: OLDER,
  },
  {
    name: "from a file that was made private before the text of the store",
    history: one(fromFile(), left(FILE, BEFORE, PRIVATE), stores(STORE)),
    see: pageAndRemote,
    stands: [STORE, HIDDEN],
    says: OLDER,
    before: { stands: [FILE, HIDDEN] },
  },
  {
    name: "from a private file, rewritten in the store without the mark, with an old private file",
    history: one(fromFile(PRIVATE), stores(STORE), left(FILE, BEFORE, PRIVATE)),
    see: pageAndRemote,
    stands: [STORE, HIDDEN],
    says: OLDER,
    before: { stands: [FILE, HIDDEN] },
  },
  {
    name: "private in the store and removed by an agent, with a later open file",
    history: one(stores(STORE, PRIVATE), removes, left(FILE, AFTER)),
    see: pageAndRemote,
    stands: [FILE, FILE],
  },
  {
    name: "private in the store and removed by a person, with a later open file",
    history: one(stores(STORE, PRIVATE), person(removes), left(FILE, AFTER)),
    see: pageAndRemote,
    stands: [GONE, HIDDEN],
    says: OLDER,
  },

  // Two machines that work from the store.
  {
    name: "written here, then on another machine, with an old file here",
    history: two((a, b) => {
      acts(a, b, stores(STORE));
      acts(b, a, stores(STORE_2));
      left(FILE, BEFORE)(a);
      return a;
    }),
    stands: STORE_2,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "one later edit imported by two machines apart",
    history: two((a, b) => {
      acts(a, b, fromFile(), stores(STORE));
      a.use();
      run(a, [left(FILE, AFTER), imports]);
      acts(b, a, left(FILE, AFTER), imports);
      return a;
    }),
    stands: FILE,
  },
  {
    name: "removed on another machine by an agent, with an old file here",
    history: two((a, b) => {
      acts(a, b, fromFile());
      acts(b, a, removes);
      left(FILE, BEFORE)(a);
      return a;
    }),
    stands: GONE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "a file set aside on one machine, and another old one on the next",
    history: two((a, b) => {
      acts(a, b, stores(STORE), left(FILE, -2 * HOUR), imports);
      left(FILE_2, BEFORE)(b);
      return b;
    }),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE_2 },
  },
  {
    name: "a file set aside on one machine, and the same one on the next",
    history: two((a, b) => {
      acts(a, b, stores(STORE), left(FILE, BEFORE), imports);
      left(FILE, BEFORE)(b);
      return b;
    }),
    stands: STORE,
    before: { stands: FILE, why: "the import on the first machine named the file" },
  },
  {
    name: "rewritten on a second machine, with an old file on a third",
    history: () => {
      const [a, b, c] = machines(["dev-a", "dev-b", "dev-c"], 3) as [Machine, Machine, Machine];
      acts(a, b, fromFile());
      acts(b, c, stores(STORE));
      sync(a, c);
      left(FILE, BEFORE)(c);
      return c;
    },
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },

  // Machines whose clocks differ.
  {
    name: "written by a machine 5 minutes ahead, its file edited a minute later",
    history: clocks(5 * MINUTE, stores(STORE), left(FILE, MINUTE)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE, why: "a known limit: the clock of the record is the wrong one" },
  },
  {
    name: "written by a machine 23 hours ahead, its file edited 3 hours later",
    history: clocks(23 * HOUR, stores(STORE), left(FILE, 3 * HOUR)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE, why: "a known limit: the clock of the record is the wrong one" },
  },
  {
    name: "written by a machine 23 hours ahead, its file made private 3 hours later",
    history: clocks(23 * HOUR, stores(STORE), left(FILE, 3 * HOUR, PRIVATE)),
    see: pageAndRemote,
    stands: [STORE, HIDDEN],
    says: OLDER,
    before: {
      stands: [FILE, HIDDEN],
      why: "a known limit: the clock of the record is the wrong one",
    },
  },
  {
    name: "removed by an agent of a machine 23 hours ahead, its file written 3 hours later",
    history: clocks(23 * HOUR, removes, left(FILE, 3 * HOUR)),
    stands: GONE,
    says: OLDER,
    before: { stands: FILE, why: "a known limit: the clock of the record is the wrong one" },
  },
  {
    name: "written by a machine a day behind, with an old file",
    history: clocks(-DAY, stores(STORE), left(FILE, -3 * HOUR)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "written by a machine a day behind, its file edited later",
    history: clocks(-DAY, stores(STORE), left(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "written here, its file edited later on a machine a day behind",
    history: one(fromFile(), stores(STORE), left(FILE, AFTER - DAY)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE, why: "a known limit: the clock of the file is the wrong one" },
  },
  {
    name: "written here with the clock 23 hours ahead, again with the right one, its file edited 3 hours later",
    history: one(
      fromFile(),
      clock(23 * HOUR, stores(STORE)),
      stores(STORE_2),
      left(FILE, 3 * HOUR),
    ),
    stands: FILE,
  },
  {
    name: "written here after another page came from 5 minutes ahead, its file edited a minute later",
    history: clocks(5 * MINUTE, otherPage, stores(STORE), left(FILE, MINUTE)),
    stands: FILE,
  },
  {
    name: "written here after another page came from 23 hours ahead, its file edited 3 hours later",
    history: clocks(23 * HOUR, otherPage, stores(STORE), left(FILE, 3 * HOUR)),
    stands: FILE,
  },
  {
    name: "written here after another page came from 23 hours ahead, with an old file",
    history: clocks(23 * HOUR, otherPage, stores(STORE), left(FILE, BEFORE)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "removed here by an agent after another page came from 23 hours ahead, its file written 3 hours later",
    history: clocks(23 * HOUR, otherPage, removes, left(FILE, 3 * HOUR)),
    stands: FILE,
  },
  {
    name: "written here after another page came from 3 days ahead, its file edited 3 hours later",
    history: clocks(3 * DAY, otherPage, stores(STORE), left(FILE, 3 * HOUR)),
    stands: FILE,
  },

  // The line of a large text is here, its text is not.
  {
    name: "new here while a text of another page is missing",
    history: missing([stores(large(STORE), "", OTHER)], [left(FILE, BEFORE)]),
    see: bothPages,
    stands: [FILE, GONE],
    arrived: { stands: [FILE, STORE] },
  },
  {
    name: "new here while a text of another page is missing that was rewritten since",
    history: missing(
      [stores(large(STORE), "", OTHER), stores(STORE_2, "", OTHER)],
      [left(FILE, BEFORE)],
    ),
    see: bothPages,
    stands: [FILE, STORE_2],
    arrived: { stands: [FILE, STORE_2] },
  },
  {
    name: "new here while its own text is the one that is missing",
    history: missing([stores(large(STORE))], [left(FILE, BEFORE)]),
    stands: FILE,
    arrived: { stands: STORE, says: OLDER },
  },
  {
    name: "new here while a text of a rule is missing",
    history: missing(
      [(m) => void writePreferencePageText(m.vault, "terns", ruleText(large(STORE)))],
      [left(FILE, BEFORE)],
    ),
    stands: FILE,
    arrived: { stands: FILE },
  },
  {
    name: "known here, its file edited while a text of another page is missing",
    history: missing([stores(large(STORE), "", OTHER)], [left(FILE, AFTER)], [fromFile()]),
    stands: FIRST,
    says: WAITING,
    before: { stands: FILE, why: "the missing text could be a later one of this page" },
    arrived: { stands: FILE },
  },
  {
    name: "known here, with an old file while its own later text is missing",
    history: missing([stores(large(STORE))], [left(FILE, BEFORE)], [fromFile()]),
    stands: FIRST,
    says: WAITING,
    before: { stands: FILE, why: "the missing text could be a later one of this page" },
    arrived: { stands: STORE, says: OLDER },
  },
];

/** The histories of a page that a machine imports as it leaves its files. */
export const NEXT_MACHINE: ReadonlyArray<Row> = [
  {
    name: "from a file, its file edited later on the next machine",
    history: oneAndNext((a, b) => {
      acts(a, b, fromFile(), stores(STORE));
      left(FILE, AFTER)(b);
      return b;
    }),
    stands: FILE,
  },
  {
    name: "from a file, its file edited before on the next machine",
    history: oneAndNext((a, b) => {
      acts(a, b, fromFile(), stores(STORE));
      left(FILE, BEFORE)(b);
      return b;
    }),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
  {
    name: "born in the store, its file written later by a person on the next machine",
    history: oneAndNext((a, b) => {
      acts(a, b, stores(STORE));
      left(FILE, AFTER, BY_PERSON)(b);
      return b;
    }),
    stands: STORE,
    says: OLDER,
    before: {
      stands: FILE,
      why: "the time of a file can be that of its arrival, so it does not prove an edit",
    },
  },
  {
    name: "removed by a person, its file edited later by one on the next machine",
    history: oneAndNext((a, b) => {
      acts(a, b, fromFile(), person(removes));
      left(FILE, AFTER, BY_PERSON)(b);
      return b;
    }),
    stands: GONE,
    says: OLDER,
    before: {
      stands: FILE,
      why: "the mark tells that a person wrote the page once, not that this edit is theirs",
    },
  },
];

/** The histories of a page whose machine went back to its files, and is migrated by hand once more. */
export const ROLLED_BACK: ReadonlyArray<Row> = [
  {
    name: "rolled back, its file edited, migrated again",
    history: one(fromFile(), stores(STORE), rollsBack, left(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "born in the store, rolled back, its file edited, migrated again",
    history: one(stores(STORE), rollsBack, left(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "rolled back and migrated again with no edit",
    history: one(fromFile(), stores(STORE), rollsBack),
    stands: STORE,
  },
  {
    name: "removed by an agent, rolled back and migrated again",
    history: one(fromFile(), removes, rollsBack),
    stands: GONE,
  },
  {
    name: "rolled back, with an old file, migrated again",
    history: one(fromFile(), stores(STORE), rollsBack, left(FILE, BEFORE)),
    stands: STORE,
    says: OLDER,
    before: { stands: FILE },
  },
];

/** A page from a file, and the next machine that writes to the store beside its files. */
const besideFiles = (history: (a: Machine, b: Machine) => void) =>
  oneAndNext((a, b) => {
    acts(a, b, fromFile());
    file(b, PAGE, text(FIRST), -9 * HOUR);
    history(a, b);
    a.use();
    return a;
  });
/** The page as the next machine wrote it, in its store and in its file. */
const fromBeside = (a: Machine, b: Machine): void => {
  acts(b, a, beside(stores(FILE)));
};

/** The histories of a page the next machine writes beside its files, and whose file sync brings here. */
export const BESIDE: ReadonlyArray<Row> = [
  {
    name: "written here, then beside the files of the next machine",
    history: besideFiles((a, b) => {
      acts(a, b, stores(STORE));
      fromBeside(a, b);
      left(FILE, 0)(a);
    }),
    stands: FILE,
  },
  {
    name: "written beside the files of the next machine, then here",
    history: besideFiles((a, b) => {
      fromBeside(a, b);
      stores(STORE)(a);
      left(FILE, BEFORE)(a);
    }),
    stands: STORE,
  },
  {
    name: "written beside the files of the next machine, then edited in the file",
    history: besideFiles((a, b) => {
      fromBeside(a, b);
      left(FILE_2, AFTER)(a);
    }),
    stands: FILE_2,
  },
  {
    name: "born here, then written in the files of the next machine alone",
    history: oneAndNext((a, b) => {
      acts(a, b, stores(STORE));
      a.use();
      left(FILE, MINUTE)(a);
      return a;
    }),
    stands: STORE,
    says: OLDER,
    before: {
      stands: FILE,
      why: "the time of a file can be that of its arrival, so it does not prove an edit",
    },
  },
];

const OLDER_RULE: Says = { older: [RULE] };

export const RULES: ReadonlyArray<Row> = [
  {
    name: "edited in the file only",
    history: one(ruleFromFile(), ruleLeft(FILE, BEFORE)),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "rewritten in the store, then edited in the file",
    history: one(ruleFromFile(), ruleGets({ principle: STORE }), ruleLeft(FILE, AFTER)),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "edited in the file, then rewritten in the store",
    history: one(ruleFromFile(), ruleGets({ principle: STORE }), ruleLeft(FILE, BEFORE)),
    stands: `${STORE}, confirmed`,
    says: OLDER_RULE,
    before: { stands: `${FILE}, confirmed` },
  },
  {
    name: "rewritten in the store by a person, then edited in the file without a mark",
    history: one(ruleFromFile(), ruleSetByPerson({ principle: STORE }), ruleLeft(FILE, AFTER)),
    stands: `${STORE}, confirmed`,
    says: OLDER_RULE,
  },
  {
    name: "retired in the store, with an old copy",
    history: one(
      ruleFromFile(),
      ruleGets({ _status: "retired" }),
      ruleLeft(FIRST, BEFORE, "_applied_count: 2\n"),
    ),
    stands: `${FIRST}, retired`,
    says: OLDER_RULE,
    before: { stands: `${FIRST}, confirmed` },
  },
  {
    name: "retired in the store, with other words in an old file",
    history: one(ruleFromFile(), ruleGets({ _status: "retired" }), ruleLeft(FILE, BEFORE)),
    stands: `${FILE}, retired`,
    says: OLDER_RULE,
    before: { stands: `${FILE}, confirmed` },
  },
  {
    name: "retired in the store, with other words in a later file",
    history: one(ruleFromFile(), ruleGets({ _status: "retired" }), ruleLeft(FILE, AFTER)),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "retired in the store by a person, with other words in a later file",
    history: one(ruleFromFile(), person(ruleGets({ _status: "retired" })), ruleLeft(FILE, AFTER)),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "retired by a record in a part of the store that is not here, its state copied, with an old file",
    history: one(ruleFromFile(), ruleStateCopied("retired"), ruleLeft(FILE, BEFORE)),
    stands: `${FILE}, retired`,
    says: OLDER_RULE,
  },
  {
    name: "retired by a record in a part of the store that is not here, its copied state taken back, with an old file",
    history: one(
      ruleFromFile(),
      ruleStateCopied("retired"),
      ruleCopiesUndone,
      ruleLeft(FILE, BEFORE),
    ),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "retired by a record in a part of the store that is not here, its state copied, with a later file",
    history: one(ruleFromFile(), ruleStateCopied("retired"), ruleLeft(FILE, AFTER)),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "confirmed in the store, with an old copy",
    history: one(
      ruleFromFile("unconfirmed"),
      ruleGets({ _status: "confirmed" }),
      ruleLeft(FIRST, BEFORE, "_applied_count: 2\n", "unconfirmed"),
    ),
    stands: `${FIRST}, confirmed`,
    says: OLDER_RULE,
    before: { stands: `${FIRST}, unconfirmed` },
  },
  {
    name: "confirmed in the store, retired later in its file",
    history: one(
      ruleFromFile("unconfirmed"),
      ruleGets({ _status: "confirmed" }),
      ruleLeft(FIRST, AFTER, "", "retired"),
    ),
    stands: `${FIRST}, retired`,
  },
  {
    name: "born in the store, retired later in a file",
    history: one(ruleBorn, ruleLeft(STORE, AFTER, "", "retired")),
    stands: `${STORE}, confirmed`,
    says: OLDER_RULE,
    before: {
      stands: `${STORE}, retired`,
      why: "the time of a file can be that of its arrival, so it does not prove an edit",
    },
  },
  {
    name: "born in the store, with other words in a later file",
    history: one(ruleBorn, ruleLeft(FILE, AFTER)),
    stands: `${STORE}, confirmed`,
    says: OLDER_RULE,
    before: {
      stands: `${FILE}, confirmed`,
      why: "the time of a file can be that of its arrival, so it does not prove an edit",
    },
  },
  {
    name: "born in the store, with a file that differs in its counts only",
    history: one(ruleBorn, ruleLeft(STORE, AFTER, "_applied_count: 2\n")),
    stands: `${STORE}, confirmed`,
  },
  {
    name: "removed by an agent, with an old file",
    history: one(ruleFromFile(), ruleRemoved("agent"), ruleLeft(FILE, BEFORE)),
    stands: GONE,
    says: OLDER_RULE,
    before: { stands: `${FILE}, confirmed` },
  },
  {
    name: "removed by an agent, with a later file",
    history: one(ruleFromFile(), ruleRemoved("agent"), ruleLeft(FILE, AFTER)),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "removed by a person, with a later file",
    history: one(ruleFromFile(), ruleRemoved("human"), ruleLeft(FILE, AFTER)),
    stands: GONE,
    says: OLDER_RULE,
  },
  {
    name: "marked private later in its file",
    history: one(ruleFromFile(), ruleLeft(FILE, AFTER, PRIVATE)),
    see: (m) => [rule(m), shared(m, FILE)],
    stands: [`${FILE}, confirmed`, false],
  },
  {
    name: "rewritten in the store, with an old file marked private",
    history: one(ruleFromFile(), ruleLeft(FILE, BEFORE, PRIVATE), ruleGets({ principle: STORE })),
    see: (m) => [rule(m), shared(m, FILE)],
    stands: [`${STORE}, confirmed`, false],
    says: OLDER_RULE,
    before: { stands: [`${FILE}, confirmed`, false] },
  },
  {
    name: "rewritten here after a page came from 23 hours ahead, its file edited 3 hours later",
    history: clocks(
      23 * HOUR,
      otherPage,
      ruleFromFile(),
      ruleGets({ principle: STORE }),
      ruleLeft(FILE, 3 * HOUR),
    ),
    stands: `${FILE}, confirmed`,
  },
  {
    name: "new here while a text of another rule is missing",
    history: missing(
      [
        (m) =>
          void writePreferencePageText(
            m.vault,
            "gulls",
            ruleText(large(STORE)).replaceAll("terns", "gulls"),
          ),
      ],
      [ruleLeft(FILE, BEFORE)],
    ),
    stands: GONE,
    says: { waiting: [RULE] },
    before: { stands: `${FILE}, confirmed`, why: "the missing text could be one of this rule" },
    arrived: { stands: `${FILE}, confirmed` },
  },
];

const OLDER_PINNED: Says = { older: [PINNED] };

export const PINNED_ROWS: ReadonlyArray<Row> = [
  {
    name: "edited in the file only",
    history: one(pinnedFromFile, pinnedLeft(FILE, BEFORE)),
    stands: FILE,
  },
  {
    name: "written in the store, then edited in the file",
    history: one(pinnedFromFile, pins(STORE), pinnedLeft(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "edited in the file, then written in the store",
    history: one(pinnedFromFile, pinnedLeft(FILE, BEFORE), pins(STORE)),
    stands: STORE,
    says: OLDER_PINNED,
    before: { stands: FILE },
  },
  {
    name: "cleared in the store, with an old file",
    history: one(pinnedFromFile, pins(""), pinnedLeft(FILE, BEFORE)),
    stands: "",
    says: OLDER_PINNED,
    before: { stands: FILE },
  },
  {
    name: "cleared in the store, with a later file",
    history: one(pinnedFromFile, pins(""), pinnedLeft(FILE, AFTER)),
    stands: FILE,
  },
  {
    name: "born in the store, with a later file",
    history: one(pins(STORE), pinnedLeft(FILE, AFTER)),
    stands: STORE,
    says: OLDER_PINNED,
    before: {
      stands: FILE,
      why: "the time of a file can be that of its arrival, so it does not prove an edit",
    },
  },
  {
    name: "written here, then on another machine, with an old file here",
    history: two((a, b) => {
      acts(a, b, pinnedFromFile, pins(STORE));
      acts(b, a, pins(STORE_2));
      pinnedLeft(FILE, BEFORE)(a);
      return a;
    }),
    stands: STORE_2,
    says: OLDER_PINNED,
    before: { stands: FILE },
  },
  {
    name: "written here, its file edited later on another machine",
    history: two((a, b) => {
      acts(a, b, pinnedFromFile, pins(STORE));
      pinnedLeft(FILE, AFTER)(b);
      return b;
    }),
    stands: FILE,
  },
  {
    name: "written here after a page came from 23 hours ahead, its file edited 3 hours later",
    history: clocks(23 * HOUR, otherPage, pinnedFromFile, pins(STORE), pinnedLeft(FILE, 3 * HOUR)),
    stands: FILE,
  },
];

const NOTHING: Required<Says> = { older: [], keptPrivate: [], waiting: [] };
export const saysOf = (says: Says | undefined): Required<Says> => ({ ...NOTHING, ...says });

/** One import of the files by hand; `complete` unless a text of the store is missing. */
export function importLeft(
  m: Machine,
  complete = true,
): { imported: number; says: Required<Says> } {
  m.use();
  const outcome = migrateStore(m.vault, FAST);
  m.use();
  if (outcome.mode !== "transition" && outcome.mode !== "migration") {
    throw new Error(`unexpected ${outcome.mode}`);
  }
  expect(outcome.ok).toBe(complete);
  const named = outcome as {
    readonly older_than_store?: ReadonlyArray<string>;
    readonly kept_private?: ReadonlyArray<string>;
    readonly waiting_for_store?: ReadonlyArray<string>;
  };
  const says = {
    older: named.older_than_store ?? [],
    keptPrivate: named.kept_private ?? [],
    waiting: named.waiting_for_store ?? [],
  };
  const shown = renderOutcome(outcome);
  for (const rel of Object.values(says).flat()) expect(shown).toContain(rel);
  return { imported: outcome.imported, says };
}

/** The import that runs by itself. */
export function importByItself(m: Machine): void {
  m.use();
  const { status } = runAutoTransition({
    store: m.store(),
    vault: m.vault,
    agent: "tester",
    at: migrationSite(),
    vaultId: null,
    trigger: "dream",
    preferenceText: MIGRATION_HOST.preferenceText,
  });
  m.use();
  expect(["imported", "idle", "no-legacy-devices"]).toContain(status);
}

/** One more import takes nothing in, writes no record and names only what still waits. */
export function expectSettled(
  m: Machine,
  see: (m: Machine) => unknown,
  says: Says,
  complete: boolean,
) {
  const before = { stands: see(m), records: m.records().length };
  const again = importLeft(m, complete);
  expect({ ...again, stands: see(m), records: m.records().length }).toEqual({
    ...before,
    imported: 0,
    says: saysOf({ waiting: says.waiting ?? [] }),
  });
}

export function begin({ history, arrived }: Row) {
  const made = history();
  const [m, arrives] = "vault" in made ? [made] : made;
  return { m, arrives, complete: arrived === undefined };
}

export const byName = (
  rows: ReadonlyArray<Row>,
  see: (m: Machine) => unknown = page,
): Array<[string, Required<Pick<Row, "see">> & Row]> =>
  rows.map((row) => [row.name, { see, ...row }]);

export const importsByHand = (_: string, row: Required<Pick<Row, "see">> & Row): void => {
  const { see, stands, says = {}, arrived } = row;
  const { m, arrives, complete } = begin(row);
  const first = importLeft(m, complete);
  expect({ stands: see(m), says: first.says }).toEqual({ stands, says: saysOf(says) });
  expectSettled(m, see, says, complete);
  if (arrived === undefined) return;
  arrives!();
  const next = importLeft(m);
  expect({ stands: see(m), says: next.says }).toEqual({
    stands: arrived.stands,
    says: saysOf(arrived.says),
  });
  expectSettled(m, see, {}, true);
};
