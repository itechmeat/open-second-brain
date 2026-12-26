/**
 * A minimal in-process stand-in for the browser, enough to run the pulse
 * page shell's script (`src/core/pages/pulse/web/shell.html`) without a real
 * browser: a sealed fake `document` whose elements accept only the DOM
 * calls the script is allowed to make, and fakes of `fetch`,
 * `EventSource`, `Notification`, the clipboard and storage that record
 * what the script asked for. The script's timers run only when the test
 * runs them, and `fetch` answers with the board or with a failure, as the
 * test sets it, or holds the answer until the test gives it or the page
 * aborts the request; a save that succeeds writes its order to the board
 * the fake serves. As in a browser, an element taken out of the page loses
 * the keyboard focus, and a focus that moves fires `focusout`.
 *
 * Every fake object is sealed and the script runs in strict mode, so an
 * assignment the fakes do not define (`innerHTML`, `src`, `href`, `style`,
 * `onclick`, `className`, ...) throws instead of passing unseen.
 *
 * What the page may read is the standard DOM only: `children`,
 * `classList`, `querySelector` and `querySelectorAll` by a tag or a class,
 * `getAttribute`, `parentNode` and the like. Everything a fake keeps for
 * the tests alone carries a name that starts with `fake` (`fakeNodes`,
 * `fakeAttributes`, `fakeListeners`, `fakeParent`, ...), a name no page
 * written against a browser reaches by accident, and
 * `tests/core/pulse/web-script-dom.test.ts` fails when the page's script
 * names one of them.
 */
import { compileFunction } from "node:vm";

/** Element names the page may create. */
export const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  "a",
  "aside",
  "b",
  "blockquote",
  "br",
  "button",
  "code",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "em",
  "h2",
  "h3",
  "h4",
  "header",
  "li",
  "ol",
  "p",
  "pre",
  "section",
  "span",
  "strong",
  "summary",
  "table",
  "tbody",
  "td",
  "textarea",
  "th",
  "thead",
  "time",
  "tr",
  "ul",
]);

/**
 * Attributes the page may set: none of them loads or runs anything. `href`
 * and `id` carry only a group's position (`#g1`, `g1`) and `value` only the
 * number of a list item of the details; the tests hold them to that shape.
 * A link of the details carries in `href` the address its reader took, and
 * `target` and `rel` as `web-details.test.ts` pins them.
 */
export const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  "aria-busy",
  "aria-disabled",
  "aria-describedby",
  "aria-hidden",
  "aria-label",
  "aria-pressed",
  "class",
  "datetime",
  "dir",
  "href",
  "lang",
  "id",
  "readonly",
  "rel",
  "tabindex",
  "target",
  "title",
  "type",
  "value",
]);

export class FakeText {
  readonly nodeType = 3;
  fakeParent: FakeElement | null = null;
  constructor(public data: string) {
    Object.seal(this);
  }

  /** The parent element, as the DOM names it. */
  get parentNode(): FakeElement | null {
    return this.fakeParent;
  }
}

/**
 * Whether `el` answers `selector`: a tag name (`title`) or one class
 * (`.seen`), the two forms the page uses.
 */
function answers(el: FakeElement, selector: string): boolean {
  if (/^[a-z][a-z0-9]*$/.test(selector)) return el.tagName === selector;
  if (/^\.[A-Za-z][A-Za-z0-9_-]*$/.test(selector)) return el.classList.contains(selector.slice(1));
  throw new Error(`the fake reads a tag name or one class only: ${selector}`);
}

type Listener = (event: Record<string, unknown>) => void;

/** The document of the shell run last, whose `activeElement` a `focus()` call moves. */
let focusedIn: FakeDocument | null = null;

export class FakeElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly fakeNodes: Array<FakeElement | FakeText> = [];
  readonly fakeAttributes = new Map<string, string>();
  readonly fakeListeners = new Map<string, Listener[]>();
  readonly fakeScrolled: unknown[] = [];
  fakeParent: FakeElement | null = null;
  hidden = false;
  disabled = false;
  /** The open state of a `details` element. */
  open = false;
  value = "";
  /** The box a test gives the element, for the page's own hit tests. */
  fakeRect = { left: 0, top: 0, width: 0, height: 0 };
  scrollLeft = 0;
  scrollWidth = 0;
  clientWidth = 0;
  readonly fakeCaptured: unknown[] = [];
  readonly classList: {
    add(name: string): void;
    remove(name: string): void;
    contains(name: string): boolean;
  };

  constructor(tag: string) {
    this.tagName = tag.toLowerCase();
    const names = (): string[] =>
      (this.fakeAttributes.get("class") ?? "").split(/\s+/).filter(Boolean);
    const write = (list: string[]) => this.fakeAttributes.set("class", list.join(" "));
    this.classList = Object.freeze({
      add: (name: string) => write([...new Set([...names(), name])]),
      remove: (name: string) => write(names().filter((n) => n !== name)),
      contains: (name: string) => names().includes(name),
    });
    Object.seal(this);
  }

  get textContent(): string {
    return this.fakeNodes.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join("");
  }

  set textContent(value: unknown) {
    this.replaceChildren();
    const text = value === null || value === undefined ? "" : String(value);
    if (text !== "") this.appendChild(new FakeText(text));
  }

  set innerHTML(_value: unknown) {
    throw new Error("innerHTML is not allowed");
  }

  set outerHTML(_value: unknown) {
    throw new Error("outerHTML is not allowed");
  }

  insertAdjacentHTML(): never {
    throw new Error("insertAdjacentHTML is not allowed");
  }

  appendChild<T extends FakeElement | FakeText>(child: T): T {
    if (!(child instanceof FakeElement) && !(child instanceof FakeText)) {
      throw new Error("only fake nodes can be appended");
    }
    if (child.fakeParent !== null) {
      const siblings = child.fakeParent.fakeNodes;
      siblings.splice(siblings.indexOf(child), 1);
      if (child instanceof FakeElement) child.fakeBlurWithin();
    }
    child.fakeParent = this;
    this.fakeNodes.push(child);
    return child;
  }

  replaceChildren(...children: Array<FakeElement | FakeText>): void {
    for (const c of this.fakeNodes.splice(0)) {
      c.fakeParent = null;
      if (c instanceof FakeElement) c.fakeBlurWithin();
    }
    for (const c of children) this.appendChild(c);
  }

  remove(): void {
    if (this.fakeParent === null) return;
    const siblings = this.fakeParent.fakeNodes;
    siblings.splice(siblings.indexOf(this), 1);
    this.fakeParent = null;
    this.fakeBlurWithin();
  }

  /*
   * As in a browser: a focused element taken out of the document loses the
   * focus, also when it is put back at once, and `focusout` fires on it with
   * no related target.
   */
  private fakeBlurWithin(): void {
    const doc = focusedIn;
    const active = doc?.activeElement;
    if (!doc || !active) return;
    for (let node: FakeElement | null = active; node !== null; node = node.fakeParent) {
      if (node === this) {
        doc.activeElement = null;
        bubble(active, "focusout", { target: active, relatedTarget: null });
        return;
      }
    }
  }

  /** The parent element, as the DOM names it. */
  get parentNode(): FakeElement | null {
    return this.fakeParent;
  }

  /** Whether the element is in the document: under its body. */
  get isConnected(): boolean {
    let top: FakeElement | null = this.fakeParent;
    if (top === null) return this.tagName === "body";
    while (top.fakeParent !== null) top = top.fakeParent;
    return top.tagName === "body";
  }

  setAttribute(name: string, value: unknown): void {
    this.fakeAttributes.set(String(name).toLowerCase(), String(value));
  }

  getAttribute(name: string): string | null {
    return this.fakeAttributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.fakeAttributes.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.fakeAttributes.has(name);
  }

  /** The element children, in order, as the DOM names them. */
  get children(): FakeElement[] {
    return this.fakeNodes.filter((c): c is FakeElement => c instanceof FakeElement);
  }

  /** Every element below this one that answers `selector` (a tag name or one class), in document order. */
  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    for (const c of this.children) {
      if (answers(c, selector)) out.push(c);
      out.push(...c.querySelectorAll(selector));
    }
    return out;
  }

  /** The first element below this one that answers `selector`. */
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.fakeListeners.get(type) ?? [];
    list.push(listener);
    this.fakeListeners.set(type, list);
  }

  scrollIntoView(options?: unknown): void {
    this.fakeScrolled.push(options);
  }

  /** As in a browser: the element that had the focus gets `focusout` naming this one; a detached element takes no focus, and only an element a browser can focus takes it at all. */
  focus(_options?: unknown): void {
    const doc = focusedIn;
    if (doc === null || !this.isConnected) return;
    const field =
      this.tagName === "button" ||
      this.tagName === "summary" ||
      this.tagName === "textarea" ||
      this.tagName === "input" ||
      (this.tagName === "a" && this.fakeAttributes.has("href"));
    if (!field && !this.fakeAttributes.has("tabindex")) return;
    const before = doc.activeElement;
    if (before === this) return;
    if (before !== null) {
      doc.activeElement = null;
      bubble(before, "focusout", { target: before, relatedTarget: this });
      // A listener that moved the focus elsewhere wins, as in a browser.
      if (doc.activeElement !== null) return;
    }
    doc.activeElement = this;
  }

  select(): void {}

  getBoundingClientRect(): {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } {
    const r = this.fakeRect;
    return { ...r, right: r.left + r.width, bottom: r.top + r.height };
  }

  setPointerCapture(id: unknown): void {
    this.fakeCaptured.push(id);
  }

  releasePointerCapture(): void {}

  scrollBy(options: { left?: number }): void {
    this.scrollLeft += Number(options?.left ?? 0);
  }

  /** A copy of the element with its attributes (and its children when `deep`), as the markup's templates are cloned. */
  cloneNode(deep?: boolean): FakeElement {
    const copy = new FakeElement(this.tagName);
    for (const [name, value] of this.fakeAttributes) copy.fakeAttributes.set(name, value);
    if (deep === true) {
      for (const c of this.fakeNodes) {
        copy.appendChild(c instanceof FakeText ? new FakeText(c.data) : c.cloneNode(true));
      }
    }
    return copy;
  }
}

/** Fire `type` on `el` and then on each of its ancestors, as a bubbling event does. */
export function bubble(el: FakeElement, type: string, event: Record<string, unknown>): void {
  for (let node: FakeElement | null = el; node !== null; node = node.fakeParent) {
    for (const l of node.fakeListeners.get(type) ?? []) l(event);
  }
}

/** Every element below `root`, depth first, `root` included. */
export function elementsOf(root: FakeElement): FakeElement[] {
  const out: FakeElement[] = [root];
  for (const c of root.fakeNodes) if (c instanceof FakeElement) out.push(...elementsOf(c));
  return out;
}

/** Every text node below `root`, with the element that holds it. */
export function textsOf(root: FakeElement): Array<{ text: string; parent: FakeElement }> {
  const out: Array<{ text: string; parent: FakeElement }> = [];
  for (const c of root.fakeNodes) {
    if (c instanceof FakeText) out.push({ text: c.data, parent: root });
    else out.push(...textsOf(c));
  }
  return out;
}

/** The nearest `dir` attribute of an element or its ancestors. */
/**
 * The language an element's text is marked with: its own `lang`, else the
 * nearest ancestor's (`null` when none names one, as the shell's root
 * `lang="en"` is not a fake element).
 */
export function langOf(el: FakeElement | null): string | null {
  for (let e = el; e !== null; e = e.fakeParent) {
    const lang = e.fakeAttributes.get("lang");
    if (lang !== undefined) return lang;
  }
  return null;
}

export function dirOf(el: FakeElement | null): string | null {
  for (let e = el; e !== null; e = e.fakeParent) {
    const dir = e.fakeAttributes.get("dir");
    if (dir !== undefined) return dir;
  }
  return null;
}

/**
 * Fire the listeners of `type` that the target itself holds, in the order
 * they were added. It does not model what a browser does around a real
 * event: a `button` is not activated the native way by Enter and Space (a
 * keydown listener of the page stands in for that here), and the event
 * does not bubble - the listeners of the target's ancestors do not run
 * (the `bubble` helper of this fixture is the one that walks the
 * ancestors).
 */
export function fire(
  target: { fakeListeners: Map<string, Listener[]> },
  type: string,
  event: Record<string, unknown> = {},
): void {
  for (const l of target.fakeListeners.get(type) ?? []) l(event);
}

export class FakeDocument {
  readonly fakeCreated: FakeElement[] = [];
  readonly fakeRequestedIds = new Set<string>();
  readonly fakeListeners = new Map<string, Listener[]>();
  readonly fakeById = new Map<string, FakeElement>();
  readonly body = new FakeElement("body");
  visibilityState = "visible";
  fakeCopyCommands = 0;
  /** The element `focus()` was last called on, null once it leaves the document. */
  activeElement: FakeElement | null = null;

  /**
   * The elements of the shell's own markup that carry an id, with their
   * tags; an icon's template also with the `title` element that names it.
   */
  constructor(shellHtml: string) {
    for (const m of shellHtml.matchAll(/<([a-z0-9]+)\b[^>]*\sid="([^"]+)"[^>]*>/g)) {
      const el = new FakeElement(m[1] ?? "div");
      for (const a of m[0].matchAll(/\s([a-z-]+)="([^"]*)"/g)) el.fakeAttributes.set(a[1]!, a[2]!);
      if (/\shidden[\s>]/.test(m[0])) el.hidden = true;
      const named = /^\s*<title>([^<]*)<\/title>/.exec(shellHtml.slice(m.index + m[0].length));
      if (el.tagName === "svg" && named !== null) {
        el.appendChild(new FakeElement("title")).textContent = named[1] ?? "";
      }
      this.body.appendChild(el);
      this.fakeById.set(m[2] ?? "", el);
    }
    Object.seal(this);
  }

  createElement(tag: string): FakeElement {
    const el = new FakeElement(tag);
    this.fakeCreated.push(el);
    return el;
  }

  createTextNode(text: unknown): FakeText {
    return new FakeText(String(text));
  }

  getElementById(id: string): FakeElement | null {
    this.fakeRequestedIds.add(id);
    return this.fakeById.get(id) ?? null;
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.fakeListeners.get(type) ?? [];
    list.push(listener);
    this.fakeListeners.set(type, list);
  }

  execCommand(): boolean {
    this.fakeCopyCommands += 1;
    return false;
  }

  write(): never {
    throw new Error("document.write is not allowed");
  }
}

/** A recorded `EventSource`. */
export class FakeEventSource {
  readonly url: string;
  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  fakeClosed = false;

  constructor(url: string) {
    this.url = url;
  }

  close(): void {
    this.fakeClosed = true;
    this.readyState = 2;
  }

  fakeOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  fakeEmit(revision: number): void {
    this.onmessage?.({ data: JSON.stringify({ revision }) });
  }

  fakeFail(closed = false): void {
    this.readyState = closed ? 2 : 0;
    this.onerror?.({});
  }
}

/** A recorded `Notification`. */
export interface FakeNotificationRealm {
  /** The permission of the realm, as `Notification.permission` reads it. */
  permission: string;
  /** What a request of the permission resolves to. */
  granted: string;
  /** How many times the page asked for the permission. */
  asked: number;
}

/** A fake `Notification` shown by the page: everything but its name of a browser's member is `fake` prefixed. */
export class FakeNotification {
  readonly fakeTitle: string;
  readonly fakeOptions: { body?: string; tag?: string };
  onclick: (() => void) | null = null;
  fakeClosed = false;

  constructor(title: string, options: { body?: string; tag?: string }) {
    this.fakeTitle = title;
    this.fakeOptions = { ...options };
    Object.seal(this);
  }

  close(): void {
    this.fakeClosed = true;
  }
}

/** A realm of its own, so two shells in one test do not share a permission. */
export function fakeNotificationRealm(): FakeNotificationRealm {
  return { permission: "default", granted: "granted", asked: 0 };
}

/** The `Notification` of a realm: its statics read and write the realm, its instances go to `shown`. */
export function fakeNotificationClass(
  realm: FakeNotificationRealm,
  shown: FakeNotification[],
): typeof FakeNotification {
  return class extends FakeNotification {
    static get permission(): string {
      return realm.permission;
    }

    static requestPermission(callback?: (r: string) => void): Promise<string> {
      realm.asked += 1;
      realm.permission = realm.granted;
      callback?.(realm.permission);
      return Promise.resolve(realm.permission);
    }

    constructor(title: string, options: { body?: string; tag?: string }) {
      super(title, options);
      shown.push(this);
    }
  };
}

/** What a fake `window` writes into the shell's record. */
export interface FakeWindowLog {
  readonly listeners: Map<string, Listener[]>;
  readonly frames: Array<() => void>;
  readonly storage: Map<string, string>;
  storageThrows: boolean;
}

/** A fake `window`: everything but the members a browser's window has is `fake` prefixed. */
export class FakeWindow {
  readonly isSecureContext: boolean;
  fakeFocused = 0;
  readonly fakeListeners = new Map<string, Listener[]>();

  constructor(
    readonly fakeLog: FakeWindowLog,
    secure = true,
  ) {
    this.isSecureContext = secure;
    Object.seal(this);
  }

  get localStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
    if (this.fakeLog.storageThrows) throw new Error("storage is blocked");
    const storage = this.fakeLog.storage;
    return Object.freeze({
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, String(v)),
    });
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.fakeListeners.get(type) ?? [];
    list.push(listener);
    this.fakeListeners.set(type, list);
  }

  focus(): void {
    this.fakeFocused += 1;
  }

  requestAnimationFrame(fn: () => void): void {
    this.fakeLog.frames.push(fn);
  }
}

/** A fake `navigator`. */
export class FakeNavigator {
  readonly clipboard;

  constructor(written: string[]) {
    this.clipboard = Object.freeze({
      writeText: (text: string) => {
        written.push(text);
        return Promise.resolve();
      },
    });
    Object.seal(this);
  }
}

/** A fake `location`. */
export class FakeLocation {
  constructor(readonly pathname: string) {
    Object.seal(this);
  }
}

/** A fake `Response`, as the fetch fake answers: the board carries a body, a POST answer does not. */
export class FakeResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly fakeBody: unknown;

  constructor(
    ok: boolean,
    status: number,
    headers: { get(name: string): string | null },
    body?: unknown,
  ) {
    this.ok = ok;
    this.status = status;
    this.headers = headers;
    this.fakeBody = body;
    Object.seal(this);
  }

  json(): Promise<unknown> {
    return Promise.resolve(this.fakeBody);
  }
}

export interface Browser {
  readonly document: FakeDocument;
  readonly window: FakeWindow;
  readonly requests: string[];
  readonly sources: FakeEventSource[];
  readonly clipboard: string[];
  readonly notifications: FakeNotification[];
  readonly storage: Map<string, string>;
  permissionAsked: number;
  /** The board `fetch` answers with. */
  board: unknown;
  /** How `fetch` answers: with the board, or with a failure status. */
  fetchAnswer: "board" | "fail";
  /** Every POST the page sent, with its address, headers and body. */
  readonly posts: Array<{ url: string; headers: Record<string, string>; body: string }>;
  /** The status a POST is answered with. */
  postStatus: number;
  /** While true, a POST fails as a network request does, with no answer at all. */
  postReject: boolean;
  /** The response headers of a POST, for a refusal that carries one (`Retry-After`). */
  postHeaders: Record<string, string>;
  /** While true, a POST waits until the test answers it with `answerPost`. */
  holdPosts: boolean;
  /**
   * Answer the oldest POST still waiting with `status`. A `2xx` answer
   * writes the posted order to the board the service serves, as the
   * service does, unless `keepBoard`: the board the test set meanwhile
   * was written after that post (another tab saved later).
   */
  answerPost(
    status: number,
    options?: { readonly keepBoard?: boolean; readonly headers?: Record<string, string> },
  ): void;
  /** While true, a fetch of the board waits until the test answers it with `answerBoard`, or the page aborts it. */
  holdBoards: boolean;
  /** Answer the oldest fetch of the board still waiting, with the board. */
  answerBoard(): void;
  /** The waits of the timers the script set and has not cleared, in the order set. */
  timers(): number[];
  /** Run every timer pending now, in the order set; with `only`, the ones set with that wait and no other. */
  runTimers(only?: number): void;
  /** How many frames the page asked for with `requestAnimationFrame` and has not been given. */
  frames(): number;
  /** Give the page every frame it asked for, in the order asked. */
  runFrames(): void;
  /** The script's own functions. */
  readonly api: {
    readonly notificationsFor: (previous: unknown, next: unknown) => unknown[];
  };
  /** Let every pending promise settle. */
  flush(): Promise<void>;
}

export interface BrowserOptions {
  readonly board: unknown;
  readonly secure?: boolean;
  /** `undefined` takes the Notification API away. */
  readonly permission?: "default" | "granted" | "denied" | undefined;
  /** What a permission request resolves to. */
  readonly grant?: "granted" | "denied";
  readonly storageThrows?: boolean;
  readonly pathname?: string;
}

/** As a browser's fetch: a request whose signal is aborted fails with an AbortError. */
function abortable<T>(signal: AbortSignal | undefined, answer: Promise<T>): Promise<T> {
  if (signal === undefined) return answer;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    answer.then(resolve, reject);
  });
}

/** The text of the shell's one script element. */
export function scriptOf(shellHtml: string): string {
  const m = /<script>([\s\S]*?)<\/script>/i.exec(shellHtml);
  if (m?.[1] === undefined) throw new Error("the shell has no script");
  return m[1];
}

/** Run the shell's script against the fakes. */
export function runShell(shellHtml: string, options: BrowserOptions): Browser {
  const document = new FakeDocument(shellHtml);
  focusedIn = document;
  const sources: FakeEventSource[] = [];
  const requests: string[] = [];
  const clipboard: string[] = [];
  const notifications: FakeNotification[] = [];
  const storage = new Map<string, string>();
  const hasNotifications = !("permission" in options) || options.permission !== undefined;
  const realm = fakeNotificationRealm();
  realm.permission = options.permission ?? "default";
  realm.granted = options.grant ?? "granted";
  // Timers run only when the test says so: the script's own clock.
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const frames: Array<() => void> = [];
  const held: Array<
    (status: number, keepBoard: boolean, headers?: Record<string, string>) => void
  > = [];
  const heldBoards: Array<() => void> = [];
  const windowLog: FakeWindowLog = {
    listeners: new Map<string, Listener[]>(),
    frames,
    storage,
    storageThrows: options.storageThrows === true,
  };
  let nextTimer = 0;

  const browser = {
    document,
    window: new FakeWindow(windowLog, options.secure ?? true),
    requests,
    sources,
    clipboard,
    notifications,
    storage,
    get permissionAsked(): number {
      return realm.asked;
    },
    board: options.board,
    fetchAnswer: "board" as "board" | "fail",
    posts: [] as Array<{ url: string; headers: Record<string, string>; body: string }>,
    postStatus: 204,
    postReject: false,
    postHeaders: {} as Record<string, string>,
    holdPosts: false,
    answerPost: (
      status: number,
      how?: { readonly keepBoard?: boolean; readonly headers?: Record<string, string> },
    ): void => {
      const next = held.shift();
      if (next === undefined) throw new Error("no POST waits for an answer");
      next(status, how?.keepBoard === true, how?.headers);
    },
    holdBoards: false,
    answerBoard: (): void => {
      const next = heldBoards.shift();
      if (next === undefined) throw new Error("no fetch of the board waits for an answer");
      next();
    },
    timers: () => [...pending.values()].map((t) => t.ms),
    runTimers: (only?: number) => {
      const due = [...pending.entries()].filter(
        ([, timer]) => only === undefined || timer.ms === only,
      );
      for (const [id, timer] of due) {
        if (!pending.delete(id)) continue;
        timer.fn();
      }
    },
    frames: () => frames.length,
    runFrames: () => {
      for (const frame of frames.splice(0)) frame();
    },
    api: { notificationsFor: (_p: unknown, _n: unknown): unknown[] => [] },
    flush: async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      await Bun.sleep(1);
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    },
  };

  const win = browser.window;
  const navigator = new FakeNavigator(clipboard);
  const location = new FakeLocation(options.pathname ?? "/");
  /* The service's write of the order: the posted ids first, in their order, then every other group as it was. */
  const writeOrder = (body: string): void => {
    const board = browser.board as { groups?: Array<{ id?: unknown }> } | null;
    if (board === null || typeof board !== "object" || !Array.isArray(board.groups)) return;
    const parsed = JSON.parse(body) as { order?: unknown };
    if (!Array.isArray(parsed.order)) return;
    const groups = board.groups;
    const named = (parsed.order as string[])
      .map((id) => groups.find((g) => g.id === id))
      .filter((g): g is { id?: unknown } => g !== undefined);
    browser.board = { ...board, groups: [...named, ...groups.filter((g) => !named.includes(g))] };
  };
  /** The headers of a POST answer: the ones the test set, read as a browser reads them. */
  const postResponseHeaders = (): { get: (name: string) => string | null } => {
    const map = new Map(Object.entries(browser.postHeaders).map(([k, v]) => [k.toLowerCase(), v]));
    return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
  };
  const fetchFake = (
    url: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
    },
  ) => {
    if (init?.method === "POST") {
      const body = String(init.body);
      browser.posts.push({ url: String(url), headers: { ...init.headers }, body });
      if (browser.postReject) return Promise.reject(new TypeError("The request failed."));
      const answer = (status: number) =>
        new FakeResponse(status >= 200 && status < 300, status, postResponseHeaders());
      if (browser.holdPosts) {
        return abortable(
          init.signal,
          new Promise((resolve) =>
            held.push((s, keepBoard, extra) => {
              if (s >= 200 && s < 300 && !keepBoard) writeOrder(body);
              browser.postHeaders = { ...(extra ?? {}) };
              resolve(answer(s));
            }),
          ),
        );
      }
      if (browser.postStatus >= 200 && browser.postStatus < 300) writeOrder(body);
      return Promise.resolve(answer(browser.postStatus));
    }
    requests.push(String(url));
    if (browser.fetchAnswer === "fail") {
      return Promise.resolve(
        new FakeResponse(false, 503, { get: () => null }, { error: "the board is not available" }),
      );
    }
    const served = () => {
      const board = JSON.parse(JSON.stringify(browser.board)) as unknown;
      return new FakeResponse(true, 200, { get: () => null }, board);
    };
    if (browser.holdBoards) {
      return abortable(
        init?.signal,
        new Promise((resolve) => heldBoards.push(() => resolve(served()))),
      );
    }
    return Promise.resolve(served());
  };
  class EventSourceFake extends FakeEventSource {
    constructor(url: string) {
      super(url);
      sources.push(this);
      Object.seal(this);
    }
  }
  const NotificationFake = fakeNotificationClass(realm, notifications);
  const timers = {
    set: (fn: () => void, ms: number) => {
      nextTimer += 1;
      pending.set(nextTimer, { fn, ms: Number(ms) });
      return nextTimer;
    },
    clear: (id: number) => void pending.delete(id),
  };

  const names = [
    "window",
    "document",
    "navigator",
    "location",
    "fetch",
    "EventSource",
    "Notification",
    "setTimeout",
    "clearTimeout",
  ];
  // The page's own script, compiled as the body of a function of this
  // realm whose parameters stand in for the browser's globals.
  const run = compileFunction(
    `${scriptOf(shellHtml)}\n;return { notificationsFor: notificationsFor };`,
    names,
  ) as (...args: unknown[]) => Browser["api"];
  const api = run(
    win,
    document,
    navigator,
    location,
    fetchFake,
    EventSourceFake,
    hasNotifications ? NotificationFake : undefined,
    timers.set,
    timers.clear,
  );
  return Object.assign(browser, { api });
}
