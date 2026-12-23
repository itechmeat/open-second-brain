/**
 * An entry of a record lane (a procedure, a pledge) is no note, signal or
 * decision: no topic takes one, whether it lies in the shared or in the
 * private partition, and the refusal quotes none of its text.
 */
import { afterEach, expect, test } from "bun:test";

import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";
import { fileContents } from "./fixtures/store-files.ts";

let f: ClosedFixture | undefined;
afterEach(() => {
  f?.cleanup();
  f = undefined;
});

for (const partition of ["shared", "private"] as const) {
  for (const remote of [false, true]) {
    test(`a ${partition} lane entry joins no topic ${remote ? "below" : "at"} local reach`, () => {
      f = closedFixture();
      const topic = f.seedTopic("Garden watering schedule");
      const entry = appendRecord(
        f.a,
        {
          partition,
          stream: "events",
          kind: "lane-entry",
          agent: "o2b",
          body: {
            authority: "human",
            lane: "procedures",
            entry: "watering",
            text: "zqlanewords of the entry",
          },
        },
        { now: f.now },
      ).record.id;
      const root = f.m.root("dev-a");
      const before = fileContents(root);
      let message = "";
      try {
        withPrivateWithheld(remote, () =>
          runTopicAction(
            { action: "assign", topic, record: entry },
            { configPath: f!.configPath, agent: "probe" },
          ),
        );
      } catch (error) {
        message = (error as Error).message;
      }
      // Below local reach a private entry is answered as one that does not exist.
      expect(message).toContain(
        remote && partition === "private"
          ? `no note, signal or decision event with id ${entry}`
          : `${entry} is a lane-entry record`,
      );
      expect(message).not.toContain("zqlanewords");
      expect(fileContents(root)).toEqual(before);
    });
  }
}
