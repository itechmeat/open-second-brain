/**
 * The text of the pulse page, with what it takes from the pulse board bound
 * as production fills it, for tests that look at the text itself.
 */
import type { PulseSnapshot } from "../../src/core/pulse/index.ts";
import { openView } from "../../src/core/view/index.ts";
import { VIEW_PULSE } from "./pulse-operations.ts";

const page = await openView().pulsePage();

/** The page's text for `snapshot`. */
export function renderPulsePage(
  snapshot: PulseSnapshot,
  options?: Parameters<typeof page.renderPulsePage>[2],
): string {
  return page.renderPulsePage(snapshot, VIEW_PULSE, options);
}
