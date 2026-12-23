/**
 * What a printed command carries for the configuration of its run, by the
 * forms the shells of the platform read alike.
 */
import { describe, expect, test } from "bun:test";

import { commandForGivenConfig, withCommandLineConfig } from "../../src/core/paths/index.ts";

const under = (printed: { flag: string | null; variable: string | null }, command: string) =>
  withCommandLineConfig({ given: "a.yaml", printed }, () => commandForGivenConfig(command));

describe("a printed command of a run with a given configuration", () => {
  test("carries the flag where it takes one, and the variable where it does not", () => {
    const printed = { flag: "--config /a.yaml", variable: "OPEN_SECOND_BRAIN_CONFIG=/a.yaml" };
    expect(under(printed, "o2b search status")).toBe("o2b search status --config /a.yaml");
    expect(under(printed, "o2b brain doctor")).toBe(
      "OPEN_SECOND_BRAIN_CONFIG=/a.yaml o2b brain doctor",
    );
  });

  test("stays plain where the shells read no one form alike", () => {
    const printed = { flag: null, variable: null };
    expect(under(printed, "o2b search status")).toBe("o2b search status");
    expect(under(printed, "o2b brain doctor")).toBe("o2b brain doctor");
  });
});
