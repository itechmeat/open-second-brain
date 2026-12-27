"""Share of product changes per planned module, with renames followed.

Run from the root of a checkout with its packages installed; writes nothing:

  python3 -I openspec/changes/archive/2026-12-27-modularity-stop-rule/coverage.py REF SINCE UNTIL

SINCE and UNTIL are instants in UTC, such as 2026-09-24T00:00:00Z; a commit
counts when SINCE <= its commit time < UNTIL. A touch is one path under src/
named by one commit of REF, no merge, whose subject starts with feat, fix or
perf. A path is read at the place it has at REF, so a relocation is neither a
touch nor a loss of history. The owner of a path comes from the catalogue of
the checkout. Which rows are declared comes from the boundary report of the
checkout and from nowhere else.
"""

import collections
import datetime
import fnmatch
import json
import re
import subprocess
import sys


def run(*command):
    return subprocess.run(command, capture_output=True, text=True, check=True).stdout


def instant(text):
    form = "%Y-%m-%dT%H:%M:%SZ"
    parsed = datetime.datetime.strptime(text, form).replace(tzinfo=datetime.timezone.utc)
    return int(parsed.timestamp())


if len(sys.argv) != 4:
    sys.exit("usage: coverage.py REF SINCE UNTIL")
ref, since, until = sys.argv[1], instant(sys.argv[2]), instant(sys.argv[3])
with open("docs/module-catalogue.json", encoding="utf-8") as file:
    rows = json.load(file)["modules"]
report = run("bun", "run", "scripts/module-boundaries.ts", "--report", "--json")
modules = json.loads(report)["modules"]
if modules["invalid"]:
    sys.exit("the report names an invalid declaration")
declared = set(modules["levels"])


def owner(path):
    inner = path.removeprefix("src/")
    units = [(len(u), r["name"]) for r in rows for u in r["units"] if inner.startswith(u + "/")]
    if units:
        return max(units)[1]
    for row in rows:
        for group in row["groups"]:
            if inner.count("/") == group.count("/") and fnmatch.fnmatch(inner, group):
                return row["name"]
    return "no owner"


later = {}


def place(path):
    seen = set()
    while path in later and path not in seen:
        seen.add(path)
        path = later[path]
    return path


touches, rooted, fixes = (collections.Counter() for _ in range(3))
commits, fix_commits = set(), collections.defaultdict(set)
commit, counted, fix = "", False, False
log = run("git", "log", "--no-merges", f"--since=@{since}", "-M50%", "--name-status",
          "--format=@@%H %ct %s", ref, "--", "src")
for line in log.splitlines():
    if line.startswith("@@"):
        commit, time, subject = line[2:].split(" ", 2)
        kind = re.match(r"\w*", subject).group(0)
        counted = kind in ("feat", "fix", "perf") and since <= int(time) < until
        fix = kind == "fix"
        continue
    if not line:
        continue
    cells = line.split("\t")
    path = place(cells[-1])
    if cells[0].startswith("R") and cells[1] != path:
        later[cells[1]] = path
    if not counted:
        continue
    commits.add(commit)
    row = owner(path)
    touches[row] += 1
    if path.startswith(f"src/{row}/"):
        rooted[row] += 1
    if fix:
        fixes[row] += 1
        fix_commits[row].add(commit)

entries = {r["name"] for r in rows if r["layer"] == "composition"}
below = sum(n for r, n in touches.items() if r not in entries)


def share(count):
    return f"{100 * count / below:.1f}%"


print(f"commits {len(commits)}, touches {sum(touches.values())}, below the entry units {below}")
print("row | touches | share below | in its root | fix touches | fix commits | declared")
for row, n in sorted(touches.items(), key=lambda e: (-e[1], e[0])):
    part = "-" if row in entries else share(n)
    print(f"{row} | {n} | {part} | {rooted[row]} | {fixes[row]} | {len(fix_commits[row])}"
          f" | {'yes' if row in declared else 'no'}")
for name, count in (("by owning row", touches), ("in a declared root", rooted)):
    total = sum(n for r, n in count.items() if r in declared)
    print(f"{name}, {len(declared)} rows declared: {total} touches, {share(total)}")
