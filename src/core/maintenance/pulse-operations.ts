/**
 * The host view and launch operations the pulse board and its watch
 * service receive from entry code: the human view's pulse page and the
 * one self-spawn helper for the board's background children.
 */

import type { PulseSnapshot } from "../pulse/types.ts";
import type { PulseViewOperations } from "../pulse/view-operations.ts";
import {
  pulsePageFile,
  pulsePageLocation,
  refreshPulsePage,
  renderPulsePage,
} from "../view/pulse-page.ts";
import { HOST_PULSE_LAUNCH } from "./detached-launcher.ts";

/** The view and launch operations the pulse board and its watch service receive. */
export const PULSE_VIEW_OPERATIONS: PulseViewOperations = Object.freeze({
  renderPage: (snapshot: PulseSnapshot) => renderPulsePage(snapshot),
  refreshPage: refreshPulsePage,
  pageFile: pulsePageFile,
  pageLocation: pulsePageLocation,
  launch: HOST_PULSE_LAUNCH,
});
