/**
 * Read-only access to the GitHub REST API for the CI scripts.
 *
 * Every script reads through one `Get`: a path (with its query) in, a
 * status and a body out. The scripts take it as a parameter, so a test
 * substitutes the transport and keeps the path the script asked for;
 * `fetchGet` is the one that talks to `GITHUB_API_URL` with the job's
 * token. Nothing here writes: only GET requests exist.
 */

/** One answer of the API: its HTTP status and its raw body. */
export interface GetResponse {
  readonly status: number;
  readonly body: string;
}

/** A read of one API path such as `/repos/o/r/pulls/7`. */
export type Get = (path: string) => Promise<GetResponse>;

/** The transport of a job: GET requests to `GITHUB_API_URL` with the job token. */
export function fetchGet(env: Readonly<Record<string, string | undefined>> = process.env): Get {
  const base = (env["GITHUB_API_URL"] ?? "https://api.github.com").replace(/\/+$/, "");
  const token = env["GH_TOKEN"] ?? env["GITHUB_TOKEN"] ?? "";
  return async (path) => {
    const response = await fetch(`${base}${path}`, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(token === "" ? {} : { Authorization: `Bearer ${token}` }),
      },
    });
    return { status: response.status, body: await response.text() };
  };
}

/** The value of `--name <value>` in `argv`, or undefined. */
export function option(argv: ReadonlyArray<string>, name: string): string | undefined {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : undefined;
}
