import { describe, expect, test } from "bun:test";

import {
  REDACTION_PLACEHOLDER as HIDDEN,
  redactRawOutput,
  redactStructured,
} from "../../src/core/redactor.ts";

/**
 * A login cookie names no credential word, so no labelled rule reads it. It
 * is read by its place instead: a cookie header, an entry of an HTTP
 * archive, the cookie flag of curl.
 */

const URL_END = "https://x.test/a?b=c";

describe("a login cookie is hidden", () => {
  const ROWS: ReadonlyArray<readonly [name: string, text: string, expected: string]> = [
    ["-b, quoted", `curl -b 'sid=v1; t=v2' ${URL_END}`, `curl -b '${HIDDEN}' ${URL_END}`],
    ["-b, bare", `curl -b sid=v1 ${URL_END}`, `curl -b ${HIDDEN} ${URL_END}`],
    ["-b, bare with two pairs", `curl -b sid=v1; t=v2 ${URL_END}`, `curl -b ${HIDDEN} ${URL_END}`],
    [
      "-b behind other switches",
      `curl -sLb "sid=v1" ${URL_END}`,
      `curl -sLb "${HIDDEN}" ${URL_END}`,
    ],
    ["-b, glued", `curl -bsid=v1 ${URL_END}`, `curl -b${HIDDEN} ${URL_END}`],
    [
      "-b on a continued line",
      `curl -s \\\n  -b 'sid=v1' \\\n  ${URL_END}`,
      `curl -s \\\n  -b '${HIDDEN}' \\\n  ${URL_END}`,
    ],
    ["--cookie", `curl --cookie "sid=v1" ${URL_END}`, `curl --cookie "${HIDDEN}" ${URL_END}`],
    ["--cookie=", `curl --cookie=sid=v1 ${URL_END}`, `curl --cookie=${HIDDEN} ${URL_END}`],
    ["-H", `curl -H 'Cookie: sid=v1; t=v2' ${URL_END}`, `curl -H 'Cookie: ${HIDDEN}' ${URL_END}`],
    [
      "--header",
      `wget --header="Cookie: sid=v1" ${URL_END}`,
      `wget --header="Cookie: ${HIDDEN}" ${URL_END}`,
    ],
    [
      "a header put together by the shell",
      `curl -H 'Cookie: sid='"$SID"'; t=v2' ${URL_END}`,
      `curl -H 'Cookie: ${HIDDEN}' ${URL_END}`,
    ],
    [
      "a header with quotes in its value",
      `curl -H "Cookie: sid=\\"v 1\\"; t=v2" ${URL_END}`,
      `curl -H "Cookie: ${HIDDEN}" ${URL_END}`,
    ],
    [
      "a cookie whose name a labelled rule reads",
      `curl -H 'Cookie: password=v1; sid=v2' ${URL_END}`,
      `curl -H 'Cookie: ${HIDDEN}' ${URL_END}`,
    ],
    ["a header line", "Cookie: sid=v1; t=v2\nHost: x.test", `Cookie: "${HIDDEN}"\nHost: x.test`],
    [
      "a header line with an object as a value",
      'Cookie: g={"a":[0,"}"],"b":{}}; sid=v1\nHost: x.test',
      `Cookie: "${HIDDEN}"\nHost: x.test`,
    ],
    [
      "a header line in a JSON string with an object as a value",
      '{"raw":"GET /\\r\\nCookie: g={\\"a\\":0}; sid=v1\\r\\nAccept: a","k":2}',
      `{"raw":"GET /\\r\\nCookie: ${HIDDEN}\\r\\nAccept: a","k":2}`,
    ],
    [
      "a header line with an object behind a brace that never closes",
      'Cookie: a={x; g={"b":0}; sid=v1',
      `Cookie: "${HIDDEN}"`,
    ],
    [
      "a header in a JSON string with a brace that never closes",
      '{"raw":"GET / Cookie: sid={v1","k":"}","n":1}',
      `{"raw":"GET / Cookie: ${HIDDEN}","k":"}","n":1}`,
    ],
    ["a header of a trace", "< set-cookie: sid=v1; Path=/", `< set-cookie: "${HIDDEN}"`],
    [
      "a JSON member",
      '{"Cookie":"sid=v1; t=v2","Accept":"*/*"}',
      `{"Cookie":"${HIDDEN}","Accept":"*/*"}`,
    ],
    [
      "a JSON array",
      '{"set-cookie":["sid=v1; Path=/","t=v2"],"n":1}',
      `{"set-cookie":["${HIDDEN}","${HIDDEN}"],"n":1}`,
    ],
    [
      "an archive header",
      '{\n  "name": "Cookie",\n  "value": "sid=v1"\n},\n{ "name": "Accept", "value": "a" }',
      `{\n  "name": "Cookie",\n  "value": "${HIDDEN}"\n},\n{ "name": "Accept", "value": "a" }`,
    ],
    [
      "an archive header, its value first",
      '{"value":"sid=v1","name":"Set-Cookie"},{"value":"a=b","name":"Accept"}',
      `{"value":"${HIDDEN}","name":"Set-Cookie"},{"value":"a=b","name":"Accept"}`,
    ],
    [
      "an archive cookie list",
      '{"cookies":[{"name":"sid","value":"v1","path":"/"},{"name":"n","value":""}],"value":"kept"}',
      `{"cookies":[{"name":"sid","value":"${HIDDEN}","path":"/"},{"name":"n","value":""}],"value":"kept"}`,
    ],
    [
      "JSON inside a JSON string",
      '{"log":"{\\"Cookie\\":\\"sid=v1\\",\\"n\\":1}","k":2}',
      `{"log":"{\\"Cookie\\":\\"${HIDDEN}\\",\\"n\\":1}","k":2}`,
    ],
    [
      "a request inside a JSON string",
      '{"raw":"GET / HTTP/1.1\\r\\nCookie: sid=v1\\r\\nAccept: a\\r\\n","k":2}',
      `{"raw":"GET / HTTP/1.1\\r\\nCookie: ${HIDDEN}\\r\\nAccept: a\\r\\n","k":2}`,
    ],
    [
      "a serialized argument list",
      `["curl","-b","sid=v1","${URL_END}"]`,
      `["curl","-b","${HIDDEN}","${URL_END}"]`,
    ],
    [
      "-b after a host, the value of an option before it",
      `curl -X post localhost -b sid=v1`,
      `curl -X post localhost -b ${HIDDEN}`,
    ],
    [
      "-b of a curl behind another command",
      `cd here && curl localhost -b sid=v1`,
      `cd here && curl localhost -b ${HIDDEN}`,
    ],
    [
      "-b after a header with separators in it",
      `curl -A 'x (X11; Linux y)' -b sid=v1`,
      `curl -A 'x (X11; Linux y)' -b ${HIDDEN}`,
    ],
    ["-b of curl.exe", `& curl.exe -b "sid=v1" ${URL_END}`, `& curl.exe -b "${HIDDEN}" ${URL_END}`],
    ...["cd x && curl.exe", "cd x; curl.exe", "echo | curl-8.1", "a && curl_chrome116"].map(
      (start) =>
        [
          `-b after "${start}"`,
          `${start} -b sid=v1 ${URL_END}`,
          `${start} -b ${HIDDEN} ${URL_END}`,
        ] as const,
    ),
    [
      "-b in a sentence about curl",
      "run curl with the flag -b sid=v1",
      `run curl with the flag -b ${HIDDEN}`,
    ],
    [
      "-b of a curl in a container",
      `docker run --rm curlimages/curl -b sid=v1 ${URL_END}`,
      `docker run --rm curlimages/curl -b ${HIDDEN} ${URL_END}`,
    ],
    [
      "-b after an option that quotes another program",
      `curl -A "git clone" -b sid=v1 ${URL_END}`,
      `curl -A "git clone" -b ${HIDDEN} ${URL_END}`,
    ],
    [
      "-b after an option or a host with the name of another program",
      "curl -o tar -b sid=v1 -s tar -b sid=v2",
      `curl -o tar -b ${HIDDEN} -s tar -b ${HIDDEN}`,
    ],
    [
      "a header line in a sentence, its value a long run of letters",
      `Cookie: lang=${"qhzkwvbn"}mtrplxsd from client`,
      `Cookie: "${HIDDEN}"`,
    ],
    [
      "a header line in a sentence, its name one of a login",
      "Cookie: session=qhzkwvb from client",
      `Cookie: "${HIDDEN}"`,
    ],
    [
      "a cookie of plain words with a further pair",
      "got Cookie: theme=dark; sid=v1 from it",
      `got Cookie: "${HIDDEN}"`,
    ],
    [
      "a cookie entry of mixed text",
      '{"cookies":[{"name":"a","value":"Basic dXNlcjpv1"}]}',
      `{"cookies":[{"name":"a","value":"${HIDDEN}"}]}`,
    ],
    ["source code", 'document.cookie = "sid=v1";', `document.cookie = "${HIDDEN}";`],
  ];
  for (const [name, text, expected] of ROWS) {
    test(name, () => {
      expect(redactRawOutput(text)).toBe(expected);
      // A second run finds nothing left to hide, and token redaction hides no less.
      expect(redactRawOutput(expected)).toBe(expected);
      expect(redactRawOutput(text, { redactTokens: true })).not.toMatch(/v ?1|v2/);
    });
  }

  test("JSON stays JSON", () => {
    const har = JSON.stringify(
      {
        headers: [{ name: "Cookie", value: 'sid="v 1"; t=v2' }],
        cookies: [{ name: "sid", value: 'v"1' }],
        body: "kept",
      },
      null,
      2,
    );
    expect(JSON.parse(redactRawOutput(har))).toEqual({
      headers: [{ name: "Cookie", value: HIDDEN }],
      cookies: [{ name: "sid", value: HIDDEN }],
      body: "kept",
    });
  });
});

describe("what is no cookie stays", () => {
  const ROWS: ReadonlyArray<string> = [
    `curl -b cookies.txt -c jar.txt '${URL_END}'`,
    `curl --cookie-jar jar.txt --cookie jar.txt "${URL_END}"`,
    "wget --load-cookies jar=1.txt",
    "docker build -b key=value .",
    "curl x\ngit checkout -b topic=1",
    "curl -O x.tar && tar -b size=20",
    "use curl or docker run -b a=b",
    "we dropped curl for tar -b size=20",
    "curl x && docker build -t y -b a=b",
    "after curl, docker run -it -b a=b",
    "Our cookie: theme=dark setting is stored",
    "Our Cookie: theme=Dark setting is stored",
    "My cookie: count=3 is stored",
    '{"note":"Our cookie: theme=dark setting is stored","n":1}',
    'cookies: [{name: "oat", value: "12 g"}, {name: "rye", value: "two cups"}]',
    "A cookie recipe: 2 cups of flour; bake = 12 min",
    "cookies: 24, sugar=200g",
    "Cookie: the browser sends name=value pairs",
    "Cookie: <name>=<value>",
    ".cookie:hover[lang=en] { color: red }",
    '<div class="cookie" data-x="1">',
    "const cookie = a==b; const cookies = [parse(x)];",
    '{"cookie":"chocolate chip","cookies":[{"type":"oat"}]}',
  ];
  for (const text of ROWS) {
    test(text, () => expect(redactRawOutput(text)).toBe(text));
  }
});

describe("redactStructured hides a cookie by its place", () => {
  test("a cookie glued to the flag", () => {
    const hidden = (args: string[]) => redactStructured(args).value;
    expect(hidden(["/usr/bin/curl", "-sbsid=v1", "x"])).toEqual(["/usr/bin/curl", HIDDEN, "x"]);
    expect(hidden(["ld", "-bsid=v1"])).toEqual(["ld", "-bsid=v1"]);
  });

  test("argument lists, headers, archives", () => {
    const input = {
      args: ["curl", "-b", "sid=v1", "-b", "jar.txt", "--cookie", "t=v2"],
      headers: { Cookie: "sid=v1", "set-cookie": ["sid=v1; Path=/"], accept: "a=b" },
      har: [
        { name: "Cookie", value: "sid=v1" },
        { name: "Accept", value: "a=b" },
      ],
      cookies: [{ name: "sid", value: "v1", path: "/" }],
      recipe: { cookie: "oat", cookies: ["chip=1", { name: "oat", value: "12 g" }] },
    };
    const result = redactStructured(input);
    expect(result.value).toEqual({
      args: ["curl", "-b", HIDDEN, "-b", "jar.txt", "--cookie", HIDDEN],
      headers: { Cookie: HIDDEN, "set-cookie": [HIDDEN], accept: "a=b" },
      har: [
        { name: "Cookie", value: HIDDEN },
        { name: "Accept", value: "a=b" },
      ],
      cookies: [{ name: "sid", value: HIDDEN, path: "/" }],
      recipe: { cookie: "oat", cookies: ["chip=1", { name: "oat", value: "12 g" }] },
    });
    expect(result.redacted).toBe(true);
    expect(redactStructured(result.value).redacted).toBe(false);
  });
});

/** Built from parts, so no scanner takes a test value for a real one. */
const body = (length: number) => "aB3dE5fG7h".repeat(Math.ceil(length / 10)).slice(0, length);
/** Lower case letters alone, which no rule for a run without a known prefix takes for a token. */
const letters = (length: number) => "abcdefghij".repeat(Math.ceil(length / 10)).slice(0, length);
const GITLAB = "pat oas dt rt rtr cbt jsrt ptt ft imt agent wt soat ffct hcat".split(" ");
const DOPPLER = "ct pt st sa said scim audit".split(" ");
const VENDOR: ReadonlyArray<readonly [string, string]> = [
  ...GITLAB.map((kind) => [`GitLab ${kind}`, `gl${kind}-${letters(20)}`] as const),
  ["GitLab pat, short as before", `gl${"pat"}-${body(6)}`],
  ["GitLab, routable", `gl${"pat"}-${body(27)}.01.${"0k1c2d3e4"}`],
  ...DOPPLER.map((kind) => [`Doppler ${kind}`, `dp.${kind}.${body(43)}`] as const),
  ["Doppler, with a configuration", `dp.st.${"dev_eu"}.${body(40)}`],
  ["Supabase secret key", `sb_${"secret"}_${letters(31)}`],
  ["Supabase access token", `sb${"p"}_${letters(40)}`],
  ...["cfk", "cfut", "cfat"].map(
    (kind) => [`Cloudflare ${kind}`, `${kind}_${letters(48)}`] as const,
  ),
  ["Cloudflare OAuth", `cfoat_${letters(43)}`],
  ["Telegram bot", `${"110201543"}:${body(35)}`],
];

describe("the token shapes of more vendors", () => {
  for (const [name, token] of VENDOR) {
    test(name, () => {
      const out = redactRawOutput(`run ${token} now`, { redactTokens: true });
      expect(out).toBe(`run ${HIDDEN} now`);
    });
  }

  test("a Telegram token in the address of a call goes whole", () => {
    const url = `https://api.telegram.org/bot${"110201543"}:${body(35)}/getMe`;
    expect(redactRawOutput(url, { redactTokens: true })).toBe(
      `https://api.telegram.org/bot${HIDDEN}/getMe`,
    );
  });

  for (const text of [
    "sb_publishable_key",
    "glad-handed glft- dp.st.dev",
    "12345:a-long-file-name-with-many-words-in-it",
    "cfut_short",
    "glimt-abcdef gldt-model-name glcbt-foo-bar-baz",
  ]) {
    test(`${text} stays`, () => {
      expect(redactRawOutput(text, { redactTokens: true })).toBe(text);
    });
  }
});
