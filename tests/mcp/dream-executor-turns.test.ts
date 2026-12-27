/**
 * The turn of a large item that came back unanswered (spec
 * dream-model-work "A large item holds up nothing"): it gives way to what
 * else is ready, but a session that goes on hands out one of them however
 * much small work there is, and they take turns, so none keeps another
 * from ever being handed out.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { dreamSessions, type TestSession } from "./dream-session-fixture.ts";

let q: ReturnType<typeof dreamSessions>;
beforeEach(() => {
  q = dreamSessions();
});
afterEach(() => q.cleanup());

const LARGE = { text: "garden ".repeat(9_000) };
const SMALL = { text: "short" };

/** Queue large items `names`, each handed out once and given back. */
async function cameBack(...names: string[]): Promise<void> {
  for (const name of names) {
    q.produce(name, LARGE);
    const session = q.session({ batch: 1, items: 10 });
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    expect((await session.take())[0]!.payload!["name"]).toBe(name);
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    await session.finish();
  }
}

let small = 0;
const smallWork = (count: number): void => {
  for (let i = 0; i < count; i++) q.produce(`small-${String(small++).padStart(4, "0")}`, SMALL);
};

/**
 * Take until the session has nothing more to hand out, a large item taken
 * to its last part; every small one is answered, a large one never is. The
 * names in the order they were handed out.
 */
async function work(session: TestSession): Promise<string[]> {
  const names: string[] = [];
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- one take after the other
    const items = await session.take();
    if (items.length === 0) return names;
    for (const item of items) {
      if (item.part === undefined || item.part === 1) names.push(String(item.payload!["name"]));
    }
    // oxlint-disable-next-line no-await-in-loop -- answered before the next take
    if (items[0]!.part === undefined) await session.answer(items);
  }
}

describe("large items that came back", () => {
  test("take turns from session to session, so one never answered keeps no other waiting", async () => {
    await cameBack("large-a", "large-b", "large-c");
    const handed: string[] = [];
    for (let i = 0; i < 6; i++) {
      const session = q.session({ batch: 1, items: 10 });
      // oxlint-disable-next-line no-await-in-loop -- one session after the other
      handed.push(String((await session.take())[0]!.payload!["name"]));
      // oxlint-disable-next-line no-await-in-loop -- given back unanswered
      await session.finish();
    }
    expect(handed).toEqual(["large-a", "large-b", "large-c", "large-a", "large-b", "large-c"]);
  });

  for (const batch of [1, 3]) {
    test(`batch ${batch}: more small work than a session holds: each session hands out one, after small work`, async () => {
      await cameBack("large-a", "large-b");
      const handed: string[] = [];
      for (let i = 0; i < 4; i++) {
        smallWork(10);
        const session = q.session({ batch, items: 6 });
        // oxlint-disable-next-line no-await-in-loop -- one session after the other
        const names = await work(session);
        // oxlint-disable-next-line no-await-in-loop -- the large one is given back
        await session.finish();
        expect(names).toHaveLength(6);
        expect(names[0]).toStartWith("small-");
        const large = names.filter((name) => name.startsWith("large-"));
        expect(large).toHaveLength(1);
        // As soon as half of the items is used, not only before the last.
        expect(names.indexOf(large[0]!)).toBe(3);
        handed.push(large[0]!);
      }
      expect(handed).toEqual(["large-a", "large-b", "large-a", "large-b"]);
      // Four sessions over fifty items: a slow machine needs more than the default.
    }, 30_000);
  }

  test("a take that could use up the items of the session leaves one for them", async () => {
    await cameBack("large-a");
    smallWork(10);
    const session = q.session({ batch: 3, items: 3 });
    const first = await session.take();
    expect(first.map((i) => i.part)).toEqual([undefined, undefined]);
    await session.answer(first);
    expect((await session.take())[0]).toMatchObject({ part: 1, payload: { name: "large-a" } });
  });

  test("a session of one item keeps to small work while there is any, one of two hands out a large one", async () => {
    await cameBack("large-a");
    smallWork(3);
    const handed: string[][] = [];
    for (const items of [1, 2, 1, 1]) {
      const session = q.session({ batch: 1, items });
      // oxlint-disable-next-line no-await-in-loop -- one session after the other
      const names = await work(session);
      // oxlint-disable-next-line no-await-in-loop -- the large one is given back
      await session.finish();
      handed.push(names.map((name) => name.replace(/-.*/, "")));
    }
    expect(handed).toEqual([["small"], ["small", "large"], ["small"], ["large"]]);
  });

  for (const batch of [1, 3]) {
    for (const state of ["gone", "not readable now"]) {
      test(`batch ${batch}: a small question that is ${state} hides none of them`, async () => {
        await cameBack("large-a");
        q.produce("small-x", SMALL);
        if (state === "gone") q.inputs.set("small-x", null);
        else q.unavailable.add("small-x");
        const [first] = await q.session({ batch, items: 10 }).take();
        expect(first).toMatchObject({ part: 1, payload: { name: "large-a" } });
      });
    }
  }

  for (const batch of [1, 3]) {
    test(`batch ${batch}: an item that fails for its size gives none of them the turn of small work`, async () => {
      await cameBack("large-a");
      const list = Array.from({ length: 10_000 }, (_, index) => ({ index, why: "tool" }));
      for (const name of ["oversized-a", "oversized-b"]) q.produce(name, { list });
      smallWork(3);
      const names = await work(q.session({ batch, items: 20 }));
      expect(names.map((name) => name.replace(/-.*/, ""))).toEqual([
        "small",
        "small",
        "small",
        "large",
      ]);
    });
  }

  test("a server started again between two parts hands the item out from its first part", async () => {
    q.produce("large-a", LARGE);
    const session = q.session({ batch: 1, items: 10 });
    const [first] = await session.take();
    expect(first).toMatchObject({ part: 1, parts: 2 });
    const again = session.restarted();
    expect(await again.answer([first!])).toEqual(["refused"]);
    expect((await again.take())[0]).toMatchObject({ id: first!.id, part: 1, parts: 2 });
    const [last] = await again.take();
    expect(last).toMatchObject({ id: first!.id, part: 2, parts: 2 });
    expect(await again.answer([last!])).toEqual(["accepted"]);
  });

  test("a slow session hands out one once half of its time is used, and not before", async () => {
    await cameBack("large-a");
    smallWork(10);
    const session = q.session({ batch: 1, items: 100, budgetMs: 100_000 });
    const names: string[] = [];
    for (let i = 0; i < 4; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one take after the other
      const [item] = await session.take();
      names.push(String(item!.payload!["name"]).replace(/-.*/, ""));
      if (item!.part !== undefined) break;
      // oxlint-disable-next-line no-await-in-loop -- answered before the next take
      await session.answer([item!]);
      q.pass(20_000);
    }
    expect(names).toEqual(["small", "small", "small", "large"]);
  });

  test("one whose question is gone when its turn comes: the session goes on with the rest", async () => {
    await cameBack("large-a");
    smallWork(4);
    q.inputs.set("large-a", null);
    // Its turn comes after three of the four small ones.
    const names = await work(q.session({ batch: 1, items: 6 }));
    expect(names).toHaveLength(4);
    expect(q.count("accepted")).toBe(4);
    expect(q.count("closed")).toBe(1);
  });
});
