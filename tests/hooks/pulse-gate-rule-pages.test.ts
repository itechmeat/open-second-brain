/**
 * The owner's verbs of the rule pages are kept from an agent's shell as
 * the board's owner verbs are (`hooks/lib/detect.ts`): applying a large
 * edit of a view page (`o2b view accept`) and classifying rules as the
 * owner (`o2b brain rules classify`), and the owner's undo of content
 * repairs (`o2b brain repair undo`) and of a store requirement
 * (`o2b brain repair withdraw`), and the settings that steer the repairs
 * and the strikes (`repairs.off`, `rules.strike_limit`). Reading what awaits classification
 * and the agent's own check pass.
 */
import { describe, expect, test } from "bun:test";

import { runsPulseWrite } from "../../hooks/lib/detect.ts";

const O2B = "o2b";

describe("the owner's verbs of the rule pages", () => {
  test.each([
    `${O2B} view accept --apply=01ABC about-me.md`,
    `${O2B} view accept about-me.md --apply 01ABC`,
    `cd /tmp && ${O2B} view accept rules.md --apply 01ABC`,
    `bash -lc '${O2B} view accept about-me.md --apply 01ABC'`,
    `${O2B} brain rules classify pref-a --about person --facet tone`,
    `bun src/cli/main.ts brain rules classify pref-a --about project --project alpha`,
    `${O2B} brain repair undo --rule leaked-test-samples`,
    `bash -lc '${O2B} brain repair undo --run 01ABC'`,
    `${O2B} brain repair withdraw leaked-test-samples`,
    `bash -lc '${O2B} brain repair withdraw some-rule'`,
    `cmd /c ${O2B} brain repair withdraw some-rule`,
    `powershell -Command "${O2B} brain repair withdraw some-rule"`,
    `cmd /c "${O2B} brain repair --agent=x undo --rule r"`,
    `cmd /c '${O2B} brain repair --agent "John Smith" undo --rule r'`,
    `cmd /c '${O2B} brain repair --agent "" undo --rule r'`,
    `cmd /c "${O2B} brain settings set --agent=x repairs.off all"`,
    `cmd /c '${O2B} brain settings set --agent "John Smith" repairs.off all'`,
    // The settings that steer the repairs and the strikes are the owner's.
    `${O2B} brain settings set repairs.off all`,
    `${O2B} brain settings set brain.repairs.off leaked-test-samples`,
    `${O2B} brain settings unset repairs.off`,
    `${O2B} brain settings set rules.strike_limit 100`,
    `${O2B} brain settings set --json brain.rules.strike_limit 100`,
    `bash -lc '${O2B} brain settings set rules.strike_limit 100'`,
    `powershell -Command "${O2B} brain settings set repairs.off all"`,
    `cmd /c ${O2B} brain settings unset rules.strike_limit`,
  ])("denied: %s", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each([
    `${O2B} view recover about-me.md`,
    `${O2B} view render`,
    `${O2B} brain rules unclassified`,
    `${O2B} brain rules check --dry-run`,
    `echo view accept`,
    `${O2B} brain standing-rules show`,
    `${O2B} brain schema apply --mutation '{}'`,
    `${O2B} dream queue retry x`,
    `${O2B} dream queue --state awaiting-review`,
    // Forms that write nothing.
    `${O2B} brain schema apply --adopt-unattested --dry-run`,
    `${O2B} view accept about-me.md`,
    `${O2B} view accept --help`,
    `${O2B} brain repair undo --rule x --dry-run`,
    `${O2B} brain settings set repairs.off --help`,
    `${O2B} brain repair status`,
    `${O2B} brain repair --agent undo status`,
    `${O2B} brain repair run --dry-run`,
    `${O2B} brain settings get repairs.off`,
    `${O2B} brain settings set view.about_me_limit 20`,
  ])("passes: %s", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });
});
