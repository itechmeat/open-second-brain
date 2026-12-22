/**
 * The mode of the write-time markdown neutralization gate, resolved for
 * this process: the environment over the machine config, `off` when
 * neither names one. Host code, because it reads the process environment
 * and the machine config file; the write seams and the doctor's
 * planted-rows check are handed {@link resolveMarkdownNeutralizeModeForProcess}
 * as their reader by the entry code that calls them, and read neither.
 */

import { discoverConfig } from "../config.ts";
import {
  isMarkdownNeutralizeMode,
  MARKDOWN_NEUTRALIZE_MODE,
  MARKDOWN_NEUTRALIZE_MODE_CONFIG,
  MARKDOWN_NEUTRALIZE_MODE_ENV,
  MarkdownNeutralizeModeError,
  type MarkdownNeutralizeMode,
} from "../brain/text/neutralize-markdown.ts";
import { envOrConfig } from "../validate.ts";

/**
 * Resolve the gate's mode: an explicit mode key wins (env over machine
 * config; an invalid value is a misconfiguration refused with a
 * {@link MarkdownNeutralizeModeError} naming the key actually in force -
 * never silently defaulted); with neither set the default is `off`, the
 * posture every write had before the gate existed. The
 * `resolveSearchTrustGateMode` shape minus the legacy boolean: this gate
 * never had one. Reads only its arguments.
 */
export function resolveMarkdownNeutralizeMode(input: {
  readonly env?: NodeJS.ProcessEnv;
  readonly config?: Readonly<Record<string, string>>;
}): MarkdownNeutralizeMode {
  const env = input.env ?? {};
  const config = input.config ?? {};
  const raw = envOrConfig(
    env,
    config,
    MARKDOWN_NEUTRALIZE_MODE_ENV,
    MARKDOWN_NEUTRALIZE_MODE_CONFIG,
  );
  if (raw !== null) {
    if (isMarkdownNeutralizeMode(raw)) return raw;
    const inForce = env[MARKDOWN_NEUTRALIZE_MODE_ENV]
      ? MARKDOWN_NEUTRALIZE_MODE_ENV
      : MARKDOWN_NEUTRALIZE_MODE_CONFIG;
    throw new MarkdownNeutralizeModeError(
      `${inForce} must be 'off', 'shadow' or 'enforce', got '${raw}'`,
    );
  }
  return MARKDOWN_NEUTRALIZE_MODE.off;
}

/**
 * Resolve the gate's mode the way the write seams do: the live process env
 * over the machine config at `configPath`, by default the one the process
 * discovers. The one impure
 * wrapper, so the capture, distill, ingest and intake seams cannot drift
 * about where the inputs come from; each asks it at the point it resolved
 * the mode itself before, so a misconfigured value still throws before
 * that seam writes anything. Tests of the resolution drive the pure
 * {@link resolveMarkdownNeutralizeMode} instead.
 */
export function resolveMarkdownNeutralizeModeForProcess(
  configPath?: string,
): MarkdownNeutralizeMode {
  return resolveMarkdownNeutralizeMode({
    env: process.env,
    config: discoverConfig(configPath).data,
  });
}
