/**
 * The pulse page's script reads the standard DOM only. The tests run it
 * against a fake page (`fixtures/web-dom.ts`), so a script written against
 * a member only the fake has passes every test and fails in a browser. This
 * file closes that hole from both sides: every member of a fake that the
 * DOM does not have carries a name that starts with `fake`, and the script
 * names no such member, nor a name the fake once had or gives another
 * shape than a browser does.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
import {
  FakeDocument,
  FakeElement,
  FakeEventSource,
  FakeLocation,
  FakeNavigator,
  FakeNotification,
  FakeResponse,
  FakeText,
  FakeWindow,
  scriptOf,
} from "./fixtures/web-dom.ts";

const script = (): string => scriptOf(readFileSync(PULSE_WEB_SHELL_PATH, "utf8"));

/** Every member name of `value`: its own and those of its classes, `Object`'s apart. */
function membersOf(value: object): string[] {
  const names = new Set<string>();
  for (let at: object | null = value; at !== null && at !== Object.prototype;) {
    for (const name of Object.getOwnPropertyNames(at)) names.add(name);
    at = Object.getPrototypeOf(at) as object | null;
  }
  names.delete("constructor");
  return [...names].toSorted();
}

/** The members of the fakes that a browser's own objects have under the same name and meaning. */
const STANDARD: Readonly<Record<string, ReadonlyArray<string>>> = {
  element: [
    "addEventListener",
    "appendChild",
    "children",
    "classList",
    "clientWidth",
    "cloneNode",
    "disabled",
    "focus",
    "getAttribute",
    "getBoundingClientRect",
    "hasAttribute",
    "hidden",
    "innerHTML",
    "insertAdjacentHTML",
    "isConnected",
    "nodeType",
    "open",
    "outerHTML",
    "parentNode",
    "querySelector",
    "querySelectorAll",
    "releasePointerCapture",
    "remove",
    "removeAttribute",
    "replaceChildren",
    "scrollBy",
    "scrollIntoView",
    "scrollLeft",
    "scrollWidth",
    "select",
    "setAttribute",
    "setPointerCapture",
    "tagName",
    "textContent",
    "value",
  ],
  text: ["data", "nodeType", "parentNode"],
  document: [
    "activeElement",
    "addEventListener",
    "body",
    "createElement",
    "createTextNode",
    "execCommand",
    "getElementById",
    "visibilityState",
    "write",
  ],
  source: ["close", "onerror", "onmessage", "onopen", "readyState", "url"],
  window: ["addEventListener", "focus", "isSecureContext", "localStorage", "requestAnimationFrame"],
  navigator: ["clipboard"],
  location: ["pathname"],
  notification: ["close", "onclick"],
  response: ["headers", "json", "ok", "status"],
};

const FAKES: ReadonlyArray<readonly [string, object]> = [
  ["element", new FakeElement("div")],
  ["text", new FakeText("")],
  ["document", new FakeDocument("")],
  ["source", new FakeEventSource("/events")],
  [
    "window",
    new FakeWindow({
      listeners: new Map(),
      frames: [],
      storage: new Map(),
      storageThrows: false,
    }),
  ],
  ["navigator", new FakeNavigator([])],
  ["location", new FakeLocation("/")],
  ["notification", new FakeNotification("Pulse", {})],
  ["response", new FakeResponse(true, 200, { get: () => null }, {})],
];

/** The members only a fake has, of every fake. */
function fakeOnly(): string[] {
  const names = new Set<string>();
  for (const [kind, fake] of FAKES) {
    for (const name of membersOf(fake)) {
      if (!(STANDARD[kind] ?? []).includes(name)) names.add(name);
    }
  }
  return [...names].toSorted();
}

/**
 * Names the fake once gave its internals, and names it gives another shape
 * than a browser does: `attributes` was a `Map` (a browser's has no `get`),
 * and the fake's `tagName` is lower case where an HTML element's is upper
 * case. The page reads an attribute with `getAttribute` and no tag name.
 */
const NEVER: ReadonlyArray<string> = [
  "attributes",
  "byId",
  "captured",
  "childList",
  "copyCommands",
  "created",
  "listeners",
  "parent",
  "rect",
  "requestedIds",
  "scrolled",
  "tagName",
];

/** The calls that drove the fake event source, which no browser's has. */
const NEVER_CALLED: ReadonlyArray<string> = ["emit", "fail", "open"];

/** Where the script reads the member `name` of anything: `.name`, `?.name` or `["name"]`. */
function reads(source: string, name: string): string[] {
  const dotted = new RegExp(`\\??\\.\\s*${name}\\b(?![A-Za-z0-9_$])`, "g");
  const keyed = new RegExp(`\\[\\s*["'\`]${name}["'\`]\\s*\\]`, "g");
  return [...source.matchAll(dotted), ...source.matchAll(keyed)].map((m) => m[0]);
}

/**
 * The script's source with its comments and its string literals taken out,
 * so a name spoken in either is not a read: only the code remains, where a
 * bare word is a property name, a variable, or a destructured or computed
 * access of one.
 */
function stripped(source: string): string {
  let out = "";
  for (let at = 0; at < source.length;) {
    const ch = source[at] ?? "";
    if (ch === "/" && source[at + 1] === "*") {
      const end = source.indexOf("*/", at + 2);
      out += " ";
      at = end === -1 ? source.length : end + 2;
    } else if (ch === "/" && source[at + 1] === "/") {
      const end = source.indexOf("\n", at + 2);
      out += " ";
      at = end === -1 ? source.length : end;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      let scan = at + 1;
      while (scan < source.length && source[scan] !== ch) {
        if (source[scan] === "\\") scan += 1;
        scan += 1;
      }
      out += " ";
      at = scan + 1;
    } else {
      out += ch;
      at += 1;
    }
  }
  return out;
}

/** Every bare word `name` of `source`, destructuring and computed access included. */
function bareWords(source: string, name: string): string[] {
  return source.match(new RegExp(`\\b${name}\\b`, "g")) ?? [];
}

describe("the fake page keeps its own members apart from the DOM's", () => {
  test("every member only a fake has starts with fake", () => {
    const names = fakeOnly();
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      expect({ name, apart: /^fake[A-Z]/.test(name) }).toEqual({ name, apart: true });
  });

  test("the fake has the standard members the page reads a tree with", () => {
    const row = new FakeElement("li");
    const main = row.appendChild(new FakeElement("div"));
    main.setAttribute("class", "item-main");
    const line = main.appendChild(new FakeElement("p"));
    line.setAttribute("class", "seen-fail is-new");
    row.appendChild(new FakeText("text"));
    expect(row.children).toEqual([main]);
    expect(row.querySelectorAll(".seen-fail")).toEqual([line]);
    expect(row.querySelectorAll("p")).toEqual([line]);
    expect(row.querySelector(".item-main")).toBe(main);
    expect(row.querySelector(".absent")).toBeNull();
    expect(line.classList.contains("is-new")).toBe(true);
    expect(line.hasAttribute("class")).toBe(true);
    expect(line.parentNode).toBe(main);
    expect(() => row.querySelectorAll("li > p")).toThrow();
  });
});

describe("the page's script names no member that only the fake has", () => {
  test("no name that starts with fake", () => {
    expect(script().match(/\bfake[A-Z][A-Za-z0-9]*/g) ?? []).toEqual([]);
  });

  test("no member of a fake that the DOM does not have", () => {
    const source = script();
    for (const name of fakeOnly())
      expect({ name, reads: reads(source, name) }).toEqual({ name, reads: [] });
  });

  test("no name the fake once had, and none it gives another shape than a browser", () => {
    const source = stripped(script());
    for (const name of NEVER)
      expect({ name, reads: bareWords(source, name) }).toEqual({ name, reads: [] });
  });

  test("no call that only drove the fake event source", () => {
    const source = script();
    for (const name of NEVER_CALLED) {
      const calls = source.match(new RegExp(`\\??\\.\\s*${name}\\s*\\(`, "g")) ?? [];
      expect({ name, calls }).toEqual({ name, calls: [] });
    }
  });

  test("the check itself finds a read written in each of the ways, a name in a comment or a string in none", () => {
    expect(reads("node.childList", "childList")).toHaveLength(1);
    expect(reads("node?.childList.length", "childList")).toHaveLength(1);
    expect(reads('node["childList"]', "childList")).toHaveLength(1);
    expect(reads("node.childListing", "childList")).toEqual([]);
    expect(reads("const childList = 1", "childList")).toEqual([]);
    const code = stripped('const { childList } = node; /* childList */ let s = "childList";');
    expect(bareWords(code, "childList")).toHaveLength(1);
    expect(bareWords(code, "attributes")).toEqual([]);
  });
});
