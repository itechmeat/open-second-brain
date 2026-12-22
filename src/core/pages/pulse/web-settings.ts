/**
 * The machine settings of the pulse board's web page (design D13,
 * "Machine settings"), read together from the machine config, and the
 * address rules they need.
 *
 * Loopback only by default. A bind to any other address requires the
 * access token: without one the listener is refused (`refusal` names the
 * key) and the watch loop and the Markdown page keep working.
 */

import { isIP } from "node:net";

import {
  resolvePulseWeb,
  resolvePulseWebBind,
  resolvePulseWebHosts,
  resolvePulseWebToken,
} from "../../config.ts";

/** The page's default port: outside the ranges systems hand out for outgoing connections. */
export const PULSE_WEB_PORT = 7857;

/** The pulse web page's settings of this machine. */
export interface PulseWebSettings {
  /** `pulse_web`: whether this machine serves the page. */
  readonly enabled: boolean;
  /** `pulse_web_bind`: the address the listener binds. */
  readonly bind: string;
  /** `pulse_web_hosts`: host names a request may carry beside the bound authority. */
  readonly hosts: ReadonlyArray<string>;
  /** `pulse_web_token`: the access token, `null` when unset. */
  readonly token: string | null;
  /** Why the listener must not start, `null` when it may. */
  readonly refusal: string | null;
}

/**
 * Read the four keys. `onIgnored` hears every value of the wrong shape
 * with its key; the value is replaced by its default.
 */
export function readPulseWebSettings(
  configPath?: string,
  onIgnored?: (key: string, raw: string) => void,
): PulseWebSettings {
  const ignored = (key: string) => (raw: string) => onIgnored?.(key, raw);
  const enabled = resolvePulseWeb(configPath, ignored("pulse_web"));
  const bind = resolvePulseWebBind(configPath, ignored("pulse_web_bind"));
  const hosts = resolvePulseWebHosts(configPath, ignored("pulse_web_hosts"));
  const token = resolvePulseWebToken(configPath, ignored("pulse_web_token")) ?? null;
  const refusal =
    !isLoopbackAddress(bind) && token === null
      ? `pulse_web_bind ${bind} is not a loopback address; set pulse_web_token ` +
        "(16 or more characters) to serve the page there"
      : null;
  return { enabled, bind, hosts, token, refusal };
}

/** Whether an IP address is a loopback address (127.0.0.0/8, `::1`, or IPv4-mapped 127/8). */
export function isLoopbackAddress(address: string): boolean {
  const a = address.trim().toLowerCase();
  if (isIP(a) === 4) return a.startsWith("127.");
  if (isIP(a) !== 6) return false;
  if (a === "::1" || a === "0:0:0:0:0:0:0:1") return true;
  const mapped = /^(?:::|0:0:0:0:0:)ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  return mapped?.[1] !== undefined && mapped[1].startsWith("127.");
}

/** `<address>:<port>`, an IPv6 address in brackets: what a `Host` header names. */
export function webAuthority(bind: string, port: number): string {
  return isIP(bind) === 6 ? `[${bind}]:${port}` : `${bind}:${port}`;
}

/** The page's address at a bind and a port. */
export function webAddress(bind: string, port: number): string {
  return `http://${webAuthority(bind, port)}/`;
}

/** Whether an IP address is the wildcard of its family: every address of the machine. */
export function isWildcardAddress(address: string): boolean {
  const a = address.trim().toLowerCase();
  if (isIP(a) === 4) return a === "0.0.0.0";
  return isIP(a) === 6 && /^[0:]+$/.test(a);
}

/**
 * The page's address as a browser on this machine opens it: the bound
 * address, or the loopback address of the family for a wildcard bind
 * (which also listens there); never with the access token. What
 * `status`, `open`, the session block and the Markdown page name.
 */
export function pulseBrowserAddress(bind: string, port: number): string {
  if (!isWildcardAddress(bind)) return webAddress(bind, port);
  return webAddress(isIP(bind.trim()) === 6 ? "::1" : "127.0.0.1", port);
}
