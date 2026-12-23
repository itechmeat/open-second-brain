/**
 * The settings writes the pulse board's names and order go through, for
 * tests that call the board without its command or tool.
 */
import { openPolicy } from "../../src/core/brain/policy/index.ts";

export const PULSE_SETTINGS = await openPolicy({
  vault: null,
  configPath: "unused",
}).boardSettings();
