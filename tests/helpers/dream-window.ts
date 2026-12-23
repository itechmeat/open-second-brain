import { createWindowContext } from "../../src/core/dream/replay/window.ts";
import { readWindowEvidence, scanBrain } from "./dream-operations.ts";

export function makeTestDreamWindow(vault: string | null, instant: Date, checkpoint?: () => void) {
  const context = createWindowContext(instant, scanBrain(vault));
  context.setEvidence(readWindowEvidence(vault, context.signals, checkpoint));
  return context;
}
