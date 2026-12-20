/**
 * The machine settings of the pulse web page (design D13, "Machine
 * settings"): `pulse_web`, `pulse_web_bind`, `pulse_web_hosts` and
 * `pulse_web_token`, read from the machine config only, each value of the
 * wrong shape replaced by its default and named.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  isLoopbackAddress,
  readPulseWebSettings,
  webAddress,
  webAuthority,
} from "../../../src/core/pages/pulse/web-settings.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { writeWebConfig } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";

const mkTemp = tempDirs();

function configWith(keys: Readonly<Record<string, string>>): string {
  const path = join(mkTemp("pulse-web-settings-"), "config.yaml");
  writeWebConfig(path, keys);
  return path;
}

function read(keys: Readonly<Record<string, string>>) {
  const ignored: Array<[string, string]> = [];
  const settings = readPulseWebSettings(configWith(keys), (key, raw) => ignored.push([key, raw]));
  return { settings, ignored };
}

const TOKEN = pageToken("s3cret");

describe("readPulseWebSettings", () => {
  test("defaults: on, the IPv4 loopback address, no host names, no token", () => {
    const { settings, ignored } = read({});
    expect(settings).toEqual({
      enabled: true,
      bind: "127.0.0.1",
      hosts: [],
      token: null,
      refusal: null,
    });
    expect(ignored).toEqual([]);
  });

  test("pulse_web is on or off; anything else is the default and named", () => {
    expect(read({ pulse_web: "off" }).settings.enabled).toBe(false);
    expect(read({ pulse_web: "on" }).settings.enabled).toBe(true);
    const { settings, ignored } = read({ pulse_web: "maybe" });
    expect(settings.enabled).toBe(true);
    expect(ignored).toEqual([["pulse_web", "maybe"]]);
  });

  test("pulse_web_bind is one IPv4 or IPv6 address", () => {
    expect(read({ pulse_web_bind: "::1" }).settings.bind).toBe("::1");
    expect(read({ pulse_web_bind: "127.0.0.2" }).settings.bind).toBe("127.0.0.2");
    for (const raw of ["localhost", "pulse.example.org", "127.0.0.1:7857", "[::1]"]) {
      const { settings, ignored } = read({ pulse_web_bind: raw });
      expect(settings.bind).toBe("127.0.0.1");
      expect(ignored).toEqual([["pulse_web_bind", raw]]);
    }
  });

  test("pulse_web_hosts is a comma-separated list of host names", () => {
    expect(
      read({ pulse_web_hosts: "pulse.example.org, Board.Example.org" }).settings.hosts,
    ).toEqual(["pulse.example.org", "board.example.org"]);
    const { settings, ignored } = read({ pulse_web_hosts: "pulse.example.org, not a host" });
    expect(settings.hosts).toEqual([]);
    expect(ignored).toEqual([["pulse_web_hosts", "pulse.example.org, not a host"]]);
  });

  test("pulse_web_token is 16 or more letters, digits and -._~ only; anything else is named", () => {
    expect(read({ pulse_web_token: TOKEN }).settings.token).toBe(TOKEN);
    // Every kind of character the setting takes, sixteen of them.
    const every = ["Az09", "-._~"].join("").repeat(2);
    expect(read({ pulse_web_token: every }).settings.token).toBe(every);
    for (const raw of [
      "short-token-15c",
      "with/a/slash/in/it/x",
      "with a space in it xx",
      "base64+token+0123456",
      "padded=token=0123456",
      "percent%20token012345",
      "token-with-ümlaut-0123",
    ]) {
      const { settings, ignored } = read({ pulse_web_token: raw });
      expect(settings.token).toBeNull();
      expect(ignored).toEqual([["pulse_web_token", raw]]);
    }
  });

  test("a non-loopback bind without a token is refused, naming pulse_web_token", () => {
    const bare = read({ pulse_web_bind: "192.0.2.10" }).settings;
    expect(bare.bind).toBe("192.0.2.10");
    expect(bare.refusal).toContain("pulse_web_token");
    expect(
      read({ pulse_web_bind: "192.0.2.10", pulse_web_token: TOKEN }).settings.refusal,
    ).toBeNull();
    expect(read({ pulse_web_bind: "::1" }).settings.refusal).toBeNull();
  });

  test("nothing is read from the environment", () => {
    const names = ["OPEN_SECOND_BRAIN_PULSE_WEB", "OPEN_SECOND_BRAIN_PULSE_WEB_BIND"];
    const saved = names.map((n) => [n, process.env[n]] as const);
    for (const n of names) process.env[n] = "off";
    try {
      expect(read({}).settings.enabled).toBe(true);
      expect(read({}).settings.bind).toBe("127.0.0.1");
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
    }
  });
});

describe("addresses", () => {
  test("loopback addresses", () => {
    for (const a of ["127.0.0.1", "127.8.9.10", "::1", "::ffff:127.0.0.1"]) {
      expect(isLoopbackAddress(a)).toBe(true);
    }
    for (const a of ["0.0.0.0", "::", "192.0.2.10", "2001:db8::1"]) {
      expect(isLoopbackAddress(a)).toBe(false);
    }
  });

  test("the authority and the address of a bind", () => {
    expect(webAuthority("127.0.0.1", 7857)).toBe("127.0.0.1:7857");
    expect(webAuthority("::1", 7858)).toBe("[::1]:7858");
    expect(webAddress("127.0.0.1", 7857)).toBe("http://127.0.0.1:7857/");
    expect(webAddress("::1", 7866)).toBe("http://[::1]:7866/");
  });
});
