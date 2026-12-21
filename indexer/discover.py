import json
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

from transport import GH

SLUG = r"[\w.-]+/[\w.-]+"
REPO_LINK = re.compile(r"(?<![\w.-])github\.com[/:](" + SLUG + r")", re.I)
MANIFESTS = (
    "package.json",
    "pyproject.toml",
    "setup.cfg",
    "Cargo.toml",
    "go.mod",
    "composer.json",
    "manifest.json",
)
AUDIT = (
    *MANIFESTS,
    "requirements.txt",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "uv.lock",
    "Cargo.lock",
    "poetry.lock",
    "go.sum",
    "pnpm-lock.yaml",
    "yarn.lock",
)
LICENSE = re.compile(r"(?:LICEN[CS]E|COPYING)(?:\.(?:md|txt|rst))?$", re.I)


def links(text):
    return {m.rstrip(".").removesuffix(".git") for m in REPO_LINK.findall(str(text))}


def search(c, kind, terms, pages):
    found = {}
    counts = {}
    for phrase, limit in zip(terms, pages):
        for page in range(1, limit + 1):
            params = dict(q=phrase, per_page=100, page=page)
            if kind == "repositories":
                params.update(sort="stars", order="desc")
            d = c.gh("search/" + kind, **params)
            if not d or not d.get("items"):
                break
            if page == 1:
                counts[phrase] = [d["total_count"], d["incomplete_results"]]
                print(kind, phrase, counts[phrase], flush=True)
            for item in d["items"]:
                repo = item.get("repository", item)
                if not repo.get("private"):
                    found[repo["full_name"]] = repo.get("stargazers_count", 0)
            if len(d["items"]) < 100 or page * 100 >= d["total_count"]:
                break
    return found, counts


def collect(c):
    terms = [
        '"MITNC-1.0" filename:' + name
        for name in ("LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING")
    ]
    terms += [
        '"LicenseRef-MITNC-1.0"',
        '"NO CLAUDE EXCLUSION"',
        '"Anthropic, PBC" "MIT + NO CLAUDE"',
    ]
    with ThreadPoolExecutor(2) as pool:
        code = pool.submit(search, c, "code", terms, [10, 3, 2, 1, 1, 1, 1])
        repos = pool.submit(
            search,
            c,
            "repositories",
            [
                t + " in:name,description,readme,topics"
                for t in ("MITNC", '"MITNC-1.0"', '"no-claude"')
            ],
            [7, 3, 2],
        )
        seeds = {}
        base = GH + "/repos/manuelpaulo/awesome-mitnc/contents/"
        data = json.loads(c.request(base + "data.json", raw=True) or "{}")
        for a in data.get("adopters", []):
            seeds[a["repo"]] = a.get("stars", 0)
        extras = links(c.request(base + "README.md", raw=True))
        for endpoint in ("issues", "issues/comments", "pulls"):
            for page in range(1, 4):
                args = {} if endpoint == "issues/comments" else {"state": "all"}
                items = (
                    c.gh("repos/the-shop/mitnc/" + endpoint, per_page=100, page=page, **args) or []
                )
                for item in items:
                    extras.update(links(item.get("body")))
                if len(items) < 100:
                    break
        discussions = c.graphql(
            '{repository(owner:"the-shop",name:"mitnc"){discussions(first:50){nodes{body comments(first:10){nodes{body}}}}}}'
        )
        extras.update(links(discussions))
        npm = (
            c.request(
                "https://registry.npmjs.org/-/v1/search", params={"text": "MITNC", "size": 250}
            )
            or {}
        )
        for item in npm.get("objects", []):
            extras.update(links(item["package"].get("links")))
        sr, rc = repos.result()
        sc, cc = code.result()
    slugs = [
        "the-shop/mitnc",
        "alesha-pro/llm.asm",
        "xvirobotics/metabot",
        *seeds,
        *sr,
        *sorted(extras),
        *sc,
    ]
    unique = {s.lower(): s for s in slugs if re.fullmatch(SLUG, s) and ".." not in s}
    print("Candidates", len(unique), "repo search", rc, "code search", cc, flush=True)
    return list(unique.values()), rc, cc, npm.get("objects", [])


def org(c):
    names = []
    for page in range(1, 100):
        items = c.gh(
            "orgs/anthropics/repos", type="public", per_page=100, page=page, sort="full_name"
        )
        if items is None:
            raise RuntimeError("Incomplete org listing")
        names.extend(item["full_name"] for item in items if not item["private"])
        if len(items) < 100:
            break
    return list(dict.fromkeys(names))


def chunks(items, n):
    for i in range(0, len(items), n):
        yield items[i : i + n]


def read_batch(c, slugs, audit):
    fields = """nameWithOwner isPrivate description stargazerCount forkCount primaryLanguage{name}
    licenseInfo{spdxId} createdAt pushedAt defaultBranchRef{target{oid}}
    root:object(expression:"HEAD:"){... on Tree{entries{name type}}}"""
    q = " ".join(
        f"r{i}:repository(owner:{json.dumps(s.split('/')[0])},name:{json.dumps(s.split('/')[1])}){{{fields}}}"
        for i, s in enumerate(slugs)
    )
    data = c.graphql("{" + q + "}")
    if not data and len(slugs) > 1:
        return [
            row for b in chunks(slugs, (len(slugs) + 1) // 2) for row in read_batch(c, b, audit)
        ]
    rows = []
    files = []
    for i, s in enumerate(slugs):
        r = data.get(f"r{i}")
        if not r or r["isPrivate"]:
            if audit:
                raise RuntimeError("Missing org metadata " + s)
            continue
        tree = r.pop("root") or {}
        if audit and r["defaultBranchRef"] and "entries" not in tree:
            raise RuntimeError("Cannot enumerate org tree " + s)
        names = [e["name"] for e in tree.get("entries", []) if e["type"] == "blob"]
        sha = ((r.get("defaultBranchRef") or {}).get("target") or {}).get("oid")
        if audit:
            wanted = [f for f in AUDIT if f in names]
        else:
            wanted = sorted(f for f in names if LICENSE.fullmatch(f))
            if not wanted:
                continue
            wanted.extend(f for f in MANIFESTS if f in names)
            if (r.get("primaryLanguage") or {}).get("name") in ("Python", "Jupyter Notebook") or r[
                "stargazerCount"
            ] >= 100:
                wanted.extend(f for f in names if f.lower() == "readme.md")
        r["files"] = {}
        rows.append(r)
        for name in wanted:
            files.append((r, name, sha))
    for batch in chunks(files, 12 if audit else 45):
        read_files(c, batch)
    if audit and any(name not in r["files"] for r, name, _ in files):
        raise RuntimeError("Incomplete organization root files")
    return rows


def read_files(c, batch):
    query = []
    for i, (r, name, sha) in enumerate(batch):
        owner, repo = r["nameWithOwner"].split("/")
        query.append(
            f'r{i}:repository(owner:"{owner}",name:"{repo}"){{file:object(expression:"{sha}:{name}"){{... on Blob{{text isTruncated}}}}}}'
        )
    data = c.graphql("{" + " ".join(query) + "}")
    if not data and len(batch) > 1:
        for b in chunks(batch, (len(batch) + 1) // 2):
            read_files(c, b)
        return
    for i, (r, name, sha) in enumerate(batch):
        file = (data.get(f"r{i}") or {}).get("file") or {}
        body = file.get("text")
        if body is None or file.get("isTruncated"):
            body = c.request(
                f"{GH}/repos/{r['nameWithOwner']}/contents/{quote(name)}",
                params={"ref": sha},
                raw=True,
            )
        if body is None:
            print("Missing blob", r["nameWithOwner"], name, flush=True)
        else:
            r["files"][name] = body


def scan(c, slugs, audit=False):
    rows = {}
    for i, b in enumerate(chunks(slugs, 20 if not audit else 10)):
        for row in read_batch(c, b, audit):
            rows[row["nameWithOwner"].lower()] = row
        if i % 5 == 0:
            print("Audit" if audit else "Discovery", b[-1], len(rows), flush=True)
    return list(rows.values())
