/**
 * An accepted answer is written by a later pass, and what it was written from
 * can change in between: its input is read again right before the write
 * (`docs/dream.md`, "Drafts"). The order of accepting, changing, passing and
 * stopping is held by `tests/verification/dream-queue/`; here are the parts
 * that model leaves out: several sources, a store that cannot be read in full,
 * the summaries over summaries, and the report of the pass.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { runCli } from "../../../helpers/run-cli.ts";
import { World } from "../../../verification/dream-queue/adapter.ts";

describe("a pass over the accepted summaries of rules", () => {
  let world: World;
  beforeEach(() => {
    world = new World();
    for (const slug of ["a", "b"]) world.writeRule(slug);
  });
  afterEach(() => world.close());

  const accepted = (evidence: ReadonlyArray<string>, tier: "fact" | "rollup" = "fact"): string => {
    const id = world.produce(tier, evidence);
    expect(world.answer()).toBe(id);
    return id;
  };

  for (const [how, drop] of [
    ["retired", (slug: string) => world.retireRule(slug)],
    ["deleted", (slug: string) => world.deleteRule(slug)],
  ] as const) {
    test(`with one of two rules ${how}, nothing is written and an item over the other waits`, () => {
      const id = accepted(["pref-a", "pref-b"]);
      drop("a");
      const summary = world.pass()!;
      expect(world.note(id)).toBeNull();
      expect(world.item(id).closed).toMatchObject({
        reason: "superseded",
        note: "the input changed",
      });
      expect(world.current(id)).toMatchObject({ state: "waiting", body: { evidence: ["pref-b"] } });
      expect(summary.model_work).toMatchObject({ applied: 0, skipped: 1, waiting: 1 });
      expect(summary.warnings.filter((w) => w.code.startsWith("dream-queue"))).toEqual([]);

      const next = world.answer()!;
      expect(world.pass()!.model_work).toEqual({
        produced: 0,
        waiting: 0,
        applied: 1,
        abstained: 0,
      });
      expect(world.note(next)!.text).toBe("About pref-b.");
    });

    test(`with every rule ${how}, nothing is written and the item is cancelled`, () => {
      const id = accepted(["pref-a", "pref-b"]);
      for (const slug of ["a", "b"]) drop(slug);
      const summary = world.pass()!;
      expect(world.note(id)).toBeNull();
      expect(world.item(id).closed).toMatchObject({ reason: "cancelled", note: "subject gone" });
      expect(summary.model_work).toMatchObject({ applied: 0, skipped: 1, waiting: 0 });
    });
  }

  test("the command line names the answers a pass left out", async () => {
    accepted(["pref-a"]);
    world.retireRule("a");
    const ran = await runCli(["brain", "dream"], { env: world.environment() });
    expect(ran.stderr).toBe("");
    expect(ran.stdout).toContain("0 applied, 0 abstained, 1 left out (input changed or gone)");
  }, 60_000);

  test("a rule written again with other words is the same source: the answer is applied", () => {
    const id = accepted(["pref-a"]);
    world.writeRule("a");
    expect(world.pass()!.model_work).not.toHaveProperty("skipped");
    expect(world.note(id)!.text).toBe("About pref-a.");
  });

  test("a rule removed and another made private: the item over what is left is private", () => {
    const id = accepted(["pref-a", "pref-b"]);
    world.writeRule("b", true);
    world.retireRule("a");
    world.pass();
    expect(world.note(id)).toBeNull();
    expect(world.current(id)).toMatchObject({
      state: "waiting",
      partition: "private",
      body: { evidence: ["pref-b"] },
    });
  });

  test("while the rules cannot be read in full the answer waits, and a later pass applies it", () => {
    const id = accepted(["pref-a", "pref-b"]);
    world.setRulesUnreadable(true);
    const summary = world.pass()!;
    expect(world.item(id).state).toBe("accepted");
    expect(world.noteWrites().size).toBe(0);
    expect(summary.model_work).toMatchObject({ applied: 0, waiting: 1 });
    expect(summary.model_work).not.toHaveProperty("skipped");

    world.setRulesUnreadable(false);
    expect(world.pass()!.model_work).toMatchObject({ applied: 1, waiting: 0 });
    expect(world.note(id)).toEqual({ text: "About pref-a, pref-b.", private: false });
  });

  test("while the body of a record has not arrived the answer waits, and once it is set aside as lost it is applied", () => {
    const id = accepted(["pref-a"]);
    const setAside = world.loseABody();
    expect(world.pass()!.model_work).toMatchObject({ applied: 0, waiting: 1 });
    expect(world.item(id).state).toBe("accepted");
    setAside();
    expect(world.pass()!.model_work).toMatchObject({ applied: 1, waiting: 0 });
    expect(world.note(id)!.text).toBe("About pref-a.");
  });

  test("while the rules cannot be read in full an item is neither offered nor closed, and an answer to it is asked for again", () => {
    const id = world.produce("fact", ["pref-a"]);
    world.setRulesUnreadable(true);
    expect(world.take()).toBeNull();
    expect(world.item(id).state).toBe("waiting");
    world.setRulesUnreadable(false);
    const taken = world.take()!;
    world.setRulesUnreadable(true);
    expect(world.hand(taken)).toBe("unavailable");
    expect(world.item(id).state).toBe("leased");
    world.setRulesUnreadable(false);
    expect(world.hand(taken)).toBe("accepted");
  });

  test("a week whose only day was cancelled is not offered and not written", () => {
    const day = world.produce("fact", ["pref-a"]);
    const week = world.produce("rollup", [day], { after: [day] });
    world.retireRule("a");
    expect(world.answer()).toBeNull();
    expect(world.item(day).closed?.reason).toBe("cancelled");
    expect(world.item(week).closed).toMatchObject({ reason: "cancelled", note: "subject gone" });
    world.pass();
    expect(world.noteWrites().size).toBe(0);
  });

  test("a week over a cancelled day and a written one is asked about the written one", () => {
    const first = world.produce("fact", ["pref-a"]);
    const second = world.produce("fact", ["pref-b"]);
    const week = world.produce("rollup", [first, second], { after: [first, second] });
    world.retireRule("a");
    expect(world.answer()).toBe(second);
    world.pass();
    const asked = world.answer()!;
    expect(world.current(week)).toMatchObject({ id: asked, body: { evidence: [second] } });
    world.pass();
    expect(world.note(asked)!.text).toBe(`About ${second}.`);
  });

  test("while the rules below a week cannot be read in full its answer waits", () => {
    const day = accepted(["pref-a"]);
    world.pass();
    const week = accepted([day], "rollup");
    world.setRulesUnreadable(true);
    world.pass();
    expect(world.item(week).state).toBe("accepted");
    world.setRulesUnreadable(false);
    world.pass();
    expect(world.note(week)).toEqual({ text: `About ${day}.`, private: false });
  });
});
