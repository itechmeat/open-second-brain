/**
 * No legacy item is imported twice, in any state a second machine can meet a
 * migrated vault in (`fixtures/one-import.ts` generates them).
 *
 * In each state a machine imports by one route, then the rest of the first
 * machine's store arrives and it imports again, then, where it had no tree,
 * the old one comes back without its marker and it imports once more. The
 * answer to expect is written as the rule, not as a list: a machine imports
 * when it knows which vault it has, and everything imported of it is here.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { writeVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import { retireDevice } from "../../../src/core/store/device-roster.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  completed,
  itemsTwice,
  makeOneImport,
  MOVED_STATES,
  nameOf,
  ROUTES,
  STATES,
  type Answer,
  type OneImport,
  type State,
} from "./fixtures/one-import.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 4);

const RUNS = STATES.flatMap((state) =>
  Object.keys(ROUTES[state.machine]).map((route) => ({ state, route })),
);

const MOVED_RUNS = MOVED_STATES.flatMap((state) =>
  Object.keys(ROUTES["store machine"]).map((route) => ({ state, route })),
);

/** A first machine that is gone before its completion came, and a tree to migrate here. */
const RETIRED = STATES.filter(
  (s) =>
    completed(s.history) !== s.history &&
    s.imports === "imports here" &&
    s.machine === "file machine" &&
    s.tree.startsWith("tree"),
);

let world: OneImport;
beforeAll(async () => {
  world = await makeOneImport(RUNS.length + MOVED_RUNS.length + RETIRED.length + 1);
});
afterEach(() => world.rest());
afterAll(() => world.cleanup());

const hasFiles = (s: State): boolean => s.tree.startsWith("tree");
/** Whether the vault's id is known: by its marker, or by the store that lies in it and names one. */
const isKnown = (s: State): boolean =>
  s.tree === "tree with marker" || (s.place === "store inside" && s.history !== "two vaults");

/** What `route` answers in `s`; `whole` when all of the first machine's store is here. */
function expected(s: State, route: string, whole: boolean): Answer {
  const whenWhole: Answer = whole ? "imports" : "waits";
  if (s.machine === "store machine") {
    if (!hasFiles(s)) return "imports";
    return isKnown(s) ? whenWhole : "waits";
  }
  if (route === "automatic") {
    if (!hasFiles(s)) return "nothing";
    // Without the marker it goes on by itself only where no migration stands.
    const alone = s.tree === "tree with marker" || (isKnown(s) && s.history === "rolled back");
    return alone ? whenWhole : "waits";
  }
  if (route === "brain init, then command") {
    const showsRecords =
      s.imports === "imports here" || !["unfinished", "rolled back"].includes(s.history);
    if (s.tree === "no tree" && showsRecords) return "refuses";
    if ((hasFiles(s) || s.place === "store inside") && !isKnown(s)) return "refuses";
    // An empty folder may be this very vault, whose files and records are on their way.
    if (!hasFiles(s) && s.place === "store outside" && !whole) return "refuses";
    return whenWhole;
  }
  if (s.tree === "tree with marker") return whenWhole;
  switch (s.history) {
    case "tree removed":
      // The marker left with the tree; only files of an unknown vault wait on.
      return isKnown(s) || !hasFiles(s) ? whenWhole : "waits";
    case "rolled back":
      return isKnown(s) ? whenWhole : "waits";
    default:
      return "waits"; // sync may still bring the marker
  }
}

/** `s` once the rest of the first machine's store is here, and `brain init` made its folder. */
const afterwards = (s: State): State => ({
  ...s,
  history: completed(s.history),
  tree: s.tree === "no tree" && s.machine === "file machine" ? "empty tree" : s.tree,
});

/** `s` once the rest of the first machine's store is here, and nothing else changed. */
const arrived = (s: State): State => ({
  ...s,
  history: completed(s.history),
  imports: "imports here",
});

/** With the whole store here, a person named an empty folder a vault of its own, and then put the files of another in it. */
const isNamedAnother = (s: State, route: string): boolean =>
  route === "brain init, then command" && s.place === "store outside" && !hasFiles(s);

const routes = [...new Set(RUNS.map((run) => `${run.state.machine}: ${run.route}`))];

describe("every state of a second machine", () => {
  test.each(routes)("%s", async (name) => {
    const got: Record<string, unknown> = {};
    const want: Record<string, unknown> = {};
    for (const { state, route } of RUNS) {
      if (`${state.machine}: ${route}` !== name) continue;
      const machine = world.lay(state);
      const go = (): Answer | Promise<Answer> => ROUTES[state.machine][route]!(machine);
      const twice = (): number => itemsTwice(machine).length;

      const [first, afterFirst] = [await go(), twice()];
      world.deliver(state, machine);
      const [second, afterSecond] = [await go(), twice()];
      let afterReturn = 0;
      if (!hasFiles(state) && !isNamedAnother(state, route)) {
        world.bringTreeBack(machine);
        await go();
        afterReturn = twice();
      }

      got[nameOf(state)] = { first, second, twice: [afterFirst, afterSecond, afterReturn] };
      const whole = state.imports === "imports here" && completed(state.history) === state.history;
      const answer = expected(state, route, whole);
      want[nameOf(state)] = {
        first: answer,
        second:
          answer === "refuses"
            ? expected(arrived(state), route, true)
            : answer === "imports" && route === "automatic"
              ? "nothing"
              : expected(afterwards(state), route, true),
        twice: [0, 0, 0],
      };
    }
    expect(got).toEqual(want);
  });

  test("a vault this machine migrated and moved to a new path", async () => {
    const got: Record<string, unknown> = {};
    const want: Record<string, unknown> = {};
    for (const { state, route } of MOVED_RUNS) {
      const machine = await world.layMoved(state);
      const go = () => ROUTES["store machine"][route]!(machine);
      const first = [await go(), itemsTwice(machine).length];
      if (!state.tree.startsWith("tree")) world.bringTreeBack(machine);
      const second = [await go(), itemsTwice(machine).length];
      const name = [state.oldPath, state.tree, route].join(", ");
      got[name] = { first, second };
      want[name] = { first: ["imports", 0], second: ["imports", 0] };
    }
    expect(got).toEqual(want);
  });

  test("a first machine that is retired before its completion came", async () => {
    const got: Record<string, unknown> = {};
    const want: Record<string, unknown> = {};
    for (const state of RETIRED) {
      const machine = world.lay(state);
      const go = () => ROUTES["file machine"]["command"]!(machine);
      const before = await go();
      retireDevice(openStore({ root: machine.root(), device: machine.name }), {
        device: "dev-a",
        agent: "t",
        vault: machine.vault,
      });
      const after = await go();
      got[nameOf(state)] = [before, after, itemsTwice(machine).length];
      want[nameOf(state)] = ["waits", isKnown(state) ? "imports" : "waits", 0];
    }
    expect(got).toEqual(want);
  });

  test("the count sees a second import: another marker makes it another vault", async () => {
    const state: State = {
      history: "done",
      imports: "imports here",
      place: "store inside",
      tree: "tree with marker",
      machine: "file machine",
    };
    const machine = world.lay(state);
    rmSync(join(machine.vault, "Brain", "vault-id.json"));
    writeVaultIdentity(machine.vault);
    expect(await ROUTES["file machine"]["command"]!(machine)).toBe("imports");
    expect(itemsTwice(machine).length).toBeGreaterThan(0);
  });
});
