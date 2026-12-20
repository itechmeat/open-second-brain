/**
 * The address of the web page as a browser on this machine opens it
 * (design D13, "Port rule"): what `status`, `open`, the session block and
 * the Markdown page name. A bind to one address is opened at that
 * address; a bind to every address of the machine (a wildcard, which
 * needs the access token) is opened at the loopback address, and the
 * listener serves the loopback names there as it does on a loopback bind.
 * A listener binds a port the system chooses and is closed after its test.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { parsePulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import { PulseWebRevision, servePulseWeb } from "../../../src/core/pages/pulse/web-server.ts";
import { pulseBrowserAddress } from "../../../src/core/pages/pulse/web-settings.ts";
import { webBody } from "./fixtures/web-boards.ts";
import { Listeners } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";

const listeners = new Listeners();
afterEach(() => listeners.closeAll());

const SHELL = parsePulseWebShell(
  '<!doctype html><html lang="en"><head><style>body { color: #1f1f1f; }</style></head>' +
    '<body><main id="board"></main><script>"use strict"; void 0;</script></body></html>',
);
const TOKEN = pageToken("wildcard");

describe("the address a browser on this machine opens", () => {
  test("is the bound address, the loopback one for a wildcard bind", () => {
    expect(pulseBrowserAddress("127.0.0.1", 7900)).toBe("http://127.0.0.1:7900/");
    expect(pulseBrowserAddress("::1", 7900)).toBe("http://[::1]:7900/");
    expect(pulseBrowserAddress("192.0.2.10", 7900)).toBe("http://192.0.2.10:7900/");
    expect(pulseBrowserAddress("0.0.0.0", 7900)).toBe("http://127.0.0.1:7900/");
    expect(pulseBrowserAddress("::", 7900)).toBe("http://[::1]:7900/");
  });

  test("a wildcard listener names the loopback address and serves it", async () => {
    const listener = listeners.add(
      servePulseWeb({
        bind: "0.0.0.0",
        port: 0,
        hosts: [],
        token: TOKEN,
        storeId: "store-one",
        secret: new Uint8Array(32).fill(3),
        shell: SHELL,
        board: () => webBody([]),
        revision: new PulseWebRevision(),
      }),
    );
    const address = `http://127.0.0.1:${listener.port}/`;
    expect(listener.address).toBe(address);
    expect((await fetch(`${address}${TOKEN}/board.json`)).status).toBe(200);
    const foreign = await fetch(`${address}${TOKEN}/board.json`, {
      headers: { Host: `pulse.example.org:${listener.port}` },
    });
    expect(foreign.status).toBe(403);
  });
});
