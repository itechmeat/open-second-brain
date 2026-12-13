"""Measurement aid for the module catalogue of Open Second Brain.

An approximate scan of src/ by regular expression. Its numbers are estimates:
of import occurrences between files, and of named syntactic indicators of
process use. It is not a parser and does not implement the definitions of the
module conventions; exact figures come from the boundary check. It writes
nothing. It reads the source tree, the catalogue data file and, for the
commands that take one, the document or the touches file named on the
command line. Works with Python 3.10 or later.

Run from the repository root (C is the catalogue data file):

  python3 -I measure.py check C            validate C against the tree; dependencies, pairs, totals
  python3 -I measure.py fill C             print C with the allow lists of undeclared rows derived
  python3 -I measure.py edges C A B        estimated import edges between modules A and B, by file
  python3 -I measure.py paths C P Q        the same between two paths (a directory ends with /)
  python3 -I measure.py into C M           files of module M imported against the plan
  python3 -I measure.py uses C PATH...     imports of the paths from other modules, by importer
  python3 -I measure.py residue C          files with indicators of process use, per module
  python3 -I measure.py churn C TOUCHES    ranking by file touches (TOUCHES: output of git log -z)
  python3 -I measure.py render C TOUCHES   the Markdown tables of the document
  python3 -I measure.py doc C DOCUMENT     compare the module table and the tier 2 table with C

The order of "modules" in C is the planned order: a module may depend only
on modules listed before it, and only as the layer table permits.
"""
import collections
import json
import os
import re
import sys

CLAUSE = r"""(?:[\w$\s{},*]|\btype\b)*?"""
IMPORT = re.compile(
    r"""^[ \t]*(?:import|export)\b\s*(type\b)?""" + CLAUSE + r"""\bfrom\s*['"]([^'"\n]+)['"]"""
    r"""|\bimport\(\s*['"]([^'"\n]+)['"]\s*\)(?:\s*\.\s*([A-Za-z_$][\w$]*))?"""
    r"""|^[ \t]*import\s*['"]([^'"\n]+)['"]""",
    re.M,
)
STARTS = re.compile(r"""node:child_process|['"]child_process['"]|Bun\.spawn|Bun\.\$""")
STATE = re.compile(
    r"process\.env|Bun\.env|process\.cwd\(\)|process\.chdir\(|homedir\(|process\.exit\(|process\.argv"
)
LAYERS = ["kernel", "storage", "domain", "host", "composition"]
MAY = {
    "kernel": {"kernel"},
    "storage": {"kernel", "storage"},
    "domain": {"kernel", "storage", "domain"},
    "host": {"kernel", "storage", "domain", "host"},
    "composition": {"kernel", "storage", "domain", "host"},
}
PORTABLE = {"kernel": "yes", "storage": "yes", "domain": "yes", "host": "host", "composition": "entry"}
ENTRY = ["cli", "mcp", "openclaw"]
FLAT_DIRS = ("core", "core/brain")
KEYS = {"name", "layer", "tier", "hypothesis", "units", "groups", "allow"}
OPTIONAL = {"intended"}
ROOT = re.compile(r"core/(?:brain/)?[a-z0-9][a-z0-9-]*")
BELOW_MIN, BELOW_MAX, TIER2_MAX = 20, 38, 8
NOT_CLAIMED = "flat roots, not claimed"
GONE = "units that no longer exist"
RANK = {"value": 0, "dynamic": 1, "type": 2}
MODULE_HEAD = ["Module", "Layer", "Tier", "Portable", "Fed by", "May depend on"]


def unit(rel):
    parts = rel.split("/")
    if not parts[0] == "core":
        return parts[0]
    if len(parts) == 2:
        return "core/(flat)"
    if not parts[1] == "brain":
        return "core/" + parts[1]
    if len(parts) == 3:
        return "core/brain/(flat)"
    return "core/brain/" + parts[2]


def is_flat(rel):
    return os.path.dirname(rel) in FLAT_DIRS


def pattern_regex(pattern):
    """Only * is a wildcard; it stands for characters of one file name."""
    return re.compile("[^/]*".join(re.escape(part) for part in pattern.split("*")))


def under(rel, path):
    """A path that ends with a slash is a directory; any other path is one file."""
    return rel.startswith(path) if path.endswith("/") else rel == path


def names(items):
    return ", ".join(f"`{x}`" for x in items) or "nothing"


def shape_problems(raw):
    """Validate the form of the data before anything is indexed."""
    if not (isinstance(raw, dict) and set(raw) == {"modules"} and isinstance(raw["modules"], list)):
        return ["the file is not an object with the one key modules holding an array"]
    out = []
    for i, m in enumerate(raw["modules"]):
        if not isinstance(m, dict) or not isinstance(m.get("name"), str):
            out.append(f"entry {i + 1} is not an object with a name")
            continue
        n = m["name"]
        if not (KEYS <= set(m) and set(m) <= KEYS | OPTIONAL):
            out.append(f"keys differ from the schema: {n}")
            continue
        if m["layer"] not in LAYERS:
            out.append(f"unknown layer: {n}")
        if isinstance(m["tier"], bool) or m["tier"] not in (0, 1, 2):
            out.append(f"tier is not the integer 0, 1 or 2: {n}")
        if not isinstance(m["hypothesis"], bool):
            out.append(f"hypothesis is not true or false: {n}")
        for key in sorted((KEYS | OPTIONAL) & set(m) - {"name", "layer", "tier", "hypothesis"}):
            v = m[key]
            if not (isinstance(v, list) and all(isinstance(x, str) and x for x in v)):
                out.append(f"{key} is not a list of nonempty strings: {n}")
            elif not key == "units" and not key == "groups" and not v == sorted(set(v)):
                out.append(f"{key} is not sorted and unique: {n}")
            elif not len(v) == len(set(v)):
                out.append(f"{key} repeats an entry: {n}")
    return out


class Catalogue:
    def __init__(self, raw):
        self.modules = raw["modules"]
        self.names = [m["name"] for m in self.modules]
        self.rank = {n: i for i, n in reversed(list(enumerate(self.names)))}
        self.layer = {m["name"]: m["layer"] for m in self.modules}
        self.unit_owner = {}
        for m in self.modules:
            for u in m["units"]:
                self.unit_owner.setdefault(u, m["name"])
        self.patterns = [(m["name"], pattern_regex(g)) for m in self.modules for g in m["groups"]]
        self.sources = sorted(
            os.path.relpath(os.path.join(d, f), "src").replace(os.sep, "/")
            for d, _, fs in os.walk("src")
            for f in fs
        )
        self.files = [f for f in self.sources if f.endswith(".ts")]
        self.fileset = set(self.files)
        self._edges = None

    def owner(self, rel):
        if not is_flat(rel):
            return self.unit_owner.get(unit(rel))
        for name, rx in self.patterns:
            if rx.fullmatch(rel):
                return name
        return None

    def permitted(self, a, b):
        return self.rank[b] < self.rank[a] and self.layer[b] in MAY[self.layer[a]]

    def resolve(self, src, spec):
        if not spec.startswith("."):
            return None
        base = os.path.normpath(os.path.join(os.path.dirname(src), spec)).replace(os.sep, "/")
        for cand in (base, base + ".ts", re.sub(r"\.js$", ".ts", base), base + "/index.ts"):
            if cand in self.fileset:
                return cand
        return None

    def edges(self):
        """One estimated edge per pair of importing file and target file.

        Several import occurrences of one target count once. The kind of the
        edge is the strongest kind seen: value, then dynamic, then type-only.
        """
        if self._edges is None:
            found = {}
            for f in self.files:
                text = open(os.path.join("src", f), encoding="utf8").read()
                for mt in IMPORT.finditer(text):
                    target = self.resolve(f, mt.group(2) or mt.group(3) or mt.group(5))
                    if not target or target == f:
                        continue
                    if mt.group(3):
                        member = mt.group(4)
                        kind = "type" if member and member not in ("then", "catch", "finally") else "dynamic"
                    else:
                        kind = "type" if mt.group(1) else "value"
                    old = found.get((f, target))
                    if old is None or RANK[kind] < RANK[old]:
                        found[(f, target)] = kind
            self._edges = sorted((f, t, k) for (f, t), k in found.items())
        return self._edges

    def module_edges(self):
        """Counts per ordered pair of modules, and the edges with an end no module claims."""
        count = collections.defaultdict(collections.Counter)
        unclaimed = 0
        for f, t, _ in self.edges():
            a, b = self.owner(f), self.owner(t)
            if a is None or b is None:
                unclaimed += 1
            elif not a == b:
                count[a][b] += 1
        return count, unclaimed

    def residue(self):
        starts, state, either = collections.Counter(), collections.Counter(), collections.Counter()
        for f in self.files:
            o = self.owner(f)
            if o is None:
                continue
            text = open(os.path.join("src", f), encoding="utf8").read()
            s, r = bool(STARTS.search(text)), bool(STATE.search(text))
            starts[o] += s
            state[o] += r
            either[o] += s or r
        return starts, state, either

    def declaration(self, name):
        path = os.path.join("src", name, "module.json")
        return json.load(open(path, encoding="utf8")) if os.path.isfile(path) else None


def plan_problems(cat, filling):
    out = []
    seen = set()
    units = {unit(f) for f in cat.sources if not is_flat(f)}
    for m in cat.modules:
        n = m["name"]
        if n in seen:
            out.append(f"module listed twice: {n}")
        seen.add(n)
        entry = m["layer"] == "composition"
        if entry and n not in ENTRY or not entry and not ROOT.fullmatch(n):
            out.append(f"name is not a unit root under src/core or src/core/brain, or an entry unit: {n}")
        if n in units and n not in m["units"]:
            out.append(f"the root exists as a unit that does not feed the module: {n}")
        for u in m["units"]:
            if (u in ENTRY) and not u == n:
                out.append(f"entry unit feeds another module: {u} -> {n}")
        for g in m["groups"]:
            if os.path.dirname(g) not in FLAT_DIRS or not g.endswith(".ts"):
                out.append(f"group does not select flat-root .ts files: {n} {g}")
        empty = not m["units"] and not m["groups"]
        if empty and "intended" not in m:
            out.append(f"a module that nothing feeds has no intended list: {n}")
        if empty and not m["hypothesis"]:
            out.append(f"a module that nothing feeds is not marked as a hypothesis: {n}")
        for key in ("intended",) if filling else ("allow", "intended"):
            for b in m.get(key, []):
                if b not in cat.rank or b == n or not cat.permitted(n, b):
                    out.append(f"{key} entry breaks the order or the layers: {n} -> {b}")
        for b in sorted(set() if filling else set(m["allow"]) & set(m.get("intended", []))):
            out.append(f"intended entry is already a measured dependency: {n} -> {b}")
    order = [LAYERS.index(m["layer"]) for m in cat.modules]
    if not order == sorted(order):
        out.append("modules are not in layer order: kernel, storage, domain, host, composition")
    if not [m["name"] for m in cat.modules if m["layer"] == "composition"] == ENTRY:
        out.append("the composition modules are not exactly cli, mcp, openclaw, in that order")
    below = sum(1 for m in cat.modules if not m["layer"] == "composition")
    if not BELOW_MIN <= below <= BELOW_MAX:
        out.append(f"modules below composition: {below}, outside {BELOW_MIN} to {BELOW_MAX}")
    tier2 = sum(1 for m in cat.modules if m["tier"] == 2)
    if not 1 <= tier2 <= TIER2_MAX:
        out.append(f"tier 2 modules: {tier2}, outside 1 to {TIER2_MAX}")
    listed = [u for m in cat.modules for u in m["units"]]
    for u in sorted({u for u in listed if listed.count(u) > 1}):
        out.append(f"unit listed twice: {u}")
    for u in sorted(units - set(listed)):
        out.append(f"unit without a module: {u}")
    for u in sorted(set(listed) - units):
        out.append(f"catalogue names a unit that does not exist: {u}")
    flat = [f for f in cat.files if is_flat(f)]
    for m in cat.modules:
        for g in m["groups"]:
            rx = pattern_regex(g)
            if not any(rx.fullmatch(f) and cat.owner(f) == m["name"] for f in flat):
                out.append(f"group claims no flat-root file for its module: {m['name']} {g}")
    return out


def load(path, filling=False):
    """Return a catalogue, or None after printing why the file cannot be used."""
    try:
        raw = json.load(open(path, encoding="utf8"))
    except (OSError, ValueError) as err:
        print(f"PROBLEM the data file cannot be read: {err}")
        print("RESULT fail")
        return None
    problems = shape_problems(raw)
    cat = None if problems else Catalogue(raw)
    if cat:
        problems = plan_problems(cat, filling)
    for p in problems:
        print("PROBLEM " + p)
    if problems:
        print("RESULT fail")
        return None
    return cat


def split(cat, count):
    """follow[a][b] and against[a][b]: the counts of a's imports of b, by whether the plan permits them."""
    follow = collections.defaultdict(collections.Counter)
    against = collections.defaultdict(collections.Counter)
    for a in count:
        for b, c in count[a].items():
            (follow if cat.permitted(a, b) else against)[a][b] = c
    return follow, against


def pairs(cat, count):
    """Mutual pairs (lower, higher, permitted count, forbidden count), pairs forbidden both ways, one-way sums."""
    mutual, both, one_way = [], [], collections.Counter()
    for i, a in enumerate(cat.names):
        for b in cat.names[i + 1 :]:
            ab, ba = count[a][b], count[b][a]
            if ab and ba:
                if cat.permitted(b, a):
                    mutual.append((a, b, ba, ab))
                else:
                    both.append((a, b, ab, ba))
            elif ab:
                one_way[b] += ab
            elif ba and not cat.permitted(b, a):
                one_way[a] += ba
    return mutual, both, one_way


def check(path, fill=False):
    cat = load(path, fill)
    if cat is None:
        return 1
    count, unclaimed = cat.module_edges()
    follow, against = split(cat, count)
    declared = {n: cat.declaration(n) for n in cat.names}
    if fill:
        for m in cat.modules:
            if declared[m["name"]] is None:
                m["allow"] = sorted(follow[m["name"]])
                if "intended" in m:
                    m["intended"] = [b for b in m["intended"] if b not in m["allow"]]
        print(json.dumps({"modules": cat.modules}, indent=2))
        return 0
    problems = []
    for m in cat.modules:
        n, d = m["name"], declared[m["name"]]
        if d is None:
            if not m["allow"] == sorted(follow[n]):
                problems.append(f"allow of an undeclared row differs from the scan: {n}")
        else:
            for key in ("layer", "tier", "allow"):
                if not m[key] == d.get(key):
                    problems.append(f"{key} differs from the declaration: {n}")
    below = sum(1 for m in cat.modules if not m["layer"] == "composition")
    tier2 = [m["name"] for m in cat.modules if m["tier"] == 2]
    marked = sum(1 for m in cat.modules if m["hypothesis"])
    flat = [f for f in cat.files if is_flat(f)]
    claimed = sum(1 for f in flat if cat.owner(f))
    print(f"modules {len(cat.modules)}; below composition {below}; hypotheses {marked}")
    print("tier 2: " + ", ".join(tier2))
    print(f"flat-root files {len(flat)}; in a named group {claimed}; not claimed {len(flat) - claimed}")
    for m in cat.modules:
        n, d = m["name"], declared[m["name"]]
        status = "undeclared" if d is None else f"declared, {len(d.get('exceptions', []))} exceptions"
        print(f"\n{n} [{m['layer']}, tier {m['tier']}, {status}]")
        deps = ", ".join(f"{b} {follow[n][b]}" for b in sorted(follow[n]))
        print("  depends on: " + (deps or "nothing"))
        if m.get("intended"):
            print("  intended: " + ", ".join(m["intended"]))
        if against[n]:
            print("  imports against the plan: " + ", ".join(f"{b} {c}" for b, c in against[n].most_common()))
    mutual, both, one_way = pairs(cat, count)
    print("\nmutual pairs (lower | higher | imports that follow the plan | imports against the plan)")
    for row in mutual:
        print("  " + " | ".join(str(x) for x in row))
    print(f"mutual pairs {len(mutual)}")
    print("pairs with imports against the plan in both directions (first | second | first imports second | second imports first)")
    for row in both:
        print("  " + " | ".join(str(x) for x in row))
    print(f"pairs against the plan in both directions {len(both)}")
    print("one-way imports against the plan, by target: " + ", ".join(f"{b} {c}" for b, c in one_way.most_common()))
    kept = sum(sum(c.values()) for c in follow.values())
    total = sum(sum(c.values()) for c in against.values())
    print(f"imports that follow the plan {kept}; imports against the plan {total}")
    print(f"import edges left out of both totals because a file at one end is in no module {unclaimed}")
    for p in problems:
        print("PROBLEM " + p)
    print("RESULT " + ("fail" if problems else "pass"))
    return 1 if problems else 0


def edges(path, a, b):
    cat = load(path)
    if cat is None:
        return 1
    rows = collections.defaultdict(list)
    for f, t, kind in cat.edges():
        pair = (cat.owner(f), cat.owner(t))
        if pair in ((a, b), (b, a)):
            rows[pair].append((kind, f, t))
    for x, y in ((a, b), (b, a)):
        got = sorted(rows[(x, y)])
        kinds = collections.Counter(k for k, _, _ in got)
        print(f"{x} imports {y}: {len(got)} (value {kinds['value']}, dynamic {kinds['dynamic']}, type {kinds['type']})")
        for kind, f, t in got:
            print(f"  {kind:7} {f} -> {t}")
    return 0


def paths(path, p, q):
    cat = load(path)
    if cat is None:
        return 1
    for arg in (p, q):
        if not (arg.endswith("/") or arg.endswith(".ts")):
            print(f"PROBLEM a path names a directory with a closing slash or one .ts file: {arg}")
            return 1
    for x, y in ((p, q), (q, p)):
        kinds = collections.Counter(k for f, t, k in cat.edges() if under(f, x) and under(t, y))
        print(
            f"{x} imports {y}: {sum(kinds.values())} (value {kinds['value']}, dynamic {kinds['dynamic']}, type {kinds['type']})"
        )
    return 0


def into(path, target):
    cat = load(path)
    if cat is None:
        return 1
    by_file = collections.Counter()
    by_layer = collections.Counter()
    for f, t, _ in cat.edges():
        a, b = cat.owner(f), cat.owner(t)
        if b == target and a is not None and not a == b and not cat.permitted(a, b):
            by_file[t] += 1
            by_layer[cat.layer[a]] += 1
    print(f"imports against the plan into {target}: {sum(by_file.values())}")
    print("by layer of the importer: " + ", ".join(f"{k} {by_layer[k]}" for k in LAYERS if by_layer[k]))
    for t, c in sorted(by_file.items(), key=lambda kv: (-kv[1], kv[0])):
        print(f"  {c:4} {t}")
    return 0


def uses(path, *targets):
    cat = load(path)
    if cat is None:
        return 1
    by_group = collections.Counter()
    against = collections.Counter()
    for f, t, _ in cat.edges():
        a, b = cat.owner(f), cat.owner(t)
        if a is None or b is None or a == b or not any(under(t, p) for p in targets):
            continue
        group = "portable" if PORTABLE[cat.layer[a]] == "yes" else cat.layer[a]
        by_group[group] += 1
        against[group] += not cat.permitted(a, b)
    print(f"imports of {' '.join(targets)} from other modules: {sum(by_group.values())}")
    for g in ("portable", "host", "composition"):
        print(f"  {g} {by_group[g]}, of which against the plan {against[g]}")
    return 0


def residue_rows(cat):
    starts, state, either = cat.residue()
    return [
        (m["name"], starts[m["name"]], state[m["name"]], either[m["name"]])
        for m in cat.modules
        if PORTABLE[m["layer"]] == "yes"
    ]


def residue(path):
    cat = load(path)
    if cat is None:
        return 1
    print("portable module | files that start a process | files that read process state | files with either")
    for row in residue_rows(cat):
        print(" | ".join(str(x) for x in row))
    return 0


def ranking(cat, touches):
    count, _ = cat.module_edges()
    _, against = split(cat, count)
    _, _, either = cat.residue()
    rows = collections.Counter({n: 0 for n in cat.names + [NOT_CLAIMED, GONE]})
    data = open(touches, encoding="utf8", errors="replace").read()
    total = 0
    for p in re.split(r"[\0\n]", data):
        p = p.strip()
        if not p.startswith("src/"):
            continue
        total += 1
        rows[cat.owner(p[4:]) or (NOT_CLAIMED if is_flat(p[4:]) else GONE)] += 1
    order = cat.names + [NOT_CLAIMED, GONE]
    ranked = sorted(rows.items(), key=lambda kv: (-kv[1], order.index(kv[0])))
    out, cum, line = [], 0, None
    for i, (name, n) in enumerate(ranked, 1):
        cum += n
        if line is None and total and cum * 5 >= total * 4:
            line = i
        is_module = name in cat.rank
        share = f"{100 * n / total:.1f}%" if total else "0.0%"
        running = f"{100 * cum / total:.1f}%" if total else "0.0%"
        bad = str(sum(against[name].values())) if is_module else "-"
        res = str(either[name]) if is_module and PORTABLE[cat.layer[name]] == "yes" else "-"
        out.append((str(i), f"`{name}`" if is_module else name, str(n), share, running, bad, res))
    return total, out, line


def churn(path, touches):
    cat = load(path)
    if cat is None:
        return 1
    total, rows, line = ranking(cat, touches)
    print(f"file touches {total}")
    print("rank | module | touches | share | running total | imports against the plan | host residue files")
    for row in rows:
        print(" | ".join(row))
    print("80 percent line under rank " + (str(line) if line else "none: the window holds no touch"))
    return 0


def module_rows(cat):
    rows = []
    for m in cat.modules:
        fed = ", ".join(f"`{u}`" for u in m["units"]) or "no unit"
        fed += f"; {len(m['groups'])} flat-root groups" + ("; hypothesis" if m["hypothesis"] else "")
        may = names(m["allow"])
        if "intended" in m:
            may += "; intended: " + names(m["intended"])
        rows.append([f"`{m['name']}`", m["layer"], str(m["tier"]), PORTABLE[m["layer"]], fed, may])
    return rows


def table(head, rows):
    lines = ["| " + " | ".join(head) + " |", "| " + " | ".join("---" for _ in head) + " |"]
    return lines + ["| " + " | ".join(r) + " |" for r in rows]


def render(path, touches):
    cat = load(path)
    if cat is None:
        return 1
    count, _ = cat.module_edges()
    mutual, both, _ = pairs(cat, count)
    total, rows, line = ranking(cat, touches)
    blocks = [
        ("Modules", table(MODULE_HEAD, module_rows(cat))),
        (
            "Directions: mutual pairs",
            table(
                ["Lower", "Higher", "Imports that follow the plan", "Imports against the plan"],
                [[f"`{a}`", f"`{b}`", str(x), str(y)] for a, b, x, y in mutual],
            ),
        ),
        (
            "Directions: pairs against the plan in both directions",
            table(
                ["First", "Second", "First imports second", "Second imports first"],
                [[f"`{a}`", f"`{b}`", str(x), str(y)] for a, b, x, y in both],
            ),
        ),
        (
            "Host and portable",
            table(
                ["Module", "Files that start a process", "Files that read process state", "Files with either"],
                [[f"`{n}`", str(s), str(r), str(e)] for n, s, r, e in residue_rows(cat) if e],
            ),
        ),
        (
            "Where change happens",
            table(
                ["Rank", "Module", "Touches", "Share", "Running total", "Imports against the plan", "Host residue files"],
                [list(r) for r in rows],
            ),
        ),
    ]
    for title, lines in blocks:
        if len(lines) == 2:
            print(f"[block] {title}: no rows, the document says so in a sentence\n")
            continue
        print(f"[block] {title}")
        print("\n".join(lines))
        print()
    print(f"[summary] 80 percent line under rank {line if line else 'none'}; file touches {total}")
    return 0


def section_tables(document):
    """Map each second-level heading to the tables under it, each a list of rows of cells."""
    out, title, current = collections.defaultdict(list), None, None
    for line in open(document, encoding="utf8"):
        line = line.rstrip("\n")
        if line.startswith("## "):
            title, current = line[3:].strip(), None
        elif line.lstrip().startswith("|") and title is not None:
            if current is None:
                current = []
                out[title].append(current)
            current.append([c.strip().replace("\\|", "|") for c in line.strip().strip("|").split("|")])
        else:
            current = None
    return out


def doc(path, document):
    cat = load(path)
    if cat is None:
        return 1
    tables = section_tables(document)
    problems = []
    want = module_rows(cat)
    got = tables.get("Modules", [])
    if not len(got) == 1:
        problems.append('the section "Modules" does not hold exactly one table')
    elif not got[0][0] == MODULE_HEAD:
        problems.append('the table of "Modules" does not have the six column names')
    else:
        body = got[0][2:]
        if not [r[0] for r in body] == [r[0] for r in want]:
            problems.append("the module rows differ from the data file in names, number or order")
        else:
            for g, w in zip(body, want):
                for i in range(1, 6):
                    if not (len(g) == 6 and g[i] == w[i]):
                        problems.append(f"{w[0]} column {MODULE_HEAD[i]}: expected {w[i]}")
    tiers = tables.get("Tiers", [])
    tier2 = sorted(f"`{m['name']}`" for m in cat.modules if m["tier"] == 2)
    if not tiers:
        problems.append('the section "Tiers" holds no table')
    elif not sorted(r[0] for r in tiers[0][2:]) == tier2:
        problems.append("the first table of \"Tiers\" does not name exactly the tier 2 modules")
    for p in problems:
        print("PROBLEM " + p)
    print("RESULT " + ("fail" if problems else "pass"))
    return 1 if problems else 0


def main(argv):
    commands = {
        "check": (check, 1),
        "fill": (lambda p: check(p, True), 1),
        "edges": (edges, 3),
        "paths": (paths, 3),
        "into": (into, 2),
        "uses": (uses, None),
        "residue": (residue, 1),
        "churn": (churn, 2),
        "render": (render, 2),
        "doc": (doc, 2),
    }
    known = len(argv) > 1 and argv[1] in commands
    wanted = commands[argv[1]][1] if known else 0
    if not known or (wanted is None and len(argv) < 4) or (wanted is not None and not len(argv) - 2 == wanted):
        print(__doc__)
        return 2
    return commands[argv[1]][0](*argv[2:])


sys.exit(main(sys.argv))
